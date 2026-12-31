// The windows of a unit and of a cooling unit (units/UnitWindow.jsx, units/CoolingWindow.jsx), open=unit:<id> and
// open=cooling:<id> over any page, and the form that adds a unit by hand (units/AddUnitDialog.jsx).
//  UW-1 One value is changed in its row: the pencil opens its field with the cursor in it, Escape leaves it as it was,
//       closing the window over typed text asks first, Save sends the list with If-Match, Undo in the message takes it back.
//  UW-2 Another session saved the list meanwhile (the change feed is held). A change of another unit: the save goes through
//       and nothing of that session is lost. The same field: nothing is saved, the window says what it is now and keeps
//       the typed text; the next Save replaces it.
//  UW-3 On a server's floor a unit has that server's owner, read only, with a link to the server (Back comes back). Without
//       a server it has its own: chosen from a menu with the keyboard, which keeps its place while it is saved; Undo.
//  UW-4 Move on the small map to the main storage; Undo puts it back on its floor; "Show on the map" selects that floor.
//  UW-5 Not seen for 30 days: Delete stands in the bar and asks in the one delete dialog. Undo brings the unit back. Deleted
//       again, its window names it, says when (an Admin also reads who did it) and restores it. An id that is in no list
//       offers a search.
//  UW-6 A cooling unit: an Operator moves and renames it, each with Undo; Delete is for an Admin, an Operator reads why.
//  UW-7 "Add unit" in a server's window: the form knows the floor, asks for a name, adds the unit and opens its window. A
//       barcode that another unit has is refused at its field; a linked one cannot be changed; Back lists the unit.
//  UW-8 The other ways to that form: the band of the Lab page, "Add by hand" in the scan dialog of the map's "+" (both know
//       the floor), and Equipment, Add, where the place is asked for.
//  UW-9 A Viewer reads both windows and can change nothing. No sideways scroll at 1440, 1280, 1024, 390 and 375 px, with
//       every field open and in the Move dialog too. Buttons and links are called by the words that are seen on them first.
//  UW-10 Three units of one name on one shelf: the search tells them apart by S/N and opens the one that was found, in the
//       band, in Move, in Delete, in its window and on "Show on the map".
//  UW-11 The one that was chosen stays the one: Undo of its delete shows it again, and when it leaves the shelf the band
//       says where it is now instead of showing another one of that name.
// Fixture: tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1. Every change is undone and
// checked. Only fixture data; no hardware.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9702';
const PASSWORD = 'test-password-123';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  let items0 = null, chillers0 = null, owners0 = null, release = () => {};
  async function session(username, viewport = { width: 1440, height: 1000 }) {
    const context = await browser.newContext({ viewport });
    context.setDefaultTimeout(20000);
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const login = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(login.status(), 200, `${username} signs in`);
    const csrf = (await login.json()).csrf_token, page = await context.newPage(), sent = [];
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push(`${username} native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    page.on('request', r => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && r.url().startsWith(origin + '/api/')) sent.push({ what: `${r.method()} ${decodeURIComponent(new URL(r.url()).pathname)}`, match: r.headers()['if-match'] || '', body: r.postData() || '' }); });
    return { context, page, csrf, username, sent };
  }
  const win = (page, kind) => page.locator(`[data-window="${kind}"]`), dialog = (page, name) => page.locator(`[data-dialog="${name}"]`);
  const toast = (page, text) => page.locator('.lab-toast').filter({ hasText: text });
  const undo = (page, text) => toast(page, text).getByRole('button', { name: 'Undo', exact: true });
  const param = (page, name) => new URL(page.url()).searchParams.get(name);
  const words = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const titled = (scope, name) => scope.getByRole('heading', { name, exact: true });
  // The cursor goes to a field a moment after the field is drawn, on a busy computer a longer one: waited for up to 2 seconds.
  const hasFocus = locator => locator.evaluate(el => new Promise(done => {
    const until = performance.now() + 2000, look = () => (el === document.activeElement ? done(true) : performance.now() > until ? done(false) : setTimeout(look, 20)); look(); }));
  // Buttons and links whose name (aria-label) does not start with the words that are seen on them.
  const misnamed = scope => scope.locator(':is(button, a)[aria-label]').evaluateAll(els => { const say = text => text.replace(/\s+/g, ' ').trim().toLowerCase();
    return els.filter(e => e.getClientRects().length && !say(e.getAttribute('aria-label')).startsWith(say(e.innerText))).map(e => `"${say(e.innerText)}" is called "${e.getAttribute('aria-label')}"`); });

  try {
    const admin = await session('admin'), operator = await session('operator'), viewer = await session('viewer');
    const api = admin.context.request;
    assert.equal((await (await api.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    assert.ok((await (await api.get(origin + '/api/devices/')).json()).some(d => d.id === 'pdu8'), 'Start the fixture with DCIM_FIXTURE_ONE_PLACE=1');
    const get = async path => (await api.get(origin + path)).json();
    const items = async () => { const r = await api.get(origin + '/api/rack-items'); return { data: await r.json(), etag: r.headers().etag }; };
    const find = (doc, id) => { for (const [rack, list] of Object.entries(doc)) { const item = list.find(i => i.id === id); if (item) return { rack, item }; } return null; };
    const saved = async id => find((await items()).data, id);
    async function putItems(mutate) {
      const { data, etag } = await items(); mutate(data);
      const r = await api.put(origin + '/api/rack-items', { data, headers: { 'If-Match': etag, 'X-DCIM-CSRF': admin.csrf } });
      assert.equal(r.status(), 200, await r.text());
    }
    const change = (id, fields) => putItems(d => { for (const rack of Object.keys(d)) d[rack] = d[rack].map(i => (i.id === id ? { ...i, ...fields } : i)); });
    const chiller = async id => (await get('/api/chillers')).units.find(u => u.id === id);
    items0 = (await items()).data; chillers0 = await get('/api/chillers'); owners0 = await get('/api/opt-owners');
    const op = operator.page, uw = win(op, 'unit'), sent = operator.sent;
    const open = async (page, address, kind, name) => { await page.goto(`${origin}/?${address}`); await titled(win(page, kind), name).waitFor({ timeout: 30000 }); return win(page, kind); };
    const row = field => uw.locator(`[data-field="${field}"]`), place = uw.locator('[data-action="place"]'), save = uw.locator('[data-action="save-unit"]');

    // ── UW-1 one value in its row ──
    await open(op, 'tab=power&open=unit:u-old-nic', 'unit', 'Old NIC');
    assert.equal(await words(place), 'Rack-04, floor 3');
    assert.match(await words(uw.locator('.lab-window-state')), /^Not seen for 4\d days$/);
    const serial = uw.getByLabel('Serial number', { exact: true });
    await uw.getByRole('button', { name: 'OLD-NIC-001. Change the serial number', exact: true }).focus();
    await op.keyboard.press('Enter');
    await serial.waitFor();
    assert.deepEqual([await serial.inputValue(), await hasFocus(serial)], ['OLD-NIC-001', true], 'the field opens with the cursor in it');
    await serial.fill('OLD-NIC-00X'); await op.keyboard.press('Escape');
    await serial.waitFor({ state: 'detached' });
    assert.deepEqual([await words(row('serial_number').getByRole('button')), await hasFocus(row('serial_number').getByRole('button'))], ['OLD-NIC-001', true], 'Escape leaves the value and the window, with the focus on the value');
    await op.keyboard.press('Enter'); await serial.fill('OLD-NIC-002');
    await uw.getByRole('button', { name: 'Close', exact: true }).click();
    await titled(dialog(op, 'confirm'), 'Close without saving?').waitFor();
    assert.match(await words(dialog(op, 'confirm')), /You changed the serial number of Old NIC and did not save it\./);
    await op.keyboard.press('Escape'); await dialog(op, 'confirm').waitFor({ state: 'detached' });
    assert.equal(await serial.inputValue(), 'OLD-NIC-002', 'the typed text is still there');
    assert.deepEqual(sent, [], 'nothing was sent before Save');
    await save.click();
    await toast(op, 'Saved Old NIC.').waitFor();
    assert.equal((await saved('u-old-nic')).item.serial_number, 'OLD-NIC-002');
    assert.deepEqual([sent.map(s => s.what), !!sent[0].match], [['PUT /api/rack-items'], true], 'one save, with If-Match');
    await uw.getByRole('button', { name: 'OLD-NIC-002. Change the serial number', exact: true }).waitFor();
    await undo(op, 'Saved Old NIC.').click();
    await toast(op, 'Old NIC is as it was before.').waitFor();
    assert.equal((await saved('u-old-nic')).item.serial_number, 'OLD-NIC-001');
    checks.push('UW-1 open=unit:u-old-nic over the Power page ("Rack-04, floor 3", "Not seen for 4x days"): Enter on the serial number opens its field, Escape leaves it, Close asks before the typed text is lost, Save sends PUT /api/rack-items with If-Match, Undo takes it back');

    // ── UW-2 another session saved meanwhile ──
    await op.route('**/api/changes', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await open(op, 'tab=power&open=unit:u-old-nic', 'unit', 'Old NIC');
    await sleep(3000);   // what the page reads by itself is over before the other session saves
    await change('ci-1', { notes: 'Changed in another session' });
    const model = uw.getByLabel('Model', { exact: true });
    await uw.getByRole('button', { name: 'Not recorded. Add the model', exact: true }).click();
    await model.fill('QA model'); sent.length = 0;
    await save.click();
    await toast(op, 'Saved Old NIC.').waitFor();
    assert.equal(sent.length, 2, 'the list was changed meanwhile, so it was read again and the save repeated on it');
    assert.deepEqual([(await saved('u-old-nic')).item.model, (await saved('ci-1')).item.notes], ['QA model', 'Changed in another session'], 'both changes are in the list');
    await sleep(3000);
    await change('u-old-nic', { model: 'Theirs' });
    await uw.getByRole('button', { name: 'QA model. Change the model', exact: true }).click();
    await model.fill('Mine');
    await save.click();
    assert.equal(await words(uw.locator('[data-unit-error]')), 'Nothing was saved: the model is "Theirs" now, saved in another session. Check it and save again.');
    assert.deepEqual([(await saved('u-old-nic')).item.model, await model.inputValue()], ['Theirs', 'Mine'], 'nothing was replaced, and the text is still there');
    await save.click();
    await uw.getByRole('button', { name: 'Mine. Change the model', exact: true }).waitFor();
    assert.equal((await saved('u-old-nic')).item.model, 'Mine', 'a second Save, now that it was said, replaces it');
    await op.unroute('**/api/changes');
    checks.push('UW-2 the list was saved in another session (change feed held): a change of another unit stays and the save goes through on top of it; the same field is not replaced: "Nothing was saved: the model is "Theirs" now, saved in another session", the typed text stays, and the next Save replaces it');

    // ── UW-3 whose it is ──
    await open(op, 'tab=power&open=unit:u-tray53', 'unit', 'Tray 53');
    const derived = uw.locator('[data-unit-owner="derived"]');
    await derived.locator('[data-owner-value]').getByText('Alice Feed', { exact: true }).waitFor();
    await derived.getByText('The owner of OPT53, the server on this floor. It is changed there.', { exact: true }).waitFor();
    assert.equal(await uw.locator('[data-action="owner"]').count(), 0, 'nothing to change it here');
    await derived.getByRole('button', { name: 'OPT53', exact: true }).click();
    await titled(win(op, 'server'), 'OPT53').waitFor();
    assert.equal(param(op, 'srv'), 'opt53');
    await op.goBack();
    await titled(uw, 'Tray 53').waitFor();
    await open(op, 'tab=power&open=unit:storage-fixture', 'unit', 'Spare switch');
    const own = uw.locator('[data-unit-owner="own"] [data-action="owner"]'), person = 'Yaniv Shnur', key = 'item:storage-fixture';
    await uw.locator('[data-action="owner"][aria-label="No owner. Change the owner of Spare switch"]:not([disabled])').waitFor();
    // By keyboard, with the save held, so that there is time to look.
    const held = new Promise(done => { release = done; });
    await op.route('**/api/opt-owners/**', async route => { await held; await route.continue(); });
    await own.focus(); await op.keyboard.press('Enter');
    const menu = op.getByRole('menu', { name: 'Owner of Spare switch', exact: true });
    await menu.waitFor();
    await menu.getByRole('menuitem', { name: person, exact: true }).focus(); await op.keyboard.press('Enter');
    await uw.locator('[data-action="owner"][aria-busy="true"]').waitFor();
    assert.deepEqual([await hasFocus(own), await own.evaluate(e => e.disabled), await own.getAttribute('aria-label')], [true, false, 'Saving. Change the owner of Spare switch'], 'the button has the focus while the owner is saved');
    await op.keyboard.press('Enter');
    assert.equal(await op.getByRole('menu').count(), 0, 'and a press opens nothing meanwhile');
    release();
    await toast(op, `The owner of Spare switch is ${person} now.`).waitFor();
    await op.unroute('**/api/opt-owners/**');
    assert.deepEqual([await own.getAttribute('aria-label'), await hasFocus(own), (await get('/api/opt-owners'))[key]], [`${person}. Change the owner of Spare switch`, true, person]);
    await undo(op, `The owner of Spare switch is ${person} now.`).click();
    await toast(op, 'Spare switch has no owner again.').waitFor();
    assert.deepEqual([await words(own), (await get('/api/opt-owners'))[key]], ['No owner', undefined]);
    checks.push(`UW-3 Tray 53 on the floor of OPT53 shows Alice Feed, "The owner of OPT53, the server on this floor. It is changed there.", and its link opens that window (Back returns); Spare switch in the storage has its own owner: chosen by keyboard, the button keeps the focus and opens nothing while it is saved (${key}), and Undo clears it`);

    // ── UW-4 Move, Undo, Show on the map ── (the main storage by its id: its name on the site is being changed)
    await open(op, 'tab=power&open=unit:u-old-nic', 'unit', 'Old NIC');
    await uw.locator('[data-action="move-unit"]').click();
    const move = dialog(op, 'unit-move'), go = move.locator('[data-action="confirm-move"]');
    await titled(move, 'Move Old NIC').waitFor();
    assert.match(await words(move), /S\/N OLD-NIC-001, now in Rack-04, floor 3/);
    assert.equal(await go.isDisabled(), true, 'no place is chosen yet');
    await move.locator('[data-place="Storage-Main.0"]').click();
    assert.match(await words(go), /^Move to (Main storage|Storage-Main)$/);
    await go.click();
    await move.waitFor({ state: 'detached' });
    await toast(op, /^Moved Old NIC \(S\/N OLD-NIC-001\) to (Main storage|Storage-Main)\./).waitFor();
    assert.match(await words(place), /^(Main storage|Storage-Main)$/);
    let at = await saved('u-old-nic');
    assert.deepEqual([at.rack, at.item.u], ['Storage-Main', 0]);
    await undo(op, 'Moved Old NIC (S/N OLD-NIC-001) to').click();
    await toast(op, 'Old NIC is in Rack-04, floor 3 again.').waitFor();
    at = await saved('u-old-nic');
    assert.deepEqual([at.rack, at.item.u, await words(place)], ['Rack-04', 3, 'Rack-04, floor 3']);
    await uw.locator('[data-action="show-on-map"]').click();
    await uw.waitFor({ state: 'detached' });
    await op.locator('.map-floor.is-sel[data-floor="Rack-04.3"]').waitFor();
    assert.equal(param(op, 'tab'), 'lab');
    checks.push('UW-4 Move Old NIC to the main storage on the small map: saved and shown; Undo puts it back in Rack-04, floor 3; "Show on the map" closes the window and selects that floor');

    // ── UW-5 Delete in the bar, Undo, Restore, an unknown id ──
    const del = dialog(op, 'delete');
    // The question, once its preview was read; its typed name when it asks for one.
    async function confirmDelete(page, name) {
      await page.waitForFunction(() => { const d = document.querySelector('[data-dialog="delete"]'); return d?.getAttribute('aria-busy') === 'false' && d.querySelector('[data-list="items"]'); }, null, { timeout: 30000 });
      const asked = dialog(page, 'delete'), typed = asked.locator('#lab-delete-confirm');
      await titled(asked, `Delete ${name}?`).waitFor();
      if (await typed.count()) await typed.fill(name);
      await asked.locator('[data-action="delete"]').click();
      await asked.waitFor({ state: 'detached' });
    }
    await open(op, 'tab=power&open=unit:u-old-nic', 'unit', 'Old NIC');
    const inBar = uw.locator('.lab-window-bar').getByRole('button', { name: 'Delete', exact: true });
    sent.length = 0;
    await inBar.click(); await confirmDelete(op, 'Old NIC');
    const deletes = sent.filter(s => s.what === 'POST /api/lab/delete').map(s => JSON.parse(s.body));
    assert.ok(deletes.length >= 2 && deletes.every(b => JSON.stringify(b.targets) === '[{"kind":"unit","id":"u-old-nic"}]'), JSON.stringify(deletes));
    assert.equal(await saved('u-old-nic'), null, 'deleted');
    assert.equal(await uw.count(), 0, 'its window closed');
    await undo(op, 'Deleted Old NIC').click();
    await toast(op, 'Restored').waitFor({ timeout: 15000 });
    assert.ok(await saved('u-old-nic'), 'Undo brought it back');
    await open(op, 'tab=power&open=unit:u-old-nic', 'unit', 'Old NIC');
    await inBar.click(); await confirmDelete(op, 'Old NIC');
    await open(op, 'tab=power&open=unit:u-old-nic', 'unit', 'Old NIC');   // named, not shown by its id
    const banner = uw.locator('[data-deleted-banner]');
    await banner.waitFor();
    assert.match(await words(banner), /^Deleted, .*\d\d:\d\d Restore$/);
    await (await open(admin.page, 'tab=power&open=unit:u-old-nic', 'unit', 'Old NIC')).getByText(/^Deleted by operator, .*\d\d:\d\d$/).waitFor();
    assert.equal(await words(uw.locator('.lab-window-state')), 'Deleted');
    await banner.getByRole('button', { name: 'Restore', exact: true }).click();
    await toast(op, 'Old NIC is back.').waitFor({ timeout: 15000 });
    await uw.locator('[data-unit-form]').waitFor();
    assert.ok(await saved('u-old-nic'), 'restored from its window');
    await op.goto(origin + '/?tab=power&open=unit:no-such-unit');
    await uw.getByText('There is no unit with the id no-such-unit.', { exact: true }).waitFor();
    await uw.getByRole('heading', { name: 'Open another unit', exact: true }).waitFor();
    await uw.getByRole('button', { name: 'Old NIC', exact: true }).click();
    await titled(uw, 'Old NIC').waitFor(); await uw.locator('[data-unit-form]').waitFor();
    assert.equal(param(op, 'open'), 'unit:u-old-nic');
    checks.push('UW-5 an Operator deletes Old NIC with the Delete in its bar (a dry run and a delete of {kind: unit, id: u-old-nic}); Undo brings it back; deleted again, its window is still called Old NIC, says when (to an Admin also "by operator") and Restore brings it back; an unknown id says so, and the list of the units there are opens Old NIC');

    // ── UW-6 a cooling unit ──
    const cw = win(op, 'cooling'), where = cw.locator('[data-action="place"]');
    await open(op, 'tab=power&open=cooling:ch5', 'cooling', 'Cooling');
    assert.equal(await words(where), 'Rack-05, floor 3');
    await cw.locator('[data-action="move-cooling"]').click();
    const cool = dialog(op, 'cooling-move');
    await cool.locator('[data-place="Rack-05.4"]').click();
    await cool.getByRole('button', { name: 'Move to Rack-05, floor 4', exact: true }).click();
    await toast(op, 'Moved Cooling to Rack-05, floor 4.').waitFor();
    assert.deepEqual([(await chiller('ch5')).u, await words(where)], [4, 'Rack-05, floor 4']);
    await undo(op, 'Moved Cooling to Rack-05, floor 4.').click();
    await toast(op, 'Cooling is in Rack-05, floor 3 again.').waitFor();
    assert.deepEqual([(await chiller('ch5')).u, await words(where)], [3, 'Rack-05, floor 3']);
    await cw.locator('[data-action="rename-cooling"]').click();
    await cw.getByLabel('Name', { exact: true }).fill('QA cooling'); await op.keyboard.press('Enter');
    await toast(op, 'Renamed Cooling to QA cooling.').waitFor();
    await titled(cw, 'QA cooling').waitFor();
    assert.equal((await chiller('ch5')).name, 'QA cooling');
    await undo(op, 'Renamed Cooling to QA cooling.').click();
    await toast(op, 'It is called Cooling again.').waitFor();
    assert.equal((await chiller('ch5')).name, 'Cooling');
    await cw.getByRole('button', { name: 'More for Cooling', exact: true }).click();
    const off = op.getByRole('menu').locator('[data-item="delete"]');
    assert.deepEqual([await words(off), await off.getAttribute('aria-disabled')], ['Delete Needs the Admin role', 'true']);
    await off.click({ force: true }); await sleep(300);
    assert.equal(await del.count(), 0, 'and it opens nothing');
    const ad = admin.page;
    await open(ad, 'tab=power&open=cooling:ch5', 'cooling', 'Cooling');
    await win(ad, 'cooling').getByRole('button', { name: 'More for Cooling', exact: true }).click();
    await ad.getByRole('menu').getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await confirmDelete(ad, 'Cooling');
    assert.equal(await chiller('ch5'), undefined, 'deleted');
    await undo(ad, 'Deleted Cooling').click();
    await toast(ad, 'Restored').waitFor({ timeout: 15000 });
    assert.ok(await chiller('ch5'), 'Undo restored the cooling unit');
    checks.push('UW-6 an Operator moves the cooling unit ch5 to Rack-05, floor 4 and renames it, and Undo takes back each; its Delete is off and says "Needs the Admin role"; an Admin deletes it from More, and Undo restores it');

    // ── UW-7 Add unit from the window of a server ──
    const sw = await open(op, 'tab=power&srv=opt51&sec=units', 'server', 'OPT51');
    await sw.locator('[data-section="units"] [data-action="add-unit"]').click();
    const add = dialog(op, 'add-unit'), addHere = add.getByRole('button', { name: 'Add to Rack-05, floor 1', exact: true }), nameOf = add.locator('[data-field="name"]');
    await titled(add, 'Add a unit').waitFor();
    assert.equal(await hasFocus(nameOf), true, 'the cursor is in Name');
    sent.length = 0;
    await addHere.click();
    await add.getByRole('alert').filter({ hasText: 'Type a name for the unit.' }).waitFor();
    assert.deepEqual(sent, [], 'a unit without a name is not sent');
    await nameOf.fill('QA window unit');
    await add.locator('[data-field="serial_number"]').fill('QA-WIN-UNIT-1');
    await addHere.click();
    await titled(uw, 'QA window unit').waitFor();
    const created = Object.values((await items()).data).flat().find(i => i.serial_number === 'QA-WIN-UNIT-1');
    assert.deepEqual([created?.u, find((await items()).data, created.id).rack, param(op, 'open')], [1, 'Rack-05', `unit:${created.id}`]);
    assert.match(await words(uw.locator('[data-unit-owner="derived"]')), / OPT51, the server on this floor\./);
    // Edit opens every field; a barcode another unit has is refused at its field and nothing of it is saved.
    await uw.locator('[data-action="edit-unit"]').click();
    const barcode = uw.getByLabel('Barcode', { exact: true }), position = uw.getByLabel('Position', { exact: true });
    await barcode.fill('TEST-002'); await position.fill('left slot');
    await save.click();
    await row('barcode').getByRole('alert').filter({ hasText: /^Switch 02 in Rack-\d\d, floor \d has this barcode\.$/ }).waitFor();
    await uw.locator('[data-field="barcode"] input:focus').waitFor();      // the cursor goes there a moment after the words
    assert.deepEqual([await barcode.getAttribute('aria-invalid'), await hasFocus(barcode), await position.inputValue()], ['true', true, 'left slot'], 'the refusal stands at the barcode, and the rest is still typed');
    assert.equal((await saved(created.id)).item.barcode, undefined, 'nothing was saved');
    await barcode.fill('QA-WIN-BC-1');
    await save.click();
    await uw.locator('[data-barcode-linked]').waitFor();
    const linked = (await saved(created.id)).item;
    assert.deepEqual([linked.barcode, linked.shelf_position], ['QA-WIN-BC-1', 'left slot']);
    assert.equal(await words(place), 'Rack-05, floor 1, left slot');
    assert.equal(await row('barcode').getByRole('button').count(), 0, 'a linked barcode cannot be changed');
    await uw.locator('[data-action="edit-unit"]').click();
    assert.deepEqual([await barcode.count(), await position.count()], [0, 1], 'also not with every field open');
    await op.keyboard.press('Escape'); await position.waitFor({ state: 'detached' });
    await op.goBack();
    await sw.locator(`[data-unit-id="${created.id}"]`).waitFor();
    await putItems(d => { d['Rack-05'] = d['Rack-05'].filter(i => i.id !== created.id); });
    checks.push('UW-7 the window of OPT51, Units, Add unit: Rack-05, floor 1 is set, a name is asked for, "QA window unit" is added and its window opens (its owner is that of OPT51); barcode TEST-002 is refused at its field ("Switch 02 in … has this barcode."), QA-WIN-BC-1 and the position "left slot" are saved, the linked barcode cannot be changed; Back lists the unit under OPT51');

    // ── UW-8 the other ways to the form ──
    const settled = () => op.waitForFunction(() => document.querySelector('.lab[data-view] [data-floor]') && !document.querySelector('[title="The units are not read yet"]'), null, { timeout: 30000 });
    const leave = async box => { await op.keyboard.press('Escape'); await box.waitFor({ state: 'detached' }); };
    sent.length = 0;
    await op.goto(origin + '/?tab=lab&srv=opt51'); await settled();
    await op.locator('section.dock[data-dock="server"] [data-action="add-unit"]').click();
    await addHere.waitFor(); await leave(add);
    await op.getByRole('button', { name: 'Scan a unit into Rack-05, floor 1', exact: true }).click();
    await dialog(op, 'scan-unit').getByRole('button', { name: 'Add by hand', exact: true }).click();
    await addHere.waitFor(); await leave(add);
    await op.goto(origin + '/?tab=inventory'); await op.locator('[data-action="add"]').click();
    await op.getByRole('menu').getByRole('menuitem', { name: 'Unit', exact: true }).click();
    const plain = add.getByRole('button', { name: 'Add', exact: true });
    await nameOf.fill('QA nowhere'); await plain.click();
    await add.getByRole('alert').filter({ hasText: 'Choose where it is: tap its floor or shelf on the map.' }).waitFor();
    await add.locator('[data-place="Rack-05.1"]').click();
    await addHere.waitFor();
    await op.keyboard.press('Escape');
    const lose = dialog(op, 'confirm').locator('[data-action="confirm"]');
    await lose.waitFor(); await sleep(600);   // the answer waits a moment, so that a double press does not give it
    await lose.click(); await add.waitFor({ state: 'detached' });
    assert.deepEqual(sent, [], 'nothing was added');
    checks.push('UW-8 the form for a unit also opens from "Add unit" in the band of OPT51 and from "Add by hand" in the scan dialog of the map\'s "+", both with Rack-05, floor 1, and from Equipment, Add, Unit, where the place is asked for and chosen on the small map; leaving it with a typed name asks first');

    // ── UW-9 a Viewer, the widths, the names ──
    const vp = viewer.page, vw = await open(vp, 'tab=power&open=unit:u-tray53', 'unit', 'Tray 53');
    await vw.getByText('Read only. Changes need the Operator role.', { exact: true }).waitFor();
    await vw.locator('[data-unit-form]').getByText('TRAY-053', { exact: true }).waitFor();
    await vw.locator('[data-unit-owner="derived"]').waitFor();   // the servers and the owners may be read after the units
    const controls = async scope => (await scope.locator('button, a, input, select, textarea').evaluateAll(els => els.map(e => (e.getAttribute('aria-label') || e.innerText).trim())));
    assert.deepEqual(await controls(vw), ['Close', 'More for Tray 53', 'Show on the map', 'OPT53'], 'nothing that changes the unit');
    await vw.getByRole('button', { name: 'More for Tray 53', exact: true }).click();
    assert.deepEqual(await vp.getByRole('menu').getByRole('menuitem').evaluateAll(els => els.map(e => e.innerText.trim())), ['Show on the map', 'Copy link']);
    await vp.keyboard.press('Escape');
    const vc = await open(vp, 'tab=power&open=cooling:ch5', 'cooling', 'Cooling');
    await vc.getByText('Rack-05, floor 3', { exact: true }).first().waitFor();
    await vc.getByRole('button', { name: 'OPT53', exact: true }).waitFor();   // as above: the servers may be read after the cooling units
    assert.deepEqual(await controls(vc), ['Close', 'More for Cooling', 'Show on the map', 'OPT53'], 'nothing that changes the cooling unit');
    assert.deepEqual(viewer.sent, []);
    for (const width of [1440, 1280, 1024, 390, 375]) {
      const fits = async what => { const size = await op.evaluate(() => ({ page: document.documentElement.scrollWidth - window.innerWidth, inside: [...document.querySelectorAll('[data-window], [data-window-body], [data-dialog]')].map(e => e.scrollWidth - e.clientWidth) }));
        assert.ok(size.page <= 0 && size.inside.length && size.inside.every(n => n <= 0), `${width} px, ${what}: no sideways scroll ${JSON.stringify(size)}`); };
      await op.setViewportSize({ width, height: width < 600 ? 812 : 900 });
      await open(op, 'tab=lab&open=unit:storage-fixture', 'unit', 'Spare switch');
      await own.waitFor(); await fits('the window');
      assert.deepEqual(await misnamed(uw), [], `${width} px: the names in the window`);
      await uw.locator('[data-action="move-unit"]').click(); await move.locator('[data-place="Rack-05.1"]').click(); await fits('the Move dialog');
      assert.deepEqual(await misnamed(move), [], `${width} px: the names in the Move dialog`);
      await leave(move);
      await uw.locator('[data-action="edit-unit"]').click(); await position.waitFor(); await fits('every field open');
    }
    checks.push('UW-9 a Viewer has only "Show on the map", the link to the server, "Copy link" and Close in both windows; no sideways scroll at 1440, 1280, 1024, 390 and 375 px in the window, with every field open and in the Move dialog; every button and link there is called by the words on it first');

    // ── UW-10 units of one name on one shelf ──
    await op.setViewportSize({ width: 1440, height: 1000 });
    await putItems(d => { for (const n of [1, 2, 3]) d['Storage shelf'].push({ id: `twin-${n}`, name: 'Spare NIC', type: 'switch', u: 7, serial_number: `QA-TWIN-${n}` }); });
    await op.goto(origin + '/?tab=lab'); await settled();
    const search = op.getByLabel('Search the lab', { exact: true }), band = op.locator('section.dock');
    const numbers = async scope => (await words(scope)).match(/QA-TWIN-\d/g) || [];
    await search.fill('QA-TWIN-');
    await op.waitForFunction(() => document.querySelectorAll('.dock .d-row').length === 3);
    assert.deepEqual((await numbers(band)).sort(), ['QA-TWIN-1', 'QA-TWIN-2', 'QA-TWIN-3'], 'each line says which one it is');
    await search.fill('QA-TWIN-3');
    await op.waitForFunction(() => document.querySelectorAll('.dock .d-row').length === 1);
    await op.keyboard.press('Enter');
    await band.locator('[data-action="open-unit"]').waitFor();
    assert.deepEqual([param(op, 'open'), param(op, 'unit')], ['floor:Storage shelf.7', 'twin-3']);
    const all3 = await numbers(band);
    assert.deepEqual([all3[0], all3.slice(1).sort()], ['QA-TWIN-3', ['QA-TWIN-1', 'QA-TWIN-2']], 'the one that was searched for stands first');
    assert.match(await words(band), /2 more units here/i);
    await band.getByRole('button', { name: 'More', exact: true }).click();
    await op.getByRole('menu').getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await op.waitForFunction(() => document.querySelector('[data-dialog="delete"]')?.getAttribute('aria-busy') === 'false');
    assert.deepEqual(await numbers(del), ['QA-TWIN-3'], 'Delete says which one it takes');
    await leave(del);
    await band.locator('[data-action="move-unit"]').click();
    await titled(move, 'Move Spare NIC').waitFor();
    assert.deepEqual(await numbers(move), ['QA-TWIN-3'], 'and so does Move');
    await leave(move);
    await titled(uw, 'Spare NIC').waitFor();
    assert.deepEqual([param(op, 'open'), await numbers(uw)], ['unit:twin-3', ['QA-TWIN-3']], 'its window is the one of that unit');
    await uw.locator('[data-action="show-on-map"]').click();
    await uw.waitFor({ state: 'detached' });
    await band.locator('[data-action="open-unit"]').waitFor();
    assert.deepEqual([param(op, 'open'), param(op, 'unit'), (await numbers(band))[0]], ['floor:Storage shelf.7', 'twin-3', 'QA-TWIN-3']);
    assert.equal(Object.values((await items()).data).flat().filter(i => /^twin-/.test(i.id)).length, 3, 'nothing was moved or deleted');
    checks.push('UW-10 three "Spare NIC" on shelf 7: the search lists each with its S/N, Enter on QA-TWIN-3 opens the shelf with that one first ("2 more units here"), Delete and Move say S/N QA-TWIN-3, Open unit opens it, and "Show on the map" comes back to it');

    // ── UW-11 the chosen one is deleted and brought back, moved elsewhere, deleted elsewhere ──
    await band.getByRole('button', { name: 'More', exact: true }).click();
    await op.getByRole('menu').getByRole('menuitem', { name: 'Delete', exact: true }).click();
    await confirmDelete(op, 'Spare NIC');
    await toast(op, 'Deleted Spare NIC').waitFor();
    assert.equal(await saved('twin-3'), null);
    await undo(op, 'Deleted Spare NIC').click();
    await toast(op, 'Restored Spare NIC').waitFor();
    await band.locator('[data-action="open-unit"]').waitFor();
    assert.deepEqual([param(op, 'open'), param(op, 'unit'), (await numbers(band))[0]], ['floor:Storage shelf.7', 'twin-3', 'QA-TWIN-3'], 'the one that came back, not the first of that name');
    await change('twin-3', { u: 9 });
    const away = band.getByRole('status').filter({ hasText: /^The unit you chose/ });
    await away.waitFor();
    assert.match(await words(away), /^The unit you chose is on .+, shelf 9 now$/);
    assert.deepEqual([(await numbers(band)).sort(), await band.locator('[data-action="open-unit"], [data-action="move-unit"]').count()], [['QA-TWIN-1', 'QA-TWIN-2'], 0], 'the others are listed; nothing acts on one of them unseen');
    await band.getByRole('button', { name: 'More', exact: true }).click();
    assert.equal(await op.getByRole('menu').getByRole('menuitem', { name: 'Delete', exact: true }).count(), 0);
    await op.keyboard.press('Escape');
    await away.getByRole('button').click();
    await band.locator('[data-action="open-unit"]').waitFor();
    assert.deepEqual([param(op, 'open'), param(op, 'unit'), await numbers(band)], ['floor:Storage shelf.9', 'twin-3', ['QA-TWIN-3']]);
    await putItems(d => { d['Storage shelf'] = d['Storage shelf'].filter(i => i.id !== 'twin-3'); });
    await away.filter({ hasText: 'The unit you chose is not on this shelf any more' }).waitFor();
    checks.push('UW-11 QA-TWIN-3 deleted from the band and brought back with Undo: the band shows it, not QA-TWIN-1; moved to shelf 9 elsewhere: "The unit you chose is on ... shelf 9 now", the others by their S/N, no Open, Move or Delete, and the link goes there; deleted elsewhere: "not on this shelf any more"');

    assert.deepEqual(errors, [], 'No browser JavaScript errors');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    // Whatever stopped the run, the fixture's lists are put back as they were (a save that was held goes out before that).
    release(); await sleep(1000);
    try {
      const a = await browser.newContext();
      const login = await a.request.post(origin + '/api/auth/login', { data: { username: 'admin', password: PASSWORD } });
      const h = { 'X-DCIM-CSRF': (await login.json()).csrf_token }, now = async path => { const r = await a.request.get(origin + path); return { data: await r.json(), etag: r.headers().etag }; };
      for (const [path, was] of [['/api/rack-items', items0], ['/api/chillers', chillers0]]) if (was) {
        const r = await a.request.put(origin + path, { data: was, headers: { ...h, 'If-Match': (await now(path)).etag } });
        assert.equal(r.status(), 200, `${path}: ${await r.text()}`);
      }
      if (owners0) {
        const r = await a.request.put(origin + '/api/opt-owners/item%3Astorage-fixture', { data: { engineer_id: null }, headers: h });
        assert.equal(r.status(), 200, `owner: ${await r.text()}`);
        assert.deepEqual((await now('/api/opt-owners')).data, owners0, 'the owners are as they were');
        checks.push('the fixture is as it was: the units, the cooling units and the owners');
      }
      await a.close();
    } catch (e) { console.error('put back:', e.message); process.exitCode = 1; }
    await browser.close();
    checks.forEach(c => console.log('PASS', c));
    console.log(process.exitCode ? 'FAILED' : `OK ${checks.length} checks`);
  }
})();
