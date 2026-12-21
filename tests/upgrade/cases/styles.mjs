// Step 2.3 (F7a): consolidating CSS overrides and adopting tokens must not change what anyone sees.
// The BEFORE frontend (the step's base) and the AFTER frontend (the checked-out tree) are exported into temporary folders
// and built the same way (vite build, no git hash), then served by two guarded previews: AFTER on 47818, BEFORE on
// 47820 (DCIM_FIXTURE_ONE_PLACE=1). One Microsoft Edge context (fixed fake clock, reduced motion, animations disabled in
// screenshots) opens both; within a pair each API read is fetched once from the AFTER preview and given to both pages,
// so both draw the same data.
// Every state is captured at every width in both builds and compared pixel by pixel (no differing pixel is allowed unless
// EXPLAINED says why), element by element (every computed style, custom properties aside) and by what is on top at the
// overlap of the overlay set (elementFromPoint). The only writes are the sign-in; the BEFORE page sends none.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchIsolated } from '../lib/browser.mjs';
import { describeBuild } from '../lib/build.mjs';
import { MissingFixture, sleep } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';

const AFTER_PORT = 47818;
const BEFORE_PORT = 47820;
const WIDTHS = [390, 640, 768, 1024, 1440, 1536];
// Above 1600 px no responsive header rule applies: the base .app-tabs values are what is drawn.
const EXTRA_WIDTHS = [1920];
const HEIGHT = 900;
// The only frontend sources this step may change.
const CSS_SOURCES = ['src/index.css', 'tailwind.config.js'];
// "<state>@<width>": why a differing pixel there is expected. A difference without an entry fails, and so does an entry
// that no longer matches a difference.
const EXPLAINED = {};

async function imageTools() {
  try {
    const [{ default: pixelmatch }, { default: pngjs }] = await Promise.all([import('pixelmatch'), import('pngjs')]);
    return { pixelmatch, PNG: pngjs.PNG };
  } catch {
    throw new MissingFixture('tests/upgrade/node_modules/pixelmatch and pngjs (npm --prefix tests/upgrade ci)');
  }
}

// ── builds ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const gitText = (root, args, input) => execFileSync('git', args, { cwd: root, input, maxBuffer: 512 * 1024 * 1024 });
const skipped = file => file.startsWith('frontend/dist/') || file.includes('/node_modules/');

// frontend/ of `ref` in a new temporary folder, with the checkout's node_modules linked in; with `working`, the uncommitted
// frontend changes on top (text with LF line ends, as git stores it). Returns the exported frontend folder.
function exportFrontend(t, label, ref, { working = false } = {}) {
  // The long form of the temporary folder (not an 8.3 short name), so Vite names every module relative to the tree.
  const dir = mkdtempSync(path.join(realpathSync.native(os.tmpdir()), `verify-styles-${label}-`));
  const frontend = path.join(dir, 'frontend');
  const link = path.join(frontend, 'node_modules');
  const target = path.join(t.root, 'frontend', 'node_modules');
  t.defer(() => {
    // Remove the junction itself first: the checkout's node_modules must never be walked by the cleanup.
    if (existsSync(link) && lstatSync(link).isSymbolicLink()) {
      try { rmdirSync(link); } catch { unlinkSync(link); }
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    if (!existsSync(path.join(target, 'vite', 'bin', 'vite.js'))) throw new Error('the checkout\'s frontend/node_modules was touched by the cleanup');
  });
  const write = (file, bytes) => {
    const to = path.join(dir, file);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, bytes);
  };
  const files = gitText(t.root, ['ls-tree', '-r', '-z', '--name-only', ref, '--', 'frontend']).toString('utf8')
    .split('\0').filter(Boolean).filter(file => !skipped(file));
  const batch = gitText(t.root, ['cat-file', '--batch'], files.map(file => `${ref}:${file}\n`).join(''));
  let at = 0;
  for (const file of files) {
    const end = batch.indexOf(10, at);
    const [, type, size] = batch.subarray(at, end).toString('utf8').split(' ');
    if (type !== 'blob') throw new Error(`${ref}:${file} is a ${type}`);
    write(file, batch.subarray(end + 1, end + 1 + Number(size)));
    at = end + 1 + Number(size) + 1;
  }
  if (working) {
    const entries = gitText(t.root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', 'frontend']).toString('utf8').split('\0');
    for (let i = 0; i < entries.length; i++) {
      if (!entries[i]) continue;
      const [status, file] = [entries[i].slice(0, 2), entries[i].slice(3)];
      if (status.includes('R') || status.includes('C')) i++;   // the next entry is the old name
      if (skipped(file)) continue;
      const from = path.join(t.root, file);
      if (!existsSync(from)) { rmSync(path.join(dir, file), { force: true }); continue; }
      const bytes = readFileSync(from);
      write(file, bytes.includes(0) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
    }
  }
  if (!existsSync(target)) throw new MissingFixture('frontend/node_modules (npm --prefix frontend ci)');
  mkdirSync(frontend, { recursive: true });
  symlinkSync(target, link, 'junction');
  return frontend;
}

// The same vite build for both trees, outside any git repository (the build version reads "dev" in both).
function viteBuild(frontend) {
  const outDir = path.join(path.dirname(frontend), 'dist');
  const vite = path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js');
  const result = spawnSync(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--manifest'], {
    cwd: frontend, encoding: 'utf8', windowsHide: true, timeout: 5 * 60_000,
    env: { ...process.env, GIT_DIR: path.join(path.dirname(frontend), 'no-git'), GIT_CEILING_DIRECTORIES: path.dirname(frontend) },
  });
  if (result.status !== 0) throw new Error(`vite build failed:\n${(result.stderr || result.stdout || String(result.error)).slice(-2000)}`);
  return describeBuild(outDir);
}

function listFiles(dir, prefix = '') {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap(entry => {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.name === 'node_modules') return [];
    return entry.isDirectory() ? listFiles(dir, relative) : [relative];
  });
}

