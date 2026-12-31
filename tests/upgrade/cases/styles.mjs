// One style file, in one order: a page looks the same whatever was open before it, and what has to be on top is on top.
//   Order   The build has one stylesheet and index.html links it. The sheets that main.jsx names come first, in its order,
//           each in one piece; the sheets of the pages follow, so a page's own rules win over the shared ones. Every sheet of
//           the source is in it once.
//   Pages   Every page, band and window has the same computed styles (every element, every property, the lines on the map)
//           opened cold and reached inside a tab in which all the others were open before, on a phone and on a wide screen.
//           No page or window brings styles of its own later; only the terminal does while it is open (xterm has its own).
//   Layers  At the place where two things overlap, the right one is hit: menus, search results, headings and the bar over
//           what scrolls under them, windows, messages, questions, forms, the KVM console, the lab display, the sign-in.
//           The table of layers in index.css has every layer in use.
// Microsoft Edge against the guarded preview on 47818 (DCIM_FIXTURE_ONE_PLACE=1), a fixed clock, reduced motion. Every read
// is asked once and then answered the same, so two tabs draw the same data. The admin signs in and turns the SSH use on
// before the pages open. After that only the power question writes: it has its (made-up) server read again. The mark on
// a KVM port is answered in the page. What this case compared up to v2.48.0 is in README.md, "Retired checks".
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { ROOT, sleep } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';
import { account, choose, goTo, PAGES, shown, turnOnSshUse, VIEWS } from '../lib/site.mjs';

const PORT = 47818;
const HEIGHTS = { 390: 844, 1440: 900 };
const SRC = path.join(ROOT, 'frontend', 'src');
const LAST_SHARED = 'index.css';     // Tailwind and what dialogs and forms share: the last sheet before those of the pages
const TERMINAL = '?tab=ssh&server=opt11';

const files = (dir, ending) => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? (entry.name === '__tests__' ? [] : files(file, ending)) : ending.test(entry.name) ? [file] : [];
});
const read = file => readFileSync(file, 'utf8');
const inSrc = file => path.relative(SRC, file).replaceAll('\\', '/');

// ── in the page ──
// Where the rules of each source sheet stand in the built one: { file: [first, last, how many were found] }. A rule is
// known by its selector, when only one source has it and the built sheet has it once (the build joins some rules).
function placesOf([built, sources]) {
  const parse = text => { const sheet = new CSSStyleSheet(); sheet.replaceSync(text); return sheet.cssRules; };
  const walk = (rules, visit, context = '', top = null) => [...rules].forEach((rule, i) => {
    if (rule instanceof CSSStyleRule) visit(`${context}${rule.selectorText}`, top ?? i);
    else if (rule.cssRules && !(rule instanceof CSSKeyframesRule)) walk(rule.cssRules, visit, `${context}@${rule.conditionText ?? rule.name ?? ''} `, top ?? i);
  });
  const at = new Map(), owners = new Map();
  walk(parse(built), (selector, i) => at.set(selector, at.has(selector) ? null : i));
  for (const [file, text] of sources) walk(parse(text), selector => { if (!owners.has(selector)) owners.set(selector, new Set()); owners.get(selector).add(file); });
  return Object.fromEntries(sources.map(([file]) => {
    const places = [...owners].filter(([selector, of]) => of.size === 1 && of.has(file) && at.get(selector) != null).map(([selector]) => at.get(selector));
    return [file, [Math.min(...places), Math.max(...places), places.length]];
  }));
}

// The computed style of every element (and of what ::before and ::after draw), custom properties aside, as one number per
// element, by its place in the document.
function collectStyles() {
  const number = text => { let hash = 0x811c9dc5; for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193); } return hash >>> 0; };
  const flat = style => { let text = ''; for (let i = 0; i < style.length; i++) if (!style[i].startsWith('--')) text += `${style[i]}:${style.getPropertyValue(style[i])};`; return text; };
  const out = [];
  const visit = (el, place) => {
    let text = flat(getComputedStyle(el));
    for (const pseudo of ['::before', '::after']) {
      const style = getComputedStyle(el, pseudo);
      if (style.content && style.content !== 'none' && style.content !== 'normal') text += `${pseudo}{${flat(style)}}`;
    }
    out.push([place, number(text)]);
    if (el !== document.documentElement) [...el.children].forEach((child, i) => visit(child, `${place}>${child.tagName.toLowerCase()}:${i}`));
  };
  visit(document.documentElement, 'html');
  visit(document.body, 'body');
  return out;
}

