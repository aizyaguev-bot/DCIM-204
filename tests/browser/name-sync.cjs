// The names a PDU or a KVM keeps itself, end to end: "Names on the device" at the end of its window
// (components/DeviceNamesPanel.jsx) and the mark in an outlet's row (NameSyncBadge.jsx), with the real backend and
// in-memory fake devices. Fixture: DCIM_TEST_ACCOUNTS=1 DCIM_FAKE_NAME_DEVICES=1 python tests/browser/preview-server.py 8840
// No real device is ever contacted; the fake devices are switched through the fixture-only /__fixture/name-devices.
// NS-1 a saved name is written by itself (on its way, then no mark and "1 written"); NS-2 a name changed on the device:
// compare, choose, the question lists old and new, written; NS-3 a cleared name; NS-4 names the PDU cannot store are never
// sent and say why, in the row, the message and the panel; NS-5 other settings changed during the write: the batch stops;
// NS-6 unreachable, then Retry; NS-7 a name saved elsewhere meanwhile: seen in time (compare again), or refused by the
// server (409), and the new comparison stays; NS-8 two quick saves; NS-9 a KVM that cannot store names; NS-10 a Viewer;
// NS-11 a phone; NS-12 nothing but names ever reached the fake devices.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8840';
const MARKER = 'LOCAL PREVIEW - TEST DATA';
const PASSWORD = 'test-password-123';
// The server's own texts (as the page shows them: without a long dash).
const UNREACHABLE = 'The device did not answer. Try again later';
const BAD_CHARS = 'Name has characters the device cannot store';
const TOO_LONG = 'Name is too long for this device (max 64)';
const OTHER_SETTINGS = 'Other outlet settings changed during the write: check the PDU';
const KVM_UNSUPPORTED = 'Port names cannot be written to this KVM yet';
const CHANGED_HERE = 'The names here changed after this comparison. Compare again before writing.';
const PENDING = 'Its name is being written to the device';
// The words of the column State.
const SAME = 'The same', DIFFERS = 'Differs', NEVER = 'Never written';
const failed = why => `Its name was not written to the device: ${why}`;

