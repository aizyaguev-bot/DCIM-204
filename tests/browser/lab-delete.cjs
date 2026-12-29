// Delete and restore: the one delete dialog (lab/DeleteDialog.jsx, its words in lab/deleteText.js) as the windows of a
// PDU, a KVM, a server and a unit ask it, and a link (sec=delete).
//  1 Admin, PDU-Rack-08, which does not answer. Until its preview is read the question is "Delete this item?", never the
//    id. Then it says since when, what else goes (its open alert, its 3D record) and where it disappears. One red button
//    with its name, nothing to type; the window closes with the delete.
//  2 The lab display (TV) of a Viewer has one PDU less and no alert of it within 5 s. The alert is closed, not "recovered".
//  3 Undo in the message brings the PDU back, on the TV too; its alert stays closed.
//  4 What blocks a delete is said, and Delete is off: a protected outlet, a remote install through a KVM, a PDU or a server.
//  5 PDU 03 answers: its name has to be typed; its servers are kept, each with the reason.
//  6 OPT11: the preview names the outlet and the console port that get free; the delete frees them and the 3D page drops
//    it (looked at only while the fixture serves the 3D page, else a NOTE says so); the restore writes both names back.
//  7 Three things at once: their number has to be typed; Undo brings all three back.
//  8 An Operator deletes a unit and takes it back. When the unit was changed meanwhile nothing is deleted and the question
//    is read again. A PDU is for an Admin: Delete says so in its window, and the API answers 403.
//  9 A server that was removed from the lab before, with its name still on an outlet, a console port and a 3D record: Delete
//    frees the ports and deletes the record; it stays removed with its monitor paused; Undo puts back what the delete took.
// Fixture: tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1 FIXTURE_PXE_HOLD=1
// POWER_PROTECTED_OUTLETS=pdu1:4, a fresh one per run; with TWIN_ENABLED=1 it serves the 3D page too, which is switched off
// on the site (config.twin_enabled). No hardware: the fixture's devices are database rows, and writing names to devices is off.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9660';
const PASSWORD = 'test-password-123';
const LIVE_MS = 7500;   // "within 5 s", and the page's own poll of the change feed

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], notes = [];
  let release = () => {};   // lets the requests go that a check holds
  async function session(username, viewport = { width: 1440, height: 1000 }) {
    const context = await browser.newContext({ viewport });
    context.setDefaultTimeout(20000);
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch { /* ignore */ } });
    await context.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
    const login = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(login.status(), 200, `${username} signs in`);
    const headers = { 'X-DCIM-CSRF': (await login.json()).csrf_token }, page = await context.newPage();
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push(`${username} native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    return { context, headers, page, username };
  }
  const json = async (s, path) => (await s.context.request.get(origin + path)).json();
  const words = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const dialog = page => page.locator('[role="alertdialog"][data-dialog="delete"]');
  const button = page => dialog(page).locator('[data-action="delete"]');
  const group = async (page, name) => (await dialog(page).locator(`[data-group="${name}"] dd p`).allInnerTexts()).map(text => text.trim());
  const toast = (page, text) => page.locator('.lab-toast', { hasText: text });
  const undo = (page, text) => toast(page, text).getByRole('button', { name: 'Undo', exact: true });
  // The question, once its preview was read.
  async function previewed(page) {
    await dialog(page).waitFor({ timeout: 30000 });
    await page.waitForFunction(() => { const d = document.querySelector('[data-dialog="delete"]'); return d?.getAttribute('aria-busy') === 'false' && d.querySelector('[data-list="items"]'); }, null, { timeout: 30000 });
    return dialog(page);
  }
  // Its window over the Power page, and there More, Delete.
  async function openWindow(page, address, name) {
    await page.goto(`${origin}/?tab=power&${address}`);
    const win = page.locator('[data-window]');
    await win.getByRole('heading', { name, exact: true }).waitFor({ timeout: 30000 });
    await win.getByRole('button', { name: `More for ${name}`, exact: true }).click();
    return page.getByRole('menu').locator('[data-item="delete"]');
  }
  async function ask(page, address, name) {
    await (await openWindow(page, address, name)).click();
    const d = await previewed(page);
    assert.equal(await words(d.getByRole('heading')), `Delete ${name}?`);
    return d;
  }
  const cancel = async page => { await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click(); await dialog(page).waitFor({ state: 'detached' }); };
  const gone = (page, text) => Promise.all([dialog(page).waitFor({ state: 'detached', timeout: 20000 }), toast(page, text).waitFor({ timeout: 20000 })]);

  try {
    const admin = await session('admin'), operator = await session('operator'), viewer = await session('viewer', { width: 1920, height: 1080 });
    assert.equal((await json(admin, '/api/version')).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    const device = async id => (await json(admin, '/api/devices/')).find(d => d.id === id), labelOf = async (id, port) => (await device(id)).labels[port];
    assert.ok(await device('pdu8'), 'Start the fixture with DCIM_FIXTURE_ONE_PLACE=1 (PDU-Rack-08 is missing)');
    const page = admin.page;

    // ── The lab display (TV) of a Viewer before anything is deleted: 8 PDUs, and PDU-Rack-08's open alert ──
    const tv = viewer.page, ALERT = 'PDU-Rack-08: PDU API availability';
    const pdusOnTv = (n, timeout) => tv.waitForFunction(n => new RegExp(`/\\s*${n}(?!\\d)`).test(document.querySelector('[data-testid="kpi-pdus"]')?.textContent || ''), n, { timeout });
    const attention = tv.locator('.ld-attention'), attentionCount = async () => Number((await attention.locator('.ld-count').textContent()).replace(/\D+/g, '') || 0);
    await tv.goto(origin + '/?tab=display');
    await pdusOnTv(8, 30000);
    await tv.waitForFunction(text => (document.querySelector('.ld-attention')?.textContent || '').includes(text), ALERT, { timeout: 30000 });
    const before = await attentionCount();

    // ── 1. PDU-Rack-08 ──
    const held = new Promise(done => { release = done; });
    await page.route('**/api/lab/delete', async r => { await held; await r.continue(); });
    await (await openWindow(page, 'open=dev:pdu8', 'PDU-Rack-08')).click();
    let d = dialog(page);
    await d.getByText('Checking what this deletes', { exact: true }).waitFor();
    assert.deepEqual([await words(d.getByRole('heading')), await words(button(page)), await button(page).isDisabled()], ['Delete this item?', 'Delete', true], 'before the preview is read: no id, and nothing to press');
    release(); await previewed(page); await page.unroute('**/api/lab/delete');
    assert.equal(await words(d.locator('.dlg-head')), 'Delete PDU-Rack-08? You can restore it for 90 days in Equipment, Deleted.');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancel', 'Cancel has the focus');
    assert.match(await words(d.locator('[data-list="items"]')), /^Unreachable since [^T]*\d\d:\d\d$/, 'since when, in the words of the site');
    assert.match(await words(d.locator('[data-list="screens"]')), /^Disappears from Lab, Equipment, Power(,| and) Lab display \(TV\)/);
    assert.deepEqual([await group(page, 'alerts_closed'), await group(page, 'twin_deleted')], [['PDU API availability'], ['PDU-Rack-08 (ITEM-0040)']], 'its open alert is closed and its 3D record deleted');
    await d.locator('[data-action="delete-details"]').click();
    assert.equal(await d.locator('[data-option="orphan_servers"]').count(), 0, 'no server hangs on it, so nothing is asked about servers');
    assert.deepEqual([await words(button(page)), await button(page).isEnabled(), await d.locator('#lab-delete-confirm').count()], ['Delete PDU-Rack-08', true, 0], 'no signs of life: one red button, nothing to type');
    const t0 = Date.now();
    await button(page).click();
    await gone(page, 'Deleted PDU-Rack-08');
    assert.equal(await page.locator('[data-window]').count(), 0, 'the window closes with the delete');
    assert.equal(await device('pdu8'), undefined, 'PDU-Rack-08 is deleted');
    checks.push('1 the window of PDU-Rack-08, More, Delete: "Delete this item?" until the preview is read, then its name, since when it does not answer, the alert that is closed, its 3D record ITEM-0040 and where it disappears; "Delete PDU-Rack-08" needs no typing and closes the window');

    // ── 2. the TV ──
    await pdusOnTv(7, LIVE_MS);
    await tv.waitForFunction(() => !(document.querySelector('.ld-attention')?.textContent || '').includes('PDU-Rack-08'), null, { timeout: LIVE_MS });
    const tvSeconds = (Date.now() - t0) / 1000;
    assert.ok(await attentionCount() < before, 'fewer things need attention');
    const mails = ((await json(admin, '/api/monitoring')).email_alerts?.recent || []).filter(r => /PDU-Rack-08/.test(r.subject)).map(r => r.subject);
    assert.equal(mails[0], '[DCIM closed] PDU-Rack-08: PDU API availability', 'the alert is closed');
    assert.ok(!mails.some(subject => subject.startsWith('[DCIM recovered]')), 'and never called recovered');
    checks.push(`2 the Viewer's TV has 7 PDUs and no alert of PDU-Rack-08 ${tvSeconds.toFixed(1)} s after the click; the alert is closed, not "recovered"`);

    // ── 3. Undo ──
    const t1 = Date.now();
    await undo(page, 'Deleted PDU-Rack-08').click();
    await toast(page, 'Restored PDU-Rack-08').waitFor();
    await pdusOnTv(8, LIVE_MS);
    const undoSeconds = (Date.now() - t1) / 1000;
    await tv.waitForTimeout(2500);
    assert.ok(!(await attention.textContent()).includes(ALERT), 'the alert stays closed');
    const back = await device('pdu8');
    assert.deepEqual([back?.name, back?.rack], ['PDU-Rack-08', 'Rack-08'], 'it is back as it was');
    checks.push(`3 Undo brings PDU-Rack-08 back (8 PDUs on the TV after ${undoSeconds.toFixed(1)} s); its alert stays closed`);

    // ── 4. what blocks a delete ──
    for (const [address, name, why] of [
      ['open=dev:pdu1', 'PDU 01', 'Remove PDU 01 from POWER_PROTECTED_OUTLETS in the server settings first'],
      ['open=dev:kvm2', 'KVM 02', 'Remote install is running on OPT21 through KVM 02 port 1; finish or cancel it first.'],
      ['open=dev:pdu2', 'PDU 02', 'Remote install is running on OPT21 with PDU 02; finish or cancel it first.'],
      ['srv=opt21', 'OPT21', 'Remote install is running on OPT21; finish or cancel it first.']]) {
      d = await ask(page, address, name);
      const blocked = await words(d.locator('[data-list="blockers"][role="alert"]'));
      assert.ok(blocked.startsWith(`This cannot be deleted now ${why}`), `${name}: ${blocked}`);
      assert.deepEqual([await button(page).isDisabled(), await d.locator('#lab-delete-confirm').count()], [true, 0], `${name}: Delete is off, and nothing is asked for`);
      await cancel(page);
    }
    checks.push('4 PDU 01 (a protected outlet), KVM 02 and PDU 02 (a remote install goes through them) and OPT21 (it is being installed): "This cannot be deleted now" with the reason, and Delete is off');

    // ── 5. PDU 03 answers ──
    d = await ask(page, 'open=dev:pdu3', 'PDU 03');
    assert.match(await words(d.locator('[data-evidence]')), /^PDU 03 is still in use Answers now /);
    const kept = await group(page, 'servers_kept');
    assert.deepEqual(kept.map(line => line.split(':')[0]).sort(), ['OPT31', 'OPT32', 'OPT33', 'OPT34']);
    assert.match(kept.find(line => line.startsWith('OPT31')), /^OPT31: still on KVM 03 port 1, /);
    for (const server of ['OPT32', 'OPT33', 'OPT34']) assert.match(kept.find(line => line.startsWith(server)), /: still answers, /);
    const typed = d.locator('#lab-delete-confirm');
    assert.equal(await words(d.locator('label[for="lab-delete-confirm"]')), 'Type PDU 03 to delete it');
    assert.equal(await button(page).isDisabled(), true, 'Delete waits for the name');
    await typed.fill('PDU 0'); await typed.press('Enter');
    assert.equal(await button(page).isDisabled(), true, 'a part of it is not enough, also not with Enter');
    await typed.fill('PDU 03');
    assert.equal(await button(page).isEnabled(), true);
    await cancel(page);
    assert.ok(await device('pdu3'), 'Cancel deleted nothing');
    checks.push('5 PDU 03 answers now: Delete waits until "PDU 03" is typed; OPT31 (still on KVM 03) and OPT32, OPT33 and OPT34 (still answer) are kept; Cancel deletes nothing');

    // ── 6. OPT11: its ports, the 3D page, the restore ── (a small window: the 3D is drawn by the processor here)
    const served = (await admin.context.request.get(origin + '/twin/', { maxRedirects: 0 })).status() === 200;
    const twinHas = async () => {
      const t = await admin.context.newPage();
      t.on('pageerror', e => errors.push(`3D: ${e.message}`));
      await t.setViewportSize({ width: 320, height: 240 });
      await t.goto(origin + '/twin/');
      await t.waitForFunction(() => window.__twin?.S.live.connected && window.__twin.S.model?.items?.length && window.__twin.S.live.devices?.length && 'removed' in window.__twin.S.live, null, { timeout: 60000 });
      await t.waitForTimeout(1000);
      const has = await t.evaluate(() => window.__twin.S.model.items.some(i => i.type === 'opt' && window.__twin.pingKey(i.name) === 'opt11'));
      await t.close();
      return has;
    };
    if (served) assert.equal(await twinHas(), true, 'the 3D page has OPT11 before');
    else notes.push('6 the 3D page is switched off, so it was not looked at (TWIN_ENABLED=1 for the fixture serves it)');
    d = await ask(page, 'srv=opt11', 'OPT11');
    assert.deepEqual((await group(page, 'ports_freed')).sort(), ['KVM 01 port 1', 'PDU 01 outlet 1']);
    await d.locator('#lab-delete-confirm').fill('OPT11');
    await button(page).click();
    await gone(page, 'Deleted OPT11');
    assert.deepEqual([await labelOf('pdu1', '1'), await labelOf('kvm1', '1')], ['Outlet 1', 'Port 1'], 'both ports have their plain names again');
    if (served) assert.equal(await twinHas(), false, 'the 3D page drops OPT11');
    // The message with Undo may be over by now, so it is restored as Equipment, Deleted does it.
    const batch = (await json(admin, '/api/lab/deleted')).batches.find(b => b.entries.some(e => e.id === 'opt11'));
    const listed = await admin.context.request.get(origin + '/api/lab/deleted');
    const post = (s, path, data, headers = {}) => s.context.request.post(origin + path, { headers: { ...s.headers, ...headers }, data });
    const plan = await (await post(admin, '/api/lab/restore', { batch: batch.id, dry_run: true })).json();
    assert.deepEqual([plan.blockers, plan.consequences.ports_restored.length], [[], 2], JSON.stringify(plan.consequences));
    const restored = await post(admin, '/api/lab/restore', { batch: batch.id, plan_revision: plan.plan_revision }, { 'If-Match': listed.headers()['etag'] });
    assert.equal(restored.status(), 200, await restored.text());
    assert.deepEqual([await labelOf('pdu1', '1'), await labelOf('kvm1', '1')], ['OPT11', 'OPT11'], 'the restore writes both names back');
    assert.ok(!(await json(admin, '/api/removed-servers')).hidden.includes('opt11'));
    checks.push('6 OPT11 from its window, with its name typed: PDU 01 outlet 1 and KVM 01 port 1 get free, ' + (served ? 'the 3D page drops it, ' : '') + 'and the restore writes both names back');

    // ── 7. three at once ── 3D records: while the 3D is switched off no page lists them, so the page is asked as its
    // own buttons ask it (act.openDelete of window/LabWindowProvider.jsx, found on the React tree).
    await page.goto(origin + '/?tab=power');
    await page.locator('[data-window-backdrop]').waitFor({ state: 'attached', timeout: 30000 });
    const RECORDS = ['ITEM-0044', 'ITEM-0045', 'ITEM-0048'];
    await page.evaluate(targets => {
      const root = document.querySelector('[data-window-backdrop]'), key = Object.keys(root).find(k => k.startsWith('__reactFiber$'));
      for (let fiber = root[key]; fiber; fiber = fiber.return) {
        const act = fiber.memoizedProps?.value?.act;
        if (typeof act?.openDelete === 'function') { act.openDelete(targets); return; }
      }
      throw new Error('the lab window provider is not on the page');
    }, RECORDS.map(id => ({ kind: 'twin', id })));
    d = await previewed(page);
    assert.equal(await words(d.getByRole('heading')), 'Delete 3 items?');
    assert.equal(await d.locator('[data-list="items"] input[type="checkbox"]:checked').count(), 3, 'no signs of life: all three are ticked');
    assert.equal(await words(d.locator('label[for="lab-delete-confirm"]')), 'Type 3 to delete 3 items');
    assert.deepEqual([await words(button(page)), await button(page).isDisabled()], ['Delete 3 items', true]);
    await d.locator('#lab-delete-confirm').fill('3');
    await button(page).click();
    await gone(page, 'Deleted 3 items');
    const records = async () => { const ids = new Set(((await json(admin, '/api/twin-data')).items || []).map(i => i.id)); return RECORDS.filter(id => ids.has(id)); };
    assert.deepEqual(await records(), [], 'the three records are deleted');
    await undo(page, 'Deleted 3 items').click();
    await toast(page, 'Restored 3 items').waitFor();
    assert.deepEqual(await records(), RECORDS, 'Undo puts them back');
    checks.push('7 three 3D records: "Delete 3 items?" with all three ticked asks for "3"; Undo restores all three');

    // ── 8. an Operator ──
    const op = operator.page, unit = async () => Object.entries(await json(operator, '/api/rack-items')).flatMap(([rack, list]) => list.map(u => ({ ...u, rack }))).find(u => u.id === 'u-pc300');
    d = await ask(op, 'open=unit:u-pc300', 'OPT300');
    assert.match((await group(op, 'notes')).join(), /^OPT300 stays .*Ping monitor; an Admin can delete it$/, 'the server of this name stays');
    assert.equal(await words(button(op)), 'Delete OPT300');
    // Somebody renames the unit while the question is open.
    const items = await operator.context.request.get(origin + '/api/rack-items'), renamed = await items.json(), name = 'Bench computer';
    for (const rack of Object.keys(renamed)) renamed[rack] = renamed[rack].map(u => (u.id === 'u-pc300' ? { ...u, name } : u));
    assert.equal((await admin.context.request.put(origin + '/api/rack-items', { data: renamed, headers: { ...admin.headers, 'If-Match': items.headers().etag } })).status(), 200);
    await button(op).click();
    await d.getByRole('alert').filter({ hasText: 'The lab changed meanwhile, so nothing was deleted. What stands here is up to date now: check it and press Delete again.' }).waitFor();
    assert.equal((await unit())?.name, name, 'nothing was deleted');
    await previewed(op);
    assert.equal(await words(button(op)), `Delete ${name}`, 'the question names what it is now');
    await button(op).click();
    await gone(op, `Deleted ${name}`);
    assert.equal(await unit(), undefined, 'the unit is deleted');
    await undo(op, `Deleted ${name}`).click();
    await toast(op, `Restored ${name}`).waitFor();
    assert.deepEqual([(await unit())?.rack, (await unit())?.u, (await unit())?.name], ['Rack-03', 2, name], 'Undo brings the unit back as it was');
    const off = await openWindow(op, 'open=dev:pdu8', 'PDU-Rack-08');
    assert.deepEqual([await words(off), await off.getAttribute('aria-disabled')], ['Delete Needs the Admin role', 'true']);
    await off.click({ force: true }); await op.waitForTimeout(300);
    assert.equal(await dialog(op).count(), 0, 'and it opens nothing');
    const refused = await post(operator, '/api/lab/delete', { targets: [{ kind: 'device', id: 'pdu8' }], dry_run: true });
    assert.deepEqual([refused.status(), (await refused.json()).detail], [403, 'Only an Admin can delete servers, PDUs, KVMs, racks and cooling units.']);
    checks.push('8 an Operator deletes the unit OPT300: renamed meanwhile, nothing is deleted and the question names it anew; then it is deleted, and Undo brings it back; in the window of a PDU Delete "Needs the Admin role", and POST /api/lab/delete answers 403');

    // ── 9. OPT74 was removed from the lab before ── its name is on PDU 07 outlet 4; here also on KVM 01 port 2 and on a
    // 3D record. The older removal (POST /api/removed-servers) records both ports, as on a site that used it.
    const twinDoc = await admin.context.request.get(origin + '/api/twin-data'), doc = await twinDoc.json();
    doc.items.push({ id: 'ITEM-OPT74', type: 'opt', name: 'OPT74', setup: 'SETUP-007', dcim: { optKey: 'opt74' } });
    const put = await admin.context.request.put(origin + '/api/twin-data', { headers: { ...admin.headers, 'If-Match': twinDoc.headers()['etag'] }, data: doc });
    assert.equal(put.status(), 200, await put.text());
    const named = await admin.context.request.patch(origin + '/api/devices/direct-label', { headers: admin.headers, data: { device_id: 'kvm1', port: '2', label: 'OPT74' } });
    assert.equal(named.status(), 200, await named.text());
    const removePlan = await (await post(admin, '/api/removed-servers', { name: 'OPT74', dry_run: true })).json();
    const removedList = await admin.context.request.get(origin + '/api/removed-servers');
    const removedNow = await post(admin, '/api/removed-servers', { name: 'OPT74', plan_revision: removePlan.plan_revision }, { 'If-Match': removedList.headers()['etag'] });
    assert.equal(removedNow.status(), 200, await removedNow.text());
    const isRemoved = async () => (await json(admin, '/api/removed-servers')).hidden.includes('opt74');
    const monitor = async () => { const t = (await json(admin, '/api/monitoring')).targets.find(t => t.id === 't74'); return [t.enabled, t.removed]; };
    const has3d = async () => ((await json(admin, '/api/twin-data')).items || []).some(i => i.id === 'ITEM-OPT74');
    assert.deepEqual([await isRemoved(), await monitor()], [true, [false, true]], 'OPT74 is removed, and its monitor is paused and marked so');
    await page.goto(origin + '/?tab=power&srv=opt74&sec=delete');
    d = await previewed(page);
    assert.equal(await words(d.getByRole('heading')), 'Delete OPT74?');
    assert.equal(await d.locator('[data-list="blockers"]').count(), 0, 'an earlier removal is no blocker');
    assert.deepEqual((await group(page, 'ports_freed')).sort(), ['KVM 01 port 2', 'PDU 07 outlet 4']);
    assert.match((await group(page, 'notes')).join(), /^OPT74 was removed from the lab before; it stays removed/);
    await d.locator('[data-action="delete-details"]').click();
    assert.deepEqual(await group(page, 'twin_deleted'), ['OPT74 (ITEM-OPT74)']);
    if (await d.locator('#lab-delete-confirm').count()) await d.locator('#lab-delete-confirm').fill('OPT74');
    assert.equal(await words(button(page)), 'Delete OPT74');
    await button(page).click();
    await gone(page, 'Deleted OPT74');
    assert.deepEqual([await labelOf('pdu7', '4'), await labelOf('kvm1', '2'), await has3d()], ['Outlet 4', 'Port 2', false], 'both ports are free and its 3D record is deleted');
    assert.deepEqual([await isRemoved(), await monitor()], [true, [false, true]], 'it stays removed, its monitor paused');
    await undo(page, 'Deleted OPT74').click();
    await toast(page, 'Restored OPT74').waitFor();
    assert.match(await words(toast(page, 'Restored OPT74')), /it stays removed from the lab, as before/);
    assert.deepEqual([await labelOf('pdu7', '4'), await labelOf('kvm1', '2'), await has3d(), await isRemoved()], ['OPT74', 'OPT74', true, true], 'Undo puts back the names and the record; it is still removed');
    checks.push('9 OPT74, removed before, by its link: Delete frees PDU 07 outlet 4 and KVM 01 port 2 and deletes its 3D record, it stays removed with its monitor paused; Undo puts all three back and says that it stays removed');

    assert.deepEqual(errors, [], 'no page errors');
  } catch (e) {
    console.error(e); process.exitCode = 1;
  } finally {
    release();
    await browser.close();
    checks.forEach(c => console.log('PASS', c));
    notes.forEach(n => console.log('NOTE', n));
    console.log(process.exitCode ? 'FAILED' : `OK ${checks.length} checks`);
  }
})();