// The computed style of the element at such a place, to say what differs.
function styleAt(place) {
  let el = place === 'html' ? document.documentElement : document.body;
  for (const part of place.split('>').slice(1)) el = el?.children[Number(part.split(':')[1])];
  if (!el) return null;
  const style = getComputedStyle(el), out = { element: `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${el.textContent.trim().slice(0, 30)}"` };
  for (let i = 0; i < style.length; i++) if (!style[i].startsWith('--')) out[style[i]] = style.getPropertyValue(style[i]);
  return out;
}

// What is hit in the middle of an element (near its top when it is tall): whether it is part of the element, its name, and
// the layers it lies in.
function hitTest(selector) {
  const target = document.querySelector(selector);
  if (!target) return { inside: false, hit: `there is no ${selector}` };
  const box = target.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + Math.min(box.height / 2, 40);
  const hit = document.elementFromPoint(x, y), layers = [];
  const name = el => el && `${el.tagName.toLowerCase()}${[...el.classList].slice(0, 4).map(c => `.${c}`).join('')}`;
  for (let el = hit; el && el !== document.documentElement; el = el.parentElement) if (getComputedStyle(el).zIndex !== 'auto') layers.push(`${name(el)}@${getComputedStyle(el).zIndex}`);
  return { inside: !!hit && target.contains(hit), hit: name(hit), at: [Math.round(x), Math.round(y)], layers };
}

// Whether the point belongs to the layer of an open dialog: the dialog or what it darkens.
function covered([selector, point]) {
  const target = document.querySelector(selector);
  return (target.closest('.fixed') ?? target).contains(document.elementFromPoint(...point));
}

// A point of the first element that the second one does not cover, or null.
function pointBeside([outer, inner]) {
  const a = document.querySelector(outer).getBoundingClientRect(), b = document.querySelector(inner).getBoundingClientRect();
  return [[a.left + 6, a.top + 6], [a.right - 6, a.top + 6], [a.left + 6, a.bottom - 6], [a.right - 6, a.bottom - 6]]
    .find(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && (x < b.left || x > b.right || y < b.top || y > b.bottom)) || null;
}

