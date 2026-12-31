// Two people on one KVM port, on the isolated fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1). Every
// console holds a lease of its own, so one that closes never frees the port for the other (backend/app/routers/kvms.py,
// App.jsx openKvmConsole and releasePort).
// SP-1 the first console holds a lease; SP-2 the second person sees the port in use on the Consoles page and in the KVM's
// window, and opening it asks first: Cancel opens and marks nothing; SP-3 the list beside an open console asks too, and
// Cancel keeps that console; SP-4 "Open anyway" gives a second lease, and closing that console keeps the first one's mark;
// SP-5 the same for a tab of its own, which opens in the click on "Open anyway"; SP-6 the port is free once the first one
// closes too, and the other person's page shows it. Only fixture data; no hardware.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8774';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], unexpectedWrites = [];
  async function login(username) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch { /* ignore */ } });
    await context.route('**/*', route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) return route.abort();
      const url = new URL(request.url());
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) &&
          url.pathname !== '/api/auth/login' && !/^\/api\/kvms\/kvm1\/ports\/[12]\/mark-(in-use|free)$/.test(url.pathname)) {
        unexpectedWrites.push(url.pathname); return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    // A port in use asks in the app (ConfirmDialog); a native dialog is a failure.
    page.on('dialog', dialog => { errors.push('native dialog: ' + dialog.message()); return dialog.dismiss().catch(() => {}); });
    await page.goto(origin + '/?tab=consoles');
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill('test-password-123');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('heading', { name: 'Consoles', exact: true }).waitFor();
    const version = await (await context.request.get(origin + '/api/version')).json();
    assert.equal(version.version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    await portRow(page, 1).filter({ hasText: 'OPT11' }).waitFor();
    return { context, page };
  }
  const portRow = (page, n) => page.locator(`[data-page="consoles"] li[data-row="kvm1:${n}"]`);
  const inUse = row => row.getByText('In use', { exact: true });
  const consoleOf = (page, name) => page.getByRole('dialog', { name: `Console of ${name}`, exact: true });
  const closeConsole = page => page.locator('[data-console-pane]').getByRole('button', { name: 'Close', exact: true }).click();
  // The question of the app: its text, then Cancel or (once armed, 400 ms after it opened) the confirm button.
  async function answerConfirm(page, accept) {
    const dialog = page.locator('[data-dialog="confirm"]');
    await dialog.waitFor();
    const text = await dialog.innerText();
    if (accept) { await page.waitForTimeout(450); await dialog.locator('[data-action="confirm"]').click(); }
    else await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    return text;
  }
  const marking = (page, action, port = 1) => page.waitForResponse(response =>
    new URL(response.url()).pathname === `/api/kvms/kvm1/ports/${port}/${action}` && response.status() === 200);
  const leaseOf = async response => (await response.json()).lease;
  const sentLease = response => JSON.parse(response.request().postData());
  async function marked(context, port = 1) {
    const status = await (await context.request.get(origin + '/api/kvms/kvm1/status')).json();
    return status.ports.find(p => p.number === port).in_use;
  }
  try {
    // ── SP-1 the Admin works on OPT11, in a tab of its own ──
    const admin = await login('admin');
    const tabReady = admin.context.waitForEvent('page');
    const adminUsed = marking(admin.page, 'mark-in-use');
    await portRow(admin.page, 1).click({ modifiers: ['Control'] });
    const adminTab = await tabReady;
    const adminLease = await leaseOf(await adminUsed);
    assert.match(adminLease || '', /^[0-9a-f]{32}$/, 'mark-in-use returns a lease');
    checks.push('SP-1 the Admin\'s console on port 1 holds a lease');

    // ── SP-2 the Operator signs in afterwards, so the first status already shows the Admin's console ──
    const { page, context } = await login('operator');
    await inUse(portRow(page, 1)).waitFor();
    await page.locator('[data-page="consoles"]').getByText(/\b1 in use now/).waitFor();
    await page.getByRole('button', { name: 'KVM 01', exact: true }).click();
    const kvmWindow = page.locator('[data-window="kvm"]'), row = kvmWindow.locator('li[data-n="1"]');
    await inUse(row).waitFor();
    assert.match(await kvmWindow.locator('[data-in-use]').innerText(), /In use now: OPT11 on port 1\./);
    const writes = [];
    page.on('request', request => { if (request.method() === 'POST') writes.push(new URL(request.url()).pathname); });
    const openIt = row.getByRole('button', { name: 'Open the console of OPT11, in use now', exact: true });
    await openIt.click();
    const asked = await answerConfirm(page, false);
    await page.waitForTimeout(500);
    assert.match(asked, /OPT11/, 'A port in use asks before opening');
    assert.match(asked, /marked in use/i);
    assert.deepEqual(writes, [], 'Cancel marks nothing');
    assert.equal(await page.locator('[data-console-pane]').count(), 0, 'Cancel opens nothing');
    checks.push('SP-2 the Operator sees the port in use on the page and in the window; opening it asks, and Cancel opens nothing');

    // ── SP-3 the list beside an open console ──
    const used2 = marking(page, 'mark-in-use', 2);
    await kvmWindow.locator('li[data-n="2"]').getByRole('button', { name: 'Open the console of OPT12', exact: true }).click();
    await consoleOf(page, 'OPT12').waitFor();
    const lease2 = await leaseOf(await used2);
    const listed = page.locator('[data-console-pane] [role="option"][data-row="opt11"]');
    await inUse(listed).waitFor();
    writes.length = 0;
    await listed.click();
    assert.match(await answerConfirm(page, false), /OPT11 on KVM 01 is marked in use/i);
    await page.waitForTimeout(500);
    assert.equal(await consoleOf(page, 'OPT12').count(), 1, 'the open console stays');
    assert.deepEqual([writes, await marked(context, 2)], [[], true], 'Cancel changes no mark');
    checks.push('SP-3 the list beside an open console asks too; Cancel keeps that console and its mark');

    // ── SP-4 Open anyway: a second lease ──
    const freed2 = marking(page, 'mark-free', 2), operatorUsed = marking(page, 'mark-in-use');
    await listed.click();
    await answerConfirm(page, true);
    await consoleOf(page, 'OPT11').waitFor();
    const operatorLease = await leaseOf(await operatorUsed);
    assert.match(operatorLease, /^[0-9a-f]{32}$/);
    assert.notEqual(operatorLease, adminLease);
    assert.deepEqual(sentLease(await freed2), { lease: lease2 }, 'the console it replaced is freed');
    assert.deepEqual([await marked(context, 1), await marked(context, 2)], [true, false]);
    const operatorFreed = marking(page, 'mark-free');
    await closeConsole(page);
    assert.deepEqual(sentLease(await operatorFreed), { lease: operatorLease });
    assert.equal(await marked(context), true, "Closing the Operator's console keeps the Admin's mark");
    await inUse(row).waitFor();
    checks.push("SP-4 \"Open anyway\" opens it with a lease of its own; closing it keeps the port in use while the Admin's console is open");

    // ── SP-5 a tab on the port in use ──
    await row.getByRole('button', { name: 'More for port 1, OPT11' }).click();
    await page.getByRole('menuitem', { name: 'Open in a new tab' }).click();
    const secondReady = context.waitForEvent('page'), secondUsed = marking(page, 'mark-in-use');
    await answerConfirm(page, true);
    const second = await secondReady;
    assert.equal(new URL(second.url()).pathname + new URL(second.url()).search, '/api/kvms/kvm1/autologin?port=1');
    const secondLease = await leaseOf(await secondUsed);
    assert.ok(![adminLease, operatorLease].includes(secondLease), 'every console has its own lease');
    assert.equal(await page.locator('[data-console-pane]').count(), 0, 'the page stays as it was');
    const secondFreed = marking(page, 'mark-free');
    await second.close();
    assert.deepEqual(sentLease(await secondFreed), { lease: secondLease });
    assert.equal(await marked(context), true);
    checks.push("SP-5 \"Open in a new tab\" asks first and opens in the click on \"Open anyway\"; closing that tab keeps the Admin's mark");

    // ── SP-6 ──
    const adminFreed = marking(admin.page, 'mark-free');
    await adminTab.close();
    assert.deepEqual(sentLease(await adminFreed), { lease: adminLease });
    assert.equal(await marked(admin.context), false, 'The port is free once every console closed');
    await inUse(row).waitFor({ state: 'detached', timeout: 5000 });
    await row.getByRole('button', { name: 'Open the console of OPT11', exact: true }).waitFor();
    checks.push('SP-6 the port is free after the Admin closes too, and the Operator\'s page shows it without a reload');
    await context.close();
    await admin.context.close();
    assert.deepEqual(errors, [], 'No browser JavaScript errors');
    assert.deepEqual(unexpectedWrites, [], 'Only the port markers are written');
    console.log(JSON.stringify({ passed: checks, errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