// Two builds differ only in CSS when their emitted files pair one-to-one by name apart from the hash, and once every
// hashed name in the AFTER files is replaced by its BEFORE partner, every JavaScript file and index.html is byte-identical
// (a file that kept its name must be identical as it is). CSS files pair up too, but their content may differ.
// Vite's manifest keys cannot pair them: a shared chunk's key is its hashed file name. Returns the renamed pairs.
const HASH = /-[A-Za-z0-9_-]{8}(\.[A-Za-z0-9]+)$/;
const stemOf = file => file.replace(HASH, '$1');
const isText = file => /\.(m?js|html)$/.test(file);
function sameApartFromCss(beforeBuild, afterBuild) {
  const list = build => build.files.map(f => f.path.slice(1));
  const read = (build, file) => readFileSync(path.join(build.dir, file));
  const was = list(beforeBuild), now = list(afterBuild);
  // Every hashed base name in a text replaced by its stem: only to tell apart files that share a stem.
  const stems = files => {
    const names = files.map(file => path.posix.basename(file)).filter(name => HASH.test(name)).sort((a, b) => b.length - a.length);
    const pattern = names.length ? new RegExp(names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null;
    return text => (pattern ? text.replace(pattern, name => stemOf(name)) : text);
  };
  const looseBefore = stems(was), looseAfter = stems(now);
  const pairs = new Map();   // AFTER file → BEFORE file
  const groups = new Set([...was, ...now].map(stemOf));
  for (const stem of groups) {
    const a = now.filter(file => stemOf(file) === stem), b = was.filter(file => stemOf(file) === stem);
    assert.equal(a.length, b.length, `${stem}: ${b.length} file(s) before, ${a.length} after`);
    const left = b.filter(file => !a.includes(file));
    for (const file of a.filter(file => b.includes(file))) pairs.set(file, file);
    for (const file of a.filter(file => !b.includes(file))) {
      const match = left.length === 1 ? left : left.filter(other => isText(file)
        && looseAfter(read(afterBuild, file).toString('utf8')) === looseBefore(read(beforeBuild, other).toString('utf8')));
      assert.equal(match.length, 1, `${file}: one BEFORE partner (${match.join(', ') || 'none'})`);
      pairs.set(file, match[0]);
      left.splice(left.indexOf(match[0]), 1);
    }
  }
  assert.equal(new Set(pairs.values()).size, pairs.size, 'one-to-one');
  // All AFTER names replaced by their partners in one pass (a name may be another file's partner).
  const renamed = [...pairs].filter(([a, b]) => a !== b);
  const names = new Map(renamed.map(([a, b]) => [path.posix.basename(a), path.posix.basename(b)]));
  const pattern = names.size ? new RegExp([...names.keys()].sort((x, y) => y.length - x.length)
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null;
  const rename = text => (pattern ? text.replace(pattern, name => names.get(name)) : text);
  for (const [file, partner] of pairs) {
    if (file.endsWith('.css')) continue;
    const a = read(afterBuild, file), b = read(beforeBuild, partner);
    if (file === partner) assert.ok(a.equals(b), `${file} kept its name and is byte-identical`);
    else {
      assert.ok(isText(file), `${file} was renamed (${partner}) but is not JavaScript`);
      assert.ok(rename(a.toString('utf8')) === b.toString('utf8'), `${file} is identical to ${partner} apart from hashed names`);
    }
  }
  assert.ok(rename(afterBuild.html) === beforeBuild.html, 'index.html is identical apart from hashed names');
  const unchanged = [...pairs].filter(([a, b]) => a === b).length;
  return { renamed, unchanged: `${unchanged} / ${renamed.length}` };
}

const countImportant = css => (css.match(/!\s*important/gi) || []).length;
const sourceOf = tree => readFileSync(path.join(tree, 'src', 'index.css'), 'utf8');
const cssText = build => build.files.filter(f => f.path.endsWith('.css')).map(f => readFileSync(path.join(build.dir, f.path), 'utf8')).join('\n');

// ── in-page helpers ─────────────────────────────────────────────────────────────────────────────────────────────────
// Every element's computed style (and its ::before / ::after when drawn), custom properties aside, as one hash per
// element keyed by its place in the DOM. Absolute URLs lose their origin (the two previews differ only in port).
function collectStyles() {
  const origin = location.origin;
  const fnv = text => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
    return (hash >>> 0).toString(16);
  };
  const flat = style => {
    let text = '';
    for (let i = 0; i < style.length; i++) {
      const name = style[i];
      if (!name.startsWith('--')) text += `${name}:${style.getPropertyValue(name).split(origin).join('')};`;
    }
    return text;
  };
  const place = el => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      let index = 0;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) index++;
      parts.push(`${node.tagName.toLowerCase()}:${index}`);
    }
    return parts.reverse().join('>');
  };
  const out = [];
  for (const el of document.querySelectorAll('*')) {
    let text = flat(getComputedStyle(el));
    for (const pseudo of ['::before', '::after']) {
      const style = getComputedStyle(el, pseudo);
      if (style.content && style.content !== 'none' && style.content !== 'normal') text += `${pseudo}{${flat(style)}}`;
    }
    out.push([place(el), fnv(text)]);
  }
  return out;
}

// The computed properties of the element at a DOM place (for reporting a difference).
function stylesAt(where) {
  let el = document.documentElement;
  for (const part of where.split('>').slice(1)) el = el?.children[Number(part.split(':')[1])];
  if (!el) return null;
  const style = getComputedStyle(el), out = { element: `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}` };
  for (let i = 0; i < style.length; i++) if (!style[i].startsWith('--')) out[style[i]] = style.getPropertyValue(style[i]);
  return out;
}

// What is drawn on top at the middle of `selector` (or at a given point): the element hit, whether it belongs to the
// expected element, and the positioned ancestors with their z-index (the stacking path).
function hitTest([selector, point]) {
  const target = document.querySelector(selector);
  if (!target) return { missing: selector };
  const box = target.getBoundingClientRect();
  const [x, y] = point || [box.left + box.width / 2, box.top + Math.min(box.height / 2, 40)];
  const hit = document.elementFromPoint(x, y);
  const name = el => el ? `${el.tagName.toLowerCase()}${[...el.classList].slice(0, 4).map(c => `.${c}`).join('')}` : null;
  const stack = [];
  for (let el = hit; el && el !== document.documentElement; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.zIndex !== 'auto') stack.push(`${name(el)}@${style.zIndex}`);
  }
  return { at: [Math.round(x), Math.round(y)], hit: name(hit), inside: !!hit && target.contains(hit), stack };
}

// A point inside `outer` but outside `inner` (both selectors), or null when inner covers outer.
function pointBeside([outer, inner]) {
  const a = document.querySelector(outer)?.getBoundingClientRect(), b = document.querySelector(inner)?.getBoundingClientRect();
  if (!a || !b) return null;
  const candidates = [[a.left + 6, a.top + 6], [a.right - 6, a.top + 6], [a.left + 6, a.bottom - 6], [a.right - 6, a.bottom - 6]];
  return candidates.find(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight
    && (x < b.left || x > b.right || y < b.top || y > b.bottom)) || null;
}

// Rules of a stylesheet text: every selector (inside its @media / @supports / @container condition) with its count.
function selectorCounts(text) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  const split = list => {
    const parts = [];
    let depth = 0, start = 0;
    for (let i = 0; i < list.length; i++) {
      if ('([' .includes(list[i])) depth++;
      else if (')]'.includes(list[i])) depth--;
      else if (list[i] === ',' && depth === 0) { parts.push(list.slice(start, i).trim()); start = i + 1; }
    }
    parts.push(list.slice(start).trim());
    return parts;
  };
  const counts = {};
  const walk = (rules, context) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) for (const selector of split(rule.selectorText)) counts[context + selector] = (counts[context + selector] || 0) + 1;
      else if (rule.cssRules && !(rule instanceof CSSKeyframesRule)) walk(rule.cssRules, `${context}@${rule.conditionText ?? rule.name ?? ''} `);
    }
  };
  walk(sheet.cssRules, '');
  return counts;
}

