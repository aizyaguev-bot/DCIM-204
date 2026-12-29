// Every page for assistive technology and by keyboard alone. The isolated preview only: no live accounts, no lab writes.
//   Pages     axe finds nothing serious or critical on any page, band or window, on a phone and on a wide screen: signed
//             out, with the lab's data, with an empty lab and with 100 monitors. What axe leaves open is measured here:
//             the contrast of every text (also one character, also on stripes), the words on a button against its name,
//             buttons of different lines that are called the same, and what does not fit the width of the screen.
//   Keyboard  what is done every day works with Tab, the arrows, Enter, Space and Escape: the map and its details, the
//             windows and their dialogs, the menus, Equipment, Power, the Ping monitor. The focus is always to be seen,
//             stays inside a dialog and comes back to the button that opened it.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { launchIsolated, pinned } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { PREVIEW_PASSWORD, portFree, startPreview } from '../lib/preview.mjs';
import { account, bar, PAGES, shown, VIEWS } from '../lib/site.mjs';

const { default: AxeBuilder } = pinned('@axe-core/playwright');
const PORT = 47816;
const HEIGHTS = { 390: 844, 1440: 1000 };
const widths = Object.keys(HEIGHTS).map(Number);

// What a page says while there is nothing in the lab.
const EMPTY = {
  lab: 'The lab is empty', inventory: 'No equipment yet.', power: 'There is no PDU in Lab Manager yet.', consoles: 'No KVM yet.',
  scan: 'No equipment yet. Scan a barcode to register the first unit.', monitoring: 'No server is monitored yet.',
};

// FINDING: this link stands in many lines of the SSH settings and does not say whose address was not found
// (ssh/ServersPart.jsx, AllowedWord); the other controls of the same lines do ("Allow SSH to OPT11").
const TWICE = ['Address not found'];

async function get(context, origin, endpoint) {
  const response = await context.request.get(`${origin}/api/${endpoint}`);
  assert.equal(response.status(), 200, endpoint);
  return response.json();
}

// Signs in without the form and returns the answers of the two made-up labs: { empty, hundred }.
async function signIn(context, origin) {
  const login = await context.request.post(`${origin}/api/auth/login`, {
    data: { username: 'admin', password: PREVIEW_PASSWORD, remember: false },
  });
  assert.equal(login.status(), 200);
  const overview = await get(context, origin, 'monitoring');
  const [incident] = await get(context, origin, 'monitoring/incidents');
  const sample = overview.targets.find(target => target.id === incident.target_id);
  assert.ok(sample);
  const locations = await get(context, origin, 'devices/locations');
  const targets = Array.from({ length: 100 }, (_, i) => {
    const name = `Fixture-${i + 1}`;
    return { ...sample, id: name, name, inventory_name: name, host: name, server_key: null,
      rack: '', rtt_ms: null, pdu: [], kvm: [] };
  });
  return {
    empty: {
      'devices/': [], 'rack-items': {}, inventory: { items: [] }, chillers: { units: [] }, 'twin-data': {},
      'devices/locations': { ...locations, servers: [], racks: [], empty_ports: { pdu: [], kvm: [] } },
      monitoring: { ...overview, service: 'scheduled', targets: [] }, 'monitoring/incidents': [],
    },
    hundred: {
      monitoring: { ...overview, service: 'scheduled', targets },
      'monitoring/incidents': [{ ...incident, target_id: targets[0].id, name: targets[0].name, host: targets[0].host }],
    },
  };
}

async function openAt(page, origin, search, width, routes = {}) {
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width, height: HEIGHTS[width] });
  for (const [endpoint, json] of Object.entries(routes)) {
    await page.route(`${origin}/api/${endpoint}`, route => route.request().method() === 'GET'
      ? route.fulfill({ json }) : route.fallback());
  }
  await page.goto(`${origin}/${search}`);
  await page.waitForLoadState('networkidle');
}

