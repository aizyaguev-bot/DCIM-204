// Renaming a server (RENAME-SYNC), on the isolated local fixture (start it fresh); every name is put back at the end.
// Where a name is typed over a server (a row of a PDU's or KVM's window, a row of the Consoles page), a NEW name asks
// "Rename X to Y?" and shows what the dry run would change: both PDU feeds, the KVM port, its place, monitor and owner.
// RE-1 Cancel and Escape write nothing and the typed name stays; RE-2 "Rename everywhere" renames all of them with the
// token of the preview that was shown; RE-3 "Only this outlet" changes one outlet, and Undo takes it back; RE-4 the name
// of a server that exists is saved without a question; RE-5 PDU 02's window and the Consoles page ask the same way;
// RE-6 the server's own Rename (More in its window, and in the Lab page's details): the preview while the name is typed,
// the window follows the new name, a name that is taken is refused with "Swap with ..." (not clicked here).
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9321';
const PASSWORD = 'test-password-123';
const RENAME = 'POST /api/devices/rename-opt';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], unexpectedWrites = [], contexts = [];
  try {
    const probe = await browser.newContext();
    contexts.push(probe);
    assert.equal((await (await probe.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');

    // Admin API session for fixture setup, reads and restores (not routed, not counted as page writes).
    const api = await browser.newContext();
    contexts.push(api);
    const login = await api.request.post(origin + '/api/auth/login', { data: { username: 'admin', password: PASSWORD } });
    assert.equal(login.status(), 200);
    const headers = { Origin: origin, 'X-DCIM-CSRF': (await login.json()).csrf_token };
    const get = async path => (await api.request.get(origin + path)).json();
    const labels = async () => Object.fromEntries((await get('/api/devices/')).filter(d => d.labels).map(d => [d.id, d.labels]));
    // The three names of the server under test: PDU 01 outlet 1, PDU 02 outlet 4, KVM 01 port 1.
    const three = async () => { const now = await labels(); return [now.pdu1['1'], now.pdu2['4'], now.kvm1['1']]; };
    async function write(method, path, data, extra = {}) {
      const response = await api.request.fetch(origin + path, { method, headers: { ...headers, ...extra }, data });
      assert.equal(response.status(), 200, `${method} ${path}: ${await response.text()}`);
      return response.json();
    }
    async function rackSlots(value) {
      const response = await api.request.get(origin + '/api/rack-slots');
      if (value === undefined) return response.json();
      return write('PUT', '/api/rack-slots', value, { 'If-Match': response.headers().etag });
    }
    const server = async name => (await get('/api/devices/locations')).servers.find(s => s.name === name);
    const monitorName = async () => ((await get('/api/monitoring')).targets || []).find(t => t.id === 't11')?.name;
    const owners = () => get('/api/opt-owners');

    const original = await labels();
    // OPT11 gets a second feed (PDU 02 outlet 4) and a saved floor.
    await write('PATCH', '/api/devices/direct-label', { device_id: 'pdu2', port: '4', label: 'OPT11 (PSU2)', expected: 'OPT24' });
    await rackSlots({ 'Rack-01': { opt11: 3 } });

    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: await api.storageState() });
    contexts.push(context);
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    const sent = [];   // every write the page makes, in order: [method path, body]
    await context.route('**/*', route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) return route.abort();
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue();
      const key = request.method() + ' ' + new URL(request.url()).pathname;
      if ([RENAME, 'PATCH /api/devices/pdu1/labels', 'PATCH /api/devices/pdu2/labels'].includes(key)) {
        sent.push([key, request.postDataJSON()]);
        return route.continue();
      }
      unexpectedWrites.push(key);
      return route.abort();
    });
    const steps = () => sent.map(([key, body]) => (key === RENAME ? (body.dry_run ? 'preview' : 'rename') : key));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const tokens = [];   // plan_revision of each preview the page received
    page.on('response', async response => {
      if (new URL(response.url()).pathname === '/api/devices/rename-opt' && response.request().postDataJSON()?.dry_run) {
        tokens.push((await response.json().catch(() => ({}))).plan_revision);
      }
    });
    page.on('dialog', dialog => { errors.push('unexpected browser dialog: ' + dialog.message()); dialog.dismiss().catch(() => {}); });

    // ── where names are typed ──
    const dialog = page.locator('[data-dialog="rename-everywhere"]');
    const toast = text => page.locator('.lab-toasts .lab-toast').filter({ hasText: text });
    const field = (n, on) => page.getByLabel(`Name of outlet ${n} on ${on}`, { exact: true });
    async function typeName(id, on, n, text) {
      await page.goto(`${origin}/?tab=scan&open=dev:${id}`);
      const row = page.locator(`[data-window="pdu"] li[data-n="${n}"]`);
      await row.getByRole('button', { name: `Rename outlet ${n} on ${on}`, exact: true }).focus();
      await page.keyboard.press('Enter');
      await field(n, on).fill(text);
      return row;
    }
    const save = () => page.getByRole('button', { name: 'Save', exact: true }).click();
    const heading = async () => (await dialog.getByRole('heading').innerText()).trim();
    const cells = async row => (await row.locator('td').allInnerTexts()).map(t => t.trim());
    const settle = () => page.waitForTimeout(700);
    const start = await labels();

    // ---- RE-1 Cancel and Escape: the preview is shown, nothing is written ----
    let row = await typeName('pdu1', 'PDU 01', 1, 'OPT19');
    await save();
    await dialog.waitFor();
    assert.equal(await heading(), 'Rename OPT11 to OPT19?');
    const lines = [];
    for (const r of await dialog.locator('tbody tr').all()) lines.push((await cells(r)).join(' | '));
    assert.deepEqual(lines, ['PDU 01 outlet 1 | OPT11 | OPT19', 'PDU 02 outlet 4 | OPT11 (PSU2) | OPT19 (PSU2)', 'KVM 01 port 1 | OPT11 | OPT19',
      'Ping monitor | OPT11 | OPT19', 'Place | Rack-01, floor 3, stays (1 place renamed)', 'Owner | Fixture owner, stays'], 'the preview lists everything that has the name');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.choice), 'everywhere', 'Rename everywhere is the default');
    await dialog.locator('[data-choice="cancel"]').click();
    await dialog.waitFor({ state: 'detached' });
    await save();
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await settle();
    assert.deepEqual(steps(), ['preview', 'preview'], 'only previews were sent');
    assert.deepEqual(await labels(), start, 'Cancel and Escape write nothing');
    assert.equal(await field(1, 'PDU 01').inputValue(), 'OPT19', 'the editor stays open with the typed name');
    checks.push('RE-1 Cancel and Escape: the preview lists both feeds, the KVM port, the monitor, the place and the owner; nothing is written and the typed name stays');

    // ---- RE-2 Rename everywhere: both feeds, the KVM port, the place, monitor and owner follow ----
    sent.length = 0;
    await save();
    await dialog.waitFor();
    await dialog.locator('[data-choice="everywhere"]').click();
    await row.getByText('OPT19', { exact: true }).waitFor();
    await toast('OPT11 is named OPT19 everywhere.').waitFor();
    assert.deepEqual(steps(), ['preview', 'rename', 'PATCH /api/devices/pdu1/labels'], 'the rename, then the names of the window');
    assert.equal(sent[1][1].old_name, 'OPT11');
    assert.equal(sent[1][1].plan_revision, tokens.at(-1), 'the rename carries the token of the preview it showed');
    assert.deepEqual(await three(), ['OPT19', 'OPT19 (PSU2)', 'OPT19']);
    assert.deepEqual(await rackSlots(), { 'Rack-01': { opt19: 3 } });
    const renamed = await server('OPT19');
    assert.deepEqual([renamed.rack, renamed.slot], ['Rack-01', 3]);
    assert.deepEqual(renamed.pdu.map(p => `${p.device_id}:${p.port}`), ['pdu1:1', 'pdu2:4']);
    assert.deepEqual(renamed.kvm.map(p => `${p.device_id}:${p.port}`), ['kvm1:1']);
    assert.equal(await server('OPT11'), undefined, 'no OPT11 is left behind');
    assert.equal(await monitorName(), 'OPT19', 'the ping monitor follows');
    assert.deepEqual([(await owners()).opt19, (await owners()).opt11], ['Fixture owner', undefined]);
    checks.push('RE-2 Rename everywhere: PDU 01 outlet 1, PDU 02 outlet 4 (PSU2), KVM 01 port 1, Rack-01 floor 3, monitor and owner all become OPT19');

    // ---- RE-3 Only this outlet: one outlet changes, the rest keeps OPT19; Undo takes it back ----
    sent.length = 0;
    row = await typeName('pdu1', 'PDU 01', 1, 'OPT18');
    await save();
    await dialog.waitFor();
    assert.equal(await heading(), 'Rename OPT19 to OPT18?');
    await dialog.getByRole('button', { name: 'Only this outlet', exact: true }).click();
    await row.getByText('OPT18', { exact: true }).waitFor();
    assert.deepEqual(steps(), ['preview', 'PATCH /api/devices/pdu1/labels']);
    assert.deepEqual(await three(), ['OPT18', 'OPT19 (PSU2)', 'OPT19']);
    assert.deepEqual(await rackSlots(), { 'Rack-01': { opt19: 3 } });
    await toast('PDU 01 outlet 1 is named OPT18.').getByRole('button', { name: 'Undo', exact: true }).click();
    await row.getByText('OPT19', { exact: true }).waitFor();
    assert.deepEqual(await three(), ['OPT19', 'OPT19 (PSU2)', 'OPT19']);
    checks.push('RE-3 Only this outlet: PDU 01 outlet 1 becomes OPT18, the other feed, KVM 01 port 1 and the floor keep OPT19; Undo names it OPT19 again');

    // ---- RE-4 The name of a server that exists: saved at once, no preview and no question ----
    sent.length = 0;
    row = await typeName('pdu1', 'PDU 01', 2, 'OPT13');
    await save();
    await row.getByText('OPT13', { exact: true }).waitFor();
    await settle();
    assert.equal(await dialog.count(), 0, 'no question for an existing server');
    assert.deepEqual(steps(), ['PATCH /api/devices/pdu1/labels'], 'nothing is renamed');
    assert.equal((await labels()).pdu1['2'], 'OPT13');
    checks.push('RE-4 an existing server name (OPT13 on outlet 2) is saved for that outlet only, without asking');

    // ---- RE-5 The other places ask the same way ----
    sent.length = 0;
    row = await typeName('pdu2', 'PDU 02', 4, 'OPT17 (PSU2)');
    await save();
    await dialog.waitFor();
    assert.equal(await heading(), 'Rename OPT19 to OPT17?');
    await dialog.locator('[data-choice="everywhere"]').click();
    await row.getByText('OPT17 (PSU2)', { exact: true }).waitFor();
    assert.deepEqual(steps(), ['preview', 'rename', 'PATCH /api/devices/pdu2/labels']);
    assert.deepEqual(await three(), ['OPT17', 'OPT17 (PSU2)', 'OPT17']);
    assert.deepEqual(await rackSlots(), { 'Rack-01': { opt17: 3 } });
    sent.length = 0;
    await page.goto(origin + '/?tab=consoles');
    const port = page.locator('[data-page="consoles"] li[data-row="kvm1:1"]');
    await port.getByRole('button', { name: 'More for OPT17', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
    await port.getByLabel('Name of KVM 01 port 1', { exact: true }).fill('OPT16');
    await save();
    await dialog.waitFor();
    assert.equal(await heading(), 'Rename OPT17 to OPT16?');
    assert.equal(await dialog.getByRole('button', { name: 'Only this port', exact: true }).count(), 1);
    await dialog.locator('[data-choice="everywhere"]').click();
    await port.getByText('OPT16', { exact: true }).waitFor();
    assert.deepEqual(steps(), ['preview', 'rename']);
    assert.deepEqual(await three(), ['OPT16', 'OPT16 (PSU2)', 'OPT16']);
    assert.deepEqual(await rackSlots(), { 'Rack-01': { opt16: 3 } });
    checks.push('RE-5 PDU 02\'s window and a row of the Consoles page ask the same question; Rename everywhere from there renames both feeds, the KVM port and the place too');

    assert.deepEqual(errors, [], 'No browser JavaScript errors');
    assert.deepEqual(unexpectedWrites, [], 'The pages wrote only names and the rename');

    // Put the fixture back: OPT11 on PDU 01 outlets 1-2, KVM 01 port 1, its monitor/owner; OPT24 on PDU 02 outlet 4.
    await write('POST', '/api/devices/rename-opt', { old_name: 'OPT16', new_name: 'OPT11' });
    await write('PATCH', '/api/devices/direct-label', { device_id: 'pdu1', port: '2', label: 'OPT12', expected: 'OPT13' });
    await write('PATCH', '/api/devices/direct-label', { device_id: 'pdu2', port: '4', label: 'OPT24', expected: 'OPT11 (PSU2)' });
    await rackSlots({});
    assert.deepEqual(await labels(), original, 'every label is put back');
    assert.deepEqual([await monitorName(), (await owners()).opt11], ['OPT11', 'Fixture owner']);

    // ---- RE-6 The server's own Rename: every port, the place, monitor and owner, then back ----
    sent.length = 0;
    tokens.length = 0;
    const rename = page.locator('[data-dialog="rename"]'), preview = rename.locator('[data-rename-preview]');
    const apply = rename.getByRole('button', { name: 'Rename', exact: true });
    // at: the server's window, or its details on the Lab page.
    async function openRename(at, from) {
      await at.getByRole('heading', { name: from, exact: true }).waitFor();
      await at.getByRole('button', { name: `More for ${from}`, exact: true }).click();
      await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
      await rename.waitFor();
    }
    async function renameTo(at, from, to) {
      await openRename(at, from);
      assert.equal(await apply.isDisabled(), true, 'nothing to rename yet');
      await rename.getByLabel('New name').fill(to);
      await preview.locator('[data-changes]:not([data-old]) tr[data-what="ping monitor"]').waitFor();
      const shown = [];
      for (const r of await preview.locator('tr[data-what]').all()) shown.push([await r.locator('th').innerText(), ...await cells(r)].map(t => t.trim()).join(' | '));
      await apply.click();
      await rename.waitFor({ state: 'detached' });
      await at.getByRole('heading', { name: to, exact: true }).waitFor();
      return shown;
    }
    const win = page.locator('[data-window="server"]');
    await page.goto(origin + '/?tab=scan&srv=opt11');
    const shown = await renameTo(win, 'OPT11', 'OPT19');
    for (const line of ['PDU 01 outlet 1 | OPT11 | OPT19', 'KVM 01 port 1 | OPT11 | OPT19', 'Ping monitor | OPT11 | OPT19', 'Owner | Fixture owner | Stays']) {
      assert.ok(shown.includes(line), `the preview lists "${line}": ${shown.join('; ')}`);
    }
    assert.equal(new URL(page.url()).searchParams.get('srv'), 'opt19', 'the window follows the new name');
    assert.deepEqual(steps(), ['preview', 'rename']);
    assert.equal(sent[1][1].plan_revision, tokens.at(-1), 'the window applies the token of the preview it showed');
    const now = await labels();
    assert.deepEqual([now.pdu1['1'], now.kvm1['1']], ['OPT19', 'OPT19']);
    assert.deepEqual([await monitorName(), (await owners()).opt19], ['OPT19', 'Fixture owner']);
    // A name that is taken: refused, and swapping the two servers is offered instead.
    await openRename(win, 'OPT19');
    await rename.getByLabel('New name').fill('OPT12');
    await rename.getByRole('alert').getByText('OPT12 already exists', { exact: false }).waitFor();
    assert.equal(await rename.getByRole('button', { name: 'Swap with OPT12', exact: true }).count(), 1);
    assert.equal(await apply.isDisabled(), true, 'a taken name cannot be saved');
    await rename.getByRole('button', { name: 'Cancel', exact: true }).click();
    await rename.waitFor({ state: 'detached' });
    // Back again, from the details on the Lab page.
    await page.goto(origin + '/?tab=lab&srv=opt19');
    await renameTo(page.locator('.dock[data-dock="server"]'), 'OPT19', 'OPT11');
    assert.equal(new URL(page.url()).searchParams.get('srv'), 'opt11', 'the selection follows the new name');
    assert.deepEqual(await labels(), original, 'every label as it was');
    assert.deepEqual([await monitorName(), (await owners()).opt11], ['OPT11', 'Fixture owner']);
    assert.deepEqual(errors, [], 'No browser JavaScript errors in the window');
    assert.deepEqual(unexpectedWrites, [], 'The window wrote only the rename');
    checks.push('RE-6 the server\'s Rename: the preview (outlet, port, monitor, owner) is read while the name is typed and applied with its token, the window follows (srv=opt19), OPT12 is refused with Swap with OPT12; the Lab page\'s details rename it back');
    console.log(JSON.stringify({ passed: checks, errors }, null, 2));
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