// Top-level rules (not inside @media and the like) of a stylesheet text that list each selector, and the longhand
// properties declared by more than one of them.
function baseRules([text, selectors]) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  const split = list => {
    const parts = [];
    let depth = 0, start = 0;
    for (let i = 0; i < list.length; i++) {
      if ('(['.includes(list[i])) depth++;
      else if (')]'.includes(list[i])) depth--;
      else if (list[i] === ',' && depth === 0) { parts.push(list.slice(start, i).trim()); start = i + 1; }
    }
    parts.push(list.slice(start).trim());
    return parts;
  };
  return Object.fromEntries(selectors.map(selector => {
    const rules = [...sheet.cssRules].filter(rule => rule instanceof CSSStyleRule && split(rule.selectorText).includes(selector));
    const declared = rules.map(rule => [...rule.style]);
    const repeated = [...new Set(declared.flat())].filter(name => declared.filter(list => list.includes(name)).length > 1);
    return [selector, { rules: rules.length, repeated, text: rules.map(rule => rule.cssText) }];
  }));
}

// Chosen computed properties of the first element matching each selector.
function computedProps(wanted) {
  return Object.fromEntries(Object.entries(wanted).map(([selector, names]) => {
    const el = document.querySelector(selector);
    if (!el) return [selector, null];
    const style = getComputedStyle(el);
    return [selector, Object.fromEntries(names.map(name => [name, style.getPropertyValue(name)]))];
  }));
}

// Every computed property (custom properties aside) of the [data-probe] elements of `html`, added to the page for the
// moment it takes to read them: rules for elements no captured state shows.
function probeStyles(html) {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  const out = {};
  for (const el of host.querySelectorAll('[data-probe]')) {
    const style = getComputedStyle(el), props = {};
    for (let i = 0; i < style.length; i++) if (!style[i].startsWith('--')) props[style[i]] = style.getPropertyValue(style[i]);
    out[el.dataset.probe] = props;
  }
  host.remove();
  return out;
}

// The effective values of the main tab strip (components/Header.jsx) by viewport width: the base rules, then the
// ≤ 1600 px (smaller tabs) and ≤ 1200 px (own row) responsive rules. ≤ 1100 px sets flex-basis 100 % too.
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const TAB_STRIP = {
  nav: { display: 'flex', 'flex-grow': '1', 'flex-shrink': '1', 'align-items': 'stretch', 'column-gap': '2px', 'min-width': '0px',
    'padding-top': '0px', 'padding-left': '0px', 'overflow-x': 'auto', 'scrollbar-width': 'none', 'border-top-width': '0px',
    'border-left-style': 'none', 'border-top-left-radius': '0px', 'background-color': TRANSPARENT },
  tab: { display: 'flex', 'flex-shrink': '0', 'align-items': 'center', 'column-gap': '7px', 'white-space': 'nowrap',
    'border-top': `2px solid ${TRANSPARENT}`, 'border-bottom': `2px solid ${TRANSPARENT}`, 'border-left': '0px none rgb(167, 167, 167)',
    'border-top-left-radius': '0px', color: 'rgb(167, 167, 167)', 'background-color': TRANSPARENT, 'font-weight': '400' },
  current: { color: 'rgb(255, 255, 255)', 'border-top': '2px solid rgb(63, 106, 20)', 'border-left-color': 'rgb(63, 106, 20)',
    'border-bottom': '2px solid rgb(118, 185, 0)', 'background-color': TRANSPARENT, 'font-weight': '700' },
  hover: { color: 'rgb(255, 255, 255)', 'background-color': 'rgb(17, 17, 17)' },
};
const ROW_OF_ITS_OWN = { nav: { 'flex-basis': '100%', height: '44px', order: '3', 'margin-top': '10px' }, tab: { 'padding-left': '8px', 'font-size': '13px' } };
const TAB_STRIP_BY_WIDTH = {
  390: ROW_OF_ITS_OWN, 640: ROW_OF_ITS_OWN, 768: ROW_OF_ITS_OWN, 1024: ROW_OF_ITS_OWN,
  1440: { nav: { 'flex-basis': '0%', height: '56px', order: '0', 'margin-top': '0px' }, tab: { 'padding-left': '8px', 'font-size': '13px' } },
  1536: { nav: { 'flex-basis': '0%', height: '56px', order: '0', 'margin-top': '0px' }, tab: { 'padding-left': '8px', 'font-size': '13px' } },
  1920: { nav: { 'flex-basis': '0%', height: '56px', order: '0', 'margin-top': '0px' }, tab: { 'padding-left': '12px', 'padding-right': '12px', 'font-size': '14px' } },
};
const TAB_SELECTORS = ['.app-tabs', '.app-tabs button', '.app-tabs button:hover', '.app-tabs button[aria-current="page"]'];

// ── states ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// A page went to `url`, has its data and stopped moving (no request for 500 ms, the same height and element count twice),
// so a menu that closes on scroll stays open.
async function visit(page, url, ready) {
  await page.goto(url);
  await ready(page);
  await page.waitForLoadState('networkidle').catch(() => {});
  let last = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    const now = await page.evaluate(() => `${document.documentElement.scrollHeight}:${document.querySelectorAll('*').length}`);
    if (now === last) return;
    last = now;
    await sleep(250);
  }
}
const outletCell = (page, label) => page.locator('section[aria-label="PDU 01"] .pdu-outlet-cell').filter({ hasText: label });
const frames = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
async function openOutletMenu(page) {
  const item = page.getByRole('menu').getByRole('menuitem', { name: 'Turn off' });
  // The card's outlet menu closes on any scroll: scroll the outlet into view first and let that scroll event pass.
  await outletCell(page, 'OPT13').scrollIntoViewIfNeeded();
  await frames(page);
  for (let attempt = 0; attempt < 4 && !(await item.isVisible()); attempt++) {
    await outletCell(page, 'OPT13').click();
    await item.waitFor({ timeout: 2000 }).catch(() => {});
  }
  await item.waitFor({ timeout: 2000 });
  return item;
}
async function editMode(page, on) {
  const toggle = page.locator('button.edit-toggle');
  await toggle.waitFor();
  if ((await toggle.getAttribute('aria-pressed') === 'true') !== on) await toggle.click();
  await page.locator(`button.edit-toggle[aria-pressed="${on}"]`).waitFor();
}
const ARMED_MS = 600;   // a ConfirmDialog arms its button 400 ms after it opens: capture it armed in both builds