async function openPage(page, origin, name, width, state, routes) {
  if (state === 'signed-out') {
    await openAt(page, origin, '', width);
    await page.locator('input[name="remember"]').waitFor();
    if (name === 'create account') {
      await page.getByRole('tab', { name: 'Create account', exact: true }).click();
      await page.getByText(/^New accounts start as Viewer/).waitFor();
    }
    return;
  }
  const { search, ready } = VIEWS[name] || PAGES[name];
  await openAt(page, origin, search, width, routes);
  if (state === 'empty') await page.getByRole('main').getByText(EMPTY[name]).first().waitFor();
  else if (VIEWS[name]) await page.locator(ready).first().waitFor();
  else await shown(page, name);
  if (state === 'hundred') assert.equal(await page.locator('.pm-list [data-row^="Fixture-"]').count(), 100);
}

// Runs in the page, over everything that is on the screen:
//   faint     texts with less contrast than 4.5:1 (3:1 when they are large), over every colour of a striped background
//   unsaid    controls with a word on them that is not in their spoken name
//   twice     controls in different lines of a list that have the same name
//   sideways  what is wider than the screen, and what scrolls sideways but cannot be reached with the keyboard
function measure() {
  const seen = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible' && !el.closest('.k-sr');
  const channels = css => { const [r, g, b, a = 1] = css.match(/[\d.]+/g).map(Number); return [r, g, b, a]; };
  const over = (under, [r, g, b, a]) => [r, g, b].map((c, i) => a * c + (1 - a) * under[i]);
  const light = rgb => rgb.reduce((sum, c, i) => sum + [0.2126, 0.7152, 0.0722][i] * (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4), 0);
  const texts = root => { const list = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim() && seen(n.parentElement)) list.push(n); return list; };
  const what = el => `${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className).trim().replace(/\s+/g, '.')}`;

  const faint = [];
  let counted = 0, least = 21;
  for (const node of texts(document.body)) {
    const el = node.parentElement, chain = [];
    if (el.closest('option, :disabled, [aria-disabled="true"]')) continue;
    for (let at = el; at; at = at.parentElement) chain.unshift(getComputedStyle(at));
    let grounds = [[255, 255, 255]], opacity = 1;
    for (const style of chain) {
      if (!/^(rgba?\(|none)/.test(style.backgroundColor)) throw Error(`cannot measure ${style.backgroundColor}`);
      opacity *= Number(style.opacity);
      grounds = grounds.map(ground => over(ground, channels(style.backgroundColor)));
      const stripes = style.backgroundImage === 'none' ? [] : style.backgroundImage.match(/rgba?\([^)]+\)/g) || [];
      if (stripes.length) grounds = grounds.flatMap(ground => stripes.map(stripe => over(ground, channels(stripe))));
    }
    if (!opacity) continue;                         // a button that shows when its line is pointed at or has the focus
    const style = getComputedStyle(el), size = parseFloat(style.fontSize), [r, g, b, a] = channels(style.color);
    const enough = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const ratio = Math.min(...grounds.map(ground => { const [x, y] = [light(over(ground, [r, g, b, a * opacity])), light(ground)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }));
    counted++;
    least = Math.min(least, ratio);
    if (ratio < enough) faint.push(`${ratio.toFixed(2)}:1 "${node.data.trim().slice(0, 40)}" ${what(el)}`);
  }

  const words = text => ` ${text.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const controls = [...document.querySelectorAll('button, a[href], [role="menuitem"], [role="tab"], [role="option"], summary')].filter(el => seen(el) && !el.closest('[inert]'));
  const nameOf = el => el.getAttribute('aria-label') || el.innerText.replace(/\s+/g, ' ').trim();
  const unsaid = controls.filter(el => el.hasAttribute('aria-label')).flatMap(el => {
    const shown = new Set(texts(el).map(n => n.parentElement).filter(at => !at.closest('[aria-hidden="true"]')));
    // "OPT" and "11" with only a <wbr> between them are one text.
    const pieces = [...shown].flatMap(at => [...at.childNodes].reduce((list, n) => (n.nodeType === 3 ? [...list.slice(0, -1), list.at(-1) + n.data] : n.nodeName === 'WBR' ? list : [...list, '']), ['']));
    const name = words(nameOf(el)), missing = pieces.map(text => text.trim()).filter(text => words(text).trim() && !name.includes(words(text)));
    return missing.length ? [{ name: nameOf(el), missing }] : [];
  });

  const lines = new Map();
  for (const el of controls) {
    const line = el.closest('tr, li');
    if (!line || !nameOf(el)) continue;
    const title = texts(line.querySelector('th, [data-focus]') || line)[0]?.data.trim();
    if (!lines.has(nameOf(el))) lines.set(nameOf(el), new Set());
    lines.get(nameOf(el)).add(title);
  }
  const twice = [...lines].filter(([, titles]) => titles.size > 1).map(([name, titles]) => ({ name, lines: [...titles].slice(0, 4) }));

  const wide = document.documentElement.scrollWidth - innerWidth;
  const stuck = [...document.querySelectorAll('body *')].filter(el => seen(el) && /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1
    && el.tabIndex < 0 && !el.querySelector('a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex="0"]')).map(what);
  return { faint, counted, least: +least.toFixed(2), unsaid, twice, sideways: [...(wide > 0 ? [`the page, by ${wide}px`] : []), ...stuck],
    unnamedImages: document.querySelectorAll('img:not([alt])').length, headings: document.querySelectorAll('h1').length };
}

async function scan(t, page, key) {
  const { violations, testEngine } = await new AxeBuilder({ page }).options({ resultTypes: ['violations'] }).analyze();
  const own = await page.evaluate(measure);
  const summary = violations.map(({ id, impact, nodes }) => ({ id, impact, count: nodes.length }));
  t.measure(key, { axe: summary, texts: own.counted, leastContrast: own.least });
  const findings = violations.filter(rule => ['serious', 'critical'].includes(rule.impact)).flatMap(({ id, impact, nodes }) =>
    nodes.map(({ target, failureSummary, html }) => ({ id, impact, target, failureSummary, html })));
  writeFileSync(t.artifact(`${key}.json`), JSON.stringify({ testEngine, summary, findings, own }, null, 2));
  await page.screenshot({ path: t.artifact(`${key}.png`), animations: 'disabled' });
  // axe joins the words of a button without the spaces between them ("PDU 01460 W"), so its rule for them is left to `unsaid`.
  assert.deepEqual(findings.filter(f => f.id !== 'label-content-name-mismatch').map(f => `${f.impact} ${f.id} ${f.target}`), []);
  assert.ok(own.counted > 2, 'texts on the screen');
  assert.deepEqual(own.faint, [], 'texts with too little contrast');
  assert.deepEqual(own.unsaid, [], 'words that are not in the name of their button');
  assert.deepEqual(own.twice.filter(({ name }) => !TWICE.includes(name)), [], 'one name for the buttons of different lines');
  assert.deepEqual(own.sideways, [], 'wider than the screen');
  assert.equal(own.unnamedImages, 0, 'images without a text');
  assert.equal(own.headings, 1, 'one heading of the page');
}

async function image(page, name) {
  const img = page.getByRole('img', { name, exact: true });
  await img.waitFor();
  await img.evaluate(el => el.decode());
  assert.equal(await img.getAttribute('alt'), name);
  assert.equal(await page.locator('img:not([alt])').count(), 0);
}

async function images(t, page, origin) {
  page.setDefaultTimeout(10_000);
  await openAt(page, origin, PAGES.lab.search, 1440);
  await image(page, 'NVIDIA');
  await page.goto(`${origin}/?tab=display`);
  await image(page, 'NVIDIA');
  // No job creation or console. A saved, completed job and its screen are both in-memory GET responses.
  const job = { id: 'a'.repeat(32), state: 'completed', computer_name: 'Fixture-100', driver: 'simulated',
    version: 1, screenshot_seq: 1, can: {}, events: [] };
  const jobs = `${origin}/api/pxe/jobs`;
  const reply = response => route => route.request().method() === 'GET' ? route.fulfill(response) : route.fallback();
  await page.route(jobs, reply({ json: [job] }));
  await page.route(`${jobs}/${job.id}`, reply({ json: job }));
  await page.route(`${jobs}/${job.id}/screenshot?seq=1`, reply({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90"/></svg>' }));
  await page.goto(`${origin}/${PAGES.pxe.search}`);
  await page.getByRole('main').getByRole('button', { name: /Fixture-100/ }).click();
  await image(page, 'Screen of Fixture-100');
  t.measure('meaningful images', { bar: 'NVIDIA', display: 'NVIDIA', simulatedScreen: 'Screen of Fixture-100' });
}

// ── by keyboard ──
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const inside = (page, selector) => page.locator(selector).first();

// The ring may stand on the control itself or on the line or tile it fills.
async function visibleFocus(control) {
  await control.and(control.page().locator(':focus')).waitFor({ timeout: 3000 }).catch(() => {});
  const now = await control.page().evaluate(() => { const el = document.activeElement; return `${el.tagName}.${el.className} "${(el.getAttribute('aria-label') || el.innerText || '').slice(0, 60)}"`; });
  assert.equal(await control.evaluate(el => el === document.activeElement), true, `expected the focus on ${control}, it is on ${now}`);
  assert.ok(await control.evaluate(el => {
    const ring = node => { const s = getComputedStyle(node); return (parseFloat(s.outlineWidth) > 0 && s.outlineStyle !== 'none' && !/^rgba\(.*, 0\)$/.test(s.outlineColor)) || s.boxShadow !== 'none'; };
    const around = [el, el.parentElement, el.closest('td, th'), el.closest('tr')].filter(Boolean);
    return el.getClientRects().length > 0 && (around.some(ring) || (el.matches('[role="menuitem"]') && getComputedStyle(el).backgroundColor !== getComputedStyle(el.parentElement).backgroundColor));
  }), `the focus is not to be seen on ${now}`);
}

// Start immediately before the control, then require actual keyboard entry (not just programmatic focus).
async function tabTo(page, control) {
  await control.focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await control.evaluate(el => el === document.activeElement), false);
  await page.keyboard.press('Tab');
  await visibleFocus(control);
}

// Opens the menu of a button: the focus goes to `first`, the arrows walk, Escape closes it and returns the focus.
async function menuAndBack(page, toggle, first, key) {
  await tabTo(page, toggle);
  await page.keyboard.press(key);
  const items = page.locator('.k-pop [role="menuitem"]');
  await visibleFocus(items.filter({ hasText: first }).first());
  await page.keyboard.press('End');
  await visibleFocus(items.last());
  await page.keyboard.press('ArrowDown');
  await visibleFocus(items.first());
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
  await visibleFocus(toggle);
}

async function windowAndBack(page, opener, key, kind, visit) {
  await tabTo(page, opener);
  await page.keyboard.press(key);
  const panel = page.locator(`[data-window="${kind}"]`);
  await panel.locator('h2.lab-window-name').waitFor();
  assert.equal(await panel.getAttribute('aria-modal'), 'true');
  if (visit) await visit(panel);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await visibleFocus(opener);
}

async function labMap(t, page, origin) {
  const sent = [];
  page.on('request', request => { if (request.url().endsWith('/api/devices/move-server')) sent.push(JSON.parse(request.postData())); });
  await openAt(page, origin, PAGES.lab.search, 1440);
  await shown(page, 'lab');
  const floor = key => inside(page, `[data-floor="${key}"][data-focus], [data-floor="${key}"] [data-focus]`);
  const band = kind => page.locator(`.dock[data-dock="${kind}"]`);
  const named = (kind, name) => band(kind).getByRole('heading', { name, level: 2 }).waitFor();

  // One Tab stop for the whole map; from there the arrows walk and select.
  assert.equal(await page.locator('[data-map] [data-focus][tabindex="0"]').count(), 1);
  await tabTo(page, floor('Rack-01.1'));
  await page.keyboard.press('ArrowDown');
  await named('server', 'OPT12');
  await visibleFocus(floor('Rack-01.2'));
  await page.keyboard.press('ArrowUp');
  await named('server', 'OPT11');
  await visibleFocus(floor('Rack-01.1'));

  // SSH is off on this site: the button can be reached, says why and opens nothing.
  const ssh = band('server').getByRole('button', { name: /^SSH to OPT11 unavailable: / });
  await tabTo(page, ssh);
  assert.equal(await ssh.getAttribute('aria-disabled'), 'true');
  for (const key of ['Space', 'Enter']) await page.keyboard.press(key);
  const why = (await ssh.getAttribute('aria-label')).split(' unavailable: ')[1];
  await page.locator('.lab-toast').filter({ hasText: why }).first().waitFor();
  assert.equal(await page.locator('[data-window]').count(), 0);
  assert.equal(page.context().pages().length, 1);
  await visibleFocus(ssh);

  // Moving without dragging: Move, then the arrows on the map, or a list.
  const move = band('server').locator('[data-action="move"]');
  await tabTo(page, move);
  await page.keyboard.press('Enter');
  await named('ask', 'Move OPT11');
  await visibleFocus(floor('Rack-01.1'));
  await page.keyboard.press('ArrowRight');
  await visibleFocus(floor('Rack-02.1'));
  await named('ask', 'Move OPT11');
  await page.keyboard.press('Escape');
  await named('server', 'OPT11');
  const dialog = page.locator('[data-dialog="server-move"]');
  await tabTo(page, move);
  await page.keyboard.press('Space');
  await tabTo(page, band('ask').locator('[data-action="move-list"]'));
  await page.keyboard.press('Enter');
  await page.locator('[data-dialog="server-move"][data-mode="move"]').waitFor();
  assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await named('server', 'OPT11');
  const more = button(band('server'), 'More for OPT11');
  await tabTo(page, more);
  await page.keyboard.press('Enter');
  const swap = page.locator('.k-pop [data-item="swap-list"]');
  while (!(await swap.evaluate(el => el === document.activeElement))) await page.keyboard.press('ArrowDown');
  await visibleFocus(swap);
  await page.keyboard.press('Enter');
  await page.locator('[data-dialog="server-move"][data-mode="swap"]').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await visibleFocus(more);
  assert.ok(sent.every(body => body.dry_run === true), 'only previews were asked for');

  // The unit under a server, and the second server of a shared floor.
  await floor('Rack-01.2').focus();
  await page.keyboard.press('Enter');
  await named('server', 'OPT12');
  for (const key of ['Enter', 'Space']) await windowAndBack(page, band('server').locator('[data-action="open-unit"]'), key, 'unit');
  await floor('Rack-06.1').focus();
  await page.keyboard.press('Enter');
  await named('server', 'OPT61');
  const [shared] = await band('server').locator('p').filter({ hasText: /^Shares the floor with / }).getByRole('button').all();
  const other = await shared.innerText();
  await tabTo(page, shared);
  await page.keyboard.press('Space');
  await named('server', other);
  await visibleFocus(floor('Rack-06.1'));
  await page.keyboard.press('Escape');
  await band('list').waitFor();
  await visibleFocus(floor('Rack-06.1'));

  // The PDUs and KVMs under the racks, and the storage beside them.
  for (const [id, kind, key, name] of [['kvm1', 'kvm', 'Space', 'KVM 01'], ['pdu1', 'pdu', 'Enter', 'PDU 01']]) {
    await tabTo(page, page.locator(`[data-device="${id}"]`));
    await page.keyboard.press(key);
    await named(kind, name);
    await windowAndBack(page, band(kind).locator('[data-action="open-device"]'), key, kind, kind === 'pdu' && (async panel => {
      const state = panel.locator('li[data-n="1"] .dv-state');
      await tabTo(page, state);
      await page.keyboard.press('Enter');
      const items = page.locator('.k-pop [role="menuitem"]'), usable = items.and(page.locator(':not([aria-disabled="true"])'));
      await visibleFocus(usable.nth(0));      // outlet 1 is on, so "Power on" is passed over
      await page.keyboard.press('ArrowDown');
      await visibleFocus(usable.nth(1));
      t.measure('outlet menu', await items.allInnerTexts());
      await page.keyboard.press('Escape');
      await visibleFocus(state);
    }));
  }
  const storage = page.locator('.map-rack[aria-label="Storage shelf"] h2 button');
  await tabTo(page, storage);
  await page.keyboard.press('Enter');
  await named('rack', 'Storage shelf');
  assert.equal(new URL(page.url()).searchParams.get('open'), 'rack:Storage shelf');
  await visibleFocus(storage);
  t.measure('map by keyboard', 'one Tab stop, arrows select; SSH that is off says why; Move by arrows and from a list, Swap from the menu; unit window; shared floor; KVM and PDU with their windows and an outlet menu; storage. Only dry runs were sent.');
}

async function menus(t, page, origin) {
  await openAt(page, origin, PAGES.lab.search, 1440);
  await shown(page, 'lab');
  await menuAndBack(page, bar(page).getByRole('button', { name: 'Equipment', exact: true }), 'Servers', 'Enter');
  await menuAndBack(page, bar(page).getByRole('button', { name: 'Admin', exact: true }), 'Users', 'Space');
  await menuAndBack(page, account(page), 'Account settings', 'Enter');
  // "/" goes to the search from anywhere; Escape empties it, then leaves it.
  const search = page.getByRole('combobox', { name: 'Search the lab', exact: true });
  await page.keyboard.press('/');
  await visibleFocus(search);
  await page.keyboard.type('opt12');
  await page.locator('.dock[data-finding]').waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.dock[data-dock="server"]').getByRole('heading', { name: 'OPT12', level: 2 }).waitFor();
  assert.equal(await search.inputValue(), '');
  await page.setViewportSize({ width: 390, height: HEIGHTS[390] });
  await menuAndBack(page, button(page, 'Menu'), 'Lab', 'Enter');
  await tabTo(page, button(page, 'Search'));
  await page.keyboard.press('Enter');
  await visibleFocus(search);
  await page.keyboard.press('Escape');
  await button(page, 'Search').waitFor();
  t.measure('menus by keyboard', 'Equipment, Admin, account and, on a phone, the one menu: Enter or Space, End, arrows, Escape and back. "/" searches, Enter shows the first result.');
}

async function equipment(t, page, origin) {
  await openAt(page, origin, PAGES.inventory.search, 1440);
  await shown(page, 'inventory');
  const add = page.locator('[data-action="add"]');
  await menuAndBack(page, add, 'Server', 'Enter');
  const row = page.locator('tr[data-uid="server:opt11"]');
  const opener = row.locator('a[data-focus]');
  await menuAndBack(page, button(row, 'Actions for OPT11'), 'Open', 'Space');
  await windowAndBack(page, opener, 'Enter', 'server');
  await page.getByRole('navigation', { name: 'Lists', exact: true }).getByRole('link', { name: /^Servers/ }).or(page.getByRole('navigation', { name: 'Lists', exact: true }).getByRole('button', { name: /^Servers/ })).first().click();
  await page.locator('table[data-list="servers"]').waitFor();
  await windowAndBack(page, opener, 'Enter', 'server');
  const owner = row.locator('[data-action="owner"]');
  await tabTo(page, owner);
  await page.keyboard.press('Enter');
  await page.locator('.k-pop [role="menuitem"]:focus').waitFor();
  await page.keyboard.press('Escape');
  await visibleFocus(owner);
  const ssh = row.getByRole('button', { name: /^SSH to OPT11 unavailable: / });
  await tabTo(page, ssh);
  assert.equal(await ssh.getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-window]').count(), 0);
  assert.equal(await page.locator('tr[tabindex], td[tabindex]').count(), 0, 'a line is no Tab stop beside its name');
  t.measure('equipment by keyboard', 'Add and a line’s menu: Escape back to their button; the name opens the window in both lists; owner menu; SSH that is off opens nothing');
}

async function power(t, page, origin) {
  await openAt(page, origin, PAGES.power.search, 1440);
  await shown(page, 'power');
  const outlet = n => page.locator(`[data-o="pdu1:${n}"]`);
  assert.equal(await page.locator('[data-pdu="pdu1"] [data-o][tabindex="0"]').count(), 1, 'one Tab stop for the outlets of a PDU');
  await tabTo(page, outlet(1));
  await page.keyboard.press('ArrowRight');
  await visibleFocus(outlet(2));
  await page.keyboard.press('Enter');
  const band = page.locator('.pw-dock[data-dock="outlet"]');
  await band.getByRole('heading', { level: 2 }).first().waitFor();
  const off = band.locator('[data-power="off"]');
  assert.match(await off.getAttribute('aria-label'), /^Power off, PDU 01 outlet 2/);
  await tabTo(page, off);
  await page.keyboard.press('Escape');
  await band.waitFor({ state: 'detached' });
  await visibleFocus(outlet(2));
  t.measure('outlets by keyboard', 'one Tab stop per PDU, arrows, Enter selects, Escape goes back to the outlet. Nothing was switched.');
}

// 100 monitors: the last line opens its details, hands the focus over to them and gets it back.
async function monitors(t, page, origin, { hundred }, width, engine) {
  await openAt(page, origin, PAGES.monitoring.search, width, { ...hundred, 'monitoring/targets/Fixture-100/history': [] });
  const line = n => page.locator(`[data-row="Fixture-${n}"] [data-focus]`);
  await line(100).waitFor();
  assert.equal(await page.locator('.pm-list [data-row^="Fixture-"]').count(), 100);
  const details = page.getByRole('region', { name: 'Details of Fixture-100', exact: true });
  if (width === 390) await tabTo(page, line(100));
  else { await line(99).focus(); await page.keyboard.press('ArrowDown'); await visibleFocus(line(100)); }
  await page.keyboard.press('Enter');
  await details.waitFor();
  await visibleFocus(line(100));
  if (width === 390) assert.equal(await line(100).getAttribute('aria-expanded'), 'true');
  else {
    await page.keyboard.press('Enter');
    await visibleFocus(details.locator('[data-panel-heading]'));
  }
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
  await visibleFocus(line(100));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is not wider than the screen');
  t.measure(`monitor 100 by keyboard, ${engine} ${width}`, 'Enter opens the details, Escape closes them and the line has the focus again');
}

// The focus starts in the dialog, Tab goes round in it, Escape or Close ends it and the opener has the focus again.
async function dialogFocus(t, page, { open, opener, name, first, stops, label }) {
  const dialog = page.getByRole('dialog', { name, exact: true });
  for (const key of ['Enter', 'Space']) {
    await open(key);
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute('aria-modal'), 'true');
    const start = dialog.getByLabel(first, { exact: true });
    await visibleFocus(start);
    const round = [];
    for (;;) {
      const at = dialog.locator(':focus');
      await visibleFocus(at);
      round.push(await at.evaluate(el => el.getAttribute('aria-label') || el.dataset.field || el.innerText.trim() || el.tagName));
      await page.keyboard.press('Tab');
      if (await start.evaluate(el => el === document.activeElement)) break;
      assert.ok(round.length < 80, `Tab does not come round in ${name}`);
    }
    assert.ok(round.length >= stops, `${name}: ${round}`);
    await page.keyboard.press('Shift+Tab');
    await visibleFocus(dialog.locator(':focus'));
    assert.equal(await dialog.locator(':focus').evaluate(el => el.getAttribute('aria-label') || el.dataset.field || el.innerText.trim() || el.tagName), round.at(-1), 'Shift+Tab goes round the other way');
    if (key === 'Enter') await page.screenshot({ path: t.artifact(`dialog-${label}.png`) });
    if (key === 'Enter') await page.keyboard.press('Escape');
    else { await tabTo(page, button(dialog, 'Close')); await page.keyboard.press('Space'); }
    await dialog.waitFor({ state: 'detached' });
    await visibleFocus(opener);
    t.measure(`${label} ${key}`, { round, closedBy: key === 'Enter' ? 'Escape' : 'Space on Close', focusReturned: true });
  }
}

async function dialogs(t, page, origin, width) {
  await openAt(page, origin, '?tab=inventory&open=rack:Rack-01', width);
  const edit = page.locator('[data-window="rack"] [data-action="edit-rack"]');
  await edit.waitFor();
  await dialogFocus(t, page, { opener: edit, open: async key => { await tabTo(page, edit); await page.keyboard.press(key); }, name: 'Edit Rack-01', first: 'Name', stops: 3, label: `edit-rack-${width}` });
  await openAt(page, origin, PAGES.inventory.search, width);
  await shown(page, 'inventory');
  const add = page.locator('[data-action="add"]');
  for (const [item, name, stops] of [['unit', 'Add a unit', 8], ['pdu', 'Add a PDU', 5]]) {
    await dialogFocus(t, page, { opener: add, name, first: 'Name', stops, label: `add-${item}-${width}`, open: async key => {
      await tabTo(page, add);
      await page.keyboard.press(key);
      const entry = page.locator(`.k-pop [data-item="${item}"]`);
      await entry.waitFor();
      while (!(await entry.evaluate(el => el === document.activeElement))) await page.keyboard.press('ArrowDown');
      await page.keyboard.press(key);
    } });
  }
}

export default async function accessibility(t) {
  const { origin, stop } = await startPreview(t, { port: PORT, dist: buildFrontend(t).dir,
    env: { DCIM_FIXTURE_ONE_PLACE: '1', ACCOUNTS_REGISTRATION_ENABLED: 'true', TEMP: t.tmp, TMP: t.tmp } });
  // The move dialog asks for a preview of the move; labMap checks that every such request is a dry run.
  const lab = await launchIsolated(t, { origin, allowWrites: [/^POST \/api\/devices\/move-server$/] });
  t.measure('Edge', lab.browser.version());
  let fixtures = {};
  for (const [state, names] of [['signed-out', ['sign in', 'create account']], ['populated', [...Object.keys(PAGES), ...Object.keys(VIEWS)]],
    ['empty', Object.keys(EMPTY)], ['hundred', ['monitoring']]]) {
    if (state === 'populated') fixtures = await signIn(lab.context, origin);
    for (const name of names) for (const width of widths) {
      await t.check(`${name}, ${state}, ${width}px`, async () => {
        const page = await lab.newPage();
        try {
          await openPage(page, origin, name, width, state, fixtures[state]);
          await scan(t, page, `${name}-${state}-${width}`.replaceAll(' ', '-'));
        } finally { await page.close(); }
      });
    }
  }

  const byKeyboard = (title, run) => t.check(title, async () => {
    const page = await lab.newPage();
    page.setDefaultTimeout(10_000);
    try { await run(page); } finally { await page.close(); }
  });
  await byKeyboard('The map and its details by keyboard; moving without dragging', page => labMap(t, page, origin));
  await byKeyboard('The menus of the bar and the search by keyboard, also on a phone', page => menus(t, page, origin));
  await byKeyboard('Equipment by keyboard: Add, a line’s menu, its window, owner and SSH', page => equipment(t, page, origin));
  await byKeyboard('The outlets of the Power page by keyboard', page => power(t, page, origin));
  for (const width of widths) await byKeyboard(`The last of 100 monitors by keyboard at ${width}px`, page => monitors(t, page, origin, fixtures, width, 'Edge'));
  for (const width of widths) await byKeyboard(`The focus stays in a dialog and comes back at ${width}px`, page => dialogs(t, page, origin, width));
  await byKeyboard('The logo and the screen of an install say what they show', page => images(t, page, origin));
  await lab.browser.close();

  await t.check('Firefox: the Ping monitor by keyboard on a phone', async () => {
    const firefox = await launchIsolated(t, { engine: 'firefox', origin, allowWrites: [] });
    try {
      const made = await signIn(firefox.context, origin);
      const page = await firefox.newPage();
      page.setDefaultTimeout(10_000);
      await monitors(t, page, origin, made, 390, 'Firefox');
    } finally { await firefox.browser.close(); }
  });
  await stop();
  assert.ok(await portFree(PORT), 'guarded preview stopped');
}
