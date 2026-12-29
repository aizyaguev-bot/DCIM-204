// Who a server is: its name, its owner, its switch port, the units on its floor, and deleting it and bringing it back.
// Each from the server's window and from the Lab page's details band, which show the same server from the same parts.
// Fixture: DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1 (fresh). Every change is undone and checked at the end.
// ID-1 Rename: what it changes stands in the dialog while one types, and until Rename is pressed only dry runs are sent.
//      The window, and the band on the way back, move to the new name and never say that the server is gone.
// ID-2 A name that exists: nothing is renamed; "Swap with OPT13" opens the swap instead.
// ID-3 One choice of an owner is written under every feed, in order, never the whole list. Another person's map and the unit
//      on its floor show it within 5 s. No Undo to an owner who is not in the engineer list.
// ID-4 Undo of an owner puts back who it was, but not over a change made in another session meanwhile. Chosen with the
//      keyboard alone, the focus stays on the button, also while it saves.
// ID-5 A switch port is saved for both feeds; once that is said, the page can be left at once. When the list changed
//      meanwhile nothing is saved and the typed text stays.
// ID-6 Scan barcode puts a unit on the server's floor, Undo takes it out again; a server without a floor says why not.
// ID-7 Admin: Delete asks for the name; Undo; a deleted server's window is read only and Restore brings it back.
// ID-8 An Operator sees Delete with the reason why not, a Viewer nothing to change; both get 403 from the API.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9701';
const PASSWORD = 'test-password-123';
// The 3D twin is switched off (frontend/src/twinLinks.js); its part of ID-3 runs once it is on again.
const TWIN = /export const TWIN_ENABLED = true;/.test(readFileSync(path.join(__dirname, '../../frontend/src/twinLinks.js'), 'utf8'));

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  let switches0 = null;   // the switch ports to put back
  async function session(username, viewport = { width: 1440, height: 1000 }) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    // A request that was on its way while a route of the page was taken away has gone out already: continue() then refuses.
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue().catch(() => {}) : route.abort());
    const login = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(login.status(), 200, `${username} signs in`);
    const csrf = (await login.json()).csrf_token;
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push(`${username} native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    return { context, page, csrf, username };
  }
  const headers = (s, extra = {}) => ({ 'X-DCIM-CSRF': s.csrf, ...extra });
  const words = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const param = (page, name) => new URL(page.url()).searchParams.get(name);
  const toast = (page, text) => page.locator('.lab-toast').filter({ hasText: text });
  const undo = async message => message.getByRole('button', { name: 'Undo', exact: true }).click();
  // The server in its window over the Power page, and in the band of the Lab page.
  const win = page => page.locator('[data-window="server"]');
  const band = page => page.locator('section.dock[data-dock="server"]');
  const titled = (scope, name) => scope.locator('h2').filter({ hasText: new RegExp(`^${name}$`) });
  async function open(page, tab, key, name = key.toUpperCase(), extra = '') {
    await page.goto(`${origin}/?tab=${tab}&srv=${key}${extra}`);
    const scope = tab === 'lab' ? band(page) : win(page);
    await titled(scope, name).waitFor();
    return scope;
  }
  // One entry of a menu, by its first words. A refused one carries its reason in the name.
  const entry = (page, name) => page.getByRole('menu').getByRole('menuitem').filter({ hasText: new RegExp(`^${name}`) });
  async function more(page, scope, name) {
    await scope.getByRole('button', { name: /^More for / }).click();
    await entry(page, name).click();
  }
  // From now on: what the page said about the server that would mean it is gone.
  const watchGone = page => page.evaluate(() => {
    window.__gone = [];
    new MutationObserver(() => {
      const t = document.querySelector('[data-window="server"]')?.innerText || '';
      if (/No longer in the lab|No server is named|Not found|Not in the lab|Renamed to/.test(t)) window.__gone.push(t.slice(0, 80));
      if (document.querySelector('section.dock[data-dock="missing"]')) window.__gone.push('the band has no server');
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });

  try {
    const admin = await session('admin'), operator = await session('operator'), viewer = await session('viewer');
    const api = admin.context.request;
    assert.equal((await (await api.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    assert.ok((await (await api.get(origin + '/api/devices/')).json()).some(d => d.id === 'pdu8'), 'Start the fixture with DCIM_FIXTURE_ONE_PLACE=1');
    const get = async path => (await api.get(origin + path)).json();
    async function write(method, path, data, extra = {}) {
      const r = await api.fetch(origin + path, { method, headers: headers(admin, extra), data });
      assert.equal(r.status(), 200, `${method} ${path}: ${await r.text()}`);
      return r.json();
    }
    const owners = () => get('/api/opt-owners');
    const people = await get('/api/engineers');
    const engineer = name => { const e = people.find(p => p.name === name && p.active); assert.ok(e, `${name} is an engineer`); return e.id; };
    const setOwner = (key, name) => write('PUT', `/api/opt-owners/${encodeURIComponent(key)}`, { engineer_id: name ? engineer(name) : null });
    const server = async name => (await get('/api/devices/locations')).servers.find(s => s.name === name);
    const op = operator.page;

    // ── setup: OPT12's KVM port 2 is saved under its name (the KVM reports it), and OPT12 has an owner ──
    await write('PATCH', '/api/devices/direct-label', { device_id: 'kvm1', port: '2', label: 'OPT12', expected: '' });
    await setOwner('opt12', 'Eden Levi');
    switches0 = await get('/api/switch-assignments');

    // ── ID-1 Rename OPT12 to OPT12X in the window, and back in the band ──
    const sent = [];   // every write of the Operator's page: [method and path, body]
    op.on('request', r => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && !/\/api\/auth\//.test(r.url())) sent.push([`${r.method()} ${new URL(r.url()).pathname}`, r.postData() || '']); });
    const dry = ([, body]) => JSON.parse(body).dry_run === true;
    const rename = op.locator('[data-dialog="rename"]'), newName = rename.getByLabel('New name', { exact: true });
    const save = rename.getByRole('button', { name: 'Rename', exact: true });
    const change = async what => words(rename.locator(`[data-rename-preview] tr[data-what="${what}"]`));
    let w = await open(op, 'power', 'opt12');
    await more(op, w, 'Rename');
    await rename.waitFor();
    assert.equal(await newName.inputValue(), 'OPT12');
    assert.equal(await save.isDisabled(), true, 'its own name is nothing to save');
    await newName.fill('OPT12X');
    await rename.locator('[data-rename-preview] table').waitFor();
    assert.equal(await change('pdu 01 outlet 2'), 'PDU 01 outlet 2 OPT12 OPT12X');
    assert.equal(await change('kvm 01 port 2'), 'KVM 01 port 2 OPT12 OPT12X');
    assert.equal(await change('ping monitor'), 'Ping monitor OPT12 OPT12X');
    assert.equal(await change('place'), 'Place Rack-01, floor 2 Stays');
    assert.equal(await change('owner'), 'Owner Eden Levi Stays');
    assert.ok(sent.length > 0 && sent.every(s => s[0] === 'POST /api/devices/rename-opt' && dry(s)), `only previews were sent: ${JSON.stringify(sent)}`);
    await watchGone(op);
    sent.length = 0;
    await save.click();
    await rename.waitFor({ state: 'detached' });
    await titled(w, 'OPT12X').waitFor();
    assert.equal(param(op, 'srv'), 'opt12x', 'the address names the new key');
    await w.locator('[data-last-change]').getByText('Renamed OPT12 to OPT12X.', { exact: false }).waitFor();
    await toast(op, 'Renamed OPT12 to OPT12X.').waitFor();
    await op.waitForTimeout(1500);   // the live reload that follows
    assert.deepEqual(await op.evaluate(() => window.__gone), [], 'the window never showed the server as gone');
    assert.deepEqual(sent.map(([k, body]) => [k, !!JSON.parse(body).dry_run, JSON.parse(body).plan_revision?.length > 0]), [['POST /api/devices/rename-opt', false, true]], 'one rename, with the preview\'s plan_revision');
    const renamed = await server('OPT12X');
    assert.deepEqual([renamed.pdu.map(p => `${p.device_id}:${p.port}`), renamed.kvm.map(p => `${p.device_id}:${p.port}`)], [['pdu1:2'], ['kvm1:2']]);
    assert.equal(await server('OPT12'), undefined);
    assert.equal((await owners()).opt12x, 'Eden Levi', 'the owner follows');
    const b = await open(op, 'lab', 'opt12x');
    await watchGone(op);
    await more(op, b, 'Rename');
    await newName.fill('OPT12');
    await rename.locator('[data-rename-preview] table').waitFor();
    await save.click();
    await rename.waitFor({ state: 'detached' });
    await titled(b, 'OPT12').waitFor();
    assert.equal(param(op, 'srv'), 'opt12');
    await op.locator('[data-floor="Rack-01.2"][data-key="opt12"]').waitFor();   // its place on the map has the name
    await op.waitForTimeout(1000);
    assert.deepEqual(await op.evaluate(() => window.__gone), [], 'nor did the band');
    assert.ok(await server('OPT12'), 'OPT12 is back');
    assert.equal((await owners()).opt12, 'Eden Levi');
    checks.push('ID-1 Rename OPT12 to OPT12X in the window: while typing (dry runs only) the dialog lists PDU 01 outlet 2, KVM 01 port 2, the ping monitor, and that its place and owner stay; Rename sends one request with the plan_revision, the window goes to srv=opt12x and never says the server is gone; renamed back from the band in the same way');

    // ── ID-2 A name that already exists: swap with it ──
    sent.length = 0;
    w = await open(op, 'power', 'opt12');
    await more(op, w, 'Rename');
    await newName.fill('OPT13');
    await rename.getByRole('alert').getByText('OPT13 already exists. Swap the two servers instead, or choose another name.', { exact: false }).waitFor();
    assert.equal(await save.isDisabled(), true, 'nothing to save');
    await rename.getByRole('button', { name: 'Swap with OPT13', exact: true }).click();
    await rename.waitFor({ state: 'detached' });
    const move = op.locator('[data-dialog="server-move"]');
    await move.getByRole('heading', { name: 'Swap OPT12 and OPT13', exact: true }).waitFor();
    await move.getByRole('button', { name: 'Cancel', exact: true }).click();
    await move.waitFor({ state: 'detached' });
    await op.waitForTimeout(300);
    assert.ok(sent.length > 0 && sent.every(dry), `nothing was renamed or moved: ${JSON.stringify(sent)}`);
    checks.push('ID-2 Renaming OPT12 to OPT13 is refused ("OPT13 already exists"); "Swap with OPT13" opens the swap of the two; only dry runs were sent');

    // ── ID-3 The owner of the two-PSU OPT53: every key, and what others see within 5 s ──
    const map = viewer.page, tray = await viewer.context.newPage();
    tray.on('pageerror', e => errors.push(`viewer, unit: ${e.message}`));
    await map.goto(origin + '/?tab=lab');
    const onMap = name => map.locator('[data-floor="Rack-05.3"]').getByRole('button', { name: new RegExp(`^OPT53 .*\\b${name}\\b.*Rack-05, floor 3`) });
    await onMap('Alice Feed').waitFor();
    await tray.goto(origin + '/?tab=power&open=unit:u-tray53');
    const ownerOfTray = name => tray.locator('[data-window="unit"] [data-owner-value]').filter({ hasText: new RegExp(`^${name}$`) });
    await ownerOfTray('Alice Feed').waitFor();
    const twin = TWIN ? await viewer.context.newPage() : null;
    if (twin) {
      twin.on('pageerror', e => errors.push(`twin: ${e.message}`));
      await twin.goto(origin + '/twin/');
      await twin.waitForFunction(() => window.__twin?.S.live.connected && window.__twin.S.live.owners && Object.keys(window.__twin.S.live.owners).length, null, { timeout: 60000 });
      // Its change feed takes the first answer as the baseline: wait until it has polled twice.
      await twin.waitForFunction(() => window.__twin.S.stats.changePolls >= 2, null, { timeout: 30000 });
    }
    const disagree = await open(op, 'lab', 'opt53');
    await disagree.getByText(/^Its feeds disagree: OPT53 \(PSU1\).+Alice Feed, OPT53 \(PSU2\).+Bob Feed$/).waitFor();
    w = await open(op, 'power', 'opt53');
    await w.locator('[data-owner-disagree]').getByText('Its feeds disagree: OPT53 (PSU1): Alice Feed, OPT53 (PSU2): Bob Feed. Choosing an owner sets them all.', { exact: true }).waitFor();
    sent.length = 0;
    const owner = scope => scope.locator('[data-action="owner"]');
    async function choose(scope, server, name) {
      await owner(scope).click();
      await op.getByRole('menu', { name: `Owner of ${server}`, exact: true }).getByRole('menuitem', { name, exact: true }).click();
    }
    const saved = op.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/opt-owners/opt53%20(psu2)'));
    await choose(w, 'OPT53', 'Ariel Vinograd');
    await saved;
    const t0 = Date.now();   // saved: from here every screen has 5 s
    await Promise.all([onMap('Ariel Vinograd').waitFor({ timeout: 5000 }), ownerOfTray('Ariel Vinograd').waitFor({ timeout: 5000 }),
      twin?.waitForFunction(() => ['opt53 (psu1)', 'opt53 (psu2)'].every(k => window.__twin.S.live.owners[k] === 'Ariel Vinograd'), null, { timeout: 5000 })]);
    const seconds = ((Date.now() - t0) / 1000).toFixed(1);
    assert.deepEqual(sent.map(([k]) => k), ['PUT /api/opt-owners/opt53', 'PUT /api/opt-owners/opt53%20(psu1)', 'PUT /api/opt-owners/opt53%20(psu2)'], 'one PUT per key, in order, never the unkeyed map');
    const after = await owners();
    assert.deepEqual([after.opt53, after['opt53 (psu1)'], after['opt53 (psu2)']], ['Ariel Vinograd', 'Ariel Vinograd', 'Ariel Vinograd']);
    await owner(w).filter({ hasText: /^Ariel Vinograd$/ }).waitFor();
    await toast(op, 'Owner of OPT53 set to Ariel Vinograd.').waitFor();
    assert.match(await words(toast(op, 'Owner of OPT53 set to Ariel Vinograd.')), /Alice Feed is not in the engineer list/);
    assert.equal(await toast(op, 'Owner of OPT53 set to Ariel Vinograd.').getByRole('button', { name: 'Undo' }).count(), 0, 'no Undo back to an owner who is not in the list');
    await w.locator('[data-owner-disagree]').waitFor({ state: 'detached' });
    checks.push(`ID-3 the owner of OPT53 set to Ariel Vinograd: PUT opt53, opt53 (psu1), opt53 (psu2) in order; the map and the window of Tray 53 on its floor${twin ? ', and the 3D twin,' : ''} show it to a Viewer within 5 s of the save (${seconds} s); no Undo to the feeds' old owners, who are not engineers`);
    await twin?.close();
    await tray.close();

    // ── ID-4 A guarded Undo, in the window and in the band; the keyboard keeps its place ──
    w = await open(op, 'power', 'opt12');
    let slow = null;   // the first save is held until the keyboard was looked at
    const held = new Promise(go => { slow = go; });
    await op.route('**/api/opt-owners/opt12', async route => { await held; await route.continue().catch(() => {}); }, { times: 1 });
    const onOwner = () => op.evaluate(() => !!document.activeElement?.closest?.(':is([data-window="server"], section.dock) [data-action="owner"]'));
    async function chooseByKeys(scope, name) {
      await owner(scope).click({ trial: true });   // the engineers are read
      await owner(scope).focus();
      await op.keyboard.press('Enter');
      await op.getByRole('menu', { name: 'Owner of OPT12', exact: true }).waitFor();
      for (let i = 0; i < 40 && !await op.evaluate(n => document.activeElement?.textContent.startsWith(n), name); i++) await op.keyboard.press('ArrowDown');
      await op.keyboard.press('Enter');
    }
    await chooseByKeys(w, 'Roy Mendelson');
    await owner(w).filter({ hasText: /^Saving$/ }).waitFor();
    assert.equal(await onOwner(), true, 'the focus stays on the owner while it saves');
    await op.keyboard.press('Enter');
    assert.equal(await op.getByRole('menu').count(), 0, 'and a second press opens nothing');
    slow();
    let t = toast(op, 'Owner of OPT12 set to Roy Mendelson.');
    await t.waitFor();
    assert.equal(await onOwner(), true, 'and it is still there afterwards');
    await setOwner('opt12', 'Liran Cohen');   // another session, meanwhile
    await undo(t);
    await toast(op, 'Not undone: the owner of OPT12 was changed in another session.').waitFor();
    assert.equal((await owners()).opt12, 'Liran Cohen', 'the other session\'s owner is kept');
    await owner(w).filter({ hasText: /^Liran Cohen$/ }).waitFor();
    const b12 = await open(op, 'lab', 'opt12');
    await b12.getByText('Liran Cohen', { exact: true }).waitFor();
    await chooseByKeys(b12, 'Adam Cohen');
    t = toast(op, 'Owner of OPT12 set to Adam Cohen.');
    await t.waitFor();
    await b12.getByText('Adam Cohen', { exact: true }).waitFor();
    await op.waitForTimeout(200);
    assert.equal(await onOwner(), true, 'in the band the owner has the focus again after the save');
    assert.equal((await owners()).opt12, 'Adam Cohen');
    await undo(t);
    await toast(op, 'Owner of OPT12 is back to Liran Cohen.').waitFor();
    assert.equal((await owners()).opt12, 'Liran Cohen', 'Undo puts the owner before it back');
    checks.push('ID-4 an owner chosen with the keyboard alone: the focus stays on the button while it saves and after, in the band it is back on it; Undo of Roy Mendelson changes nothing once another session set Liran Cohen ("changed in another session"); in the band Undo of Adam Cohen puts Liran Cohen back');

    // ── ID-5 The switch port of OPT53: both feeds; a list that changed meanwhile ──
    w = await open(op, 'power', 'opt53');
    await w.locator('[data-switch-disagree]').getByText('Its feeds have different switch ports: OPT53 (PSU1): SW-05, port 3, OPT53 (PSU2): SW-05, port 4. Saving one sets them all.', { exact: true }).waitFor();
    const form = w.locator('[data-edit-form="switch"]'), swName = form.getByLabel('Switch', { exact: true }), swPort = form.getByLabel('Port', { exact: true });
    const saveSwitch = form.getByRole('button', { name: 'Save', exact: true });
    await w.locator('[data-edit="switch"]').click();
    assert.deepEqual([await swName.inputValue(), await swPort.inputValue()], ['SW-05', '3']);
    await swName.fill('SW-QA');
    await swPort.fill('9');
    await saveSwitch.click();
    await toast(op, 'Switch of OPT53 set to SW-QA, port 9.').waitFor();
    let sw = await get('/api/switch-assignments');
    assert.deepEqual([sw['opt53 (psu1)'], sw['opt53 (psu2)']], [{ switch: 'SW-QA', port: '9' }, { switch: 'SW-QA', port: '9' }]);
    await w.locator('[data-switch-disagree]').waitFor({ state: 'detached' });
    await w.locator('[data-switch-value]').filter({ hasText: /^SW-QA, port 9$/ }).waitFor();
    // The change feed is held, so the window keeps the ETag it read; another session saves the list meanwhile.
    const changedElsewhere = async port => {
      const g = await api.get(origin + '/api/switch-assignments');
      const doc = await g.json(); doc.opt11 = { switch: 'SW-01', port };
      const r = await api.put(origin + '/api/switch-assignments', { data: doc, headers: headers(admin, { 'If-Match': g.headers().etag }) });
      assert.equal(r.status(), 200, await r.text());
    };
    await op.route('**/api/changes', route => route.fulfill({ status: 503, body: '{}' }).catch(() => {}));
    await op.waitForTimeout(3000);   // the reloads this window's own save started are over before the other session saves
    await changedElsewhere('2');
    await w.locator('[data-edit="switch"]').click();
    await swPort.fill('10');
    await saveSwitch.click();
    await form.locator('[data-edit-error]').getByText('The switch list changed in another session, so nothing was saved. It was read again; check the values and save again.', { exact: true }).waitFor();
    sw = await get('/api/switch-assignments');
    assert.deepEqual([sw['opt53 (psu1)'].port, sw.opt11.port], ['9', '2'], 'nothing was overwritten');
    assert.equal(await swPort.inputValue(), '10', 'the typed text is kept');
    // The list is slow to read again: "set to" is said when nothing is unsaved any more, so the browser does not stop the
    // next page (a question of its own would be a native dialog, which fails the suite).
    await op.route('**/api/switch-assignments', async route => { if (route.request().method() === 'GET') await new Promise(done => setTimeout(done, 1500)); await route.continue().catch(() => {}); });
    await saveSwitch.click();
    await toast(op, 'Switch of OPT53 set to SW-QA, port 10.').waitFor();
    await op.unroute('**/api/switch-assignments');
    sw = await get('/api/switch-assignments');
    assert.deepEqual([sw['opt53 (psu1)'].port, sw['opt53 (psu2)'].port, sw.opt11.port], ['10', '10', '2']);
    // The same in the band.
    const b53 = await open(op, 'lab', 'opt53');
    await b53.getByText('SW-QA, port 10', { exact: true }).waitFor();
    await op.waitForTimeout(1500);
    await changedElsewhere('3');
    await b53.locator('[data-action="network"]').click();
    await entry(op, 'Switch and port').click();
    assert.deepEqual([await b53.getByLabel('Switch', { exact: true }).inputValue(), await b53.getByLabel('Port', { exact: true }).inputValue()], ['SW-QA', '10']);
    await b53.getByLabel('Port', { exact: true }).fill('11');
    await b53.getByRole('button', { name: 'Save', exact: true }).click();
    await b53.getByRole('alert').getByText('The switch list changed in another session, so nothing was saved.', { exact: false }).waitFor();
    assert.equal(await b53.getByLabel('Port', { exact: true }).inputValue(), '11', 'the typed text is kept');
    sw = await get('/api/switch-assignments');
    assert.deepEqual([sw['opt53 (psu1)'].port, sw.opt11.port], ['10', '3'], 'nothing was overwritten');
    await b53.getByRole('button', { name: 'Save', exact: true }).click();
    await toast(op, 'Switch of OPT53 set to SW-QA, port 11.').waitFor();
    sw = await get('/api/switch-assignments');
    assert.deepEqual([sw['opt53 (psu1)'].port, sw['opt53 (psu2)'].port, sw.opt11.port], ['11', '11', '3']);
    await op.unroute('**/api/changes');
    checks.push('ID-5 the switch port SW-QA, port 9 is saved under both feeds of OPT53, which had different ones; with a list that changed meanwhile the save is refused with "changed in another session", nothing is overwritten, the typed text stays and the next Save works; the band does the same');

    // ── ID-6 Scan a unit onto OPT53's floor, Undo; OPT96 has no floor ──
    w = await open(op, 'power', 'opt53');
    const units = w.locator('[data-section="units"]');
    await units.locator('[data-unit-id="u-tray53"]').waitFor();
    await units.getByRole('button', { name: 'Scan barcode', exact: true }).click();
    const scan = op.locator('[data-dialog="scan-unit"]');
    await scan.waitFor();
    assert.match(await words(scan.locator('.dlg-head')), /They go to Rack-05, floor 3, where OPT53 is/, 'the place is the server\'s and is not chosen here');
    const added = async () => Object.entries(await get('/api/rack-items')).flatMap(([rack, list]) => list.map(i => ({ ...i, rack }))).find(i => i.serial_number === 'QAWIN0001' || i.barcode === 'QAWIN0001');
    await scan.getByLabel('Barcode', { exact: true }).fill('QAWIN0001');
    await scan.getByLabel('Barcode', { exact: true }).press('Enter');
    await scan.locator('li[data-status="new"]').getByText('New, goes to Rack-05, floor 3', { exact: true }).waitFor();
    assert.equal(await added(), undefined, 'nothing is saved before Save');
    await scan.getByRole('button', { name: 'Save 1 unit', exact: true }).click();
    await scan.locator('li[data-status="saved"]').waitFor();
    const unit = await added();
    assert.ok(unit, 'the scanned unit is saved');
    assert.deepEqual([unit.rack, unit.u], ['Rack-05', 3], 'on OPT53\'s floor');
    await units.locator(`[data-unit-id="${unit.id}"]`).waitFor();
    await scan.getByRole('button', { name: 'Done', exact: true }).click();
    await scan.waitFor({ state: 'detached' });
    await undo(toast(op, /^Added .* to Rack-05, floor 3\./));
    await units.locator(`[data-unit-id="${unit.id}"]`).waitFor({ state: 'detached' });
    assert.equal(await added(), undefined, 'Undo removed it');
    const bUnits = await open(op, 'lab', 'opt53');
    await bUnits.getByRole('button', { name: 'Scan barcode', exact: true }).click();
    await scan.waitFor();
    assert.match(await words(scan.locator('.dlg-head')), /They go to Rack-05, floor 3, where OPT53 is/, 'the band scans onto the same floor');
    await op.keyboard.press('Escape');
    await scan.waitFor({ state: 'detached' });
    const noFloor = 'opt96 is not drawn on a rack, so it has no floor for units.';
    for (const tab of ['power', 'lab']) {
      const scope = await open(op, tab, 'opt96', 'opt96', tab === 'power' ? '&sec=units' : '');
      await scope.getByText(noFloor, { exact: true }).waitFor();
      assert.equal(await scope.locator('[data-action="scan-unit"], [data-action="add-unit"]').count(), 0, 'nothing to scan into');
    }
    checks.push(`ID-6 Scan barcode shows what will be saved, Save puts the unit on Rack-05, floor 3 (listed under OPT53 at once) and Undo takes it out again; the band scans onto the same floor; OPT96 stands nowhere and has no Scan: "${noFloor}"`);

    // ── ID-7 Admin: Delete from the band with Undo, then from the window; the removed window is read only; Restore ──
    const ad = admin.page;
    const adminSent = [];
    ad.on('request', r => { if (r.method() === 'POST' && /\/api\/(lab|removed-servers)/.test(r.url())) adminSent.push([new URL(r.url()).pathname, r.postData() || '']); });
    const question = ad.locator('[data-dialog="delete"]'), hiddenNow = async () => (await get('/api/removed-servers')).hidden.includes('opt12');
    async function deleteIt(scope) {
      await more(ad, scope, 'Delete');
      await question.getByRole('heading', { name: 'Delete OPT12?', exact: true }).waitFor();
      await ad.waitForFunction(() => document.querySelector('[data-dialog="delete"]')?.getAttribute('aria-busy') === 'false', null, { timeout: 20000 });
      const press = question.locator('button[data-action="delete"]');
      assert.equal(await press.isDisabled(), true, 'a server that answers is deleted only by its name');
      await question.locator('#lab-delete-confirm').fill('OPT12');
      await press.click();
      await question.waitFor({ state: 'detached' });
    }
    await deleteIt(await open(ad, 'lab', 'opt12'));
    assert.ok(adminSent.some(([p, body]) => p === '/api/lab/delete' && JSON.stringify(JSON.parse(body).targets) === JSON.stringify([{ kind: 'server', id: 'opt12' }])), `the delete names {kind: server, id: opt12}: ${JSON.stringify(adminSent)}`);
    await ad.locator('section.dock[data-dock="list"]').waitFor();
    await ad.locator('[data-floor="Rack-01.2"]:not([data-key="opt12"])').waitFor();
    assert.equal(await hiddenNow(), true, 'OPT12 is removed');
    await undo(toast(ad, 'Deleted OPT12'));
    await toast(ad, 'Restored').waitFor({ timeout: 15000 });
    assert.equal(await hiddenNow(), false, 'Undo brought OPT12 back');
    await ad.locator('[data-floor="Rack-01.2"][data-key="opt12"]').waitFor();
    let aw = await open(ad, 'power', 'opt12');
    await deleteIt(aw);
    await aw.waitFor({ state: 'detached' });
    assert.equal(await hiddenNow(), true, 'OPT12 is removed');
    // The banner says "Deleted" or "Removed from the lab" only once the Deleted list was read: never one, then the other.
    const said = [];
    await ad.exposeFunction('__bannerSaid', t => said.push(t));
    await ad.addInitScript(() => new MutationObserver(() => {
      const b = document.querySelector('[data-removed-banner]');
      const t = b ? `${b.dataset.removedBanner}: ${b.innerText}` : '';
      if (t && t !== window.__bannerLast) { window.__bannerLast = t; window.__bannerSaid(t); }
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true }));
    aw = await open(ad, 'power', 'opt12');
    await aw.locator('[data-removed-banner="deleted"]').filter({ hasText: 'by admin' }).waitFor();
    assert.ok(said.every(t => /^(checking|deleted): /.test(t)), `the banner never says "Removed from the lab" about a deleted server: ${JSON.stringify(said)}`);
    assert.match(await words(aw.locator('[data-removed-banner]')), /^Deleted today at \d\d:\d\d by admin\. Read only\. Restore$/);
    await aw.getByText('It cannot be changed until it is restored.', { exact: true }).waitFor();
    assert.equal(await words(aw.locator('[data-facts]')), 'Not in the lab');
    assert.equal(await aw.locator('[data-tool], [data-power], button:is([data-edit], [data-action="owner"], [data-action="move"], [data-action="move-to"], [data-action="scan-unit"], [data-action="add-unit"])').count(), 0, 'read only');
    await aw.getByRole('button', { name: /^More for / }).click();
    assert.deepEqual((await ad.getByRole('menu').getByRole('menuitem').allInnerTexts()).map(t => t.trim()), ['Copy link'], 'nothing to rename or move');
    await ad.keyboard.press('Escape');
    await aw.getByRole('button', { name: 'Restore', exact: true }).click();
    const restore = ad.locator('[data-dialog="restore-server"]');
    await restore.getByText('Its place on the map, its switch port, its owner and its assignment do not come back.', { exact: true }).waitFor();
    await restore.getByRole('button', { name: 'Restore', exact: true }).click();
    await restore.waitFor({ state: 'detached' });
    await toast(ad, 'Restored OPT12').waitFor();
    await aw.locator('[data-removed-banner]').waitFor({ state: 'detached' });
    await aw.getByRole('button', { name: 'Move', exact: true }).waitFor();
    assert.equal(await hiddenNow(), false, 'OPT12 is not removed any more');
    checks.push('ID-7 Admin: Delete in More asks for the name of a server that answers and sends {kind: server, id: opt12}; the band and the map drop it, the message\'s Undo brings it back; deleted from the window, its window is read only ("Deleted today at … by admin", nothing to change) and Restore brings it back in place');

    // ── ID-8 An Operator does not delete; a Viewer reads; 403 from the API ──
    for (const tab of ['power', 'lab']) {
      const scope = await open(op, tab, 'opt11');
      await scope.getByRole('button', { name: /^More for / }).click();
      await entry(op, 'Rename').waitFor();
      assert.equal(await entry(op, 'Delete').getAttribute('aria-disabled'), 'true', 'an Operator cannot delete');
      assert.match(await words(entry(op, 'Delete')), /Needs the Admin role/);
      await entry(op, 'Delete').click({ force: true });       // pressed all the same (Playwright waits for a refused entry)
      assert.equal(await op.locator('[data-dialog="delete"]').count(), 0);
      await op.keyboard.press('Escape');
    }
    for (const tab of ['power', 'lab']) {
      const scope = await open(viewer.page, tab, 'opt53');
      await scope.getByText(/^Read only/).waitFor();
      await scope.getByText('Ariel Vinograd', { exact: true }).waitFor();
      await scope.getByText('SW-QA, port 11', { exact: true }).waitFor();
      assert.equal(await scope.locator('input, select, button[data-edit], [data-action="owner"], [data-action="network"], [data-action="scan-unit"], [data-action="add-unit"]').count(), 0, 'a Viewer has nothing to change');
      await scope.getByRole('button', { name: /^More for / }).click();
      const offered = (await viewer.page.getByRole('menu').getByRole('menuitem').allInnerTexts()).join('; ');
      assert.doesNotMatch(offered, /Rename|Move|Swap|Delete|settings/i, `a Viewer's More: ${offered}`);
      await viewer.page.keyboard.press('Escape');
    }
    for (const s of [operator, viewer]) {
      const g = await s.context.request.get(origin + '/api/removed-servers');
      const h = headers(s, { 'If-Match': g.headers().etag });
      assert.equal((await s.context.request.post(origin + '/api/removed-servers', { data: { name: 'OPT11', dry_run: true }, headers: h })).status(), 403);
      assert.equal((await s.context.request.post(origin + '/api/removed-servers/restore', { data: { key: 'opt74' }, headers: h })).status(), 403);
      const lab = await s.context.request.post(origin + '/api/lab/delete', { data: { targets: [{ kind: 'server', id: 'opt11' }], dry_run: true }, headers: h });
      assert.equal(lab.status(), 403, `${s.username} POST /api/lab/delete server: ${lab.status()}`);
    }
    checks.push('ID-8 an Operator has Rename, and Delete only with "Needs the Admin role", in the window and in the band; a Viewer reads the owner and the switch port and has nothing to change; both get 403 from remove, restore and delete');

    assert.deepEqual(errors, [], 'No browser JavaScript errors');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    // Put the fixture back: owners, switch ports.
    try {
      const a = await browser.newContext();
      const login = await a.request.post(origin + '/api/auth/login', { data: { username: 'admin', password: PASSWORD } });
      const h = { 'X-DCIM-CSRF': (await login.json()).csrf_token };
      for (const key of ['opt12', 'opt53']) {
        const r = await a.request.put(origin + `/api/opt-owners/${encodeURIComponent(key)}`, { data: { engineer_id: null }, headers: h });
        if (r.status() !== 200) throw new Error(`owner ${key}: ${await r.text()}`);
      }
      if (switches0) {
        const g = await a.request.get(origin + '/api/switch-assignments');
        const r = await a.request.put(origin + '/api/switch-assignments', { data: switches0, headers: { ...h, 'If-Match': g.headers().etag } });
        if (r.status() !== 200) throw new Error(`switch: ${await r.text()}`);
      }
      checks.push('fixture put back: OPT12 / OPT53 owners cleared, switch ports restored');
      await a.close();
    } catch (e) { console.error('restore:', e.message); process.exitCode = 1; }
    await browser.close();
    checks.forEach(c => console.log('PASS', c));
    console.log(process.exitCode ? 'FAILED' : `OK ${checks.length} checks`);
  }
})();