const STATES = [
  {
    name: 'racks-page', full: true,
    async open(page) {
      await visit(page, '/?tab=racks', () => page.locator('.rack-card').first().waitFor());
      await editMode(page, false);
    },
  },
  {
    name: 'racks-sticky-toolbar',
    async open(page) {
      await visit(page, '/?tab=racks', () => page.locator('.rack-card').first().waitFor());
      await editMode(page, false);
      await page.evaluate(() => {
        const toolbar = document.querySelector('.racks-toolbar');
        let scroller = toolbar.parentElement;
        while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) scroller = scroller.parentElement;
        (scroller || document.scrollingElement).scrollTop = toolbar.getBoundingClientRect().top + 640;
      });
      await page.waitForFunction(() => Math.abs(document.querySelector('.racks-toolbar').getBoundingClientRect().top) < 1);
    },
    probes: page => ({ toolbar: page.evaluate(hitTest, ['.racks-toolbar']) }),
    expect: probes => assert.equal(probes.toolbar.inside, true, 'the stuck toolbar is drawn over the rack cards scrolled under it'),
  },
  {
    name: 'account-menu',
    async open(page) {
      await visit(page, '/?tab=dashboard', () => page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor());
      await page.locator('.account-menu-toggle').click();
      await page.locator('.account-menu').waitFor();
    },
    shown: page => page.locator('.account-menu'),
    probes: page => ({ menu: page.evaluate(hitTest, ['.account-menu']) }),
    expect: probes => assert.equal(probes.menu.inside, true, 'the account menu is over its click-away layer and the page'),
  },
  {
    name: 'outlet-menu',
    async open(page) {
      await visit(page, '/?tab=power', () => outletCell(page, 'OPT13').waitFor());
      await openOutletMenu(page);
    },
    shown: page => page.getByRole('menu').getByRole('menuitem', { name: 'Turn off' }),
    probes: page => ({ menu: page.evaluate(hitTest, ['[role="menu"]']) }),
    expect: probes => assert.equal(probes.menu.inside, true, 'the outlet menu is over its click-away layer'),
  },
  {
    name: 'manage-row-menu',
    async open(page) {
      const actions = page.getByRole('button', { name: 'Actions for OPT12', exact: true });
      await visit(page, '/?tab=inventory', () => actions.waitFor());
      await actions.click();
      await page.getByRole('menu', { name: 'Actions for OPT12' }).waitFor();
    },
    shown: page => page.getByRole('menu', { name: 'Actions for OPT12' }),
    probes: page => ({ menu: page.evaluate(hitTest, ['ul.manage-menu[role="menu"]']) }),
    expect: probes => assert.equal(probes.menu.inside, true, 'the row menu is over the table and its sticky headings'),
  },
  {
    name: 'confirm-dialog',
    async open(page) {
      await visit(page, '/?tab=power', () => outletCell(page, 'OPT13').waitFor());
      await (await openOutletMenu(page)).click();
      await page.getByRole('alertdialog', { name: 'Power off OPT13 (PDU 01 · outlet 3)?' }).waitFor();
      await sleep(ARMED_MS);
    },
    shown: page => page.getByRole('alertdialog', { name: 'Power off OPT13 (PDU 01 · outlet 3)?' }),
    probes: page => Promise.all([
      page.evaluate(hitTest, ['[data-dialog="confirm"]']),
      page.evaluate(hitTest, ['[data-dialog="confirm"]', [3, 3]]),
    ]).then(([dialog, corner]) => ({ dialog, corner })),
    expect: probes => {
      assert.equal(probes.dialog.inside, true, 'the dialog is on top');
      assert.match(probes.corner.hit, /^div\.fixed\.inset-0/, 'its backdrop covers the header at the corner');
    },
  },
  {
    name: 'equipment-dialog',
    async open(page) {
      await visit(page, '/?tab=racks&rack=Rack-01', () => page.getByRole('button', { name: 'All racks' }).waitFor());
      await editMode(page, true);
      await page.getByRole('button', { name: 'Equipment', exact: true }).click();
      await page.locator('div.fixed.inset-0.z-50').filter({ hasText: 'Add Equipment — Rack-01' }).waitFor();
    },
    shown: page => page.locator('div.fixed.inset-0.z-50').filter({ hasText: 'Add Equipment — Rack-01' }),
    async close(page) {
      await page.keyboard.press('Escape');
      await editMode(page, false);
    },
    probes: page => ({ dialog: page.evaluate(hitTest, ['div.fixed.inset-0.z-50 > *']) }),
    expect: probes => assert.equal(probes.dialog.inside, true, 'the equipment dialog is on top'),
  },
  {
    name: 'window-confirm',
    async open(page) {
      const off = page.locator('[data-window="pdu"]').getByRole('button', { name: 'Power off OPT32' });
      await visit(page, '/?tab=power&open=dev:pdu3', () => off.waitFor());
      await off.click();
      await page.getByRole('alertdialog', { name: 'Power off OPT32 (PDU 03 · outlet 2)?' }).waitFor();
      await sleep(ARMED_MS);
    },
    shown: page => page.getByRole('alertdialog', { name: 'Power off OPT32 (PDU 03 · outlet 2)?' }),
    async probes(page) {
      const beside = await page.evaluate(pointBeside, ['[data-window="pdu"]', '[data-dialog="confirm"]']);
      const [dialog, overWindow, layers] = await Promise.all([
        page.evaluate(hitTest, ['[data-dialog="confirm"]']),
        beside ? page.evaluate(hitTest, ['[data-window="pdu"]', beside]) : null,
        page.evaluate(() => ({
          window: getComputedStyle(document.querySelector('[data-window="pdu"]').closest('.lab-window-layer, .fixed')).zIndex,
          dialog: getComputedStyle(document.querySelector('[data-dialog="confirm"]').closest('.fixed.inset-0')).zIndex,
        })),
      ]);
      return { dialog, overWindow, layers };
    },
    expect: probes => {
      assert.equal(probes.dialog.inside, true, 'the confirmation is on top of the lab window');
      if (probes.overWindow) assert.equal(probes.overWindow.inside, false, 'the confirmation backdrop covers the lab window');
      assert.ok(Number(probes.layers.dialog) > Number(probes.layers.window), `dialog layer ${probes.layers.dialog} over window layer ${probes.layers.window}`);
    },
  },
  {
    name: 'floor-more-list',
    async open(page) {
      const toggle = page.locator('.floor-more-toggle').filter({ visible: true }).first();
      await visit(page, '/?tab=racks&rack=Rack-05', () => page.getByRole('button', { name: 'All racks' }).waitFor());
      await editMode(page, false);
      // Phones (≤ 640 px) show the rack as a list first; its Diagram view has the floors and their "+N" chips.
      const diagram = page.getByRole('button', { name: 'Diagram', exact: true });
      if (await diagram.count() && await diagram.getAttribute('aria-pressed') === 'false') await diagram.click();
      await toggle.waitFor();
      await toggle.scrollIntoViewIfNeeded();
      await frames(page);
      await toggle.click();
      await page.locator('.floor-more[data-open] > .floor-more-list').waitFor();
    },
    async close(page) {
      await page.keyboard.press('Escape');
      const list = page.getByRole('button', { name: 'List', exact: true });
      if (await list.count() && await list.getAttribute('aria-pressed') === 'false') await list.click();
    },
    shown: page => page.locator('.floor-more[data-open] > .floor-more-list'),
    probes: page => ({ list: page.evaluate(hitTest, ['.floor-more[data-open] > .floor-more-list']) }),
    expect: probes => assert.equal(probes.list.inside, true, 'the open "+N" list is drawn over the floors below it'),
  },
  {
    name: 'users-modal',
    async open(page) {
      const add = page.getByRole('button', { name: 'Add user', exact: true });
      await visit(page, '/?tab=admin&section=users', () => add.waitFor());
      await add.click();
      await page.locator('.account-modal form[aria-label="Add user"]').waitFor();
    },
    shown: page => page.locator('.account-modal form[aria-label="Add user"]'),
    probes: page => ({ modal: page.evaluate(hitTest, ['.account-modal form']) }),
    expect: probes => assert.equal(probes.modal.inside, true, 'the account modal is on top'),
  },
  {
    name: 'lab-display',
    async open(page) {
      await visit(page, '/?tab=display', () => page.locator('.lab-display .ld-conn-state, .lab-display-narrow').first().waitFor());
      if (await page.locator('.lab-display').count()) await page.locator('.ld-conn-state').filter({ hasText: 'Live' }).waitFor();
    },
    probes: page => ({ display: page.evaluate(hitTest, ['.lab-display, .lab-display-narrow']) }),
    expect: probes => assert.equal(probes.display.inside, true, 'the display covers the app'),
  },
];