(async () => {
  const url = new URL(origin);
  assert.equal(url.hostname, '127.0.0.1', 'Use the isolated local fixture only');
  assert.notEqual(url.port, '8000', 'Never use port 8000');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], unsafe = [], observed = {};
  const fixture = (method, route, body) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : undefined;
    const req = http.request(origin + route, { method, headers: data ? { 'Content-Type': 'application/json' } : {} }, res => {
      let text = ''; res.on('data', c => { text += c; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`${route}: HTTP ${res.statusCode} ${text}`));
        if (!/json/.test(res.headers['content-type'] || '')) return reject(new Error('No fake name devices: start the fixture with DCIM_TEST_ACCOUNTS=1 DCIM_FAKE_NAME_DEVICES=1'));
        resolve(JSON.parse(text));
      });
    });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
  const device = async id => (await fixture('GET', '/__fixture/name-devices'))[id];
  const setDevice = (id, body) => fixture('POST', '/__fixture/name-devices/' + id, body);
  async function until(fn, message, timeout = 15000) {
    const end = Date.now() + timeout; let last;
    while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e; } await new Promise(r => setTimeout(r, 150)); }
    throw new Error(`Timed out: ${message} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
  }

  // While this is true no page hears of a change. (A route of its own that is taken away again would meet a request that is
  // on its way: Playwright then ends the suite with "Route is already handled".)
  let feedHeld = false;
  async function login(username, viewport = { width: 1440, height: 1000 }) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', route => {
      const address = new URL(route.request().url());
      return address.origin === origin && !(feedHeld && address.pathname === '/api/changes') ? route.continue() : route.abort();
    });
    const signedIn = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(signedIn.status(), 200, username + ' signs in');
    assert.equal((await (await context.request.get(origin + '/api/version')).json()).version, MARKER, 'Refuse any real lab environment');
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push(`${username} native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    context.on('request', r => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method())) unsafe.push(`${username} ${r.method()} ${new URL(r.url()).pathname}`); });
    return { context, page };
  }

  // ── the window and its panel ──
  const panel = page => page.locator('[data-window] [data-section="device-names"]');
  const outlet = (page, n) => page.locator(`[data-window] li[data-n="${n}"]`);
  async function openWindow(page, id = 'pdu1', tab = 'scan') {
    await page.goto(`${origin}/?tab=${tab}&open=dev:${id}`);
    await outlet(page, 1).waitFor();
    await panel(page).waitFor();
  }
  // The mark in an outlet's row: "" when there is nothing to look at.
  const mark = async (page, n) => { const at = outlet(page, n).locator('.dv-sync .k-sr'); return (await at.count()) ? at.first().textContent() : ''; };
  const statusRows = (page, id) => page.evaluate(async id => (await (await fetch('/api/devices/name-sync/status?device_id=' + id)).json()).devices[id] || {}, id);
  const written = (page, n, timeout) => until(async () => (await statusRows(page, 'pdu1'))[n]?.status === 'synced' && (await mark(page, n)) === '', `outlet ${n} written, and no mark in its row`, timeout);
  const says = (page, text) => until(async () => (await panel(page).locator('.dv-line').first().innerText()).includes(text), `the panel says "${text}"`);
  const idle = page => panel(page).locator('.dv-line[aria-busy="false"]').first().waitFor();

  async function compare(page) {
    const response = page.waitForResponse(r => /\/api\/devices\/[^/]+\/device-names$/.test(new URL(r.url()).pathname));
    await panel(page).locator('[data-action="compare-names"]').click();
    const answer = await response;
    await idle(page);
    return answer;
  }
  // The comparison as a table: { port: [Here, On the device, State] }. Only what differs is listed, or every name: that
  // choice stays for the next comparison.
  async function table(page) {
    const rows = await panel(page).locator('.dv-diff tbody tr').evaluateAll(all => all.map(tr => [...tr.cells].map(td => td.innerText.trim())));
    return Object.fromEntries(rows.map(cells => [parseInt(cells[1], 10), cells.slice(2)]));
  }
  async function showAll(page, on = true) {
    const button = panel(page).locator('[data-differ] button');
    if ((await button.count()) && ((await button.getAttribute('aria-expanded')) === 'true') !== on) await button.click();
  }
  const box = (page, n) => panel(page).getByRole('checkbox', { name: new RegExp(`^Write outlet ${n}:`) });
  const writeButton = page => panel(page).locator('[data-action="write-names"]');
  const sentence = async page => (await panel(page).locator('[data-differ]').innerText()).replace(/ Show (all \d+|only what differs)$/, '');
  const results = async page => (await panel(page).locator('div[aria-live="polite"] li').allInnerTexts()).map(t => t.trim());

  // Edit names, type, Save. A new name on a server's outlet asks "Rename ... everywhere?" first; these checks change
  // this one name only.
  async function saveNames(page, changes, noun = 'outlet', on = 'PDU 01') {
    await page.locator('[data-window]').getByRole('button', { name: 'Edit names', exact: true }).click();
    for (const [n, value] of Object.entries(changes)) await page.getByLabel(`Name of ${noun} ${n} on ${on}`, { exact: true }).fill(value);
    let done = null;
    page.waitForResponse(r => /\/api\/devices\/[^/]+\/labels$/.test(new URL(r.url()).pathname) && r.request().method() === 'PATCH').then(r => { done = r; }, e => { done = e; });
    await page.getByRole('group', { name: 'Names', exact: true }).getByRole('button', { name: 'Save', exact: true }).click();
    const only = page.locator('[data-dialog="rename-everywhere"] [data-choice="only"]');
    while (!done) { if (await only.count()) await only.click().catch(() => {}); else await page.waitForTimeout(100); }
    if (done instanceof Error) throw done;
    assert.equal(done.status(), 200, 'the names are saved');
    await page.getByRole('group', { name: 'Names', exact: true }).waitFor({ state: 'detached' });
    return done.json();
  }
  // The note about the last save, in the panel, and the message on the page.
  const syncNote = (page, text) => until(async () => (await panel(page).locator('[data-sync-note]').innerText()).trim() === text, `the note "${text}"`);
  const toast = (page, text) => page.locator('.lab-toasts .lab-toast').filter({ hasText: text }).first().waitFor();
  // Write, the question with every change, yes: the answer of the push.
  async function answerWrite(page, lines) {
    const dialog = page.locator('[data-dialog="confirm"]');
    await dialog.waitFor();
    const names = lines.length === 1 ? '1 name' : `${lines.length} names`;
    assert.equal((await dialog.locator('h2').innerText()).trim(), `Write ${names} to PDU 01?`);
    assert.deepEqual((await dialog.locator('[data-list="targets"] li').allInnerTexts()).map(t => t.trim()), lines, 'the question lists old and new');
    await dialog.getByText('Only the names on the device change. Power and every other setting of it stay as they are.').waitFor();
    await page.waitForTimeout(450);
    const pushed = page.waitForResponse(r => /\/device-names\/push$/.test(new URL(r.url()).pathname));
    await dialog.getByRole('button', { name: `Write ${names}`, exact: true }).click();
    const answer = await pushed;
    await idle(page);
    return answer;
  }
  async function write(page, lines) {
    await writeButton(page).click();
    return answerWrite(page, lines);
  }
  async function choose(page, ports) {
    for (const one of await panel(page).locator('.dv-diff tbody input[type="checkbox"]').all()) {
      const port = Number((await one.getAttribute('aria-label')).match(/^Write outlet (\d+):/)[1]);
      if ((await one.isChecked()) !== ports.includes(port)) await one.click();
    }
  }
  // Another session saves names of PDU 01.
  const saveElsewhere = (page, change) => page.evaluate(async change => {
    const dev = (await (await fetch('/api/devices/')).json()).find(d => d.id === 'pdu1');
    const res = await fetch('/api/devices/pdu1/labels', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...dev.labels, ...change }) });
    return { status: res.status, body: await res.json() };
  }, change);

  try {
    // Preconditions: the fake devices exist (DCIM_FAKE_NAME_DEVICES=1) and auto mode is on.
    const start = await fixture('GET', '/__fixture/name-devices');
    assert.deepEqual(start.pdu1.names, { 1: 'OPT11', 2: 'OPT12', 3: 'OPT13', 4: 'OPT14' }, 'Restart the fixture before this check');
    assert.equal(start.kvm1.kind, 'kvm');

    // ── NS-1 Operator: a saved name is written by itself ──
    const op = await login('operator');
    const page = op.page;
    await openWindow(page);
    await says(page, 'Saved names are written to the device automatically.');
    await setDevice('pdu1', { delay: 3, clear_log: true });   // slow enough to see the name on its way
    const save1 = await saveNames(page, { 2: 'optn-qa-2' });
    assert.equal(save1.device_names, 'queued');
    await syncNote(page, 'Sent to device.');
    await until(async () => (await mark(page, 2)) === PENDING, 'outlet 2 is on its way');
    await says(page, '1 on the way.');
    await written(page, 2, 20000);
    await says(page, '1 written.');
    assert.equal(await outlet(page, 2).getByText('optn-qa-2', { exact: true }).count(), 1);
    let pdu1 = await device('pdu1');
    assert.deepEqual(pdu1.writes, [[2, 'optn-qa-2']], 'exactly the changed outlet was written');
    assert.equal(pdu1.names[2], 'optn-qa-2');
    await setDevice('pdu1', { delay: 0.2 });
    await compare(page);
    assert.equal(await sentence(page), 'Every name on the device is the same as here.');
    assert.equal(await panel(page).locator('.dv-diff').count(), 0, 'nothing differs, so nothing is listed');
    assert.equal(await panel(page).locator('[data-action="compare-names"]').evaluate(el => el === document.activeElement), true, 'the keyboard stays on Compare');
    await showAll(page);
    assert.deepEqual((await table(page))[2], ['optn-qa-2', 'optn-qa-2', SAME]);
    assert.equal(await writeButton(page).count(), 0, 'nothing to write');
    await showAll(page, false);
    checks.push('NS-1 a saved name: "Sent to device", its row says it is on its way, then no mark and "1 written"; only that outlet was written, and a comparison finds every name the same');

    // ── NS-2 A name changed on the device behind Lab Manager's back: compare, choose, ask, write ──
    await setDevice('pdu1', { names: { 3: 'renamed-on-device' }, clear_log: true });
    await compare(page);
    assert.equal(await sentence(page), '1 name differs, 3 the same.');
    assert.deepEqual(await table(page), { 3: ['OPT13', 'renamed-on-device', DIFFERS] }, 'only what differs is listed');
    assert.equal(await box(page, 3).isChecked(), true, 'a name that differs is chosen');
    await box(page, 3).uncheck();
    assert.equal(await writeButton(page).isDisabled(), true, 'nothing chosen, nothing to write');
    await box(page, 3).check();
    await showAll(page);
    assert.equal(await panel(page).locator('.dv-diff tbody input[type="checkbox"]').count(), 1, 'a name that is the same cannot be chosen');
    // Cancel has the focus and writes nothing.
    await writeButton(page).click();
    await page.locator('[data-dialog="confirm"]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-dialog="confirm"]').waitFor({ state: 'detached' });
    assert.deepEqual((await device('pdu1')).writes, []);
    const push1 = await write(page, ['Outlet 3: "renamed-on-device" becomes "OPT13"']);
    assert.deepEqual(push1.request().postDataJSON(), { ports: ['3'], expected: { 3: 'OPT13' } }, 'the chosen ports with the names that were shown');
    assert.equal(push1.status(), 200);
    await panel(page).getByText('1 written.', { exact: true }).waitFor();
    assert.deepEqual(await results(page), [], 'only what was not written is listed');
    assert.deepEqual((await table(page))[3], ['OPT13', 'OPT13', SAME]);
    pdu1 = await device('pdu1');
    assert.deepEqual(pdu1.writes, [[3, 'OPT13']]);
    await written(page, 3);
    await showAll(page, false);
    checks.push('NS-2 a name changed on the device: it is listed and chosen, the question says "renamed-on-device" becomes "OPT13", Escape writes nothing, yes writes only that name');

    // ── NS-3 A cleared name: the PDU's own default name ("") ──
    await setDevice('pdu1', { clear_log: true });
    const save2 = await saveNames(page, { 4: '' });
    assert.equal(save2.device_names, 'queued');
    await written(page, 4);
    pdu1 = await device('pdu1');
    assert.deepEqual(pdu1.writes, [[4, '']], 'a cleared name writes "" (the device\'s default)');
    await outlet(page, 4).getByText('No name', { exact: true }).waitFor();
    await compare(page);
    await showAll(page);
    assert.deepEqual((await table(page))[4], ['Outlet 4 (default name)', 'Default name', SAME]);
    await showAll(page, false);
    checks.push('NS-3 a cleared name: "" is written, and the comparison shows the default name on both sides');

    // ── NS-4 Names the PDU cannot store: refused before any write ──
    await setDevice('pdu1', { clear_log: true });
    const save3 = await saveNames(page, { 1: "O'Brien-01", 2: 'x'.repeat(65) });
    assert.deepEqual([save3.device_names, save3.device_names_reason], ['not_sent', BAD_CHARS], 'nothing is queued');
    await syncNote(page, `Not sent to device: ${BAD_CHARS}.`);
    await toast(page, `Saved 2 names on PDU 01. Not sent to device: ${BAD_CHARS}.`);
    await until(async () => (await mark(page, 1)) === failed(BAD_CHARS), 'outlet 1 failed (apostrophe)');
    await until(async () => (await mark(page, 2)) === failed(TOO_LONG), 'outlet 2 failed (65 characters)');
    pdu1 = await device('pdu1');
    assert.deepEqual([pdu1.writes, pdu1.refused], [[], []], 'nothing reached the device');
    assert.deepEqual([pdu1.names[1], pdu1.names[2]], ['OPT11', 'optn-qa-2']);
    await says(page, '2 written, 2 failed.');
    assert.equal((await panel(page).locator('[data-action="retry-names"]').innerText()).trim(), 'Retry 2 failed names');
    await compare(page);
    assert.equal(await sentence(page), '2 names are the same, 2 never written.');
    assert.equal((await table(page))[1][2], NEVER);
    assert.equal(await panel(page).locator('.dv-diff input[type="checkbox"]').count(), 0, 'a refused name can never be chosen');
    for (const why of [`Outlet 1: ${BAD_CHARS}`, `Outlet 2: ${TOO_LONG}`]) assert.equal(await panel(page).getByText(why, { exact: true }).count(), 1, why);
    // The old names again: the device has them already, so nothing is written.
    const save4 = await saveNames(page, { 1: 'OPT11', 2: 'optn-qa-2' });
    assert.equal(save4.device_names, 'queued');
    await written(page, 1);
    await written(page, 2);
    assert.deepEqual((await device('pdu1')).writes, [], 'a name the device already has is not written again');
    checks.push('NS-4 an apostrophe and 65 characters: the message, the rows and the comparison say why, nothing is written and nothing can be chosen; the old names need no write');

    // ── NS-5 Other outlet settings changed during the write: the batch stops ──
    await setDevice('pdu1', { names: { 1: 'dev-a', 4: 'dev-b' }, mode: 'settings_changed', clear_log: true });
    await compare(page);
    assert.deepEqual(Object.entries(await table(page)).map(([n, cells]) => [n, cells[2]]), [['1', DIFFERS], ['4', DIFFERS]]);
    const push2 = await write(page, ['Outlet 1: "dev-a" becomes "OPT11"', 'Outlet 4: "dev-b" becomes the default name']);
    assert.equal(push2.status(), 200);
    await panel(page).getByText('2 failed.', { exact: true }).waitFor();
    assert.deepEqual(await results(page), [`Outlet 1: failed: ${OTHER_SETTINGS}`, `Outlet 4: failed: ${OTHER_SETTINGS}`]);
    assert.deepEqual((await device('pdu1')).writes, [[1, 'OPT11']], 'the batch stopped after the first outlet');
    assert.equal((await panel(page).locator('[data-action="retry-written"]').innerText()).trim(), 'Retry 2 failed names');
    checks.push('NS-5 settings changed during a write: the reason is said, the other outlets are not written');

    // ── NS-6 An unreachable PDU: failed with the reason, no crash; Retry once it is back ──
    await setDevice('pdu1', { mode: 'ok', names: { 3: 'off-site-name' }, clear_log: true });
    await compare(page);
    assert.equal((await table(page))[3][2], DIFFERS);
    await choose(page, [3]);
    await setDevice('pdu1', { mode: 'unreachable' });
    const push3 = await write(page, ['Outlet 3: "off-site-name" becomes "OPT13"']);
    assert.equal(push3.status(), 200);
    await panel(page).getByText('1 failed.', { exact: true }).waitFor();
    assert.deepEqual(await results(page), [`Outlet 3: failed: ${UNREACHABLE}`]);
    assert.equal((await panel(page).locator('[data-action="retry-written"]').innerText()).trim(), 'Retry 1 failed name');
    await compare(page);
    assert.equal(await panel(page).getByRole('alert').innerText(), `The names on PDU 01 could not be read: ${UNREACHABLE}`);
    const save5 = await saveNames(page, { 2: 'optn-qa-2u' });
    assert.equal(save5.device_names, 'queued');
    await until(async () => (await mark(page, 2)) === failed(UNREACHABLE), 'the write by itself to an unreachable PDU failed');
    pdu1 = await device('pdu1');
    assert.deepEqual([pdu1.writes, pdu1.names[3], pdu1.names[2]], [[], 'off-site-name', 'optn-qa-2']);
    await setDevice('pdu1', { mode: 'ok' });
    await panel(page).locator('[data-action="retry-names"]').click();   // compares, chooses the failed names that still differ, asks
    // Outlet 1 failed earlier but the device has OPT11 already, so it is not offered again.
    const push4 = await answerWrite(page, ['Outlet 2: "optn-qa-2" becomes "optn-qa-2u"', 'Outlet 3: "off-site-name" becomes "OPT13"', 'Outlet 4: "dev-b" becomes the default name']);
    assert.equal(push4.status(), 200);
    await panel(page).getByText('3 written.', { exact: true }).waitFor();
    assert.deepEqual((await device('pdu1')).names, { 1: 'OPT11', 2: 'optn-qa-2u', 3: 'OPT13', 4: '' });
    await until(async () => Object.values(await statusRows(page, 'pdu1')).every(r => r.status === 'synced'), 'every name of PDU 01 is written after Retry');
    await says(page, '4 written.');
    for (const n of [1, 2, 3, 4]) assert.equal(await mark(page, n), '', `outlet ${n} has no mark`);
    assert.equal(await panel(page).locator('[data-action="retry-names"]').count(), 0, 'nothing is left to retry');
    checks.push('NS-6 unreachable: the write from the panel, the write by itself and the comparison say so; Retry compares, asks and writes once it answers');

    // ── NS-7 A name saved elsewhere after the comparison ──
    await setDevice('pdu1', { names: { 2: 'stale-device-name' }, clear_log: true });
    const other = await op.context.newPage();   // another tab of the same Operator
    await other.goto(origin + '/?tab=scan');
    await compare(page);
    assert.deepEqual((await table(page))[2], ['optn-qa-2u', 'stale-device-name', DIFFERS]);
    // The page hears of it: the comparison is put away with the reason, so nothing old can be written.
    assert.deepEqual([(await saveElsewhere(other, { 2: 'optn-qa-2-live' })).body.device_names], ['queued']);
    await panel(page).getByText(CHANGED_HERE, { exact: true }).waitFor({ timeout: 6000 });
    assert.deepEqual([await panel(page).locator('.dv-diff').count(), await writeButton(page).count()], [0, 0]);
    await until(async () => (await device('pdu1')).names[2] === 'optn-qa-2-live', "the other tab's name was written");
    await written(page, 2);
    // It has not heard yet: the server refuses the old name (409), and the panel compares again by itself.
    await setDevice('pdu1', { names: { 2: 'stale-device-name' }, clear_log: true });
    await compare(page);
    feedHeld = true;
    assert.equal((await saveElsewhere(other, { 2: 'optn-qa-2-new' })).status, 200);
    const push5 = await write(page, ['Outlet 2: "stale-device-name" becomes "optn-qa-2-live"']);
    assert.equal(push5.status(), 409, 'an old name is refused');
    await panel(page).getByText('A name changed meanwhile, so nothing was written. This is how they are now.', { exact: true }).waitFor();
    await until(async () => (await panel(page).locator('[data-differ]').count()) === 1, 'compared again');
    await showAll(page);
    assert.equal((await table(page))[2][0], 'optn-qa-2-new', 'with the new name');
    // The page hears of the same change now: this comparison shows it already, so it stays.
    feedHeld = false;
    await outlet(page, 2).getByText('optn-qa-2-new', { exact: true }).waitFor({ timeout: 6000 });
    await page.waitForTimeout(300);
    assert.equal((await table(page))[2]?.[0], 'optn-qa-2-new', 'the comparison that was just made stays');
    assert.equal(await panel(page).getByText(CHANGED_HERE, { exact: true }).count(), 0);
    await until(async () => (await device('pdu1')).names[2] === 'optn-qa-2-new', "the other tab's name was written");
    assert.ok(!(await device('pdu1')).writes.some(([, name]) => name === 'optn-qa-2-live'), 'the old name was never written');
    await other.close();
    checks.push('NS-7 a name saved elsewhere after the comparison: the comparison is put away and says so; a write before the page heard of it is refused (409) and compared again, and that comparison stays');

    // ── NS-8 Two quick saves of one outlet while the first write is still running: the later name wins ──
    await setDevice('pdu1', { delay: 1.5, clear_log: true });
    const race = await page.evaluate(async () => {
      const labels = (await (await fetch('/api/devices/')).json()).find(d => d.id === 'pdu1').labels;
      const patch = async value => (await fetch('/api/devices/pdu1/labels', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...labels, 3: value }) })).json();
      const first = await patch('race-a');
      await new Promise(r => setTimeout(r, 300));   // the first write is now in progress on the device
      const second = await patch('race-b');
      return [first.device_names, second.device_names];
    });
    assert.deepEqual(race, ['queued', 'queued']);
    const settled = await until(async () => { const row = (await statusRows(page, 'pdu1'))['3']; return row.status !== 'pending' && row; }, 'outlet 3 settled after two quick saves', 20000);
    assert.deepEqual([settled.status, settled.desired, (await device('pdu1')).names[3]], ['synced', 'race-b', 'race-b']);
    observed.raceWrites = (await device('pdu1')).writes;
    assert.deepEqual(observed.raceWrites.at(-1), [3, 'race-b'], 'the later save is the last write');
    await setDevice('pdu1', { delay: 0.2 });
    await outlet(page, 3).getByText('race-b', { exact: true }).waitFor({ timeout: 6000 });
    checks.push('NS-8 two quick saves during a running write: the later name is written last and is the one recorded');

    // ── NS-9 A KVM that has no way to store names ──
    await openWindow(page, 'kvm1', 'consoles');
    await compare(page);
    await panel(page).getByText(KVM_UNSUPPORTED, { exact: true }).first().waitFor();
    const kvm = Object.values(await table(page));
    assert.ok(kvm.length >= 4 && kvm.every(cells => cells[2] === NEVER), 'no port of the KVM can be written: ' + JSON.stringify(kvm));
    assert.equal(await panel(page).getByRole('checkbox').count(), 0);
    assert.equal(await writeButton(page).count(), 0);
    // A name saved for a port is kept here and never sent.
    const kvmSave = await saveNames(page, { 2: 'kvm-qa-2' }, 'port', 'KVM 01');
    assert.deepEqual([kvmSave.device_names, kvmSave.device_names_reason], ['not_sent', KVM_UNSUPPORTED]);
    await syncNote(page, `Not sent to device: ${KVM_UNSUPPORTED}.`);
    await toast(page, `KVM 01 port 2 is named kvm-qa-2. Not sent to device: ${KVM_UNSUPPORTED}.`);
    await says(page, '1 not written.');
    await compare(page);
    assert.equal(await panel(page).locator('.dv-diff tbody tr').nth(1).locator('.dv-sync .k-sr').textContent(), `Its name is not written to the device: ${KVM_UNSUPPORTED}`);
    assert.deepEqual((await device('kvm1')).refused, [], 'no write was attempted on the KVM');
    checks.push('NS-9 a KVM: "Port names cannot be written to this KVM yet", nothing to choose or write; a saved name says that it was not sent, and nothing is attempted');
    await op.context.close();

    // ── NS-10 Viewer: what became of the names, and nothing to press ──
    const viewer = await login('viewer');
    await openWindow(viewer.page);
    await until(async () => (await panel(viewer.page).innerText()).includes('4 written'), 'the Viewer reads what was written');
    assert.equal(await panel(viewer.page).getByRole('button').count(), 0, 'no button in the panel');
    assert.equal(await viewer.page.locator('[data-window]').getByRole('button', { name: /Edit names|Compare|Retry|Write|Rename|^Name / }).count(), 0, 'and no way to a name');
    const viewerApi = await viewer.page.evaluate(async () => {
      const push = await fetch('/api/devices/pdu1/device-names/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ports: ['3'], expected: { 3: 'OPT13' } }) });
      const live = await fetch('/api/devices/pdu1/device-names');
      const status = await fetch('/api/devices/name-sync/status?device_id=pdu1');
      return { push: push.status, pushDetail: (await push.json()).detail, live: live.status, status: status.status };
    });
    assert.deepEqual(viewerApi, { push: 403, pushDetail: 'Your role does not allow this action', live: 403, status: 200 });
    checks.push('NS-10 a Viewer reads "4 written" and has no button; push 403, live comparison 403, status 200');
    await viewer.context.close();

    // ── NS-11 Phone width 375: the comparison, the question and every button stay inside the screen ──
    await setDevice('pdu1', { names: { 1: 'phone-check' }, clear_log: true });
    const phone = await login('operator', { width: 375, height: 812 });
    await openWindow(phone.page);
    await compare(phone.page);
    await showAll(phone.page);
    assert.deepEqual((await table(phone.page))[1], ['OPT11', 'phone-check', DIFFERS]);
    assert.equal(await box(phone.page, 1).isChecked(), true);
    const layout = await phone.page.evaluate(() => {
      const box = el => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; };
      const root = document.querySelector('[data-window] [data-section="device-names"]'), table = root.querySelector('.dv-diff');
      const scrolls = [...document.querySelectorAll('[data-window], [data-window] *')].filter(el => el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)).map(el => el.className);
      return { page: document.documentElement.scrollWidth, scrolls, all: [root, table, ...table.querySelectorAll('td'), ...root.querySelectorAll('button')].map(box), rows: table.tBodies[0].rows.length };
    });
    assert.ok(layout.page <= 375, `no sideways scrolling of the page (${layout.page})`);
    assert.deepEqual(layout.scrolls, [], 'nor of anything in the window');
    assert.equal(layout.rows, 4);
    for (const [left, right] of layout.all) assert.ok(left >= 0 && right <= 375, `inside 375 px: ${left}-${right}`);
    await writeButton(phone.page).click();
    const question = phone.page.locator('[data-dialog="confirm"]');
    await question.getByText('Outlet 1: "phone-check" becomes "OPT11"', { exact: true }).waitFor();
    for (const at of [question, ...await question.getByRole('button').all()]) { const b = await at.boundingBox(); assert.ok(b.x >= 0 && b.x + b.width <= 375, `the question fits: ${JSON.stringify(b)}`); }
    await phone.page.screenshot({ path: process.env.DCIM_QA_SCREENSHOT || path.join(os.tmpdir(), 'dcim-name-sync-375.png') });
    await question.getByRole('button', { name: 'Cancel', exact: true }).click();
    await question.waitFor({ state: 'detached' });
    assert.equal((await device('pdu1')).names[1], 'phone-check', 'Cancel writes nothing');
    checks.push('NS-11 on a phone (375 px) the comparison, its buttons and the question fit and nothing scrolls sideways; Cancel writes nothing');
    await phone.context.close();

    // ── NS-12 what reached the fake devices ──
    const fakes = await fixture('GET', '/__fixture/name-devices');
    for (const [id, state] of Object.entries(fakes)) {
      assert.deepEqual([state.forbidden, state.clobbered], [[], []], `${id}: only name RPCs, no other outlet setting overwritten`);
    }
    observed.xerusSettingsPdu1 = fakes.pdu1.outlets['1'];
    const forbidden = unsafe.filter(u => /\/api\/pdus\/|\/power|maintenance|\/api\/kvms\//.test(u));
    assert.deepEqual(forbidden, [], 'no power, maintenance or KVM action was requested');
    checks.push('NS-12 fake Xerus PDUs: only getOutlets/getSettings/setSettings reached them, and no other setting changed');
    assert.deepEqual(errors, [], 'no page errors');
    console.log(JSON.stringify({ passed: checks, observed, unsafe, errors }, null, 1));
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