// ── the case ──
export default async function styles(t) {
  const build = buildFrontend(t);
  const sources = files(SRC, /\.css$/).map(file => [inSrc(file), read(file).replace(/\/\*[\s\S]*?\*\//g, '')]);
  const shared = [...read(path.join(SRC, 'main.jsx')).matchAll(/^import "\.\/(.+\.css)";/gm)].map(match => match[1]);
  const { origin } = await startPreview(t, { port: PORT, dist: build.dir, env: { DCIM_FIXTURE_ONE_PLACE: '1', DCIM_TEST_SERVER_USE: '1' } });
  const lab = await launchIsolated(t, {
    origin, allowWrites: [/^POST \/api\/ssh\/use\/opt13\/check$/], viewport: { width: 1440, height: HEIGHTS[1440] },
    expectConsole: [/^Failed to load resource: the server responded with a status of 401\b/],     // the session ends once, on purpose
    contextOptions: { reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'Asia/Jerusalem' },
  });
  await lab.context.clock.setFixedTime(new Date(Math.floor(Date.now() / 60_000) * 60_000));
  const login = await lab.context.request.post(`${origin}/api/auth/login`, { data: { username: 'admin', password: PREVIEW_PASSWORD } });
  assert.equal(login.status(), 200, 'the fixture admin signs in');
  await turnOnSshUse(lab.context.request, origin, login);

  // Every read is asked once; SSH is on here for the terminal, whose session is answered in the page. There is no key of Lab
  // Manager's own, so the settings do not ask for it.
  const answers = new Map();
  let ended = false;
  const fetched = async (route, name) => {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await route.fetch();
        if (name !== '/api/ssh/status') return { response };
        const status = await response.json(), opt11 = { key: 'opt11', name: 'OPT11', host: 'opt11.fixture.test', user: 'root', allowed: true };
        return { json: { ...status, enabled: true, installed: true, available: true, transport_allowed: true, key_source: 'vm', key_exists: false,
          servers: [...(status.servers ?? []).filter(server => server?.key !== 'opt11'), opt11] } };
      } catch (error) {
        if (attempt === 3 || !/ECONNRESET|socket hang up/i.test(String(error?.message))) throw error;
      }
    }
  };
  const newPage = async width => {
    const page = await lab.newPage();
    page.setDefaultTimeout(15_000);
    await page.setViewportSize({ width, height: HEIGHTS[width] });
    await page.route(url => url.origin === origin && url.pathname.startsWith('/api/'), async route => {
      const { pathname, search } = new URL(route.request().url());
      if (/\/ports\/1\/mark-(in-use|free)$/.test(pathname)) return route.fulfill({ json: { ok: true, lease: 'f'.repeat(32), sessions: 1 } });
      if (route.request().method() !== 'GET') return route.fallback();
      if (ended && pathname !== '/api/auth/status') return route.fulfill({ status: 401, json: { detail: 'Session ended' } });
      if (!answers.has(pathname + search)) answers.set(pathname + search, fetched(route, pathname));
      return route.fulfill(await answers.get(pathname + search)).catch(() => {});     // the page may be gone meanwhile
    });
    await page.routeWebSocket(/\/api\/ssh\/opt11\/terminal$/, ws => ws.onMessage(() => {
      ws.send(JSON.stringify({ type: 'status', state: 'connected' }));
      ws.send(JSON.stringify({ type: 'output', data: 'root@opt11:~# ' }));
    }));
    return page;
  };

  // ── order ──
  await t.check('one stylesheet, linked by index.html, for every page', async () => {
    const built = build.files.filter(file => file.path.endsWith('.css'));
    t.measure('stylesheet', built.map(file => `${file.path} ${file.bytes} B, gzip -9 ${file.gzip9} B`));
    assert.deepEqual(built.map(file => file.path), build.styles);
    assert.equal(build.styles.length, 1);
  });

  await t.check('the sheets main.jsx names come first and in its order, then those of the pages; every sheet once and in one piece', async () => {
    assert.equal(shared.at(-1), LAST_SHARED, 'main.jsx ends with the sheet that has Tailwind in it');
    const page = await newPage(1440);
    const places = await page.evaluate(placesOf, [read(path.join(build.dir, build.styles[0])), sources]);
    await page.close();
    const order = Object.entries(places).sort(([, a], [, b]) => a[0] - b[0]);
    t.measure('order of the sheets', order.map(([file, [first, last, found]]) => `${file}: rules ${first} to ${last} (${found} known)`));
    assert.deepEqual(order.filter(([, [, , found]]) => !found).map(([file]) => file), [], 'sheets that are not in the build');
    order.reduce((before, [file, [first, last]]) => { assert.ok(first > before, `the rules of ${file} are mixed with those of another sheet`); return last; }, -1);
    assert.deepEqual(order.slice(0, shared.length).map(([file]) => file), shared);
  });

  // ── pages ──
  // A step inside the open page, the way Back and Forward take one.
  const stepTo = (page, search) => page.evaluate(to => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, `/${search}`);
  const ready = async (page, name) => (PAGES[name] ? shown(page, name) : page.locator(VIEWS[name].ready).first().waitFor());
  // No focus, no pointer over anything, nothing arriving: the same size and the same text twice.
  const settled = async page => {
    await page.mouse.move(0, page.viewportSize().height - 1);
    for (let last = null, attempt = 0; attempt < 30; attempt++) {
      const now = await page.evaluate(() => { document.activeElement?.blur?.(); return `${document.documentElement.scrollHeight} ${document.querySelectorAll('*').length} ${document.body.innerText}`; });
      if (now === last) return;
      last = now;
      await sleep(300);
    }
    throw new Error('the page does not come to rest');
  };
  const added = page => page.evaluate(() => [...document.querySelectorAll('style, link[rel="stylesheet"]')].map(el => el.getAttribute('href') ?? `<style> in ${el.parentElement.className || el.parentElement.tagName}`));
  const compare = async (a, b) => {
    const [one, two] = await Promise.all([a.evaluate(collectStyles), b.evaluate(collectStyles)]);
    const left = new Map(one), right = new Map(two);
    const places = [...new Set([...left.keys(), ...right.keys()])].filter(place => left.get(place) !== right.get(place));
    const said = [];
    for (const place of places.slice(0, 4)) {
      const [x, y] = await Promise.all([a.evaluate(styleAt, place), b.evaluate(styleAt, place)]);
      said.push(x && y ? `${x.element}: ${Object.keys(x).filter(name => name !== 'element' && x[name] !== y[name]).slice(0, 5).map(name => `${name} ${x[name]} / ${y[name]}`).join('; ')}` : `${(x ?? y).element} is only in one of them`);
    }
    return { elements: one.length, differing: places.length, said };
  };

  const walker = await newPage(1440), seconds = {}, compared = {};
  await t.check('one tab opens every page through the bar, every band and window and the terminal; styles are added only while the terminal is open', async () => {
    await walker.goto(`${origin}/${PAGES.lab.search}`);
    await shown(walker, 'lab');
    for (const name of Object.keys(PAGES)) {
      await goTo(walker, name);
      await ready(walker, name);
      assert.deepEqual(await added(walker), build.styles, name);
    }
    await stepTo(walker, TERMINAL);
    await walker.locator('.xterm-rows').filter({ hasText: 'root@opt11' }).waitFor();
    const now = await added(walker);
    assert.ok(now.length > 1 && now.every(one => one === build.styles[0] || /<style> in xterm/.test(one)), `with the terminal: ${now}`);
    await walker.getByRole('link', { name: 'Back to the server', exact: true }).click();
    const leave = walker.getByRole('alertdialog', { name: 'Leave the terminal of OPT11?' }).locator('[data-action="confirm"]');
    await leave.waitFor();
    await sleep(500);     // an answer within 0.4 s after the question came is not taken
    await leave.click();
    await ready(walker, 'server band');
    for (const name of Object.keys(VIEWS)) {
      await stepTo(walker, VIEWS[name].search);
      await ready(walker, name);
      assert.deepEqual(await added(walker), build.styles, name);
    }
  });
  for (const width of [1440, 390]) {
    const cold = await newPage(width), from = Date.now();
    await walker.setViewportSize({ width, height: HEIGHTS[width] });
    await stepTo(walker, PAGES.lab.search);     // no window over the bar
    for (const [name, { search }] of Object.entries({ ...PAGES, ...VIEWS })) {
      await t.check(`${name}, ${width} px: the same computed styles opened cold and after everything else`, async () => {
        await (PAGES[name] ? goTo(walker, name) : stepTo(walker, search));
        await cold.goto(walker.url());
        let result;
        for (let attempt = 0; attempt < 3; attempt++) {
          await Promise.all([walker, cold].map(async page => { await ready(page, name); await settled(page); }));
          result = await compare(walker, cold);
          if (!result.differing) break;
        }
        (compared[width] ??= {})[name] = result.elements;
        assert.deepEqual(result.said, [], `${result.differing} of ${result.elements} elements differ (reached inside the tab / opened cold)`);
      });
    }
    seconds[width] = Math.round((Date.now() - from) / 1000);
    await cold.close();
  }
  await t.check('the comparison sees one step on one colour of one button', async () => {
    const cold = await newPage(390);
    await stepTo(walker, PAGES.inventory.search);
    await cold.goto(walker.url());
    for (const page of [walker, cold]) { await shown(page, 'inventory'); await settled(page); }
    const style = await cold.addStyleTag({ content: '[data-action="add"] { border-top-color: #010203; }' });
    assert.equal((await compare(walker, cold)).differing, 1);
    await style.evaluate(el => el.remove());
    assert.equal((await compare(walker, cold)).differing, 0);
    await cold.close();
  });
  await walker.close();
  t.measure('elements compared', compared);
  t.measure('seconds per width', seconds);

  // ── layers ──
  const menu = '.k-pop[role="menu"]';
  const open = async (page, search, there) => { await page.goto(`${origin}/${search}`); await there.first().waitFor(); };
  const LAYERS = {
    'a menu of the bar': { async open(page, width) {
      await open(page, PAGES.lab.search, page.locator(PAGES.lab.ready));
      await (width === 390 ? page.getByRole('button', { name: 'Menu', exact: true }) : account(page)).click();
    }, top: menu },
    'the results of the search': { async open(page, width) {
      await open(page, PAGES.help.search, page.locator(PAGES.help.ready));
      if (width === 390) await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page.getByRole('combobox', { name: 'Search the lab', exact: true }).fill('OPT1');
      await page.getByRole('option').first().waitFor();
    }, top: '.sh-results' },
    'the bar and the headings over the lines that scroll under them': { async open(page) {
      await open(page, PAGES.inventory.search, page.locator(PAGES.inventory.ready));
      await page.evaluate(() => window.scrollTo(0, 700));
      await sleep(400);
    }, top: 'header.sh-bar', async more(page, width) {
      assert.ok(await page.evaluate(() => scrollY) > 300, 'the list is scrolled');
      if (width !== 390) assert.equal((await page.evaluate(hitTest, 'thead th:nth-child(2)')).inside, true, 'a heading over the lines');
    } },
    'the menu of a line': { async open(page) {
      await open(page, PAGES.inventory.search, page.locator(PAGES.inventory.ready));
      await page.getByRole('button', { name: 'Actions for OPT12', exact: true }).click();
    }, top: menu },
    'the details of the Lab page': { open: page => open(page, VIEWS['PDU band'].search, page.locator(VIEWS['PDU band'].ready)), top: '.dock[data-dock="pdu"]' },
    'a menu over a window': { async open(page) {
      await open(page, VIEWS['server window'].search, page.locator(VIEWS['server window'].ready));
      await page.locator('[data-window="server"]').getByRole('button', { name: 'More for OPT11', exact: true }).click();
    }, top: menu, async more(page) {
      await page.evaluate(() => document.documentElement.style.setProperty('--lm-z-popup', '0'));
      assert.equal((await page.evaluate(hitTest, menu)).inside, false, 'without its layer the window would cover it: the test sees that');
      await page.evaluate(() => document.documentElement.style.removeProperty('--lm-z-popup'));
    } },
    'a message over a window': { async open(page) {
      await open(page, VIEWS['server window'].search, page.locator(VIEWS['server window'].ready));
      await choose(page, page.locator('[data-window="server"]').getByRole('button', { name: 'More for OPT11', exact: true }), 'link');
    }, top: '.lab-toast' },
    'a question over the page': { async open(page) {
      await open(page, `${PAGES.lab.search}&srv=opt13`, page.locator('.dock[data-dock="server"] [data-action="power"]'));
      await page.locator('.dock[data-dock="server"] [data-action="power"]').click();
      await page.getByRole('menuitem', { name: 'Power off', exact: true }).click();
    }, top: '[role="alertdialog"]', corner: true },
    'a question over a window': { async open(page) {
      const outlet = page.locator('[data-window="pdu"] li[data-n="2"]');
      await open(page, `${PAGES.power.search}&open=dev:pdu3`, outlet);
      await choose(page, outlet.locator('.dv-state'), 'off');
    }, top: '[role="alertdialog"]', corner: true, over: '[data-window="pdu"]' },
    'a form over the page': { async open(page) {
      await open(page, PAGES.inventory.search, page.locator(PAGES.inventory.ready));
      await choose(page, page.locator('[data-action="add"]'), 'unit');
    }, top: '[role="dialog"]', corner: true },
    'a form over a window': { async open(page) {
      await open(page, VIEWS['rack window'].search, page.locator('[data-window="rack"] [data-action="edit-rack"]'));
      await page.locator('[data-window="rack"] [data-action="edit-rack"]').click();
    }, top: '[data-dialog]', corner: true, over: '[data-window="rack"]' },
    'the form of a new user': { async open(page) {
      await open(page, PAGES.users.search, page.locator(PAGES.users.ready));
      await page.getByRole('button', { name: 'Add user', exact: true }).click();
    }, top: '[role="dialog"]', corner: true },
    'the KVM console, under the bar and its menus': { async open(page) {
      await open(page, PAGES.consoles.search, page.locator('[data-row="kvm1:1"] [data-action="open-console"]'));
      await page.locator('[data-row="kvm1:1"] [data-action="open-console"]').click();
      await page.frameLocator('iframe[title="KVM console viewer"]').getByRole('heading', { name: 'Console preview' }).waitFor();
    }, top: '[data-console-pane]', async more(page, width) {
      assert.equal((await page.evaluate(hitTest, 'header.sh-bar')).inside, true, 'the bar stays usable');
      await (width === 390 ? page.getByRole('button', { name: 'Menu', exact: true }) : account(page)).click();
      assert.equal((await page.evaluate(hitTest, menu)).inside, true, 'and its menu opens over the console');
    } },
    'the lab display': { open: page => open(page, '?tab=display', page.locator('.lab-display[data-loaded="true"], .lab-display-narrow')), top: '.lab-display, .lab-display-narrow', corner: true },
    'the sign-in over a question and a window, when the session ends': { async open(page) {
      await LAYERS['a question over a window'].open(page);
      ended = true;
      await page.getByRole('dialog', { name: 'Sign in to Lab Manager again', exact: true }).waitFor();
    }, top: '[role="dialog"][aria-labelledby="sign-in-title"]', corner: true, over: '[data-window="pdu"]' },
  };
  for (const width of [390, 1440]) {
    for (const [name, { open: show, top, corner, over, more }] of Object.entries(LAYERS)) {
      await t.check(`on top at ${width} px: ${name}`, async () => {
        const page = await newPage(width);
        try {
          await show(page, width);
          await page.locator(top).first().waitFor();
          await sleep(200);
          const hit = await page.evaluate(hitTest, top);
          t.measure(`${name}, ${width} px`, hit.layers.join(' in ') || hit.hit);
          assert.equal(hit.inside, true, JSON.stringify(hit));
          if (corner) assert.equal(await page.evaluate(covered, [top, [3, 3]]), true, 'the corner of the bar is covered');
          const beside = over && await page.evaluate(pointBeside, [over, top]);
          if (beside) assert.equal(await page.evaluate(covered, [top, beside]), true, 'the window is covered');
          await more?.(page, width);
          await page.screenshot({ path: t.artifact(`${name}-${width}.png`) });
        } finally {
          ended = false;
          await page.close();
        }
      });
    }
  }

  await t.check('the table of layers in index.css has every layer in use, and its tokens have the value it says', async () => {
    const [table] = read(path.join(SRC, LAST_SHARED)).match(/\/\* Stacking scale[\s\S]*?\*\//);
    const rows = [...table.matchAll(/^ +(--lm-z-[a-z]+|\[z-\[?\d+\]?\]) +(\d+) /gm)].map(([, name, value]) => [name, Number(value)]);
    const css = sources.map(([, text]) => text).join('\n'), jsx = files(SRC, /\.jsx$/).map(read).join('\n');
    const tokens = [...css.matchAll(/(--lm-z-[a-z]+): *(\d+)/g)].map(([, name, value]) => [name, Number(value)]);
    // Below 20 it is the order inside one part of a page.
    const drawn = [...css.matchAll(/z-index: *(?:var\((--lm-z-[a-z]+)(?:, *(\d+))?\)|(\d+))/g)].flatMap(([, token, fallback, value]) => (token ? tokens.filter(([name]) => name === token).map(([, n]) => n).concat(fallback ? Number(fallback) : []) : [Number(value)]))
      .concat([...jsx.matchAll(/\bz-(?:\[(\d+)\]|(\d+))(?=[\s"'`])/g)].map(([, a, b]) => Number(a ?? b))).filter(value => value >= 20);
    const listed = new Map(rows), layers = [...new Set(drawn)].sort((a, b) => a - b);
    // A row may name a second value of its layer: "the bar at the top; 58 while a console is open".
    const besides = [...table.matchAll(/\b(\d+) while /g)].map(([, value]) => Number(value));
    t.measure('layers in use', layers);
    assert.ok(rows.length >= 10 && layers.length >= 10, `${rows.length} rows, ${layers.length} layers`);
    assert.deepEqual(tokens.filter(([name, value]) => listed.has(name) && listed.get(name) !== value && !besides.includes(value)), [], 'tokens with another value than in the table');
    assert.deepEqual(layers.filter(value => ![...listed.values(), ...besides].includes(value)), [], 'layers that are not in the table');
    assert.deepEqual([...listed.values()].filter(value => value >= 20 && !layers.includes(value)), [], 'layers of the table that nothing uses');
  });
}
