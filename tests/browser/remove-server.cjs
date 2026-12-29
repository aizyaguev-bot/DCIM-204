// Delete a server from the lab (Admin): from the Lab page's details band, from its window and by a shared link.
//  1 Delete in the band's More asks "Delete OPT11?" and lists what gets free (its outlet and console port), its owner, its
//    ping monitor, its floor and switch port, and the pages it disappears from; Cancel has the focus and writes nothing.
//  2 Deleted by its typed name, with a reason: the band goes back to the list, the floor is free on the map, also on a
//    Viewer's open page, and everything the server had is cleaned. The message's Undo brings it back with its names and
//    its monitor.
//  3 Deleted again from its window over the Ping monitor: its name is on no page any more (map, table, Equipment, Power,
//    Consoles, Ping monitor, SSH settings, lab display, and the 3D while that is on), for every role.
//  4 Its window is read only and says who deleted it. Only an Admin can restore it: an Operator sees the Deleted list with
//    Restore off, a Viewer has no Deleted list, and the API answers 403.
//  5 Equipment, Deleted items: who and why. A Restore on a list that changed in another session is refused and the list is
//    read again; then Restore brings it back.
//  6 sec=delete in a link only opens the question, in the band and in the window; Restore in the window's notice.
//  7 An Operator and a Viewer can delete it nowhere, and every delete and restore API answers 403, the older
//    POST /api/removed-servers too.
// Fixture: tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1, a fresh one per run; only fixture data is changed.
// No hardware: the fixture's devices are database rows.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9741';
const PASSWORD = 'test-password-123';
const LIVE_MS = Number(process.env.LIVE_MS || 5000);
const SERVER = 'OPT11', KEY = 'opt11';
const TWIN = /export const TWIN_ENABLED = true;/.test(readFileSync(path.join(__dirname, '../../frontend/src/twinLinks.js'), 'utf8'));

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  async function session(username, viewport = { width: 1440, height: 1000 }) {
    const c = await browser.newContext({ viewport });
    await c.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    // A request that was on its way while a route of the page was taken away has gone out already: continue() then refuses.
    await c.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue().catch(() => {}) : r.abort());
    const login = await c.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(login.status(), 200, `${username} signs in (DCIM_TEST_ACCOUNTS=1)`);
    const headers = { 'X-DCIM-CSRF': (await login.json()).csrf_token };
    const page = await c.newPage();
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push(`${username} native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    return { c, headers, page, username };
  }
  try {
    const admin = await session('admin'), operator = await session('operator'), viewer = await session('viewer');
    assert.equal((await (await admin.c.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    const get = async (s, address) => (await s.c.request.get(origin + address)).json();
    const removed = () => get(admin, '/api/removed-servers');
    const deletedList = async () => (await get(admin, '/api/lab/deleted')).batches || [];
    const deletionOf = async key => (await deletedList()).find(b => b.entries.some(e => e.id === key && !e.restored_at));
    const monitor = async id => (await get(admin, '/api/monitoring')).targets.find(t => t.id === id);
    const labelOf = async (id, port) => (await get(admin, '/api/devices/')).find(d => d.id === id).labels[port];
    const ports = async () => [await labelOf('pdu1', '1'), await labelOf('kvm1', '1')];
    async function putLayout(address, mutate) {
      const g = await operator.c.request.get(origin + address), data = await g.json(); mutate(data);
      const r = await operator.c.request.put(origin + address, { data, headers: { ...operator.headers, 'If-Match': g.headers().etag } });
      assert.equal(r.status(), 200, await r.text());
    }
    // What a delete cleans: a saved floor and a switch port (its owner and monitor are in the fixture).
    await putLayout('/api/rack-slots', d => { d['Rack-01'] = { ...(d['Rack-01'] || {}), [KEY]: 1 }; });
    await putLayout('/api/switch-assignments', d => { d[KEY] = { switch: 'SW-QA', port: '7' }; });
    assert.equal((await get(admin, '/api/opt-owners'))[KEY], 'Fixture owner');
    assert.equal((await monitor('t11')).enabled, true, 'OPT11\'s monitor runs in the fixture');
    assert.deepEqual(await ports(), [SERVER, SERVER]);
    assert.deepEqual((await removed()).hidden, []);
    const deletions = (await deletedList()).length;

    const p = admin.page;
    const words = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
    const param = (page, name) => new URL(page.url()).searchParams.get(name);
    const toast = (page, text) => page.locator('.lab-toast').filter({ hasText: text });
    const win = page => page.locator('[data-window="server"]');
    const band = page => page.locator('section.dock[data-dock="server"]');
    const question = page => page.locator('[role="alertdialog"][data-dialog="delete"]');
    const onMap = (page, key = KEY) => page.locator(`[data-floor][data-key="${key}"]`);
    // The server in its window over the Power page ('power'), or in the band of the Lab page ('lab').
    async function open(page, tab, more = '') {
      await page.goto(origin + `/?tab=${tab}&srv=${KEY}${more}`);
      const scope = tab === 'lab' ? band(page) : win(page);
      await scope.locator('h2').filter({ hasText: new RegExp(`^${SERVER}$`) }).waitFor();
      return scope;
    }
    // The question, once its preview was read.
    async function previewed(page) {
      await question(page).waitFor();
      await page.waitForFunction(() => { const d = document.querySelector('[data-dialog="delete"]'); return d?.getAttribute('aria-busy') === 'false' && d.querySelector('[data-list="items"]'); }, null, { timeout: 30000 });
      return question(page);
    }
    async function askDelete(page, scope) {
      await scope.getByRole('button', { name: `More for ${SERVER}`, exact: true }).click();
      await page.getByRole('menu').getByRole('menuitem', { name: 'Delete', exact: true }).click();
      return previewed(page);
    }
    // A server with signs of life asks for its name before the red button works.
    async function confirmDelete(dialog, reason = '') {
      if (reason) await dialog.getByLabel('Reason, optional', { exact: true }).fill(reason);
      const button = dialog.locator('button.danger[data-action="delete"]');
      assert.equal(await words(button), `Delete ${SERVER}`);
      assert.equal(await words(dialog.locator('label[for="lab-delete-confirm"]')), `Type ${SERVER} to delete it`);
      assert.equal(await button.isDisabled(), true, 'Delete waits for the typed name');
      await dialog.locator('#lab-delete-confirm').fill(SERVER);
      await button.click();
      await dialog.waitFor({ state: 'detached', timeout: 15000 });
    }

    // Every page that names servers. The name is looked for in the text, the tooltips and the accessible names of the page.
    const PAGES = { 'the map': 'lab', 'the table': 'lab&view=table', Equipment: 'inventory', Power: 'power', Consoles: 'consoles', 'Ping monitor': 'monitoring', 'SSH settings': 'admin&section=ssh' };
    const names = (page, server) => page.evaluate(name => {
      const main = document.querySelector('main'), found = new RegExp(`\\b${name}\\b`, 'i');
      if (!main) return false;
      return found.test(main.innerText) || [...main.querySelectorAll('[title], [aria-label], [data-key]')].some(e => found.test([e.title, e.getAttribute('aria-label'), e.dataset.key].join(' ')));
    }, server);
    async function until(check, what, ms = 15000) {
      for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 150))) {
        if (await check().catch(() => false)) return;
        assert.ok(Date.now() < end, what);
      }
    }
    async function pagesNaming(page, pages, expected) {
      for (const [title, address] of Object.entries(pages)) {
        await page.goto(`${origin}/?tab=${address}`);
        await until(() => names(page, 'OPT12'), `${title} shows OPT12`, 30000);
        // The list of deleted servers can arrive after the first paint: the name goes then, and stays away.
        await until(async () => await names(page, SERVER) === expected, `${title} ${expected ? 'names' : 'does not name'} ${SERVER}`);
        await page.waitForTimeout(500);
        assert.equal(await names(page, SERVER), expected, `${title} ${expected ? 'names' : 'does not name'} ${SERVER}`);
      }
    }
    await pagesNaming(p, PAGES, true);

    // ── the 3D and the lab display before ──
    const twinHas = async () => {
      const t = await admin.c.newPage(); t.on('pageerror', e => errors.push(`twin: ${e.message}`));
      await t.goto(origin + '/twin/');
      await t.waitForFunction(() => window.__twin?.S.live.connected && window.__twin.S.model?.items?.length && window.__twin.S.live.devices?.length, null, { timeout: 60000 });
      await t.waitForFunction(() => 'removed' in window.__twin.S.live, null, { timeout: 20000 }).catch(() => {});
      const has = await t.evaluate(key => window.__twin.S.model.items.some(i => i.type === 'opt' && window.__twin.pingKey(i.name) === key), KEY);
      const others = await t.evaluate(() => window.__twin.S.model.items.filter(i => i.type === 'opt' && i.live?.inDcim).length);
      await t.close();
      return { has, others };
    };
    const twin0 = TWIN && await twinHas();
    if (TWIN) assert.equal(twin0.has, true, 'the 3D shows OPT11 before the delete');
    const displayTotal = async () => {
      const t = await admin.c.newPage(); t.on('pageerror', e => errors.push(`display: ${e.message}`));
      await t.goto(origin + '/?tab=display');
      const tile = t.locator('[data-testid="kpi-on"]'); await tile.waitFor({ timeout: 30000 });
      await t.waitForFunction(() => /of \d+/.test(document.querySelector('[data-testid="kpi-on"]')?.textContent || ''), null, { timeout: 30000 });
      await t.waitForTimeout(1500);   // the list of deleted servers arrives with the first reads
      const total = Number(/of (\d+)/.exec(await tile.textContent())[1]);
      await t.close();
      return total;
    };
    const display0 = await displayTotal();

    // ── 1. the band: what the question lists; Cancel writes nothing ──
    await viewer.page.goto(origin + '/?tab=lab');
    await onMap(viewer.page).waitFor();
    await p.goto(origin + '/?tab=lab');
    await onMap(p).locator('.map-srv').click();
    let dialog = await askDelete(p, band(p));
    assert.equal(await words(dialog.locator('.dlg-head')), `Delete ${SERVER}? You can restore it for 90 days in Equipment, Deleted. Its place, switch port, owner and assignment do not come back.`);
    assert.equal(await p.evaluate(() => document.activeElement?.textContent), 'Cancel', 'Cancel has the focus');
    assert.match(await words(dialog.locator(`[data-item="server:${KEY}"] [data-evidence]`)), new RegExp(`^${SERVER} is still in use .*PDU 01 outlet 1 is on, drawing \\d+ W`));
    const group = async name => (await dialog.locator(`[data-group="${name}"] dd p`).allInnerTexts()).map(t => t.trim()).sort();
    assert.deepEqual(await group('ports_freed'), ['KVM 01 port 1', 'PDU 01 outlet 1']);
    assert.deepEqual(await group('owners'), ['Fixture owner, removed'], 'the owner that is cleaned');
    assert.deepEqual(await group('monitors_paused'), ['Paused, its history is kept']);
    assert.equal(await words(dialog.locator('[data-list="screens"]')), `Disappears from Lab, Equipment, Power, Lab display (TV)${TWIN ? ', 3D twin' : ''} and Ping monitor`);
    assert.equal(await dialog.locator('[data-list="blockers"]').count(), 0, 'nothing blocks the delete');
    await dialog.locator('[data-action="delete-details"]').click();
    const cleaned = await group('layout');
    for (const want of ['Floor removed', 'Switch port removed']) assert.ok(cleaned.includes(want), `the smaller changes ${JSON.stringify(cleaned)} miss "${want}"`);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await p.waitForTimeout(500);
    assert.deepEqual((await removed()).hidden, []);
    assert.equal((await deletedList()).length, deletions, 'Cancel adds nothing to the Deleted list');
    assert.deepEqual(await ports(), [SERVER, SERVER], 'Cancel frees nothing');
    assert.equal(await band(p).count(), 1, 'Cancel keeps the server open');
    checks.push('OPT11 on the map, More, Delete: "Delete OPT11?" with Cancel in focus lists that it is still in use, KVM 01 port 1 and PDU 01 outlet 1 that get free, its owner, its ping monitor, its floor and switch port and the pages it disappears from; Cancel writes nothing');

    // ── 2. deleted from the band; Undo ──
    dialog = await askDelete(p, band(p));
    await confirmDelete(dialog, 'QA: returned to vendor');
    const told = toast(p, `Deleted ${SERVER}`); await told.waitFor({ timeout: 15000 });
    await p.locator('section.dock[data-dock="list"]').waitFor();
    assert.equal(param(p, 'srv'), null, 'the address names it no more');
    await onMap(p).waitFor({ state: 'detached', timeout: LIVE_MS });
    await p.locator('[data-floor="Rack-01.1"]').waitFor();                              // the floor is there, and free
    assert.deepEqual(await p.evaluate(() => [2, 3, 4].map(n => document.querySelector(`[data-floor="Rack-01.${n}"]`)?.dataset.key)), ['opt12', 'opt13', 'opt14'], 'nobody else moved');
    await onMap(viewer.page).waitFor({ state: 'detached', timeout: LIVE_MS });
    const list = await removed();
    assert.deepEqual(list.hidden, [KEY]);
    assert.deepEqual([list.servers[0].reason, list.servers[0].removed_by], ['QA: returned to vendor', 'admin']);
    const first = await deletionOf(KEY);
    assert.ok(first, 'the delete is one entry of the Deleted list');
    assert.deepEqual([first.by, first.reason], ['admin', 'QA: returned to vendor']);
    assert.equal((await get(admin, '/api/rack-slots'))['Rack-01']?.[KEY], undefined);
    assert.equal((await get(admin, '/api/switch-assignments'))[KEY], undefined);
    assert.equal((await get(admin, '/api/opt-owners'))[KEY], undefined);
    assert.equal((await monitor('t11')).enabled, false);
    assert.deepEqual(await ports(), ['Outlet 1', 'Port 1'], 'its outlet and console port are free');
    await told.getByRole('button', { name: 'Undo', exact: true }).click();
    await toast(p, `Restored ${SERVER}`).waitFor({ timeout: 15000 });
    await onMap(p).waitFor({ timeout: LIVE_MS });
    await onMap(viewer.page).waitFor({ timeout: LIVE_MS });
    assert.deepEqual((await removed()).hidden, []);
    assert.equal((await monitor('t11')).enabled, true, 'Undo starts the monitor again');
    assert.deepEqual(await ports(), [SERVER, SERVER], 'Undo writes the outlet and port names back');
    checks.push('deleted by its typed name, the reason kept: the band goes back to the list, floor 1 of Rack-01 is free on this map and on a Viewer\'s, nobody else moved; removed by admin, one entry of the Deleted list, floor, switch port and owner cleaned, monitor paused, PDU 01 outlet 1 and KVM 01 port 1 free; the message\'s Undo brings it back with its names and monitor');

    // ── 3. deleted from its window over the Ping monitor: gone from every page, for every role ──
    await p.goto(origin + '/?tab=monitoring');
    const line = name => p.getByRole('table', { name: 'Servers and their ping monitors' }).getByRole('button', { name, exact: true });
    await line(SERVER).click();
    await p.getByRole('button', { name: 'Open server', exact: true }).click();
    await win(p).locator('h2').filter({ hasText: new RegExp(`^${SERVER}$`) }).waitFor();
    await confirmDelete(await askDelete(p, win(p)), 'Moved to another lab');
    await toast(p, `Deleted ${SERVER}`).waitFor({ timeout: 15000 });
    await win(p).waitFor({ state: 'detached' });
    assert.equal(param(p, 'tab'), 'monitoring', 'the page under the window stays');
    await line(SERVER).waitFor({ state: 'detached', timeout: 15000 });
    await line('OPT12').waitFor();
    assert.deepEqual((await removed()).hidden, [KEY]);
    await pagesNaming(p, PAGES, false);
    assert.equal(await displayTotal(), display0 - 1, 'the lab display counts one server less');
    if (TWIN) assert.deepEqual(await twinHas(), { has: false, others: twin0.others - 1 }, 'the 3D hides OPT11');
    for (const s of [operator, viewer]) await pagesNaming(s.page, { 'the map': 'lab', 'the table': 'lab&view=table', Equipment: 'inventory', Power: 'power' }, false);
    checks.push(`deleted again from the window that the Ping monitor opens: OPT11 was named on ${Object.keys(PAGES).join(', ')} before and is on none of them now, nor for an Operator or a Viewer; the lab display counts ${display0 - 1} servers instead of ${display0}${TWIN ? '; the 3D hides it' : ''}`);

    // ── 4. its window is read only; Restore is for Admins ──
    const w = await open(p, 'power');
    await w.locator('[data-removed-banner="deleted"]').getByText(/^Deleted today at \d\d:\d\d by admin\. Read only\.$/).waitFor({ timeout: 15000 });
    await w.getByText('It cannot be changed until it is restored.', { exact: true }).waitFor();
    assert.equal(await w.locator('[data-tool], [data-power], button:is([data-edit], [data-action="move"], [data-action="move-to"], [data-action="owner"], [data-action="scan-unit"], [data-action="add-unit"])').count(), 0, 'nothing to change');
    await w.getByRole('button', { name: `More for ${SERVER}`, exact: true }).click();
    assert.deepEqual((await p.getByRole('menuitem').allInnerTexts()).map(t => t.trim()), ['Copy link'], 'no Rename, Move, Swap or Delete');
    await p.keyboard.press('Escape');
    await w.getByRole('button', { name: 'Restore', exact: true }).waitFor();
    // The Lab page has no place to show it: the band says so and leads to its record.
    await p.goto(origin + `/?tab=lab&srv=${KEY}`);
    const gone = p.locator('section.dock[data-dock="missing"]');
    await gone.getByText('This server was removed from the lab', { exact: true }).waitFor();
    await gone.getByRole('button', { name: 'Open its record', exact: true }).click();
    await w.locator('[data-removed-banner="deleted"]').waitFor();
    const second = await deletionOf(KEY);
    assert.ok(second && second.id !== first.id, 'a second entry of the Deleted list');
    for (const s of [operator, viewer]) {
      const theirs = await open(s.page, 'power');
      await theirs.locator('[data-removed-banner]').getByText(/Read only\.$/).waitFor({ timeout: 15000 });
      await s.page.waitForTimeout(500);
      assert.equal(await theirs.getByRole('button', { name: /^(Restore|Delete)/ }).count(), 0, `${s.username} can neither restore nor delete`);
      assert.equal((await s.c.request.post(origin + '/api/lab/restore', { data: { batch: second.id, dry_run: true }, headers: s.headers })).status(), 403, `${s.username}: restore is 403`);
    }
    await operator.page.goto(origin + '/?tab=inventory&show=deleted');
    const theirRestore = operator.page.locator(`[data-list="deleted"] [data-batch="${second.id}"]`).getByRole('button', { name: `Restore ${SERVER}`, exact: true });
    await theirRestore.waitFor({ timeout: 20000 });
    assert.equal(await theirRestore.isDisabled(), true, 'the Operator\'s Restore is off');
    assert.equal(await theirRestore.getAttribute('title'), 'Only an Admin can restore servers, PDUs, KVMs, racks and cooling units');
    await viewer.page.goto(origin + '/?tab=inventory&show=deleted');
    await viewer.page.locator('main[data-page="equipment"] [data-uid="server:opt12"]').waitFor({ timeout: 20000 });
    assert.equal(await viewer.page.locator('[data-view="deleted"]').count(), 0, 'a Viewer has no Deleted list');
    await viewer.page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Equipment/ }).click();
    const offered = (await viewer.page.getByRole('menu').getByRole('menuitem').allInnerTexts()).map(t => t.trim());
    assert.ok(offered.length > 3 && !offered.some(t => /Deleted/.test(t)), `nor its entry in the menu: ${offered}`);
    await viewer.page.keyboard.press('Escape');
    assert.equal((await viewer.c.request.get(origin + '/api/lab/deleted')).status(), 403);
    checks.push('the window of the deleted server: "Deleted today at … by admin. Read only.", nothing to change, Restore for the Admin only; the band says "This server was removed from the lab" and opens its record; an Operator sees it in the Deleted list with Restore off, a Viewer has no Deleted list, and their requests answer 403');

    // ── 5. Equipment, Deleted items: a list that changed meanwhile, then Restore ──
    await p.goto(origin + '/?tab=inventory&show=deleted');
    const entry = id => p.locator(`[data-list="deleted"] tr[data-batch="${id}"]`), row = entry(second.id);
    const said = p.locator('[data-view="deleted"] .eq-said');
    await row.waitFor({ timeout: 20000 });
    assert.equal(await row.getAttribute('data-entry'), `server:${KEY}`);
    assert.match(await words(row), new RegExp(`^${SERVER} Server .*admin Moved to another lab Restore`));
    const restore = row.getByRole('button', { name: `Restore ${SERVER}`, exact: true });
    // Another session deletes OPT12 while this page shows the list (its change feed is held, so it keeps the list it has).
    await p.route(origin + '/api/changes', r => r.abort().catch(() => {}));
    {
      const target = { targets: [{ kind: 'server', id: 'opt12' }] };
      const plan = await (await admin.c.request.post(origin + '/api/lab/delete', { data: { ...target, dry_run: true }, headers: admin.headers })).json();
      assert.deepEqual(plan.blockers, []);
      const r = await admin.c.request.post(origin + '/api/lab/delete', { data: { ...target, plan_revision: plan.plan_revision }, headers: admin.headers });
      assert.equal(r.status(), 200, await r.text());
    }
    await restore.click();
    await said.filter({ hasText: 'Not restored. The Deleted list was changed in another session.' }).waitFor({ timeout: 15000 });
    const twelfth = await deletionOf('opt12');
    await entry(twelfth.id).waitFor({ timeout: 15000 });   // the list is read again
    assert.deepEqual((await removed()).hidden.sort(), [KEY, 'opt12']);
    await p.unroute(origin + '/api/changes');
    await restore.click();
    await said.filter({ hasText: `Restored ${SERVER}.` }).waitFor({ timeout: 15000 });
    assert.match(await words(said.filter({ hasText: `Restored ${SERVER}.` })), /Its rack place, switch port, owner and assignment did not come back\. Open OPT11\.$/, 'what did not come back, and a way to it');
    await restore.waitFor({ state: 'detached' });
    assert.match(await words(row), /Restored on /);
    await entry(twelfth.id).getByRole('button', { name: 'Restore OPT12', exact: true }).click();
    await said.filter({ hasText: 'Restored OPT12.' }).waitFor({ timeout: 15000 });
    assert.deepEqual((await removed()).hidden, []);
    assert.equal((await monitor('t11')).enabled, true, 'Restore starts the monitor again');
    assert.deepEqual([...await ports(), await labelOf('pdu1', '2')], [SERVER, SERVER, 'OPT12'], 'Restore writes the names back');
    await p.goto(origin + '/?tab=lab');
    await onMap(p).waitFor({ timeout: 15000 }); await onMap(p, 'opt12').waitFor();
    if (TWIN) assert.equal((await twinHas()).has, true, 'the 3D shows OPT11 again');
    checks.push('Equipment, Deleted items: OPT11, by admin, "Moved to another lab"; OPT12 deleted in another session meanwhile: Restore is refused ("changed in another session") and the list is read again; Restore brings OPT11 back (names, monitor, map) and says what did not come back, then OPT12');

    // ── 6. a link with sec=delete only asks; Restore in the notice of the window ──
    await open(p, 'lab', '&sec=delete');
    dialog = await previewed(p);
    assert.deepEqual((await removed()).hidden, [], 'the link deletes nothing');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await open(p, 'power', '&sec=delete');
    dialog = await previewed(p);
    assert.deepEqual((await removed()).hidden, [], 'nor in the window');
    await confirmDelete(dialog);
    await toast(p, `Deleted ${SERVER}`).waitFor({ timeout: 15000 });
    await open(p, 'power');
    await w.locator('[data-removed-banner="deleted"]').getByText(/by admin\. Read only\.$/).waitFor({ timeout: 15000 });
    assert.deepEqual((await removed()).hidden, [KEY]);
    await w.getByRole('button', { name: 'Restore', exact: true }).click();
    const back = p.locator('[data-dialog="restore-server"]');
    await back.getByRole('heading', { name: `Restore ${SERVER}?`, exact: true }).waitFor();
    await back.getByText('Its place on the map, its switch port, its owner and its assignment do not come back.', { exact: true }).waitFor();
    await back.locator('[data-action="confirm-restore"]:not([disabled])').click({ timeout: 20000 });
    await back.waitFor({ state: 'detached', timeout: 15000 });
    await toast(p, `Restored ${SERVER}`).waitFor();
    await w.locator('[data-removed-banner]').waitFor({ state: 'detached', timeout: 15000 });
    await w.getByRole('button', { name: 'Move', exact: true }).waitFor();
    assert.deepEqual((await removed()).hidden, []);
    assert.equal((await monitor('t11')).enabled, true, 'Restore starts the monitor again');
    assert.deepEqual(await ports(), [SERVER, SERVER]);
    checks.push('?srv=opt11&sec=delete opens the question only, in the band and in the window; the deleted window\'s Restore ("Its place on the map, its switch port, its owner and its assignment do not come back.") brings OPT11 back with its names and monitor, and the window can change it again');

    // ── 7. Operator and Viewer: no way to delete; the APIs ──
    for (const s of [operator, viewer]) {
      for (const tab of ['power', 'lab']) {
        const scope = await open(s.page, tab);
        await s.page.waitForTimeout(300);
        assert.equal(await scope.getByRole('button', { name: /^Delete/ }).count(), 0, `${s.username} has no Delete in the bar`);
        await scope.getByRole('button', { name: `More for ${SERVER}`, exact: true }).click();
        const item = s.page.getByRole('menu').getByRole('menuitem').filter({ hasText: /^Delete/ });
        if (s === viewer) assert.equal(await item.count(), 0, 'a Viewer has no Delete in More');
        else {
          assert.equal(await item.getAttribute('aria-disabled'), 'true', 'an Operator\'s Delete is refused');
          assert.match(await words(item), /Needs the Admin role/);
          await item.click({ force: true });   // pressed all the same (Playwright waits for a refused entry)
        }
        assert.equal(await question(s.page).count(), 0);
        await s.page.keyboard.press('Escape');
        // A link does not get around it either.
        await open(s.page, tab, '&sec=delete');
        await s.page.waitForTimeout(700);
        assert.equal(await question(s.page).count(), 0, `sec=delete asks ${s.username} nothing`);
      }
      const post = (address, data, headers = s.headers) => s.c.request.post(origin + address, { data, headers }).then(r => r.status());
      const target = { targets: [{ kind: 'server', id: KEY }] };
      assert.deepEqual([await post('/api/lab/delete', { ...target, dry_run: true }), await post('/api/lab/delete', { ...target, plan_revision: 'x' })], [403, 403]);
      // The older Remove from lab API still exists (Admin only).
      const g = await s.c.request.get(origin + '/api/removed-servers');
      assert.equal(g.status(), 200);
      assert.equal('log' in (await g.json()), false, 'the removal log is for Admins only');
      const etag = { ...s.headers, 'If-Match': g.headers().etag };
      assert.deepEqual([await post('/api/removed-servers', { name: SERVER, dry_run: true }, etag), await post('/api/removed-servers', { name: SERVER }, etag),
        await post('/api/removed-servers/restore', { key: KEY }, etag)], [403, 403, 403]);
    }
    assert.deepEqual((await removed()).hidden, []);
    checks.push('an Operator\'s Delete is refused with "Needs the Admin role", a Viewer has none, in the window and in the band, and a link with sec=delete asks them nothing; POST /api/lab/delete (preview and apply) and POST /api/removed-servers (preview, remove, restore) answer 403');

    assert.deepEqual(errors, []);
  } finally {
    console.log(JSON.stringify({ passed: checks, errors }, null, 1));
    await Promise.race([browser.close(), new Promise(r => setTimeout(r, 15000))]);
  }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => process.exit());
