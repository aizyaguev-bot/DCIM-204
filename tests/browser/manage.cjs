// The Equipment page (?tab=inventory; frontend/src/equipment/), which took the place of Manage. One-place spec v2 §M; v1 WP-6 on Type = Servers.
// Fixture: DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1 POWER_PROTECTED_OUTLETS=pdu1:4, fresh. Local fixture only; nothing is
// written to a PDU or KVM (the fixture's devices are database rows).
//
//  M-1  every number of the rail equals buildLabIndex and the Lab page's own model (buildMap), both run here (dynamic import)
//       on the same API responses, and every list has exactly that many lines
//  M-2  show=not-in-lm: ITEM-0044, ITEM-0043 (with its reason), ITEM-0033, "optn85, Only monitored"; not ITEM-0040 or OPT300;
//       the mismatch banner; 3D-only PDU / KVM rows have a disabled checkbox
//  M-3  the box in the heading chooses what is shown, at most 50, and says so; Shift takes a range; the bar of the chosen ones
//  M-4  every row opens its item's window (server, PDU, unit, 3D record, rack, cooling), by its name, by the row and by its menu
//  M-5  Type = Servers: its columns, power filter, sort, search, count, file; coverage lists equal Connections'
//  M-6  show=free-ports and show=unplaced; an outlet without a name that draws power is not free, a spare one that draws none is
//  M-7  Viewer: no checkboxes, no server address, no SSH, no CSV, no Add, no Deleted, nothing to edit; Operator: CSV, and
//       what needs the Admin role is off and says so
//  M-8  the owner menu writes every key of the server (ownerWriteKeys); the message about it covers neither the last line
//       nor the buttons of a question in a low window; by keyboard the button keeps its place while the owner is saved, and
//       when its line leaves the list the next line's button has it
//  M-9  live: another context moves a server; the table follows
//  M-10 Admin bulk delete: a monitor, a unit and a stored unit, typed "3"; gone for another account within 5 s; show=deleted
//       lists them; Restore all brings them back. With the 3D on, also of 5 (cart, ladder, a JSON opt, a JSON equip, optn85):
//       gone from Equipment, the TV and the twin
//  M-11 show=deleted: the servers removed before this release with the log; a row opens the removed server's window
//  M-12 Add, Server adds a server on Rack-05 and its window opens
//  M-13 no horizontal page scroll at 1440, 1280, 1024, 390 and 375 px
//  M-14 the address of a server is changed in its line: Escape leaves it, a refusal (also of an empty field) says why and keeps
//       what was typed, a save is seen by another account; an address that somebody else saved while the form was open is told
//       and only replaced by a second Save
//  M-15 a Restore on a list that another session changed meanwhile is refused, the list is read again, and then it works
//  M-16 a phone: the lists are behind the title, a row has two lines, its menu changes the owner, several can be chosen; the
//       message about the owner covers neither their bar nor the buttons of a question
//  M-17 every button and link with words on it is called by these words first, so it can be pressed by voice
const { chromium } = require('playwright');
// The 3D twin is switched off (frontend/src/twinLinks.js TWIN_ENABLED false): the page then has no 3D-only rows and no
// mismatch banner; the 3D steps below run only while it is on.
const TWIN = /export const TWIN_ENABLED = true;/.test(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../frontend/src/twinLinks.js'), 'utf8'));
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9840';
const PASSWORD = 'test-password-123';
const LIVE_MS = 7500;   // "within 5 s" plus the page's own poll of the change feed
const SRC = path.join(__dirname, '..', '..', 'frontend', 'src');
const mod = p => import(pathToFileURL(path.join(SRC, p)).href);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const words = text => text.replace(/\s+/g, ' ').trim();

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], passed = [], notes = [];
  let release = () => {};   // lets a request go that a check holds (M-8)
  async function session(username, viewport = { width: 1440, height: 1000 }) {
    const context = await browser.newContext({ viewport, acceptDownloads: true });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch { /* ignore */ } });
    await context.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
    const login = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(login.status(), 200, `${username} signs in`);
    const csrf = (await login.json()).csrf_token;
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push(`${username} native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    return { context, csrf, page, username };
  }
  const json = async (s, p) => { const r = await s.context.request.get(origin + p); assert.equal(r.status(), 200, `GET ${p}`); return r.json(); };
  const equipment = async (s, query = '') => {
    await s.page.goto(`${origin}/?tab=inventory${query ? `&${query}` : ''}`);
    await s.page.locator('main[data-page="equipment"] .eq-body[aria-busy="false"]').waitFor({ timeout: 30000 });
    if (/show=deleted/.test(query)) await s.page.locator('.eq-gone [role="status"]').waitFor({ state: 'detached', timeout: 15000 });
    return s.page;
  };
  const rowOf = (page, uid) => page.locator(`[data-uid="${uid}"]`);
  const cell = (page, uid, name) => rowOf(page, uid).locator(`[data-c="${name}"]`);
  const text = async locator => words(await locator.innerText());
  const shownUids = page => page.locator('[data-list="manage"] [data-uid], [data-list="servers"] [data-uid]').evaluateAll(els => els.map(e => e.dataset.uid));
  const lines = page => page.locator('.eq-body tr[data-uid]').count();
  const chip = (page, id) => page.locator(`[data-chip="${id}"]`);
  const chipCount = async (page, id) => Number(await text(chip(page, id).locator('em')));
  const search = page => page.getByRole('combobox', { name: 'Search the lab' });
  // A menu stands beside the page, not in the row that opened it.
  const menuOf = page => page.locator('[role="menu"]');
  const pick = async (page, id) => { await menuOf(page).locator(`[data-item="${id}"]`).click(); await menuOf(page).waitFor({ state: 'detached' }); };
  // A message about what was just done (window/window.css) stays up to 15 s: it must not lie on what is pressed next.
  const uncovered = async (page, css, what) => {
    const under = await page.evaluate(sel => {
      const box = document.querySelector('.lab-toast')?.getBoundingClientRect(), bar = document.querySelector('.sh-bar')?.getBoundingClientRect().bottom ?? 0;
      const top = (e, r) => (e.closest('[aria-modal="true"], [data-window]') ? r.top : Math.max(r.top, bar));      // what is scrolled behind the bar cannot be pressed anyway
      return box ? [...document.querySelectorAll(sel)].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.left < box.right && r.right > box.left && top(e, r) < Math.min(box.bottom, r.bottom) && r.bottom > box.top; }).map(e => { const at = r => `${Math.round(r.top)} to ${Math.round(r.bottom)}`; return `${(e.innerText.trim() || e.id || e.tagName).split(/\s/)[0]} at ${at(e.getBoundingClientRect())}, the message at ${at(box)}, scrolled ${Math.round(window.scrollY)} of ${document.documentElement.scrollHeight - window.innerHeight}`; }) : null;
    }, css);
    if (under === null) notes.push(`the message was gone before ${what} was looked at`); else assert.deepEqual(under, [], `a message lies on ${what}`);
  };
  const items = page => menuOf(page).locator('[role="menuitem"]').evaluateAll(els => els.map(e => ({ id: e.dataset.item.split(':')[0], says: e.innerText.replace(/\s+/g, ' ').trim(), off: e.getAttribute('aria-disabled') === 'true' })));
  const actions = async (page, uid, name) => { await rowOf(page, uid).hover(); await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click(); await menuOf(page).waitFor(); };
  const closed = page => page.locator('[data-window]').waitFor({ state: 'detached', timeout: 10000 });
  // Buttons and links whose name (aria-label) does not start with the words that are seen on them.
  const misnamed = page => page.locator('main :is(button, a)[aria-label]').evaluateAll(els => { const say = text => text.replace(/\s+/g, ' ').trim().toLowerCase();
    return els.filter(e => e.getClientRects().length && !say(e.getAttribute('aria-label')).startsWith(say(e.innerText))).map(e => `"${say(e.innerText)}" is called "${e.getAttribute('aria-label')}"`); });
  const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

  // What the page builds, built here from the same API responses: the record index (frontend/src/lab/labIndex.js) and the
  // Lab page's model (frontend/src/map/mapModel.js).
  async function expected(s, role) {
    const [{ buildLabIndex }, { hiddenSet }, floors, model] = await Promise.all([mod('lab/labIndex.js'), mod('api/removedServers.js'), mod('components/racks/floors.js'), mod('map/mapModel.js')]);
    const devices = await json(s, '/api/devices/');
    floors.setStorageRacks(floors.storageRacksFromDevices(devices));
    const status = async (kind, id) => { const r = await s.context.request.get(`${origin}/api/${kind}s/${id}/status`); return r.ok() ? r.json() : { device_id: id, requestFailed: true }; };
    const pduStatuses = {}, kvmStatuses = {};
    for (const d of devices) {
      if (d.kind === 'pdu') pduStatuses[d.id] = await status('pdu', d.id);
      if (d.kind === 'kvm') kvmStatuses[d.id] = await status('kvm', d.id);
    }
    const removed = await json(s, '/api/removed-servers');
    const data = { devices, pduStatuses, kvmStatuses, maintenance: await json(s, '/api/pdus/maintenance'), locations: await json(s, '/api/devices/locations'),
      rackItems: await json(s, '/api/rack-items'), owners: await json(s, '/api/opt-owners'), switches: await json(s, '/api/switch-assignments'),
      monitoring: await json(s, '/api/monitoring'), chillers: await json(s, '/api/chillers'), twin: { data: await json(s, '/api/twin-data') },
      removed, hidden: hiddenSet(removed) };
    const map = model.buildMap(data, { operate: role !== 'viewer' });
    return { index: buildLabIndex(data, role, { twin: TWIN }), map, look: model.serversNeedLook(map).length + model.devicesNeedLook(map).length };
  }

  try {
    const admin = await session('admin'), operator = await session('operator'), viewer = await session('viewer');
    assert.equal((await json(admin, '/api/version')).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    assert.ok((await json(admin, '/api/devices/')).some(d => d.id === 'pdu8'), 'Start the fixture with DCIM_FIXTURE_ONE_PLACE=1 (PDU-Rack-08 is missing)');

    // ── M-1 the rail's numbers = buildLabIndex and buildMap on the same responses, and every list has that many lines ──
    let page = await equipment(admin);
    const { index, map, look } = await expected(admin, 'admin');
    const kinds = ['server', 'unit', 'pdu', 'kvm', 'rack', 'cooling'], gaps = ['maybe-gone', 'no-location', 'single-feed', 'missing-kvm', 'missing-pdu', 'not-in-lm'];
    const want = { all: index.counts.total, ...Object.fromEntries(kinds.map(k => [k, index.counts.types[k] || 0])), unreachable: look,
      ...Object.fromEntries(gaps.map(id => [id, index.counts.problems[id] || 0])), 'no-owner': map.servers.filter(s => !s.owner).length, 'free-ports': map.totals.freeOutlets + map.totals.freePorts };
    assert.equal(want.server, map.totals.servers, 'the two models know the same servers');
    try {
      await page.waitForFunction(w => Object.entries(w).every(([id, n]) => Number(document.querySelector(`[data-chip="${id}"] em`)?.textContent) === n), want, { timeout: 20000 });
    } catch {
      assert.deepEqual(Object.fromEntries(await Promise.all(Object.keys(want).map(async id => [id, await chipCount(page, id)]))), want, 'the numbers of the rail');
    }
    for (const id of Object.keys(want)) {
      await chip(page, id).click();
      await page.locator(`[data-chip="${id}"][aria-current="page"]`).waitFor();
      assert.equal(id === 'free-ports' ? await page.locator('.eq-cell.is-free').count() : await lines(page), want[id], `${id}: a line for each`);
      assert.match(await text(page.locator('h1')), new RegExp(` ${want[id]}$`), `${id}: and the heading says how many`);
    }
    passed.push(`M-1 every number of the rail (${Object.entries(want).map(([id, n]) => `${id} ${n}`).join(', ')}) equals buildLabIndex and the Lab page's model on the same API responses; each list has that many lines`);

    // ── M-2 not-in-lm ──
    page = await equipment(admin, 'show=not-in-lm');
    let uids = await shownUids(page);
    if (!TWIN) {
      assert.ok(!uids.some(u => u.startsWith('twin:')), `no 3D-only rows while the 3D is off: ${uids.join(', ')}`);
      assert.equal(await page.locator('[data-banner="mismatch"]').count(), 0, 'no 3D mismatch banner while the 3D is off');
    }
    if (TWIN) for (const uid of ['twin:ITEM-0044', 'twin:ITEM-0043', 'twin:ITEM-0033', 'server:optn85']) assert.ok(uids.includes(uid), `not-in-lm lists ${uid}`);
    else assert.deepEqual(uids, ['server:optn85']);
    for (const uid of ['twin:ITEM-0040', 'server:opt300', 'dev:pdu8']) assert.ok(!uids.includes(uid), `not-in-lm leaves out ${uid}`);
    if (TWIN) assert.match(await rowOf(page, 'twin:ITEM-0043').innerText(), /No KVM with id kvm-unit3 or name KVM-Unit-3 in Lab Manager/);
    assert.match(await text(rowOf(page, 'server:optn85')), /optn85 Only monitored/);
    if (TWIN) assert.match(await page.locator('[data-banner="mismatch"]').innerText(), /lab-data\.json PDU\/KVM ids do not match Lab Manager \(10 of 11\)/);
    for (const uid of TWIN ? ['twin:ITEM-0033', 'twin:ITEM-0043'] : []) {
      const box = rowOf(page, uid).locator('input[type="checkbox"]');
      assert.equal(await box.isDisabled(), true, `${uid}: a 3D PDU / KVM row cannot be selected`);
      assert.match(await box.locator('..').getAttribute('title'), /3D PDU and KVM records are never bulk-selected/);
    }
    if (TWIN) assert.equal(await rowOf(page, 'twin:ITEM-0044').locator('input[type="checkbox"]').isDisabled(), false);
    // OPT300 is the computer unit u-pc300: one row that says so, stands where the unit is, and opens the unit window
    page = await equipment(admin, 'q=opt300');
    assert.deepEqual(await shownUids(page), ['server:opt32', 'server:opt300'], 'itself, once, and the server on whose floor it stands');
    assert.match(await text(rowOf(page, 'server:opt300')), /OPT300 Also a unit/);
    assert.equal(await text(cell(page, 'server:opt300', 'place')), 'Rack-03, floor 2', 'where its unit is');
    await rowOf(page, 'server:opt300').locator('.eq-name').click();
    await page.locator('[data-window="unit"]').waitFor({ timeout: 15000 });
    await page.keyboard.press('Escape');
    await closed(page);
    passed.push(`M-2 show=not-in-lm lists "optn85, Only monitored"${TWIN ? ', ITEM-0044, ITEM-0043 ("No KVM with id kvm-unit3 or name KVM-Unit-3 in Lab Manager") and ITEM-0033; the mismatch banner (10 of 11); 3D PDU/KVM rows have a disabled checkbox' : ' and nothing of the 3D'}; not ITEM-0040 or OPT300, which is one row and opens its unit`);

    // ── M-3 choosing several ──
    page = await equipment(admin);
    const all = page.locator('[data-action="select-all"]'), bulk = page.locator('[data-bulk]'), ticked = () => page.locator('input[data-select]:checked').count();
    assert.ok(want.all > 50, 'the fixture has more than 50 rows');
    await all.click();
    assert.match(await text(bulk), /^50 selected Delete Cancel$/, 'never more than 50 at once');
    await page.getByText('The first 50 are chosen: that many can be deleted at once.').waitFor();
    assert.equal(await ticked(), 50);
    await bulk.getByRole('button', { name: 'Cancel' }).click();
    await bulk.waitFor({ state: 'detached' });
    assert.equal(await ticked(), 0);
    page = await equipment(admin, 'show=maybe-gone');
    const n = await lines(page);
    assert.ok(n > 3 && n <= 50, `${n} rows may be gone`);
    await all.click();
    assert.match(await text(bulk), new RegExp(`^${n} selected`));
    assert.equal(await ticked(), n);
    await all.click();
    await bulk.waitFor({ state: 'detached' });
    const boxes = page.locator('input[data-select]');
    await boxes.nth(0).check();
    await boxes.nth(2).click({ modifiers: ['Shift'] });
    assert.match(await text(bulk), /^3 selected/, 'Shift takes the rows between two ticks');
    await search(page).fill('optn85');
    await page.waitForFunction(() => document.querySelectorAll('tr[data-uid]').length === 1);
    assert.match(await text(bulk), /^3 selected, 3 not shown/, 'what a search hides stays chosen, and the bar says so');
    await bulk.getByRole('button', { name: 'Cancel' }).click();
    await bulk.waitFor({ state: 'detached' });
    // the lines of a folded group are not on the screen: neither the heading's box nor a range chooses them
    page = await equipment(admin);
    const fold = name => page.locator('.eq-g button').filter({ hasText: new RegExp(`^${name}\\d`) }).click();
    await page.locator('input[data-select="unit:u-tray53"]').check();
    await fold('Servers'); await fold('Units');
    assert.match(await text(bulk), /^1 selected, 1 not shown/, 'chosen before its group was folded');
    await all.click();
    const open = await lines(page);
    assert.equal(await ticked(), open);
    assert.match(await text(bulk), new RegExp(`^${open + 1} selected, 1 not shown`));
    await bulk.getByRole('button', { name: 'Cancel' }).click();
    await fold('Servers');
    await page.locator('input[data-select^="server:"]').last().check();
    await page.locator('input[data-select^="dev:"]').first().click({ modifiers: ['Shift'] });
    assert.match(await text(bulk), /^2 selected Delete/, 'the units between them are folded');
    await bulk.getByRole('button', { name: 'Cancel' }).click();
    await bulk.waitFor({ state: 'detached' });
    passed.push(`M-3 the box in the heading chooses every row that is shown (${n} of "Maybe gone"), at most 50 (of ${want.all}); a second click and Cancel empty it; Shift takes a range; chosen rows a search or a folded group hides are counted, and the lines of a folded group are never chosen`);

    // ── M-4 every row opens its window ──
    page = await equipment(admin);
    for (const [uid, kind] of [['server:opt11', 'server'], ['dev:pdu5', 'pdu'], ['dev:kvm2', 'kvm'], ['unit:u-tray53', 'unit'], ...(TWIN ? [['twin:ITEM-0044', 'twin']] : []), ['rack:Rack-05', 'rack'], ['cooling:ch5', 'cooling']]) {
      await rowOf(page, uid).locator('.eq-name').click();
      await page.locator(`[data-window="${kind}"]`).waitFor({ timeout: 15000 });
      await page.keyboard.press('Escape');
      await closed(page);
    }
    // its menu's Open does the same; a click on the row itself too
    await rowOf(page, 'server:opt13').locator('[data-c="place"]').click();
    await page.locator('[data-window="server"] h2', { hasText: 'OPT13' }).waitFor();
    await page.keyboard.press('Escape');
    await closed(page);
    await actions(page, 'server:opt12', 'OPT12');
    assert.deepEqual((await items(page)).map(i => i.id), ['open', 'map', ...(TWIN ? ['3d'] : []), 'console', 'ssh', 'delete']);
    await pick(page, 'open');
    await page.locator('[data-window="server"] h2', { hasText: 'OPT12' }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('srv'), 'opt12');
    await page.keyboard.press('Escape');
    await closed(page);
    await actions(page, 'unit:u-tray53', 'Tray 53');
    assert.deepEqual((await items(page)).map(i => i.id), ['open', 'map', 'delete'], 'a unit has no console and no SSH');
    await pick(page, 'map');
    await page.locator('.lab[data-view] [data-floor="Rack-05.3"], .dock').first().waitFor({ timeout: 20000 });
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'lab', 'Show on the map goes to the Lab page');
    await page.goBack();
    await page.locator('main[data-page="equipment"]').waitFor({ timeout: 15000 });
    passed.push(`M-4 a server, PDU, KVM, unit${TWIN ? ', 3D record' : ''}, rack and cooling row each open their window by the name (Escape closes), a server by its row and its menu too; the menu has Open, Show on the map${TWIN ? ', Show in 3D' : ''}, Open console, SSH, Delete`);

    // ── M-5 Type = Servers ──
    page = await equipment(operator, 'type=server');
    const heads = (await page.locator('[data-list="servers"] thead th button').allInnerTexts()).map(words);
    assert.deepEqual(heads, ['Name', 'Status', 'Place', 'Owner', 'Power', 'Outlet', 'Console port', 'Switch port', 'Address', 'Unit']);
    // what had a column of its own before: PDU and its address, SSH
    assert.equal(await cell(page, 'server:opt11', 'outlet').getAttribute('title'), 'PDU 01 outlet 1', 'the PDU of an outlet is said');
    assert.equal(await rowOf(page, 'server:opt11').getByRole('button', { name: /SSH/ }).count() + await rowOf(page, 'server:opt11').getByRole('link', { name: /SSH/ }).count(), 1, 'SSH is at the end of the row');
    const total = map.totals.servers, heading = () => text(page.locator('h1'));
    assert.equal(await heading(), `Servers ${total}`);
    const choose = async (action, id) => { await page.locator(`[data-action="${action}"]`).click(); await pick(page, id); };
    await choose('power', 'off');
    const off = await page.locator('[data-list="servers"] tbody [data-c="power"]').evaluateAll(tds => tds.map(td => td.innerText.trim()));
    assert.ok(off.length > 0 && off.every(s => /^Off$| off$/.test(s)), `power filter: ${off}`);
    assert.equal(off.length, map.filters.find(f => f.key === 'off').n, 'as many as the Lab page finds');
    assert.equal(await heading(), `Servers ${off.length} of ${total}`);
    await choose('power', 'any');
    assert.equal(await heading(), `Servers ${total}`);
    // sorting: the largest first, then the smallest, what has no number last both ways, then the lab's own order again
    const order = await shownUids(page), sortBy = name => page.locator('[data-list="servers"] thead').getByRole('button', { name, exact: true }).click();
    const watts = () => page.locator('[data-list="servers"] tbody [data-c="power"]').evaluateAll(tds => tds.map(td => td.innerText.trim())).then(list => list.map(t => (/^\d+ W$/.test(t) ? parseInt(t, 10) : t === 'Off' ? 0 : null)));
    const sorted = (list, dir) => { const known = list.filter(v => v != null); assert.deepEqual(list, [...[...known].sort((a, b) => dir * (a - b)), ...list.filter(v => v == null)]); return known.length; };
    await sortBy('Power');
    assert.ok(sorted(await watts(), -1) > 5, 'sorted by power, the largest first');
    assert.equal(await page.locator('th[aria-sort="descending"]').innerText().then(words), 'Power');
    await sortBy('Power');
    sorted(await watts(), 1);
    await sortBy('Power');
    assert.deepEqual(await shownUids(page), order, 'a third click brings the lab\'s order back');
    for (const [q, uid] of [['SW-01', 'server:opt11'], ['alice', 'server:opt53'], ['bob feed', 'server:opt53'], ['tray-053', 'server:opt53']]) {
      await search(page).fill(q);
      await page.waitForFunction(id => { const rows = [...document.querySelectorAll('[data-list="servers"] tbody tr[data-uid]')]; return rows.length === 1 && rows[0].dataset.uid === id; }, uid, { timeout: 5000 });
      assert.equal(new URL(page.url()).searchParams.get('q'), q, 'the search is in the address');
    }
    await search(page).fill('');
    await page.waitForFunction(count => document.querySelectorAll('[data-list="servers"] tbody tr[data-uid]').length === count, total);
    // the file holds what is shown, with the PDU and its address
    const file = async () => { const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="export"]').click()]); return { name: download.suggestedFilename(), rows: fs.readFileSync(await download.path(), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/) }; };
    const csv = await file(), titles = csv.rows[0].split(',');
    assert.match(csv.name, /^lab-server-\d{4}-\d{2}-\d{2}\.csv$/);
    assert.equal(csv.rows.length, total + 1, 'one line per server');
    for (const title of ['Name', 'Status', 'Rack', 'Floor', 'Owner', 'Power (W)', 'PDU', 'Outlet', 'PDU address', 'KVM', 'Console port', 'Switch port', 'Address']) assert.ok(titles.includes(title), `the file has ${title}: ${titles}`);
    assert.equal(csv.rows.find(r => r.startsWith('OPT11,')).split(',')[titles.indexOf('PDU address')], '192.0.2.1');
    // coverage lists: the same counts as Admin › Connections had (the servers that are not removed)
    const had = { 'missing-kvm': s => !s.kvm.length, 'missing-pdu': s => !s.pdu.length, 'single-feed': s => s.pdu.length === 1 };
    const removedKeys = new Set((await json(operator, '/api/removed-servers')).hidden);
    const conn = (await json(operator, '/api/devices/connections')).servers.filter(s => !removedKeys.has(s.key));
    for (const id of Object.keys(had)) {
      page = await equipment(operator, `type=server&show=${id}`);
      assert.deepEqual((await shownUids(page)).sort(), conn.filter(had[id]).map(s => `server:${s.key}`).sort(), `${id}: the servers Connections had`);
    }
    // One of two feeds is off: the server is on, and its row and the Power filter tell. That, a port in use, "+1", the names
    // and the arrow of a sorted heading are never cut, however wide the window is.
    const feed = async action => assert.equal((await admin.context.request.post(`${origin}/api/pdus/pdu5/outlets/3/power`, { headers: { 'x-dcim-csrf': admin.csrf }, data: { action } })).status(), 200, `outlet 3 of PDU 05 ${action}`);
    await feed('off');
    await operator.page.route('**/api/kvms/kvm1/status', async route => { const answer = await route.fetch(), body = await answer.json(); body.ports.find(p => p.number === 1).in_use = true; await route.fulfill({ response: answer, json: body }); });
    page = await equipment(operator, 'type=server');
    await page.waitForFunction(() => /in use/.test(document.querySelector('[data-uid="server:opt11"] [data-c="console"]')?.innerText), null, { timeout: 10000 });
    assert.equal(await text(cell(page, 'server:opt11', 'console')), 'Port 1 in use');
    assert.equal(await cell(page, 'server:opt11', 'console').getAttribute('title'), 'KVM 01 port 1, in use');
    await actions(page, 'server:opt11', 'OPT11');
    assert.equal((await items(page)).find(i => i.id === 'console').says, 'Open console In use KVM 01 port 1', 'its menu says it before the console is opened');
    await page.keyboard.press('Escape');
    assert.equal(await rowOf(page, 'server:opt11').getByRole('button', { name: 'Console of OPT11' }).getAttribute('title'), 'Console, KVM 01 port 1, in use');
    assert.equal(await text(cell(page, 'server:opt53', 'power')), '1 of 2 off');
    assert.match(await cell(page, 'server:opt53', 'power').getAttribute('title'), /outlet 3: off\nPDU 05 outlet 4: on, \d+ W$/);
    await choose('power', 'off');
    assert.ok((await shownUids(page)).includes('server:opt53'), 'Power, Off finds it, as on the Lab page');
    await choose('power', 'any');
    assert.ok(await page.locator('.eq-first > .k-dim').count() > 2, 'some cells say +1');
    for (const width of [1920, 1440, 1366, 1280, 1190]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise(drawn => requestAnimationFrame(() => requestAnimationFrame(drawn))));   // the columns of this width are drawn
      const cut = await page.locator('[data-list="servers"] tbody').evaluateAll(all => { const out = sel => all.flatMap(t => [...t.querySelectorAll(sel)]).filter(e => { const own = e.closest('td, th'), pad = parseFloat(getComputedStyle(own).paddingRight); return e.getBoundingClientRect().right > own.getBoundingClientRect().right - pad + 1; }).map(e => e.innerText);
        return [...out('.eq-first > .k-dim'), ...out('[data-c="console"] .k-warn'), ...out('[data-c="power"] span'), ...all.flatMap(t => [...t.querySelectorAll('.eq-name b, [data-c="switch"] .k-cut')]).filter(e => e.scrollWidth > e.clientWidth).map(e => e.innerText)]; });
      assert.deepEqual(cut, [], `${width} px: none of these is cut`);
      const headings = page.locator('[data-list="servers"] thead th button');
      for (let i = 0; i < await headings.count(); i++) {
        await headings.nth(i).click();
        const over = await headings.nth(i).evaluate(b => Math.round(b.querySelector('svg').getBoundingClientRect().right - b.closest('th').getBoundingClientRect().right));
        assert.ok(over <= 0, `${width} px: the arrow of ${words(await headings.nth(i).innerText())} is ${over} px outside its column`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.unroute('**/api/kvms/kvm1/status');
    await feed('on');
    passed.push(`M-5 Type = Servers: ${heads.join(', ')}; the PDU in the outlet's tooltip; power filter (${off.length} off, as on the Lab page), Power sorted both ways, search (switch, both owners, S/N of its unit; q= in the address), "${off.length} of ${total}"; the file has every column; a server with one of two feeds off says so and is found by Power, Off; nothing of that, of a port in use, of +1, of the names or of a sorted heading is cut at 1920 to 1190 px; missing-kvm, missing-pdu and single-feed equal Connections`);

    // ── M-6 free ports and unplaced ──
    // Every outlet of the fixture draws power, the one named Spare on PDU 05 too: it is not free. Then it draws none.
    page = await equipment(operator, 'show=free-ports');
    assert.equal(await rowOf(page, 'dev:pdu5').count(), 0, 'PDU 05 outlet 2 has no server, but draws power');
    const idle = body => { body.outlets.find(o => o.number === 2).watts = 0; return body; };
    await page.route('**/api/pdus/pdu5/status', async route => { const answer = await route.fetch(); await route.fulfill({ response: answer, json: idle(await answer.json()) }); });
    page = await equipment(operator, 'show=free-ports');
    // the ports without a name that /locations reports; an outlet that draws power, or whose reading is missing, is not free
    const emptyPorts = (await json(operator, '/api/devices/locations')).empty_ports;
    const freeBy = new Map(), drawing = [];
    for (const [kind, list] of Object.entries(emptyPorts)) for (const p of list) {
      const reading = kind === 'pdu' ? await json(operator, `/api/pdus/${p.device_id}/status`) : null;
      if (p.device_id === 'pdu5') idle(reading);
      const outlet = reading?.outlets?.find(o => String(o.number) === String(p.port));
      if (kind === 'pdu' && (!['on', 'off'].includes(outlet?.state) || outlet.watts > 0)) { drawing.push(`${p.device_name} outlet ${p.port}`); continue; }
      freeBy.set(p.device_id, { kind, name: p.device_name, ports: [...(freeBy.get(p.device_id)?.ports || []), String(p.port)] });
    }
    assert.deepEqual([freeBy.get('pdu5')?.ports, freeBy.has('kvm2')], [['2'], true], 'PDU 05 outlet 2 (Spare) and ports of KVM 02 are free');
    await page.waitForFunction(count => document.querySelectorAll('[data-list="free-ports"] [data-uid]').length === count, freeBy.size, { timeout: 15000 });
    for (const [id, f] of freeBy) {
      const line = page.locator(`[data-list="free-ports"] [data-uid="dev:${id}"]`);
      assert.ok((await text(line)).startsWith(f.name), id);
      assert.deepEqual(await line.locator('.eq-cell.is-free').evaluateAll(els => els.map(e => e.dataset.port)), f.ports, `${f.name}: its free numbers`);
      for (const port of f.ports) assert.match(await line.locator(`[data-port="${port}"]`).getAttribute('title'), /: Free$/);
    }
    const taken = page.locator('[data-uid="dev:kvm2"] [data-port="1"]');
    assert.equal(await taken.getAttribute('title'), 'Console port 1: OPT21', 'a taken one says by whom');
    await page.locator('[data-list="free-ports"] [data-uid="dev:kvm2"] .eq-name').click();
    await page.locator('[data-window="kvm"]').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('open'), 'dev:kvm2');
    await page.keyboard.press('Escape');
    await closed(page);
    await page.locator('[data-uid="dev:kvm2"] [data-port="3"]').click();
    await page.waitForFunction(() => new URL(window.location.href).searchParams.get('tab') === 'lab');
    await page.unroute('**/api/pdus/pdu5/status');
    page = await equipment(operator, 'type=server&show=unplaced');
    assert.deepEqual((await shownUids(page)).sort(), ['server:opt96', 'server:optn85']);
    assert.equal(await chip(page, 'no-location').getAttribute('aria-current'), 'page', 'unplaced is the No location list');
    passed.push(`M-6 show=free-ports lists every device with free ports as /locations reports them (${[...freeBy.values()].map(f => `${f.name}: ${f.ports.join(', ')}`).join('; ')})${drawing.length ? `, but not what draws power without a name (${drawing.join(', ')})` : ''}, says who has the others, and opens the device window; show=unplaced (v1 alias) lists opt96 and optn85`);

    // ── M-7 roles ──
    page = await equipment(viewer);
    assert.equal(await page.locator('input[data-select], [data-action="select-all"]').count(), 0, 'a Viewer has no checkboxes');
    assert.equal(await page.locator('[data-action="add"], [data-action="more"], [data-action="export"]').count(), 0, 'no Add, no files');
    assert.equal(await chip(page, 'deleted').count(), 0, 'no Deleted');
    assert.equal(await page.locator('td[data-c="address"], [data-action="owner"], [data-action="address"]').count(), 0, 'no server address, and nothing to edit');
    assert.match(await text(cell(page, 'dev:pdu1', 'details')), /^192\.0\.2\.1, /, 'device addresses stay (as Dashboard)');
    await actions(page, 'server:opt11', 'OPT11');
    assert.deepEqual((await items(page)).filter(i => i.off).map(i => [i.id, /Needs the (Operator|Admin) role/.test(i.says)]), [['console', true], ['ssh', true], ['delete', true]], 'what a Viewer may not do is off and says why');
    await page.keyboard.press('Escape');
    page = await equipment(viewer, 'type=server');
    assert.deepEqual((await page.locator('[data-list="servers"] thead th').allInnerTexts()).map(words).filter(h => /address|SSH/i.test(h)), [], 'no address or SSH column');
    assert.equal(await page.locator('[data-list="servers"] .eq-do').getByText('SSH').count(), 0, 'no SSH button');
    page = await equipment(viewer, 'type=pdu');
    assert.equal(await text(cell(page, 'dev:pdu1', 'address')), '192.0.2.1');
    page = await equipment(viewer, 'q=opt53');
    assert.ok(!(await page.locator('main').innerText()).includes('opt53'), 'the address is not said anywhere');
    page = await equipment(viewer, 'show=missing-kvm');
    assert.equal(await page.locator('td[data-c="address"]').count(), 0);
    await page.goto(`${origin}/?tab=inventory&show=deleted`);
    await page.locator('main[data-page="equipment"] .eq-body[aria-busy="false"]').waitFor();
    assert.equal(await page.locator('[data-view="deleted"]').count(), 0, 'a Viewer has no Deleted view');
    page = await equipment(operator);
    assert.equal(await page.getByRole('button', { name: 'Export CSV' }).isEnabled(), true, 'an Operator has CSV');
    const locked = rowOf(page, 'server:opt11').locator('input[data-select]');
    assert.deepEqual([await locked.isDisabled(), await locked.locator('..').getAttribute('title')], [true, 'Needs the Admin role'], 'an Operator cannot select a server');
    assert.equal(await rowOf(page, 'unit:u-tray53').locator('input[data-select]').isDisabled(), false, 'but can select a unit');
    const addMenu = async () => { await page.locator('[data-action="add"]').click(); const list = await page.getByRole('menu', { name: 'Add' }).locator('[role="menuitem"]').evaluateAll(els => els.map(e => [e.dataset.item, e.getAttribute('aria-disabled') === 'true' ? e.innerText.replace(/\s+/g, ' ').trim() : ''])); await page.keyboard.press('Escape'); return list; };
    assert.deepEqual(await addMenu(), [['server', ''], ['unit', ''], ['cooling', ''], ['pdu', 'PDU Needs the Admin role'], ['kvm', 'KVM Needs the Admin role'], ['rack', 'Rack Needs the Admin role']], 'Operator: servers, units and cooling units');
    page = await equipment(admin);
    assert.deepEqual(await addMenu(), ['server', 'unit', 'cooling', 'pdu', 'kvm', 'rack'].map(id => [id, '']), 'Admin: everything, Server first');
    passed.push('M-7 Viewer: no checkboxes, no server address (device addresses stay), no SSH, no CSV, no Add, no Deleted, nothing to edit, and a row\'s menu says what needs which role; Operator: CSV, Add with Server, Unit and Cooling unit, units selectable, servers "Needs the Admin role"; Admin: Add with PDU, KVM and Rack too');

    // ── M-8 the owner menu writes every key ──
    page = await equipment(operator, 'type=server');
    const owner = rowOf(page, 'server:opt53').locator('[data-action="owner"]');
    assert.equal(await text(owner), 'Alice Feed +1', 'its two feeds have two owners');
    assert.equal(await owner.getAttribute('title'), 'Its feeds have different owners. OPT53 (PSU1): Alice Feed, OPT53 (PSU2): Bob Feed');
    const puts = [];
    page.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/api/opt-owners')) puts.push(decodeURIComponent(new URL(r.url()).pathname)); });
    await owner.click();
    assert.equal(await text(menuOf(page).locator('[data-item="now"][aria-disabled="true"]')), 'Alice Feed Not in the list of engineers', 'an owner who cannot be chosen is still said');
    const people = menuOf(page).locator('[role="menuitem"]:not([data-item="none"]):not([aria-disabled="true"])');
    const person = await people.evaluateAll(els => els.map(e => e.innerText.trim())[0]);
    assert.ok(person, 'the engineers are in the menu');
    await people.filter({ hasText: person }).first().click();
    for (let i = 0; i < 50 && puts.length < 3; i++) await sleep(100);
    assert.deepEqual(puts, ['/api/opt-owners/opt53', '/api/opt-owners/opt53 (psu1)', '/api/opt-owners/opt53 (psu2)'], 'one PUT per key, never the unkeyed map');
    await page.waitForFunction(name => document.querySelector('[data-uid="server:opt53"] [data-action="owner"]')?.innerText.trim() === name, person, { timeout: LIVE_MS });
    const owners = await json(operator, '/api/opt-owners');
    for (const key of ['opt53', 'opt53 (psu1)', 'opt53 (psu2)']) assert.equal(owners[key], person, `${key} has the new owner`);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await uncovered(page, '[data-list="servers"] tbody:last-of-type tr', 'the last line of the list');
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.locator('[data-action="add"]').click();
    await pick(page, 'server');
    await page.locator('.racks-dialog.dlg .dlg-foot button').first().waitFor();
    await uncovered(page, '.racks-dialog :is(button, input, select)', 'a question in a low window');
    await page.keyboard.press('Escape');
    await page.locator('.racks-dialog').waitFor({ state: 'detached' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    // By keyboard, down the list of servers without an owner. The save is held, so that there is time to look.
    page = await equipment(operator, 'show=no-owner');
    const [here, next] = (await shownUids(page)).slice(0, 2), nameOf = uid => uid.split(':')[1].toUpperCase();
    const ownerOf = uid => rowOf(page, uid).locator('[data-action="owner"]'), hasFocus = locator => locator.evaluate(el => el === document.activeElement);
    const held = new Promise(done => { release = done; });
    await page.route('**/api/opt-owners/**', async route => { await held; await route.continue(); });
    await ownerOf(here).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menu', { name: `Owner of ${nameOf(here)}` }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.innerText.trim()), person, 'the menu starts at the first engineer');
    await page.keyboard.press('Enter');
    await page.locator('[data-action="owner"][aria-busy="true"]').waitFor();
    assert.deepEqual([await hasFocus(ownerOf(here)), await ownerOf(here).isEnabled(), await ownerOf(here).getAttribute('aria-label')], [true, true, `Saving. Change the owner of ${nameOf(here)}`], 'the button has the focus while the owner is saved');
    await page.keyboard.press('Enter');
    assert.equal(await menuOf(page).count(), 0, 'and a press opens nothing meanwhile');
    release();
    await rowOf(page, here).waitFor({ state: 'detached', timeout: LIVE_MS });
    assert.equal(await hasFocus(ownerOf(next)), true, `${nameOf(here)} has an owner and left the list: the focus is on the owner of ${nameOf(next)}, which stands in its place`);
    await page.unroute('**/api/opt-owners/**');
    await page.locator('.lab-toast', { hasText: `Owner of ${nameOf(here)} set to ${person}.` }).getByRole('button', { name: 'Undo' }).click();
    await rowOf(page, here).waitFor({ timeout: LIVE_MS });
    // In a list sorted by its owners the line goes to its new place, and the focus goes with it.
    page = await equipment(operator, 'type=server');
    await page.locator('thead').getByRole('button', { name: 'Owner', exact: true }).click();
    const place = async uid => (await shownUids(page)).indexOf(uid), was = await place(here);
    await ownerOf(here).focus();
    await page.keyboard.press('Enter');
    await menuOf(page).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(([uid, i]) => [...document.querySelectorAll('tr[data-uid]')].findIndex(e => e.dataset.uid === uid) !== i, [here, was], { timeout: LIVE_MS });
    await page.waitForFunction(([uid, who]) => document.querySelector(`[data-uid="${uid}"] [data-action="owner"]`)?.innerText.trim() === who, [here, person], { timeout: LIVE_MS });      // "Saving" until the site answered
    assert.deepEqual([await place(here) < was, await hasFocus(ownerOf(here)), await text(ownerOf(here))], [true, true, person], 'it moved up to the others with an owner');
    await page.locator('.lab-toast', { hasText: `Owner of ${nameOf(here)} set to ${person}.` }).getByRole('button', { name: 'Undo' }).click();
    await page.waitForFunction(uid => document.querySelector(`[data-uid="${uid}"] [data-action="owner"]`)?.innerText.trim() === 'No owner', here, { timeout: LIVE_MS });
    await page.locator('thead').getByRole('button', { name: 'Owner', exact: true }).click();
    await page.locator('thead').getByRole('button', { name: 'Owner', exact: true }).click();
    passed.push(`M-8 a click on the owner of OPT53 (two owners, both said) and on "${person}" writes it under opt53, opt53 (psu1) and opt53 (psu2) (three keyed PUTs); the message about it lies neither on the last line nor on the buttons of a question in a low window; by keyboard the button of ${nameOf(here)} keeps the focus and opens nothing while its owner is saved, then ${nameOf(next)} in its place has it (No owner), or it goes along to its new place (sorted by owner)`);

    // ── M-9 live: another context moves a server ──
    page = await equipment(viewer, 'type=server');
    assert.equal(await text(cell(page, 'server:opt41', 'place')), 'Rack-04, floor 1');
    const move = { server: 'opt41', target_server: 'opt42', target_ports: null, target_rack: null, target_slot: null, swap: true, units_follow: true };
    const preview = await (await admin.context.request.post(origin + '/api/devices/move-server', { headers: { 'x-dcim-csrf': admin.csrf }, data: { ...move, dry_run: true } })).json();
    const t0 = Date.now();
    const applied = await admin.context.request.post(origin + '/api/devices/move-server', { headers: { 'x-dcim-csrf': admin.csrf },
      data: { ...move, dry_run: false, ...(preview.plan_revision ? { plan_revision: preview.plan_revision } : {}) } });
    assert.equal(applied.status(), 200, await applied.text());
    await page.waitForFunction(() => document.querySelector('[data-server="opt41"] [data-c="place"]')?.innerText.trim() === 'Rack-04, floor 2', null, { timeout: LIVE_MS });
    passed.push(`M-9 another context swaps OPT41 and OPT42 (move-server); the Viewer's table shows OPT41 on floor 2 in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

    // ── M-10 Admin bulk delete; another account, the TV and the twin follow; Deleted, Restore all ──
    const dialog = p => p.locator('[data-dialog="delete"]');
    const previewed = p => p.waitForFunction(() => { const d = document.querySelector('[data-dialog="delete"]'); return d && d.getAttribute('aria-busy') === 'false' && d.querySelector('[data-list="items"]'); }, null, { timeout: 30000 });
    const vanish = (p, list, ms = LIVE_MS) => p.waitForFunction(ids => ids.every(uid => !document.querySelector(`[data-uid="${uid}"]`)), list, { timeout: ms });
    const appear = (p, list, ms = LIVE_MS) => p.waitForFunction(ids => ids.every(uid => document.querySelector(`[data-uid="${uid}"]`)), list, { timeout: ms });
    {
      const THREE = ['server:optn85', 'unit:u-old-nic', 'unit:storage-fixture'];
      const other = await equipment(operator);
      page = await equipment(admin);
      for (const uid of THREE) await rowOf(page, uid).locator('input[data-select]').check();
      await page.locator('[data-action="bulk-delete"]').click();
      await previewed(page);
      assert.match(await text(dialog(page).locator('h2')), /^Delete 3 items\?$/);
      assert.equal(await dialog(page).locator('[data-list="items"] > *').count(), 3);
      await page.keyboard.press('Escape');
      await dialog(page).waitFor({ state: 'detached' });
      assert.match(await text(bulk), /^3 selected/, 'Escape deletes nothing and keeps the choice');
      await page.locator('[data-action="bulk-delete"]').click();
      await previewed(page);
      assert.equal(await text(dialog(page).locator('label[for="lab-delete-confirm"]')), 'Type 3 to delete 3 items');
      assert.equal(await dialog(page).locator('[data-action="delete"]').isDisabled(), true, 'not before it is typed');
      await dialog(page).locator('#lab-delete-confirm').fill('3');
      await dialog(page).locator('[data-action="delete"]').click();
      const t1 = Date.now();
      await page.locator('.lab-toast', { hasText: 'Deleted 3 items' }).waitFor({ timeout: 15000 });
      await vanish(page, THREE);
      assert.equal(await bulk.count(), 0, 'nothing is chosen any more');
      await vanish(other, THREE);
      const seconds = ((Date.now() - t1) / 1000).toFixed(1);
      page = await equipment(admin, 'show=deleted');
      const batch = page.locator('[data-list="deleted"] tbody').filter({ hasText: 'optn85' }).first();
      await batch.waitFor({ timeout: 15000 });
      assert.deepEqual((await batch.locator('[data-entry]').evaluateAll(els => els.map(e => e.dataset.entry))).sort(), THREE.map(uid => uid).sort());
      assert.match(await text(batch.locator('tr[data-batch]')), /^3 items deleted together .*admin.* Restore all$/, 'what, when, by whom, and Restore all');
      // an Operator sees the delete, but a server in it comes back only with an Admin; nobody but an Admin deletes for good
      const seen = await equipment(operator, 'show=deleted'), theirs = seen.locator('[data-list="deleted"] tbody').filter({ hasText: 'optn85' }).first();
      assert.equal(await theirs.locator('[data-action="restore-batch"]').isDisabled(), true);
      await theirs.getByRole('button', { name: 'Actions for these 3 items' }).click();
      assert.deepEqual(await items(seen), [{ id: 'purge', says: 'Delete for good Needs the Admin role', off: true }]);
      await seen.keyboard.press('Escape');
      const list = await equipment(operator);
      await batch.locator('[data-action="restore-batch"]').click();
      await batch.locator('.eq-said', { hasText: /^Restored 3 items\./ }).waitFor({ timeout: 15000 });
      await appear(list, THREE);
      await page.waitForFunction(() => { const row = [...document.querySelectorAll('[data-list="deleted"] tbody')].find(b => b.innerText.includes('optn85')); return row && !row.querySelector('[data-action="restore-batch"]') && (row.innerText.match(/Restored on /g) || []).length === 3; }, null, { timeout: LIVE_MS });
      passed.push(`M-10 Admin chooses optn85, Old NIC and Spare switch; "Type 3 to delete 3 items"; gone for the Operator too in ${seconds} s; show=deleted says what, when and by whom; Restore all brings them back for both and says so at the line`);
    }
    if (TWIN) {
    const tv = viewer.page;
    await tv.goto(origin + '/?tab=display');
    await tv.locator('[data-testid="kpi-pdus"]').waitFor({ timeout: 30000 });
    await sleep(1500);
    const tvHad = (await tv.locator('body').innerText()).toLowerCase().includes('optn85');
    const twin = await admin.context.newPage();
    twin.on('pageerror', e => errors.push(`twin: ${e.message}`));
    await twin.goto(origin + '/twin/');
    await twin.waitForFunction(() => window.__twin?.S.live.connected && window.__twin.S.model?.items?.length, null, { timeout: 60000 });
    const FIVE = ['twin:ITEM-0044', 'twin:ITEM-0045', 'twin:ITEM-0049', 'twin:ITEM-0051', 'server:optn85'];
    const TWIN_IDS = ['ITEM-0044', 'ITEM-0045', 'ITEM-0049', 'ITEM-0051'];
    // the records the open twin draws now (it leaves out a 3D unit whose shelf holds a Lab Manager unit, such as SSD SA)
    const DRAWN = await twin.evaluate(ids => ids.filter(id => window.__twin.S.model.items.some(i => i.id === id)), TWIN_IDS);
    for (const id of ['ITEM-0044', 'ITEM-0045', 'ITEM-0049']) assert.ok(DRAWN.includes(id), `the twin has ${id}`);
    page = await equipment(admin, 'show=not-in-lm');
    for (const uid of FIVE) await rowOf(page, uid).locator('input[data-select]').check();
    assert.match(await text(bulk), /^5 selected/);
    await page.locator('[data-action="bulk-delete"]').click();
    await previewed(page);
    assert.equal(await dialog(page).locator('[data-list="items"] > *').count(), 5, 'all five are in the question (no signs of life)');
    assert.equal(await text(dialog(page).locator('label[for="lab-delete-confirm"]')), 'Type 5 to delete 5 items');
    await dialog(page).locator('#lab-delete-confirm').fill('5');
    await dialog(page).locator('[data-action="delete"]').click();
    const t1 = Date.now();
    await page.locator('.lab-toast', { hasText: 'Deleted 5 items' }).waitFor({ timeout: 15000 });
    await vanish(page, FIVE);
    const pageSeconds = (Date.now() - t1) / 1000;
    const other = await equipment(operator, 'show=not-in-lm');
    for (const uid of FIVE) assert.equal(await rowOf(other, uid).count(), 0, `${uid} is gone for another account too`);
    let tvText = 'TV: never listed optn85';
    if (tvHad) {
      await tv.waitForFunction(() => !document.body.innerText.toLowerCase().includes('optn85'), null, { timeout: LIVE_MS });
      tvText = `TV dropped optn85 in ${((Date.now() - t1) / 1000).toFixed(1)} s`;
    }
    let twinText;
    try {
      await twin.waitForFunction(ids => ids.every(id => !window.__twin.S.model.items.some(i => i.id === id)), DRAWN, { timeout: LIVE_MS });
      twinText = `the open twin dropped them in ${((Date.now() - t1) / 1000).toFixed(1)} s`;
    } catch {
      await twin.reload();
      await twin.waitForFunction(() => window.__twin?.S.model?.items?.length, null, { timeout: 60000 });
      assert.equal(await twin.evaluate(ids => ids.some(id => window.__twin.S.model.items.some(i => i.id === id)), TWIN_IDS), false, 'a reloaded twin has none of them');
      twinText = 'the open twin did not drop them live (lab-twin live re-read is WP-7); a reloaded twin has none';
      notes.push('M-10: the 3D twin page does not drop deleted records live yet (WP-7, lab-twin/app.js); after a reload it does.');
    }
    const ids = new Set(((await json(admin, '/api/twin-data')).items || []).map(i => i.id));
    assert.ok(TWIN_IDS.every(id => !ids.has(id)), 'gone from lab-data.json');
    // Deleted, Restore all
    page = await equipment(admin, 'show=deleted');
    const batch = page.locator('[data-list="deleted"] tbody').filter({ hasText: '5 items deleted together' }).first();
    await batch.waitFor({ timeout: 15000 });
    assert.deepEqual((await batch.locator('[data-entry]').evaluateAll(els => els.map(e => e.dataset.entry))).sort(), ['server:optn85', 'twin:ITEM-0044', 'twin:ITEM-0045', 'twin:ITEM-0049', 'twin:ITEM-0051']);
    assert.equal(await batch.locator('[data-action="restore-batch"]').isEnabled(), true, 'it can be restored');
    await batch.locator('[data-action="restore-batch"]').click();
    await batch.locator('.eq-said', { hasText: /^Restored 5 items\./ }).waitFor({ timeout: 15000 });
    page = await equipment(admin, 'show=not-in-lm');
    await appear(page, FIVE);
    const back = new Set(((await json(admin, '/api/twin-data')).items || []).map(i => i.id));
    assert.ok(TWIN_IDS.every(id => back.has(id)), 'the 3D records are back');
    await twin.close();
    passed.push(`M-10 with the 3D on: Admin selects the cart, the ladder, Opt207 (JSON opt), SSD SA (JSON equip) and optn85; "Type 5 to delete 5 items"; gone from Equipment in ${pageSeconds.toFixed(1)} s and for another account; ${tvText}; ${twinText}; show=deleted lists the batch's 5 entries; Restore all brings them back`);
    } else notes.push('M-10 of 3D records not run: the 3D twin is switched off');

    // ── M-11 the servers removed before this release ──
    page = await equipment(admin, 'show=deleted');
    const legacy = page.locator('[data-list="removed-servers"]');
    await legacy.waitFor({ timeout: 15000 });
    const legacyText = await text(legacy);
    for (const part of ['OPT74', 'OPT98', 'Fixture: the machine left the lab', 'PDU 07 outlet 4']) assert.ok(legacyText.includes(part), `the list shows ${part}`);
    assert.ok((await page.locator('[data-list="removed-servers-log"]').innerText()).includes('OPT74'), 'and the log');
    await search(page).fill('opt98');
    await page.locator('[data-removed-server="opt74"]').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-removed-server="opt98"]').count(), 1, 'the bar finds here too');
    await search(page).fill('');
    await legacy.getByRole('link', { name: 'OPT74', exact: true }).click();
    await page.locator('[data-window="server"] h2', { hasText: 'OPT74' }).waitFor({ timeout: 15000 });
    await page.keyboard.press('Escape');
    page = await equipment(operator, 'show=deleted');
    await page.locator('[data-view="deleted"] [data-list="removed-servers"]').waitFor();
    const restores = page.locator('[data-list="removed-servers"]').getByRole('button', { name: /^Restore/ });
    assert.ok(await restores.count() >= 2);
    assert.deepEqual([...new Set(await restores.evaluateAll(els => els.map(e => `${e.disabled} ${e.title}`)))], ['true Needs the Admin role'], 'an Operator cannot restore a removed server');
    assert.equal(await page.locator('[data-list="removed-servers-log"]').count(), 0, 'and has no log');
    passed.push('M-11 show=deleted: OPT74 and OPT98 (removed before this release) with when, by, reason, labels and the log, found by the bar; OPT74 opens its window; for an Operator Restore is off there and says why');

    // ── M-12 Add, Server on Rack-05; its window opens ──
    page = await equipment(admin);
    await page.locator('[data-action="add"]').click();
    await pick(page, 'server');
    const add = page.locator('[data-dialog="add-server"]');
    await add.waitFor();
    assert.equal(await text(add.locator('h2')), 'Add a server', 'no rack chosen');
    await add.getByLabel('Name', { exact: true }).fill('OPT58');
    await add.locator('label', { hasText: /^Rack-05, floor 2$/ }).click();
    await add.getByRole('button', { name: /^PDU 05 outlet 2(,|$)/ }).click();   // the outlet that feeds it: a person's choice, never a guess
    await add.locator('[data-action="add-server-save"]').click();
    await add.waitFor({ state: 'detached', timeout: 15000 });
    await page.locator('[data-window="server"] h2', { hasText: 'OPT58' }).waitFor({ timeout: 15000 });
    assert.equal(new URL(page.url()).searchParams.get('srv'), 'opt58');
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'inventory', 'over the Equipment page');
    await page.locator('[data-window="server"]').getByText('Rack-05, floor 2').first().waitFor({ timeout: 15000 });
    await page.keyboard.press('Escape');
    await rowOf(page, 'server:opt58').waitFor({ timeout: LIVE_MS });
    assert.equal(await text(cell(page, 'server:opt58', 'place')), 'Rack-05, floor 2');
    assert.match(await text(cell(page, 'server:opt58', 'details')), /^Outlet 2\b/, 'and the outlet that was chosen');
    passed.push('M-12 Add, Server (no rack chosen), Rack-05 floor 2, outlet 2, OPT58, Add server: the window of OPT58 opens over Equipment (Rack-05, floor 2), and the list has it');

    // ── M-13 no horizontal page scroll ──
    for (const width of [1440, 1280, 1024, 390, 375]) {
      await admin.page.setViewportSize({ width, height: 900 });
      for (const q of ['', 'type=server', 'show=deleted', 'show=not-in-lm', 'show=unreachable', 'show=free-ports']) {
        page = await equipment(admin, q);
        await sleep(200);
        assert.equal(await noHScroll(page), true, `no horizontal scroll at ${width} px (${q || 'All'})`);
      }
    }
    await admin.page.setViewportSize({ width: 1440, height: 1000 });
    passed.push('M-13 no horizontal page scroll at 1440, 1280, 1024, 390 and 375 px (All, Servers, Deleted, not-in-lm, Needs a look, free ports)');

    // ── M-14 the address in its line ──
    page = await equipment(operator, 'type=server');
    const other = await equipment(admin, 'type=server'), address = cell(page, 'server:opt90', 'address'), edit = address.getByRole('textbox');
    assert.equal(await text(address), 'No address');
    await address.locator('[data-action="address"]').click();
    assert.equal(await edit.evaluate(el => el === document.activeElement), true, 'the field has the focus');
    await edit.fill('opt90.never.saved');
    await page.keyboard.press('Escape');
    await edit.waitFor({ state: 'detached' });
    assert.equal(await text(address), 'No address', 'Escape saves nothing');
    await address.locator('[data-action="address"]').click();
    await edit.fill('');
    await page.keyboard.press('Enter');
    await address.getByRole('alert').getByText('Type an address or a DNS name.', { exact: true }).waitFor();
    assert.deepEqual([await edit.getAttribute('aria-invalid'), await edit.evaluate(el => el === document.activeElement)], ['true', true], 'an empty field is refused, and has the focus');
    await edit.fill('not an address!');
    await page.keyboard.press('Enter');
    await address.getByRole('alert').getByText('Enter a single IP address or DNS hostname', { exact: false }).waitFor({ timeout: 10000 });
    assert.equal(await edit.inputValue(), 'not an address!', 'a refusal keeps what was typed');
    await edit.fill('opt90.lab.test');
    await page.keyboard.press('Enter');
    await edit.waitFor({ state: 'detached', timeout: 10000 });
    assert.equal(await text(address), 'opt90.lab.test');
    await other.waitForFunction(() => document.querySelector('[data-uid="server:opt90"] [data-c="address"]')?.innerText.trim() === 'opt90.lab.test', null, { timeout: LIVE_MS });
    const monitorOf = async key => (await json(admin, '/api/monitoring')).targets.find(t => t.server_key === key);
    assert.equal((await monitorOf('opt90')).host, 'opt90.lab.test', 'the ping monitor has it');
    // Somebody else saves an address while the form is open: for a server that had one, and for one that had no monitor yet.
    const theirs = async (key, host) => {
      const now = await monitorOf(key), headers = { 'x-dcim-csrf': admin.csrf };
      const answer = now ? await admin.context.request.put(`${origin}/api/monitoring/targets/${now.id}`, { headers, data: { host, enabled: true, revision: now.revision } })
        : await admin.context.request.post(`${origin}/api/monitoring/targets`, { headers, data: { name: key.toUpperCase(), host, rack: '' } });
      assert.ok(answer.ok(), await answer.text());
    };
    assert.equal(await monitorOf('opt96'), undefined, 'nothing checks OPT96 yet');
    for (const key of ['opt12', 'opt96']) {
      const line = cell(page, `server:${key}`, 'address'), field = line.getByRole('textbox');
      await line.locator('[data-action="address"]').click();
      await field.fill(`${key}.mine.test`);
      await theirs(key, `${key}.theirs.test`);
      await page.keyboard.press('Enter');
      await line.getByRole('alert').getByText(`Its address is ${key}.theirs.test now: somebody else changed it meanwhile. Save again to replace that.`, { exact: true }).waitFor({ timeout: 10000 });
      assert.deepEqual([(await monitorOf(key)).host, await field.inputValue()], [`${key}.theirs.test`, `${key}.mine.test`], 'nothing was replaced, and the text is still there');
      await page.keyboard.press('Enter');
      await field.waitFor({ state: 'detached', timeout: 10000 });
      assert.equal((await monitorOf(key)).host, `${key}.mine.test`, 'a second Save, now that it was said, replaces it');
      assert.equal(await line.locator('[data-action="address"]').evaluate(el => el === document.activeElement), true, 'the focus is back on the address');
    }
    passed.push('M-14 the address of OPT90 in its line: Escape leaves it, an empty field and a refusal say why and keep the text, Enter saves it for the ping monitor, and another account sees it; an address that somebody else saved for OPT12 and OPT96 while the form was open is told, and replaced only by a second Save');

    // ── M-15 the Deleted list changed in another session ──
    const remove = async (s, id) => {
      const headers = { 'x-dcim-csrf': s.csrf }, targets = [{ kind: 'unit', id }];
      const plan = await (await s.context.request.post(origin + '/api/lab/delete', { headers, data: { targets, dry_run: true } })).json();
      const done = await s.context.request.post(origin + '/api/lab/delete', { headers, data: { targets, plan_revision: plan.plan_revision, reason: 'Fixture: sent back' } });
      assert.equal(done.status(), 200, await done.text());
    };
    await remove(operator, 'ci-7');
    page = await equipment(admin, 'show=deleted');
    const deleteOf = name => page.locator('[data-list="deleted"] tbody').filter({ hasText: name }).first(), mine = deleteOf('Switch 07');
    assert.match(await text(mine.locator('tr[data-batch]')), /^Switch 07 Unit .* operator Fixture: sent back Restore$/, 'what, when, by whom and why');
    await page.route(origin + '/api/changes', r => r.abort());         // the page is not told, so it keeps its list
    await remove(operator, 'ci-6');
    await mine.locator('[data-action="restore-batch"]').click();
    await mine.locator('.eq-said[role="alert"]', { hasText: /^Not restored\. The Deleted list was changed in another session/ }).waitFor({ timeout: 15000 });
    await deleteOf('Switch 06').waitFor({ timeout: 15000 });
    const placed = async id => Object.entries(await json(admin, '/api/rack-items')).find(([, list]) => Array.isArray(list) && list.some(i => i.id === id))?.[0] || null;
    assert.equal(await placed('ci-7'), null, 'nothing was restored');
    await page.unroute(origin + '/api/changes');
    for (const name of ['Switch 07', 'Switch 06']) {
      await deleteOf(name).locator('[data-action="restore-batch"]').click();
      await deleteOf(name).locator('.eq-said[role="status"]', { hasText: `Restored ${name}.` }).waitFor({ timeout: 15000 });
    }
    assert.deepEqual([await placed('ci-7'), await placed('ci-6')], ['Rack-07', 'Rack-06'], 'both are back in their racks');
    passed.push('M-15 a Restore on a list that another session changed meanwhile is refused at its line, the list is read again, and a second press restores');

    // ── M-16 a phone ──
    const phone = await session('operator', { width: 390, height: 844 });
    page = await equipment(phone);
    assert.equal(await page.locator('.eq-rail').count(), 0, 'no rail beside the list');
    await page.locator('[data-action="lists"]').click();
    const looks = (await items(page)).find(i => i.id === 'unreachable');
    await pick(page, 'unreachable');
    await page.waitForFunction(() => new URL(window.location.href).searchParams.get('show') === 'unreachable');
    assert.equal(await page.locator('.eq-list li[data-uid]').count(), Number(looks.says.match(/\d+$/)[0]), 'as many lines as its number says');
    await page.locator('[data-action="lists"]').click();
    await pick(page, 'server');
    const row = rowOf(page, 'server:opt22');
    assert.match(await text(row), /^OPT22 .*W Rack-02, floor 2, no owner Up/, 'name, power, place, owner and status in two lines');
    assert.deepEqual(await page.locator('.eq-list li[data-uid]').evaluateAll(els => els.map(e => e.getBoundingClientRect().height).filter(h => h < 44)), [], 'every line can be pressed with a finger');
    await page.getByRole('button', { name: 'Actions for OPT22', exact: true }).click();
    await menuOf(page).locator('[data-item="owner"]').click();
    await page.getByRole('menu', { name: 'Owner of OPT22' }).locator('[role="menuitem"]', { hasText: person }).first().click();
    await page.waitForFunction(name => document.querySelector('[data-uid="server:opt22"]')?.innerText.includes(name), person, { timeout: LIVE_MS });
    await page.locator('[data-action="lists"]').click();
    await pick(page, 'unit');
    await page.locator('[data-action="more"]').click();
    await pick(page, 'pick');
    await page.locator('input[data-select="unit:u-tray53"]').check();
    assert.match(await text(page.locator('[data-bulk]')), /^1 selected Delete Cancel$/);
    await uncovered(page, '[data-bulk]', 'the bar of the chosen lines');
    await page.locator('[data-bulk]').getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.locator('input[data-select]').count(), 0, 'Cancel puts the boxes away');
    await page.locator('[data-action="add"]').click();
    await pick(page, 'unit');
    await page.locator('.racks-dialog.dlg .dlg-foot button').first().waitFor();
    await uncovered(page, '.racks-dialog :is(button, input, select)', 'a question on a phone');
    passed.push(`M-16 on a phone the title is the menu of the lists, a row has two lines, its menu gave OPT22 to ${person}, and several can be chosen; the message about the owner lies neither on their bar nor on the buttons of a question`);

    // ── M-17 what is read out starts with what is seen ──
    page = await equipment(operator, 'type=server');
    const called = locator => locator.getAttribute('aria-label');
    assert.deepEqual([await called(page.locator('[data-action="rack"]')), await called(page.locator('[data-action="power"]'))], ['All racks. Show one rack only', 'Any power. Show by power state']);
    assert.deepEqual([await called(rowOf(page, 'server:opt14').locator('[data-action="owner"]')), await called(rowOf(page, 'server:opt53').locator('[data-action="owner"]')), await called(rowOf(page, 'server:opt11').locator('[data-action="address"]'))],
      ['No owner. Change the owner of OPT14', `${person}. Change the owner of OPT53`, 'opt11. Change the address of OPT11']);
    const seenLists = ['', 'type=server&rack=Rack-05', 'show=unreachable', 'show=free-ports', 'show=deleted'];
    for (const [s, q] of [...seenLists.map(q => [admin, q]), ...seenLists.map(q => [phone, q])]) assert.deepEqual(await misnamed(await equipment(s, q)), [], `${s === phone ? 'a phone' : 'a wide window'}, ${q || 'All'}`);
    page = await equipment(phone);
    assert.equal(await called(page.locator('[data-action="lists"]')), `${await text(page.locator('h1'))}. Choose another list`, 'the title is a button there');
    passed.push('M-17 the filters, the owners, the addresses, the numbers of the free ports, Restore and the title of a phone are called by the words that are seen on them, and then by what they do');

    assert.deepEqual(errors, [], 'no page errors or native dialogs');
    console.log(passed.map(p => `PASS ${p}`).join('\n'));
    if (notes.length) console.log(notes.map(p => `NOTE ${p}`).join('\n'));
    console.log(`manage.cjs: ${passed.length} checks passed`);
    await browser.close();
  } catch (e) {
    console.log(passed.map(p => `PASS ${p}`).join('\n'));
    console.error(e);
    if (errors.length) console.error(errors.join('\n'));
    release();
    await browser.close();
    process.exit(1);
  }
})();