// ── the case ────────────────────────────────────────────────────────────────────────────────────────────────────────
// The step's base is the commit that added this case: its frontend is everything before step 2.3's CSS commits, in any
// clone of the branch.
function stepBase(root) {
  const added = gitText(root, ['log', '--diff-filter=A', '--format=%H', '-n', '1', 'HEAD', '--', 'tests/upgrade/cases/styles.mjs'])
    .toString('utf8').trim();
  if (!added) throw new MissingFixture('the commit that added tests/upgrade/cases/styles.mjs (the step 2.3 base)');
  return added;
}

export default async function styles(t) {
  const { pixelmatch, PNG } = await imageTools();
  const BASE = stepBase(t.root);
  const head = gitText(t.root, ['rev-parse', 'HEAD']).toString('utf8').trim();
  const dirty = gitText(t.root, ['status', '--porcelain', '--', 'frontend']).toString('utf8').split('\n').filter(Boolean);
  t.measure('compared', { before: BASE, after: `${head}${dirty.length ? ` + ${dirty.length} uncommitted frontend path(s)` : ''}` });

  const beforeTree = exportFrontend(t, 'before', BASE);
  const afterTree = exportFrontend(t, 'after', 'HEAD', { working: true });

  await t.check('the AFTER frontend differs from the base only in CSS sources (index.css, tailwind.config.js)', async () => {
    const before = listFiles(beforeTree), after = listFiles(afterTree);
    const changed = [...new Set([...before, ...after])].filter(file => !before.includes(file) || !after.includes(file)
      || !readFileSync(path.join(beforeTree, file)).equals(readFileSync(path.join(afterTree, file))));
    t.measure('changed frontend sources', changed);
    assert.deepEqual(changed.filter(file => !CSS_SOURCES.includes(file)), []);
  });

  const beforeBuild = viteBuild(beforeTree);
  const afterBuild = viteBuild(afterTree);

  await t.check('the builds differ only in CSS: the same JavaScript and index.html apart from hashed file names', async () => {
    const { renamed, unchanged } = sameApartFromCss(beforeBuild, afterBuild);
    t.measure('emitted files: unchanged / renamed by the CSS hash', unchanged);
    t.measure('renamed by the CSS hash', renamed.map(([now, was]) => `${was} → ${now}`));
    t.measure('css', {
      before: beforeBuild.files.filter(f => f.path.endsWith('.css')).map(f => `${f.path} ${f.bytes} B (gzip ${f.gzip9})`),
      after: afterBuild.files.filter(f => f.path.endsWith('.css')).map(f => `${f.path} ${f.bytes} B (gzip ${f.gzip9})`),
    });
  });

  await t.check('no new !important: the same count in index.css and in the emitted CSS', async () => {
    const counts = { sourceBefore: countImportant(sourceOf(beforeTree)), sourceAfter: countImportant(sourceOf(afterTree)),
      builtBefore: countImportant(cssText(beforeBuild)), builtAfter: countImportant(cssText(afterBuild)) };
    t.measure('!important', counts);
    assert.equal(counts.sourceAfter, counts.sourceBefore);
    assert.equal(counts.builtAfter, counts.builtBefore);
  });

  const [after, before] = await Promise.all([
    startPreview(t, { port: AFTER_PORT, dist: afterBuild.dir, env: { DCIM_FIXTURE_ONE_PLACE: '1' }, label: 'after' }),
    startPreview(t, { port: BEFORE_PORT, dist: beforeBuild.dir, env: { DCIM_FIXTURE_ONE_PLACE: '1' }, label: 'before' }),
  ]);
  const lab = await launchIsolated(t, {
    origin: after.origin, allowOrigins: [before.origin], allowWrites: [/^POST \/api\/auth\/login$/],
    viewport: { width: WIDTHS[0], height: HEIGHT },
    contextOptions: { reducedMotion: 'reduce', deviceScaleFactor: 1, locale: 'en-US', timezoneId: 'Asia/Jerusalem' },
    // Software raster, grayscale text antialiasing and one colour profile: the same pixels for the same layout in every
    // tab (GPU raster rounds antialiased edges one colour step apart from tab to tab).
    launchOptions: { args: ['--disable-gpu', '--disable-partial-raster', '--disable-lcd-text', '--force-color-profile=srgb'] },
  });
  // A fixed fake clock for both pages (timers keep running): the current minute when the case started.
  const fixedTime = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  await lab.context.clock.setFixedTime(fixedTime);
  t.measure('fixed clock', fixedTime.toISOString());
  const login = await lab.context.request.post(`${after.origin}/api/auth/login`, { data: { username: 'admin', password: PREVIEW_PASSWORD } });
  assert.equal(login.status(), 200, 'the fixture admin signs in');

  const pages = { before: await lab.newPage(), after: await lab.newPage() };
  const origins = { before: before.origin, after: after.origin };
  // Both pages of a pair draw the same data: each API read is fetched once from the AFTER preview and that answer is
  // given to both pages. The fixture's times keep moving (its seeded checks go stale while the case runs), so two live
  // reads seconds apart can differ. Writes are not answered here: the AFTER page's go to the isolation guard.
  let answers = new Map(), reads = 0;
  // A read on a kept-alive connection the preview has just closed fails with ECONNRESET: a read is asked again, twice
  // at most. Any other failure is reported (and fails the case).
  const fetchAnswer = async (route, url) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await route.fetch({ url });
      } catch (error) {
        if (attempt === 3 || !/ECONNRESET|socket hang up/i.test(String(error?.message))) throw error;
      }
    }
  };
  const answer = side => async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method())) {
      if (side === 'after') return route.fallback();
      t.unexpected('write', `BEFORE page: ${request.method()} ${url.pathname}`);
      return route.abort('blockedbyclient');
    }
    const key = `${request.method()} ${url.pathname}${url.search}`;
    if (!answers.has(key)) answers.set(key, fetchAnswer(route, `${after.origin}${url.pathname}${url.search}`));
    reads += 1;
    let response;
    try {
      response = await answers.get(key);
    } catch (error) {
      answers.delete(key);
      t.unexpected('fixture', `${side} page, ${key}: ${String(error?.message).split('\n')[0]}`);
      return route.abort('failed').catch(() => {});
    }
    // The page may have dropped the request meanwhile (it navigated): there is nothing left to answer then.
    return route.fulfill({ response }).catch(() => {});
  };
  for (const side of ['before', 'after']) {
    await pages[side].route(url => url.origin === origins[side] && url.pathname.startsWith('/api/'), answer(side));
  }
  for (const side of ['before', 'after']) {
    const page = pages[side];
    page.setDefaultTimeout(15_000);
    const goto = page.goto.bind(page);
    page.goto = (url, options) => goto(new URL(url, origins[side]).href, options);
  }

  // Two equal screenshots in a row (polling may still redraw the same thing): the state is settled.
  async function settledShot(page, fullPage) {
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
    let last = await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css', fullPage });
    for (let attempt = 0; attempt < 8; attempt++) {
      await sleep(300);
      const next = await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css', fullPage });
      if (next.equals(last)) return next;
      last = next;
    }
    throw new Error('the page did not settle (8 screenshots in a row differed)');
  }

  function compare(a, b, name) {
    const one = PNG.sync.read(a), two = PNG.sync.read(b);
    if (one.width !== two.width || one.height !== two.height) {
      return { pixels: Math.max(one.width * one.height, two.width * two.height), size: [`${one.width}x${one.height}`, `${two.width}x${two.height}`] };
    }
    let pixels = 0;
    for (let i = 0; i < one.data.length; i += 4) {
      if (one.data[i] !== two.data[i] || one.data[i + 1] !== two.data[i + 1] || one.data[i + 2] !== two.data[i + 2] || one.data[i + 3] !== two.data[i + 3]) pixels++;
    }
    const diff = new PNG({ width: one.width, height: one.height });
    const matched = pixelmatch(one.data, two.data, diff.data, one.width, one.height, { threshold: 0, includeAA: true, diffMask: true });
    if (name) writeFileSync(t.artifact(`${name}-diff.png`), PNG.sync.write(diff));
    return { pixels, pixelmatch: matched, size: `${one.width}x${one.height}` };
  }

  const diffs = {}, timing = {}, explainedUsed = new Set();

  // VERIFY_STYLES_ONLY="<state|width>,…" narrows the matrix while investigating one state; a narrowed run never passes.
  const only = process.env.VERIFY_STYLES_ONLY?.split(',').map(s => s.trim()).filter(Boolean) ?? [];
  const chosen = item => !only.length || only.includes(String(item));
  await t.check('the whole state × width matrix runs (VERIFY_STYLES_ONLY is not set)', async () => {
    assert.deepEqual(only, [], 'a narrowed run is for investigation only');
  });
  for (const width of [...WIDTHS, ...EXTRA_WIDTHS].filter(width => !only.some(s => /^\d+$/.test(s)) || chosen(width))) {
    for (const page of Object.values(pages)) await page.setViewportSize({ width, height: HEIGHT });
    for (const state of STATES.filter(state => !only.some(s => !/^\d+$/.test(s)) || chosen(state.name))) {
      const key = `${state.name}@${width}`;
      await t.check(`${state.name} @ ${width} px: no differing pixel, the same computed styles and the same layer on top`, async () => {
        const started = Date.now();
        answers = new Map();
        const shot = {}, computed = {}, probes = {};
        for (const side of ['before', 'after']) {
          const page = pages[side];
          // The page in front gets its animation frames and scroll events at once, like a page someone looks at.
          await page.bringToFront();
          for (let attempt = 1; ; attempt++) {
            await state.open(page);
            await page.mouse.move(0, HEIGHT - 1);
            shot[side] = await settledShot(page, !!state.full);
            if (!state.shown || await state.shown(page).isVisible()) break;
            if (attempt === 3) throw new Error(`${side}: the overlay closed before it was captured, 3 times`);
            t.note(`${key} ${side}: the overlay closed before it was captured; opened again (attempt ${attempt + 1})`);
          }
          computed[side] = await page.evaluate(collectStyles);
          if (state.probes) probes[side] = Object.fromEntries(await Promise.all(Object.entries(await state.probes(page)).map(async ([k, v]) => [k, await v])));
        }
        writeFileSync(t.artifact(`${key}-before.png`), shot.before);
        writeFileSync(t.artifact(`${key}-after.png`), shot.after);
        const result = compare(shot.before, shot.after, key);
        (diffs[state.name] ??= {})[width] = result.pixels;
        // computed styles, element by element
        const a = new Map(computed.before), b = new Map(computed.after);
        const differing = [...new Set([...a.keys(), ...b.keys()])].filter(where => a.get(where) !== b.get(where));
        const details = [];
        for (const where of differing.slice(0, 3)) {
          const [x, y] = await Promise.all([pages.before.evaluate(stylesAt, where), pages.after.evaluate(stylesAt, where)]);
          const props = x && y ? Object.keys({ ...x, ...y }).filter(p => x[p] !== y[p]).map(p => `${p}: ${x[p]} → ${y[p]}`) : ['element missing'];
          details.push(`${x?.element ?? y?.element ?? where}: ${props.slice(0, 6).join('; ')}`);
        }
        for (const side of ['before', 'after']) await state.close?.(pages[side]);
        timing[key] = Date.now() - started;
        assert.equal(a.size, b.size, `the same number of elements (${a.size} / ${b.size})`);
        assert.deepEqual(details, [], `${differing.length} element(s) with other computed styles`);
        if (state.probes) {
          assert.deepEqual(probes.after, probes.before, 'the same element on top at the same points, with the same layers');
          state.expect(probes.after);
          if (width === 1440) t.measure(`stacking ${state.name} @ 1440`, probes.after);
        }
        if (result.pixels) {
          assert.ok(EXPLAINED[key], `${result.pixels} differing pixel(s) (${result.size}); see ${key}-diff.png`);
          explainedUsed.add(key);
          t.note(`${key}: ${result.pixels} differing pixel(s), explained: ${EXPLAINED[key]}`);
        }
      });
    }
  }

  t.measure('differing pixels per state and width', diffs);
  t.measure('API reads answered (both pages)', reads);
  t.measure('seconds per state and width (both builds)', Object.fromEntries(Object.entries(timing).map(([k, ms]) => [k, Math.round(ms / 100) / 10])));

  await t.check('every explanation in EXPLAINED matches a difference that was seen', async () => {
    assert.deepEqual(Object.keys(EXPLAINED).filter(key => !explainedUsed.has(key)), []);
  });

  await t.check('every selector of the BEFORE stylesheets is still there (in the same @media / @supports context)', async () => {
    const [a, b] = await Promise.all([pages.after.evaluate(selectorCounts, cssText(beforeBuild)), pages.after.evaluate(selectorCounts, cssText(afterBuild))]);
    const missing = Object.keys(a).filter(selector => !(selector in b));
    const added = Object.keys(b).filter(selector => !(selector in a));
    const total = counts => Object.values(counts).reduce((sum, n) => sum + n, 0);
    t.measure('selectors (distinct / occurrences)', { before: [Object.keys(a).length, total(a)], after: [Object.keys(b).length, total(b)], added });
    assert.deepEqual(missing, []);
  });

  await t.check('the comparison sees a one-step colour change in one rule (sensitivity)', async () => {
    const page = pages.after;
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await page.goto('/?tab=dashboard');
    await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    await page.mouse.move(0, HEIGHT - 1);
    const plain = await settledShot(page, false);
    const style = await page.addStyleTag({ content: '.app-tabs button[aria-current="page"] { border-bottom-color: #77b900; }' });
    const changed = await settledShot(page, false);
    await style.evaluate(node => node.remove());
    const restored = await settledShot(page, false);
    const seen = compare(plain, changed, 'sensitivity-accent'), back = compare(plain, restored);
    t.measure('sensitivity: #76b900 → #77b900 on the current tab underline', { pixels: seen.pixels, restored: back.pixels });
    assert.ok(seen.pixels > 0, 'the changed underline is seen');
    assert.equal(back.pixels, 0, 'and nothing is left once it is removed');
  });

  // ── 2.3a: the .app-tabs base rules ────────────────────────────────────────────────────────────────────────────────
  await t.check('2.3a: every .app-tabs base selector has one top-level rule and declares each property once', async () => {
    const [was, is] = await Promise.all([beforeTree, afterTree].map(tree => pages.after.evaluate(baseRules, [sourceOf(tree), TAB_SELECTORS])));
    t.measure('2.3a .app-tabs base rules: before → after', Object.fromEntries(TAB_SELECTORS.map(selector => [selector,
      `${was[selector].rules} rule(s), ${was[selector].repeated.length} longhand(s) declared twice → ${is[selector].rules} rule(s), ${is[selector].repeated.length}`])));
    for (const selector of TAB_SELECTORS) {
      assert.equal(is[selector].rules, 1, `${selector}: one base rule`);
      assert.deepEqual(is[selector].repeated, [], `${selector}: no property declared twice`);
    }
  });

  await t.check('2.3a: the main tab strip, a tab, the current tab and a hovered tab keep their values at every width in both builds', async () => {
    for (const width of [...WIDTHS, ...EXTRA_WIDTHS]) {
      const expected = {
        '.app-tabs': { ...TAB_STRIP.nav, ...TAB_STRIP_BY_WIDTH[width].nav },
        '.app-tabs button:not([aria-current])': { ...TAB_STRIP.tab, ...TAB_STRIP_BY_WIDTH[width].tab },
        '.app-tabs button[aria-current="page"]': TAB_STRIP.current,
      };
      for (const side of ['before', 'after']) {
        const page = pages[side];
        await page.bringToFront();
        await page.setViewportSize({ width, height: HEIGHT });
        await visit(page, '/?tab=dashboard', () => page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor());
        await page.mouse.move(0, HEIGHT - 1);
        const read = await page.evaluate(computedProps, Object.fromEntries(Object.entries(expected).map(([selector, values]) => [selector, Object.keys(values)])));
        assert.deepEqual(read, expected, `${side} @ ${width} px`);
        const racks = page.locator('.app-tabs button').filter({ hasText: 'Racks' });
        await racks.hover();
        const hovered = await racks.evaluate((el, names) => Object.fromEntries(names.map(name => [name, getComputedStyle(el).getPropertyValue(name)])), Object.keys(TAB_STRIP.hover));
        assert.deepEqual(hovered, TAB_STRIP.hover, `${side} @ ${width} px: a hovered tab`);
        await page.mouse.move(0, HEIGHT - 1);
      }
    }
  });

  // ── 2.3b: the .equipment-serial base rules ────────────────────────────────────────────────────────────────────────
  // No component renders the class today; the selector stays for anything that still uses it, so a probe stands in.
  await t.check('2.3b: .equipment-serial keeps one block (and its share of the monospace group) with each property declared once', async () => {
    const [was, is] = await Promise.all([beforeTree, afterTree].map(tree => pages.after.evaluate(baseRules, [sourceOf(tree), ['.equipment-serial']])));
    const serial = '.equipment-serial';
    t.measure('2.3b .equipment-serial base rules: before → after',
      `${was[serial].rules} rule(s), ${was[serial].repeated.length} longhand(s) declared twice → ${is[serial].rules} rule(s), ${is[serial].repeated.length}`);
    assert.equal(is[serial].rules, 2, 'the font-family group it shares with .rack-meta and .shelf-index, and its own block');
    assert.deepEqual(is[serial].repeated, [], 'no property declared twice');
  });

  await t.check('2.3b: an .equipment-serial element has the same computed style in both builds, alone and in a unit slot', async () => {
    const html = '<span data-probe="alone" class="equipment-serial">S/N TEST-005</span>'
      + '<div class="rack-card"><div class="rack-shelves"><div class="equipment-cell unit-slot" data-type="switch">'
      + '<span data-probe="in a unit slot" class="equipment-serial">S/N TEST-005</span></div></div></div>';
    const expected = { display: 'block', 'font-family': '"JetBrains Mono", Consolas, monospace', 'font-size': '11px', color: 'rgb(167, 167, 167)',
      'overflow-x': 'hidden', 'overflow-y': 'hidden', 'text-overflow': 'ellipsis', 'text-wrap-mode': 'nowrap', 'white-space-collapse': 'collapse' };
    const read = {};
    for (const side of ['before', 'after']) {
      await pages[side].setViewportSize({ width: 1440, height: HEIGHT });
      await visit(pages[side], '/?tab=dashboard', page => page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor());
      read[side] = await pages[side].evaluate(probeStyles, html);
    }
    for (const probe of ['alone', 'in a unit slot']) {
      const differing = Object.keys(read.before[probe]).filter(name => read.before[probe][name] !== read.after[probe][name]);
      assert.deepEqual(differing, [], `${probe}: every computed property is the same`);
      const values = Object.fromEntries(Object.keys(expected).map(name => [name, read.after[probe][name]]));
      assert.deepEqual(values, expected, `${probe}: ${JSON.stringify(values)}`);
    }
  });

  // ── 2.3c: colour tokens ───────────────────────────────────────────────────────────────────────────────────────────
  const COLOR_TOKENS = { '--lm-text-strong': '#fff', '--lm-text-muted': '#a7a7a7', '--lm-surface-hover': '#111', '--lm-accent': '#76b900', '--lm-accent-line': '#3f6a14' };
  const COLOR_USES = {
    '.app-tabs button': { color: 'var(--lm-text-muted)' },
    '.app-tabs button[aria-current="page"]': { color: 'var(--lm-text-strong)', 'border-color': 'var(--lm-accent-line) var(--lm-accent-line) var(--lm-accent)' },
    '.app-tabs button:hover': { color: 'var(--lm-text-strong)', background: 'var(--lm-surface-hover)' },
    '.equipment-serial': { color: 'var(--lm-text-muted)' },
  };
  const tokenBlock = (source, pattern) => {
    const match = [...source.matchAll(/\/\*((?:(?!\*\/)[\s\S])*)\*\/\s*:root\s*\{([^}]*)\}/g)].find(m => pattern.test(m[2]));
    assert.ok(match, 'a documented :root token block');
    const pairs = text => Object.fromEntries([...text.matchAll(/(--lm-[a-z-]+):?\s+([#\w]+)/g)].map(m => [m[1], m[2]]));
    return { table: pairs(match[1]), declared: pairs(match[2]) };
  };

  await t.check('2.3c: the colour tokens are declared on :root with today\'s values and documented in the table above them', async () => {
    const { table, declared } = tokenBlock(sourceOf(afterTree), /--lm-accent:/);
    assert.deepEqual(declared, COLOR_TOKENS, ':root');
    assert.deepEqual(table, COLOR_TOKENS, 'the comment table');
    const live = await pages.after.evaluate(names => Object.fromEntries(names.map(name => [name, getComputedStyle(document.documentElement).getPropertyValue(name).trim()])), Object.keys(COLOR_TOKENS));
    assert.deepEqual(live, COLOR_TOKENS, 'the tokens in the AFTER page');
  });

  await t.check('2.3c: the migrated rules use the colour tokens and no colour literal', async () => {
    const uses = await pages.after.evaluate(([text, wanted]) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      return Object.fromEntries(Object.entries(wanted).map(([selector, props]) => {
        const rule = [...sheet.cssRules].find(r => r instanceof CSSStyleRule && r.selectorText === selector);
        return [selector, rule ? { ...Object.fromEntries(Object.keys(props).map(name => [name, rule.style.getPropertyValue(name)])), literal: /#[0-9a-f]{3,8}\b|rgba?\(/i.test(rule.cssText) } : null];
      }));
    }, [sourceOf(afterTree), COLOR_USES]);
    assert.deepEqual(uses, Object.fromEntries(Object.entries(COLOR_USES).map(([selector, props]) => [selector, { ...props, literal: false }])));
  });

  await t.check('2.3c: one step on a colour token changes the drawn tabs (the rules really use it)', async () => {
    const page = pages.after;
    await page.bringToFront();
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await visit(page, '/?tab=dashboard', () => page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor());
    await page.mouse.move(0, HEIGHT - 1);
    const plain = await settledShot(page, false), seen = {};
    for (const [token, nudged] of [['--lm-accent', '#77b900'], ['--lm-text-muted', '#a8a8a8']]) {
      await page.evaluate(([name, value]) => document.documentElement.style.setProperty(name, value), [token, nudged]);
      seen[token] = compare(plain, await settledShot(page, false), `sensitivity${token}`).pixels;
      await page.evaluate(name => document.documentElement.style.removeProperty(name), token);
    }
    const back = compare(plain, await settledShot(page, false)).pixels;
    t.measure('2.3c sensitivity: differing pixels after one step on a token', { ...seen, restored: back });
    for (const [token, pixels] of Object.entries(seen)) assert.ok(pixels > 0, `${token} is drawn`);
    assert.equal(back, 0);
  });

  // ── 2.3d: stacking scale ──────────────────────────────────────────────────────────────────────────────────────────
  const STACK_TOKENS = { '--lm-z-raised': '1', '--lm-z-sticky': '20', '--lm-z-popover': '30', '--lm-z-menu': '40', '--lm-z-display': '60', '--lm-z-toast': '70', '--lm-z-modal': '80' };
  // One probe per layer index.css sets, with its z-index today.
  const LAYERS = {
    'account menu': ['<div data-probe="account menu" class="account-menu"></div>', '40'],
    'account modal': ['<div data-probe="account modal" class="account-modal"></div>', '80'],
    'racks toolbar': ['<div data-probe="racks toolbar" class="racks-toolbar"></div>', '20'],
    '+N chip': ['<div class="floor-unit" data-more><div data-probe="+N chip" class="floor-more"></div></div>', '1'],
    '+N list': ['<div data-probe="+N list" class="floor-more-list"></div>', '30'],
    'shelves with an open +N list': ['<div data-probe="shelves with an open +N list" class="rack-shelves"><div class="floor-more" data-open></div></div>', '20'],
    'toast region': ['<div data-probe="toast region" class="toast-region"></div>', '70'],
    'lab display': ['<div data-probe="lab display" class="lab-display"></div>', '60'],
    'lab display notice': ['<div data-probe="lab display notice" class="lab-display-narrow"></div>', '60'],
  };

  await t.check('2.3d: the stacking tokens are declared with today\'s values, documented, and every z-index in index.css uses one', async () => {
    const { table, declared } = tokenBlock(sourceOf(afterTree), /--lm-z-/);
    assert.deepEqual(declared, STACK_TOKENS, ':root');
    assert.deepEqual(table, STACK_TOKENS, 'the comment table');
    const zIndexes = text => pages.after.evaluate(source => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(source);
      const out = [];
      const walk = (rules, context) => {
        for (const rule of rules) {
          if (rule instanceof CSSStyleRule && rule.style.getPropertyValue('z-index')) out.push([`${context}${rule.selectorText}`, rule.style.getPropertyValue('z-index')]);
          else if (rule.cssRules && !(rule instanceof CSSKeyframesRule)) walk(rule.cssRules, `@${rule.conditionText ?? ''} `);
        }
      };
      walk(sheet.cssRules, '');
      return out;
    }, text);
    const [was, is] = await Promise.all([zIndexes(sourceOf(beforeTree)), zIndexes(sourceOf(afterTree))]);
    t.measure('2.3d z-index declarations in index.css: before → after', Object.fromEntries(is.map(([selector, value], i) => [selector, `${was[i]?.[1]} → ${value}`])));
    assert.deepEqual(is.map(([selector]) => selector), was.map(([selector]) => selector), 'the same rules set a z-index');
    for (const [i, [selector, value]] of is.entries()) {
      const token = /^var\((--lm-z-[a-z]+)\)$/.exec(value)?.[1];
      assert.ok(token in STACK_TOKENS, `${selector}: ${value} is a stacking token`);
      assert.equal(STACK_TOKENS[token], was[i][1], `${selector}: ${token} is the value it had`);
    }
  });

  await t.check('2.3d: every layer index.css sets has the same computed style and z-index in both builds', async () => {
    const html = Object.values(LAYERS).map(([markup]) => markup).join('');
    const read = {};
    for (const side of ['before', 'after']) {
      await pages[side].setViewportSize({ width: 1440, height: HEIGHT });
      await visit(pages[side], '/?tab=dashboard', page => page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor());
      read[side] = await pages[side].evaluate(probeStyles, html);
    }
    for (const [layer, [, z]] of Object.entries(LAYERS)) {
      const differing = Object.keys(read.before[layer]).filter(name => read.before[layer][name] !== read.after[layer][name]);
      assert.deepEqual(differing, [], `${layer}: every computed property is the same`);
      assert.equal(read.after[layer]['z-index'], z, `${layer}: z-index`);
    }
    t.measure('2.3d computed z-index per layer', Object.fromEntries(Object.keys(LAYERS).map(layer => [layer, read.after[layer]['z-index']])));
  });

  await t.check('2.3d: the account menu is on top because of its token (--lm-z-menu: 0 puts its click-away layer over it)', async () => {
    const page = pages.after;
    await page.bringToFront();
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await STATES.find(state => state.name === 'account-menu').open(page);
    const on = await page.evaluate(hitTest, ['.account-menu']);
    await page.evaluate(() => document.documentElement.style.setProperty('--lm-z-menu', '0'));
    const lowered = await page.evaluate(hitTest, ['.account-menu']);
    await page.evaluate(() => document.documentElement.style.removeProperty('--lm-z-menu'));
    const restored = await page.evaluate(hitTest, ['.account-menu']);
    t.measure('2.3d sensitivity: what is on top of the account menu', { token: on.hit, '--lm-z-menu: 0': lowered.hit, restored: restored.hit });
    assert.equal(on.inside, true);
    assert.equal(lowered.inside, false, 'with the token at 0 the menu is under its click-away layer');
    assert.equal(restored.inside, true);
  });
}
