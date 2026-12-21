const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8774';
// The Tab trap belongs to InlineKvmConsole; set this only to run the other checks on a tree without it.
const skipFocusTrap = process.env.DCIM_SKIP_FOCUS_TRAP === '1';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], unexpectedWrites = [];
  const allowedWrite = /^\/api\/kvms\/kvm1\/(ports\/[134]\/mark-(in-use|free)|mark-free)$/;
  // Status polling is slowed to an hour, so an IN USE mark that shows up quickly came from the click itself.
  async function login(username, { blockPopup = false, viewport = { width: 1440, height: 1000 }, preferences = {} } = {}) {
    const context = await browser.newContext({ viewport });
    // What's new opens over the page in a fresh profile; it is not under test here.
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', async route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) return route.abort();
      const url = new URL(request.url());
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) &&
          url.pathname !== '/api/auth/login' && !allowedWrite.test(url.pathname)) {
        unexpectedWrites.push(url.pathname); return route.abort();
      }
      if (url.pathname === '/api/auth/status') {
        const response = await route.fetch();
        const json = await response.json();
        if (json.user?.preferences) json.user.preferences = { ...json.user.preferences, refresh_seconds: 3600, ...preferences };
        return route.fulfill({ response, json });
      }
      return route.continue();
    });
    if (blockPopup) await context.addInitScript(() => { window.open = () => null; });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    // A port in use asks in the app (ConfirmDialog); a native dialog is a failure.
    page.on('dialog', dialog => { errors.push('native dialog: ' + dialog.message()); return dialog.dismiss().catch(() => {}); });
    await page.goto(origin + '/?tab=consoles');
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill('test-password-123');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('heading', { name: 'Remote consoles' }).waitFor();
    const version = await (await context.request.get(origin + '/api/version')).json();
    assert.equal(version.version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    // Reload so the account status (with the slow refresh) is read again; the sign-in cookie stays.
    await page.reload();
    await page.getByText('Auto-refreshes every 3600s').waitFor();
    await page.locator('.kvm-port-tile').filter({ hasText: 'OPT11' }).waitFor();
    return { context, page };
  }
  // The in-app confirmation: its text, then Cancel or (once armed, 400 ms after it opened) the confirm button.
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
  const leaseOf = async response => (await response.json()).lease || '';
  // mark-free carries this session's lease, or no body at all when the server gave none.
  function assertFreedWith(response, lease) {
    const body = response.request().postData();
    if (lease) assert.deepEqual(JSON.parse(body), { lease });
    else assert.ok(!body, 'No lease: mark-free has no body');
    assert.ok(new URL(response.url()).pathname.endsWith('/mark-free'), 'The lease never goes in the URL');
  }
  async function portInUse(context, port) {
    const status = await (await context.request.get(origin + '/api/kvms/kvm1/status')).json();
    return !!status.ports.find(p => p.number === port)?.in_use;
  }
  // A freed port shows free once the page's readings catch up (the change feed re-reads every status after a mark; an
  // older reading can arrive just after the free one). A port the page still shows IN USE asks first, so a check that
  // expects no question waits for the page to show the port free.
  const shownFree = (page, label) => page.locator('button[data-in-use="false"]').filter({ hasText: label }).first().waitFor();
  const card = page => page.locator('section[aria-label="KVM 01"]');
  const consoleDialog = page => page.getByRole('dialog', { name: 'KVM console', exact: true });
  try {
    const admin = await login('admin');
    // A mark left by an earlier, interrupted run would hide the check below: restart the fixture then.
    assert.equal(await portInUse(admin.context, 1), false, 'Port 1 starts free (restart the fixture after an interrupted run)');
    await admin.page.locator('section[aria-label="KVM 01"][data-in-use="false"]').waitFor({ timeout: 2000 });
    const popupReady = admin.context.waitForEvent('page');
    const used = marking(admin.page, 'mark-in-use');
    await admin.page.locator('.kvm-port-tile').filter({ hasText: 'OPT11' }).click();
    const popup = await popupReady;
    await popup.getByRole('heading', { name: 'Console preview' }).waitFor();
    const lease = await leaseOf(await used);
    assert.equal(new URL(popup.url()).pathname, '/api/kvms/kvm1/autologin');
    assert.equal(new URL(popup.url()).searchParams.get('port'), '1');
    await admin.page.locator('section[aria-label="KVM 01"][data-in-use="true"]').waitFor({ timeout: 2000 });
    await card(admin.page).getByText('IN USE', { exact: true }).waitFor({ timeout: 2000 });
    checks.push('IN USE shows within 2 s of opening, with status polling slowed to an hour');
    const freed = marking(admin.page, 'mark-free');
    await popup.close();
    assertFreedWith(await freed, lease);
    await admin.page.locator('section[aria-label="KVM 01"][data-in-use="false"]').waitFor({ timeout: 2000 });
    assert.equal(await portInUse(admin.context, 1), false);
    checks.push('Admin port opens the correct console; closing the popup frees only that port');

    // The banner X clears every port's mark, other people's too: it asks first and names the ports.
    const secondPopup = admin.context.waitForEvent('page');
    await admin.page.locator('.kvm-port-tile').filter({ hasText: 'OPT11' }).click();
    const popup2 = await secondPopup;
    await card(admin.page).getByText('IN USE', { exact: true }).waitFor({ timeout: 2000 });
    const deviceWide = [];
    admin.page.on('request', request => { if (new URL(request.url()).pathname === '/api/kvms/kvm1/mark-free') deviceWide.push(request.method()); });
    await card(admin.page).getByRole('button', { name: 'Mark KVM free' }).click();
    const asked = await answerConfirm(admin.page, false);
    await admin.page.waitForTimeout(500);
    assert.match(asked, /KVM 01/);
    assert.match(asked, /OPT11 \(P1\)/);
    assert.deepEqual(deviceWide, [], 'Cancel sends nothing');
    assert.equal(await portInUse(admin.context, 1), true);
    const cleared = admin.page.waitForResponse(response => new URL(response.url()).pathname === '/api/kvms/kvm1/mark-free' && response.status() === 200);
    await card(admin.page).getByRole('button', { name: 'Mark KVM free' }).click();
    await answerConfirm(admin.page, true);
    await cleared;
    assert.deepEqual(deviceWide, ['POST'], 'one device-wide mark-free');
    await admin.page.locator('section[aria-label="KVM 01"][data-in-use="false"]').waitFor({ timeout: 2000 });
    const freed2 = marking(admin.page, 'mark-free');
    await popup2.close(); await freed2;
    checks.push('Mark KVM free asks first, lists the ports it clears, and Cancel keeps the marks');
    await admin.context.close();

    // The server window's Console (one-place WP-3): it opens the same autologin console, marks the port IN USE, and asks
    // first when the port is already IN USE (Cancel opens and marks nothing).
    {
      const op = await login('operator');
      await op.page.goto(origin + '/?tab=consoles&srv=opt11');
      const serverWindow = op.page.locator('[data-window="server"]');
      await serverWindow.locator('h2', { hasText: 'OPT11' }).waitFor();
      const tool = serverWindow.locator('[data-tool="console"]');
      await tool.waitFor();
      assert.equal(await tool.getAttribute('data-in-use'), 'false');
      const popupReady = op.context.waitForEvent('page');
      const used = marking(op.page, 'mark-in-use');
      await tool.click();
      const popup = await popupReady;
      await popup.getByRole('heading', { name: 'Console preview' }).waitFor();
      assert.equal(new URL(popup.url()).pathname, '/api/kvms/kvm1/autologin');
      assert.equal(new URL(popup.url()).searchParams.get('port'), '1');
      const lease = await leaseOf(await used);
      await serverWindow.locator('[data-tool="console"][data-in-use="true"]').waitFor({ timeout: 2000 });
      await serverWindow.locator('[data-tool="console"]').getByText('IN USE', { exact: true }).waitFor();
      const again = [];
      op.page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/mark-in-use')) again.push(request.url()); });
      const pages = op.context.pages().length;
      await tool.click();
      const asked = await answerConfirm(op.page, false);
      await op.page.waitForTimeout(500);
      assert.match(asked, /OPT11/, 'it asks when the port is IN USE');
      assert.deepEqual(again, [], 'Cancel marks nothing');
      assert.equal(op.context.pages().length, pages, 'Cancel opens nothing');
      const freed = marking(op.page, 'mark-free');
      await popup.close();
      assertFreedWith(await freed, lease);
      await serverWindow.locator('[data-tool="console"][data-in-use="false"]').waitFor({ timeout: 4000 });
      assert.equal(await serverWindow.count(), 1, 'the window stays open');
      checks.push('Server window Console: autologin popup on KVM 01 port 1, IN USE within 2 s, asks when IN USE (Cancel sends nothing), closing frees it');
      await op.context.close();
    }

    const operator = await login('operator', { blockPopup: true });
    for (const source of ['card', 'details']) {
      if (source === 'details') {
        await operator.page.getByRole('button', { name: 'Details →' }).click();
        await operator.page.evaluate(() => { window.open = () => { throw new Error('Popup refused'); }; });
      }
      await shownFree(operator.page, 'OPT11');
      const used = marking(operator.page, 'mark-in-use');
      if (source === 'card') await operator.page.locator('.kvm-port-tile').filter({ hasText: 'OPT11' }).click();
      else await operator.page.getByRole('button', { name: /OPT11/ }).click();
      await consoleDialog(operator.page).waitFor();
      await operator.page.frameLocator('iframe[title="KVM console viewer"]').getByRole('heading', { name: 'Console preview' }).waitFor();
      const lease = await leaseOf(await used);
      assert.equal(operator.context.pages().length, 1, 'No new page when popups are blocked');
      assert.equal(new URL(operator.page.url()).searchParams.get('tab'), 'consoles', 'Existing app navigation is preserved');
      const freed = marking(operator.page, 'mark-free');
      await operator.page.getByRole('button', { name: 'Close KVM console' }).click();
      assertFreedWith(await freed, lease);
      assert.equal(await consoleDialog(operator.page).count(), 0);
      checks.push('Operator ' + source + ': popup refusal opens an inline console and preserves the application');
    }

    // Still on the KVM details: an inline console on P3, then a second console replaces it.
    const used3 = marking(operator.page, 'mark-in-use', 3);
    await operator.page.getByRole('button', { name: /OPT13/ }).click();
    await consoleDialog(operator.page).waitFor();
    const lease3 = await leaseOf(await used3);
    if (skipFocusTrap) checks.push('SKIPPED: inline console Tab trap (DCIM_SKIP_FOCUS_TRAP=1)');
    else {
      const inDialog = () => operator.page.evaluate(() => !!document.activeElement?.closest('[role="dialog"][aria-label="KVM console"]'));
      for (const key of [...Array(30).fill('Tab'), ...Array(30).fill('Shift+Tab')]) {
        await operator.page.keyboard.press(key);
        assert.equal(await inDialog(), true, `${key} keeps focus inside the console dialog`);
      }
      checks.push('Inline console: 30 Tab and 30 Shift+Tab stay inside the dialog');
    }
    const freed3 = marking(operator.page, 'mark-free', 3);
    await shownFree(operator.page, 'OPT11');
    const used1 = marking(operator.page, 'mark-in-use', 1);
    // A click that reaches a port behind the console (script, assistive tech) replaces the console. The port tile of the
    // KVM window (the KVM details are a window over Remote consoles).
    await operator.page.evaluate(() => [...document.querySelectorAll('[data-window] main button')].find(button => /OPT11/.test(button.textContent)).click());
    assertFreedWith(await freed3, lease3);
    const lease1 = await leaseOf(await used1);
    await consoleDialog(operator.page).getByText('Port 1').waitFor();
    assert.equal(await portInUse(operator.context, 3), false);
    const freed1 = marking(operator.page, 'mark-free', 1);
    await operator.page.keyboard.press('Escape');
    assertFreedWith(await freed1, lease1);
    assert.equal(await consoleDialog(operator.page).count(), 0);
    await operator.page.getByText('Edit Labels').waitFor();
    checks.push('Replacing an inline console frees the port it held; Escape frees the new one and stays on the page');
    await operator.context.close();

    // Phone, popups blocked: Back closes the console before it leaves the page; leaving the page frees the port.
    const phone = await login('operator', { blockPopup: true, viewport: { width: 375, height: 812 } });
    await phone.page.getByRole('button', { name: 'Details →' }).click();
    const used4 = marking(phone.page, 'mark-in-use', 4);
    await phone.page.getByRole('button', { name: /OPT14/ }).click();
    await consoleDialog(phone.page).waitFor();
    const lease4 = await leaseOf(await used4);
    const freed4 = marking(phone.page, 'mark-free', 4);
    await phone.page.goBack();
    assertFreedWith(await freed4, lease4);
    assert.equal(await consoleDialog(phone.page).count(), 0);
    await phone.page.getByText('Edit Labels').waitFor();
    await phone.page.goBack();
    await phone.page.getByRole('heading', { name: 'Remote consoles' }).waitFor();
    assert.equal(await phone.page.getByText('Edit Labels').count(), 0);
    checks.push('Phone: Back closes the console and frees its port; a second Back returns to the list');
    await shownFree(phone.page, 'OPT14');
    const reopened = marking(phone.page, 'mark-in-use', 4);
    await phone.page.locator('.kvm-port-tile').filter({ hasText: 'OPT14' }).click();
    await consoleDialog(phone.page).waitFor();
    await reopened;
    assert.equal(await portInUse(phone.context, 4), true);
    await phone.page.goto('about:blank');
    for (let i = 0; i < 25 && await portInUse(phone.context, 4); i++) await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(await portInUse(phone.context, 4), false, 'Leaving the page frees the inline console port');
    checks.push('Phone: leaving the page with an inline console open frees its port');
    await phone.context.close();

    // '/' with Consoles as the start page: the first entry has no history state and no ?tab=.
    // Closing the console (button or Back) must return to Remote consoles, not to Dashboard.
    const first = await login('operator', { blockPopup: true, preferences: { start_page: 'consoles' } });
    await first.page.goto(origin + '/');
    await first.page.getByRole('heading', { name: 'Remote consoles' }).waitFor();
    await first.page.locator('.kvm-port-tile').filter({ hasText: 'OPT11' }).waitFor();
    assert.equal(await first.page.evaluate(() => history.state), null, 'The start page entry has no history state');
    const onConsoles = async how => {
      // The console's own entry is left once the close (or Back) has gone through popstate.
      await first.page.waitForFunction(() => !history.state?.kvmConsole);
      await first.page.waitForTimeout(300);
      assert.equal(await first.page.getByRole('heading', { name: 'Dashboard', exact: true }).count(), 0, how + ' must not land on Dashboard');
      await first.page.getByRole('heading', { name: 'Remote consoles' }).waitFor({ timeout: 2000 });
      assert.equal(await first.page.evaluate(() => history.state?.tab), 'consoles', 'The start entry now names its page');
      assert.equal(new URL(first.page.url()).search, '', how + ' keeps the address');
    };
    for (const how of ['Close KVM console', 'Back']) {
      await shownFree(first.page, 'OPT11');
      const used = marking(first.page, 'mark-in-use');
      await first.page.locator('.kvm-port-tile').filter({ hasText: 'OPT11' }).click();
      await consoleDialog(first.page).waitFor();
      const lease = await leaseOf(await used);
      const freed = marking(first.page, 'mark-free');
      if (how === 'Back') await first.page.goBack();
      else await first.page.getByRole('button', { name: 'Close KVM console' }).click();
      assertFreedWith(await freed, lease);
      assert.equal(await consoleDialog(first.page).count(), 0);
      await onConsoles(how);
    }
    checks.push('Start page without ?tab=: closing the console (button or Back) stays on Remote consoles');
    await first.context.close();

    const viewer = await login('viewer');
    assert.equal(await viewer.page.locator('.kvm-port-tile').filter({ hasText: 'OPT11' }).isDisabled(), true);
    await viewer.page.getByText('לפתיחת קונסול KVM נדרשת הרשאת Operator או Admin. החשבון הנוכחי הוא לצפייה בלבד.').waitFor();
    await viewer.page.getByRole('button', { name: 'Details →' }).click();
    assert.equal(await viewer.page.getByRole('button', { name: /OPT11/ }).isDisabled(), true);
    // The KVM details are a window over Remote consoles now: the card's note stays on the page behind it.
    await viewer.page.locator('[data-window="kvm"]').getByText('לפתיחת קונסול KVM נדרשת הרשאת Operator או Admin. החשבון הנוכחי הוא לצפייה בלבד.').waitFor();
    checks.push('Viewer access stays disabled and explains the required role on both views');
    await viewer.context.close();
    assert.deepEqual(errors, [], 'No browser JavaScript errors');
    assert.deepEqual(unexpectedWrites, [], 'Opening consoles must not write inventory or other equipment');
    console.log(JSON.stringify({ passed: checks, errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
