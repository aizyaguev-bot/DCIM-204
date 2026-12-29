// Opening and leaving a KVM console, on the isolated fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1):
// App.jsx openKvmConsole, console/ConsolePane.jsx, pages/ConsolesPage.jsx. A console opens inside the page; a tab of its
// own is a choice in the menus (or Ctrl and a click).
// KL-1 a click on a port opens that port's console, "In use" shows within two seconds, Close frees it with this session's
// lease, and no tab is ever asked for; KL-2 "Open in a new tab" and Ctrl + click: closing the tab frees only its port; an
// open console moves to a tab; KL-3 "Mark all free" asks first and names the ports, Cancel keeps the marks; KL-4 the server
// window's Console, which asks when the port is in use; KL-5 a browser that allows no tab gets the console inside the page,
// nothing is lost; KL-6 the focus stays in the console and the bar; KL-7 another console takes the place of the open one
// and frees its port, Escape closes only the console; KL-8 a phone: Back closes the console, then the window under it, and
// leaving the page frees the port; KL-9 neither a reload nor Forward opens a console by itself, and one Back still
// closes the next one; KL-10 the start page keeps its address; KL-11 a Viewer is told the role.
// Only fixture data; no hardware.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8774';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], unexpectedWrites = [];
  const allowedWrite = /^\/api\/kvms\/kvm1\/(ports\/[134]\/mark-(in-use|free)|mark-free)$/;
  // Status polling is slowed to an hour, so an "In use" that shows up quickly came from the click itself.
  async function login(username, { tab = null, viewport = { width: 1440, height: 1000 }, preferences = {} } = {}) {
    const context = await browser.newContext({ viewport });
    // What's new opens over the page in a fresh profile; it is not under test here.
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch { /* ignore */ } });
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
    // tab: what the browser does when it is asked for a tab ('refuse': nothing opens, 'throw': an error).
    if (tab) await context.addInitScript(how => { window.open = () => { if (how === 'throw') throw new Error('Popup refused'); return null; }; }, tab);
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
    // Reload so the account status (with the slow refresh) is read again; the sign-in cookie stays.
    const status = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/status');
    await page.reload();
    assert.equal((await (await status).json()).user.preferences.refresh_seconds, 3600, 'the page reads its status once an hour');
    await portRow(page, 1).filter({ hasText: 'OPT11' }).waitFor();
    return { context, page };
  }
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
  // ── what is on screen ──
  const portRow = (page, n) => page.locator(`[data-page="consoles"] li[data-row="kvm1:${n}"]`);    // a port of the Consoles page
  const kvmWindow = page => page.locator('[data-window="kvm"]');
  const windowRow = (page, n) => kvmWindow(page).locator(`li[data-n="${n}"]`);                      // and of the KVM's window
  const usedMark = row => row.getByText('In use', { exact: true });
  const pane = page => page.locator('[data-console-pane]');
  const paneOf = (page, name) => page.getByRole('dialog', { name: `Console of ${name}`, exact: true });
  const closeButton = page => pane(page).getByRole('button', { name: 'Close', exact: true });
  const said = (page, text) => page.locator('.lab-toasts').getByText(text).waitFor();
  async function choose(page, menu, item) {
    await menu.click();
    await page.getByRole('menuitem', { name: item }).click();
  }
  // A freed port shows free once the page's readings catch up (the change feed re-reads every status after a mark; an
  // older reading can arrive just after the free one). A port the page still shows in use asks first, so a check that
  // expects no question waits for the page to show the port free.
  const shownFree = (page, n, row = portRow) => usedMark(row(page, n)).waitFor({ state: 'detached' });
  // The console inside the page: its server, its port, its viewer's address and the viewer itself.
  async function consoleOpen(page, name, port) {
    await paneOf(page, name).waitFor();
    await pane(page).getByText(`KVM 01 port ${port}`, { exact: true }).waitFor();
    assert.equal(await pane(page).locator('iframe[title="KVM console viewer"]').getAttribute('src'), `/api/kvms/kvm1/autologin?port=${port}`);
    await page.frameLocator('iframe[title="KVM console viewer"]').getByRole('heading', { name: 'Console preview' }).waitFor();
  }
  async function tabOpen(tab, port) {
    await tab.getByRole('heading', { name: 'Console preview' }).waitFor();
    assert.equal(new URL(tab.url()).pathname, '/api/kvms/kvm1/autologin');
    assert.equal(new URL(tab.url()).searchParams.get('port'), String(port));
  }
  try {
    // ── KL-1 a click opens the console inside the page ──
    const { page, context } = await login('admin');
    // A mark left by an earlier, interrupted run would hide the check below: restart the fixture then.
    assert.equal(await portInUse(context, 1), false, 'Port 1 starts free (restart the fixture after an interrupted run)');
    await shownFree(page, 1);
    const tabs = [];
    context.on('page', tab => tabs.push(tab.url()));
    {
      const used = marking(page, 'mark-in-use');
      await portRow(page, 1).click();
      await consoleOpen(page, 'OPT11', 1);
      const lease = await leaseOf(await used);
      await usedMark(portRow(page, 1)).waitFor({ timeout: 2000 });
      assert.equal(await portInUse(context, 1), true);
      assert.equal(await usedMark(page.locator('[data-page="consoles"] li')).count(), 1, 'only this port is marked');
      const freed = marking(page, 'mark-free');
      await closeButton(page).click();
      assertFreedWith(await freed, lease);
      assert.equal(await pane(page).count(), 0);
      await shownFree(page, 1);
      assert.equal(await portInUse(context, 1), false);
      // From the keyboard: the button of the row opens it and gets the focus back.
      const button = portRow(page, 1).getByRole('button', { name: 'Open the console of OPT11', exact: true });
      const again = marking(page, 'mark-in-use');
      await button.focus(); await page.keyboard.press('Enter');
      await consoleOpen(page, 'OPT11', 1);
      await again;
      const freedAgain = marking(page, 'mark-free');
      await page.keyboard.press('Escape');
      await freedAgain; await pane(page).waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.activeElement?.dataset.action === 'open-console' && !!document.activeElement.closest('[data-row="kvm1:1"]'));
      // The search of the bar finds the port, Enter opens it.
      await shownFree(page, 4);
      const box = page.getByRole('combobox', { name: 'Search the lab' });
      await box.fill('opt14');
      await portRow(page, 1).waitFor({ state: 'detached' });
      const found = marking(page, 'mark-in-use', 4);
      await box.press('Enter');
      await consoleOpen(page, 'OPT14', 4); await found;
      const freed4 = marking(page, 'mark-free', 4);
      await closeButton(page).click(); await freed4;
      await portRow(page, 4).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('q'), 'opt14', 'the search is as it was');
      await box.fill(''); await portRow(page, 1).waitFor();
      assert.deepEqual(tabs, [], 'no tab was opened');
      checks.push('KL-1 a click, the keyboard and the search open the right console inside the page; "In use" shows within 2 s (status polling slowed to an hour); Close and Escape free only that port, with its lease');
    }

    // ── KL-2 a tab of its own ──
    await shownFree(page, 1); await shownFree(page, 3);
    const firstTab = context.waitForEvent('page'), used1 = marking(page, 'mark-in-use', 1);
    await choose(page, portRow(page, 1).getByRole('button', { name: 'More for OPT11' }), 'Open in a new tab');
    const tab1 = await firstTab;
    await tabOpen(tab1, 1);
    const lease1 = await leaseOf(await used1);
    await usedMark(portRow(page, 1)).waitFor({ timeout: 2000 });
    await said(page, 'The console of OPT11 is in a new tab. Closing that tab frees the port.');
    const thirdTab = context.waitForEvent('page'), used3 = marking(page, 'mark-in-use', 3);
    await portRow(page, 3).click({ modifiers: ['Control'] });
    const tab3 = await thirdTab;
    await tabOpen(tab3, 3); await used3;
    await usedMark(portRow(page, 3)).waitFor({ timeout: 2000 });
    assert.equal(await pane(page).count(), 0, 'the page stays as it was');
    const freed1 = marking(page, 'mark-free', 1);
    await tab1.close();
    assertFreedWith(await freed1, lease1);
    await shownFree(page, 1);
    assert.deepEqual([await portInUse(context, 1), await portInUse(context, 3)], [false, true], 'closing a tab frees only its own port');
    checks.push('KL-2 "Open in a new tab" and Ctrl + click open the right console in a tab; "In use" shows within 2 s; closing the tab frees only its port');
    {
      // An open console moves to a tab: the port is marked all the time, and the page is free for something else.
      const here = marking(page, 'mark-in-use', 4);
      await portRow(page, 4).click();
      await consoleOpen(page, 'OPT14', 4);
      const lease = await leaseOf(await here);
      const moved = context.waitForEvent('page'), usedThere = marking(page, 'mark-in-use', 4), freedHere = marking(page, 'mark-free', 4);
      await pane(page).getByRole('button', { name: 'Open in new tab', exact: true }).click();
      const tab = await moved;
      await tabOpen(tab, 4); await usedThere;
      assertFreedWith(await freedHere, lease);
      await pane(page).waitFor({ state: 'detached' });
      await said(page, 'The console of OPT14 is in a new tab. Closing that tab frees the port.');
      assert.equal(await portInUse(context, 4), true, 'the tab holds the port');
      const freedThere = marking(page, 'mark-free', 4);
      await tab.close(); await freedThere;
      await shownFree(page, 4);
      checks.push('KL-2 "Open in new tab" of an open console moves it: the port stays marked, the page is free, closing the tab frees it');
    }

    // ── KL-3 Mark all free clears every port's mark, other people's too: it asks first and names the ports ──
    const secondTab = context.waitForEvent('page');
    await portRow(page, 1).click({ modifiers: ['Control'] });
    const tab2 = await secondTab;
    await usedMark(portRow(page, 1)).waitFor({ timeout: 2000 });
    const deviceWide = [];
    page.on('request', request => { if (new URL(request.url()).pathname === '/api/kvms/kvm1/mark-free') deviceWide.push(request.method()); });
    const more = page.locator('section[aria-label="KVM 01"]').getByRole('button', { name: 'More for KVM 01' });
    await choose(page, more, /^Mark all free/);
    const asked = await answerConfirm(page, false);
    await page.waitForTimeout(500);
    assert.match(asked, /KVM 01/);
    assert.match(asked, /Port 1, OPT11/); assert.match(asked, /Port 3, OPT13/);
    assert.deepEqual(deviceWide, [], 'Cancel sends nothing');
    assert.deepEqual([await portInUse(context, 1), await portInUse(context, 3)], [true, true]);
    await choose(page, more, /^Mark all free/);
    await answerConfirm(page, true);
    await said(page, 'KVM 01: every port shows as free now');
    assert.deepEqual(deviceWide, ['POST'], 'one device-wide mark-free');
    await shownFree(page, 1); await shownFree(page, 3);
    assert.deepEqual([await portInUse(context, 1), await portInUse(context, 3)], [false, false]);
    await more.click();
    assert.equal(await page.getByRole('menuitem', { name: /^Mark all free/ }).getAttribute('aria-disabled'), 'true', 'nothing is marked: nothing to clear');
    await page.keyboard.press('Escape');
    for (const [tab, port] of [[tab2, 1], [tab3, 3]]) { const freed = marking(page, 'mark-free', port); await tab.close(); await freed; }
    checks.push('KL-3 "Mark all free" asks first, names the ports it clears, and Cancel keeps the marks');
    await context.close();

    // ── KL-4 the server window's Console: the same console and mark; it asks first when the port is in use (Cancel opens
    // and marks nothing) ──
    {
      const { page, context } = await login('operator');
      await page.goto(origin + '/?tab=consoles&srv=opt11');
      const serverWindow = page.locator('[data-window="server"]');
      await serverWindow.locator('h2', { hasText: 'OPT11' }).waitFor();
      const tool = used => serverWindow.locator(`[data-tool="console"][data-in-use="${used}"]`);
      await tool(false).waitFor();
      const used = marking(page, 'mark-in-use');
      await tool(false).click();
      await consoleOpen(page, 'OPT11', 1);
      const lease = await leaseOf(await used), freed = marking(page, 'mark-free');
      await closeButton(page).click();
      assertFreedWith(await freed, lease);
      await tool(false).waitFor();
      await page.waitForFunction(() => document.activeElement?.dataset.tool === 'console');
      const tabReady = context.waitForEvent('page'), usedTab = marking(page, 'mark-in-use');
      await choose(page, serverWindow.getByRole('button', { name: 'More for OPT11' }), 'Console in a new tab');
      const tab = await tabReady;
      await tabOpen(tab, 1);
      const leaseTab = await leaseOf(await usedTab);
      await tool(true).waitFor({ timeout: 2000 });
      await serverWindow.locator('.lab-window-head').getByText(/^console in use$/i).waitFor();
      const again = [];
      page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/mark-in-use')) again.push(request.url()); });
      const pages = context.pages().length;
      await tool(true).click();
      const asked = await answerConfirm(page, false);
      await page.waitForTimeout(500);
      assert.match(asked, /OPT11/, 'it asks when the port is in use');
      assert.match(asked, /in use/i);
      assert.deepEqual(again, [], 'Cancel marks nothing');
      assert.deepEqual([context.pages().length, await pane(page).count()], [pages, 0], 'Cancel opens nothing');
      const freedTab = marking(page, 'mark-free');
      await tab.close();
      assertFreedWith(await freedTab, leaseTab);
      await tool(false).waitFor({ timeout: 4000 });
      assert.equal(await serverWindow.count(), 1, 'the window stays open');
      checks.push('KL-4 server window Console: KVM 01 port 1 inside the page and in a tab, in use within 2 s, asks when it is in use (Cancel sends nothing), closing frees it, the window stays');
      await context.close();
    }

    // ── KL-5 a browser that allows no tab ──
    for (const [how, source] of [['refuse', 'page'], ['throw', 'window']]) {
      const { page, context } = await login('operator', { tab: how });
      if (source === 'window') { await page.getByRole('button', { name: 'KVM 01', exact: true }).click(); await windowRow(page, 1).waitFor(); }
      const where = page.url(), used = marking(page, 'mark-in-use');
      await choose(page, source === 'page' ? portRow(page, 1).getByRole('button', { name: 'More for OPT11' }) : windowRow(page, 1).getByRole('button', { name: 'More for port 1, OPT11' }), 'Open in a new tab');
      await consoleOpen(page, 'OPT11', 1);
      const lease = await leaseOf(await used);
      await said(page, 'The browser did not allow a new tab, so the console opened here.');
      assert.equal(context.pages().length, 1, 'No new page when tabs are blocked');
      assert.equal(page.url(), where, 'Existing app navigation is preserved');
      // Asked for once more, from the console itself: it stays, with a lease of its own.
      const kept = marking(page, 'mark-in-use'), replaced = marking(page, 'mark-free');
      await pane(page).getByRole('button', { name: 'Open in new tab', exact: true }).click();
      await said(page, 'The browser did not allow a new tab, so the console stays here.');
      await consoleOpen(page, 'OPT11', 1);
      const leaseNow = await leaseOf(await kept);
      assertFreedWith(await replaced, lease);
      assert.equal(await portInUse(context, 1), true);
      const freed = marking(page, 'mark-free');
      await closeButton(page).click();
      assertFreedWith(await freed, leaseNow);
      assert.equal(await pane(page).count(), 0);
      if (source === 'window') assert.equal(await kvmWindow(page).count(), 1, 'the window is still there');
      checks.push(`KL-5 a tab that the browser ${how === 'throw' ? 'fails to open' : 'refuses'} (asked for in the ${source}'s menu): the console opens inside the page and preserves the application`);
      await context.close();
    }

    // ── KL-6 the focus (pdu-kvm-detail.cjs has the same over a window) ──
    {
      const { page, context } = await login('operator');
      const first = marking(page, 'mark-in-use', 3);
      await portRow(page, 3).getByRole('button', { name: 'Open the console of OPT13', exact: true }).click();
      await consoleOpen(page, 'OPT13', 3); await first;
      const place = () => page.evaluate(() => { const at = document.activeElement; return at.closest('[data-console-pane]') ? 'console' : at.closest('.sh-bar') ? 'bar' : at === document.body ? 'browser' : `the page behind (${at.outerHTML.slice(0, 80)})`; });
      for (const key of ['Tab', 'Shift+Tab']) {
        const seen = { console: 0, bar: 0, browser: 0 };
        for (let i = 0; i < 30; i++) {
          await page.keyboard.press(key);
          const at = await place();
          assert.ok(at in seen, `${key} reached ${at}`);
          seen[at]++;
        }
        // (browser: the end of the document, where a real browser goes on to its own buttons)
        assert.ok(seen.console >= 10 && seen.bar >= 5 && seen.browser <= 3, `${key} goes round the console and the bar: ${JSON.stringify(seen)}`);
      }
      const done = marking(page, 'mark-free', 3);
      await closeButton(page).click(); await done;
      checks.push('KL-6 30 Tab and 30 Shift+Tab stay in the console and the bar, never on the page behind');

      // ── KL-7 the KVM's window: the console of port 3, then another one in its place ──
      await shownFree(page, 3);
      await page.getByRole('button', { name: 'KVM 01', exact: true }).click();
      const used3 = marking(page, 'mark-in-use', 3);
      await windowRow(page, 3).getByRole('button', { name: 'Open the console of OPT13', exact: true }).click();
      await consoleOpen(page, 'OPT13', 3);
      const lease3 = await leaseOf(await used3);
      // The list beside the viewer: one click opens the next console.
      const freed3 = marking(page, 'mark-free', 3), used1 = marking(page, 'mark-in-use', 1);
      await pane(page).getByRole('listbox', { name: 'Servers' }).getByRole('option', { name: /^OPT11\b/ }).click();
      assertFreedWith(await freed3, lease3);
      await consoleOpen(page, 'OPT11', 1);
      const lease1 = await leaseOf(await used1);
      assert.deepEqual([await portInUse(context, 3), await portInUse(context, 1)], [false, true]);
      // A click that reaches a port behind the console (script, assistive tech) replaces it too.
      await shownFree(page, 4, windowRow);
      const freed1 = marking(page, 'mark-free', 1), used4 = marking(page, 'mark-in-use', 4);
      await page.evaluate(() => document.querySelector('[data-window="kvm"] li[data-n="4"] [data-action="open-console"]').click());
      assertFreedWith(await freed1, lease1);
      await consoleOpen(page, 'OPT14', 4);
      const lease4 = await leaseOf(await used4);
      assert.equal(await pane(page).count(), 1, 'one console at a time');
      const freed4 = marking(page, 'mark-free', 4);
      await page.keyboard.press('Escape');
      assertFreedWith(await freed4, lease4);
      await pane(page).waitFor({ state: 'detached' });
      await kvmWindow(page).getByRole('button', { name: 'Edit names' }).waitFor();
      assert.equal(await page.evaluate(() => !!document.activeElement.closest('[data-window="kvm"]')), true, 'the focus is back in the window');
      checks.push('KL-7 another console takes the place of the open one and frees the port it held; Escape frees the new one and closes nothing else');
      await context.close();
    }

    // ── KL-8 a phone: Back closes the console before it leaves the page; leaving the page frees the port ──
    {
      const { page, context } = await login('operator', { viewport: { width: 375, height: 812 } });
      await page.getByRole('button', { name: 'KVM 01', exact: true }).click();
      const used = marking(page, 'mark-in-use', 4);
      await windowRow(page, 4).getByRole('button', { name: 'Open the console of OPT14', exact: true }).click();
      await consoleOpen(page, 'OPT14', 4);
      const lease = await leaseOf(await used), freed = marking(page, 'mark-free', 4);
      await page.goBack();
      assertFreedWith(await freed, lease);
      assert.equal(await pane(page).count(), 0);
      await kvmWindow(page).getByRole('button', { name: 'Edit names' }).waitFor();
      await page.goBack();
      await kvmWindow(page).waitFor({ state: 'detached' });
      await page.getByRole('heading', { name: 'Consoles', exact: true }).waitFor();
      await shownFree(page, 4);
      const reopened = marking(page, 'mark-in-use', 4);
      await portRow(page, 4).click();
      await paneOf(page, 'OPT14').waitFor();
      await reopened;
      assert.equal(await portInUse(context, 4), true);
      await page.goto('about:blank');
      for (let i = 0; i < 25 && await portInUse(context, 4); i++) await new Promise(resolve => setTimeout(resolve, 200));
      assert.equal(await portInUse(context, 4), false, 'Leaving the page frees the console port');
      checks.push('KL-8 phone: Back closes the console and frees its port, a second Back closes the window; leaving the page frees the port');
      await context.close();
    }

    // ── KL-9 a reload: the port is free again and no console opens by itself. What that console left in the history is an
    // ordinary step of the page, and so is Forward onto a closed one ──
    {
      const { page, context } = await login('operator');
      const box = page.getByRole('combobox', { name: 'Search the lab' }), rows = page.locator('[data-page="consoles"] li[data-row]');
      const ordinary = async when => {
        await box.fill('opt13');
        await rows.nth(1).waitFor({ state: 'detached', timeout: 5000 });
        assert.equal(await rows.count(), 1, `the search leaves one port ${when}`);
        await box.fill('');
        await shownFree(page, 1);
        const used = marking(page, 'mark-in-use'), freed = marking(page, 'mark-free');
        await portRow(page, 1).click();
        await consoleOpen(page, 'OPT11', 1); await used;
        await page.goBack();
        await freed;
        assert.equal(await pane(page).count(), 0, `one Back closes the console ${when}`);
      };
      const used = marking(page, 'mark-in-use', 3);
      await portRow(page, 3).click();
      await consoleOpen(page, 'OPT13', 3); await used;
      const signIns = [];
      page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/autologin')) signIns.push(request.url()); });
      await page.reload();
      await portRow(page, 3).waitFor(); await shownFree(page, 3);
      await page.waitForTimeout(500);
      assert.deepEqual([signIns, await pane(page).count(), await portInUse(context, 3)], [[], 0, false], 'a reload opens nothing and frees the port');
      await ordinary('after a reload');
      const before = signIns.length;
      await page.goForward();
      await page.waitForTimeout(500);
      assert.deepEqual([signIns.length - before, await pane(page).count(), await portInUse(context, 1)], [0, 0, false], 'Forward opens nothing either');
      await ordinary('after Forward');
      checks.push('KL-9 a reload with a console open frees its port and opens nothing by itself, nor does Forward onto a closed console; after both the search works and one Back closes the next console');
      await context.close();
    }

    // ── KL-10 '/' with Consoles as the start page: the first entry has no history state and no ?tab=. Closing the console
    // (button or Back) must return to Consoles, not to the Lab page ──
    {
      const { page, context } = await login('operator', { preferences: { start_page: 'consoles' } });
      await page.goto(origin + '/');
      await portRow(page, 1).filter({ hasText: 'OPT11' }).waitFor();
      assert.equal(await page.evaluate(() => history.state), null, 'The start page entry has no history state');
      for (const how of ['Close', 'Back']) {
        await shownFree(page, 1);
        const used = marking(page, 'mark-in-use');
        await portRow(page, 1).click();
        await consoleOpen(page, 'OPT11', 1);
        const lease = await leaseOf(await used), freed = marking(page, 'mark-free');
        if (how === 'Back') await page.goBack(); else await closeButton(page).click();
        assertFreedWith(await freed, lease);
        assert.equal(await pane(page).count(), 0);
        // The console's own entry is left once the close (or Back) has gone through popstate.
        await page.waitForFunction(() => !history.state?.kvmConsole);
        await page.waitForTimeout(300);
        assert.equal(await page.locator('.lab[data-view]').count(), 0, how + ' must not land on the Lab page');
        await page.getByRole('heading', { name: 'Consoles', exact: true }).waitFor({ timeout: 2000 });
        assert.equal(await page.evaluate(() => history.state?.tab), 'consoles', 'The start entry now names its page');
        assert.equal(new URL(page.url()).search, '', how + ' keeps the address');
      }
      checks.push('KL-10 start page without ?tab=: closing the console (button or Back) stays on Consoles');
      await context.close();
    }

    // ── KL-11 a Viewer ──
    {
      const { page, context } = await login('viewer');
      const role = /Opening a console and changing a name need the Operator role\./;
      await page.locator('[data-page="consoles"]').getByText(role).waitFor();
      assert.equal(await page.locator('[data-action="open-console"]').count(), 0, 'no button that would be refused');
      await portRow(page, 1).click();
      await portRow(page, 1).getByRole('button', { name: 'More for OPT11' }).click();
      const item = page.getByRole('menuitem', { name: /^Open in a new tab/ });
      assert.equal(await item.getAttribute('aria-disabled'), 'true');
      assert.match(await item.innerText(), /Needs the Operator role/);
      await page.keyboard.press('Escape');
      const box = page.getByRole('combobox', { name: 'Search the lab' });
      await box.fill('opt11'); await portRow(page, 2).waitFor({ state: 'detached' });
      await box.press('Enter'); await said(page, role);
      await box.fill('');
      await page.getByRole('button', { name: 'KVM 01', exact: true }).click();
      await kvmWindow(page).getByText(role).waitFor();
      await windowRow(page, 1).getByText('OPT11').waitFor();
      assert.equal(await kvmWindow(page).locator('[data-action="open-console"]').count(), 0);
      assert.equal(await pane(page).count(), 0);
      checks.push('KL-11 a Viewer opens no console and is told the role on the page, in the row\'s menu, by the search and in the KVM\'s window');
      await context.close();
    }
    assert.deepEqual(errors, [], 'No browser JavaScript errors');
    assert.deepEqual(unexpectedWrites, [], 'Opening consoles must not write inventory or other equipment');
    console.log(JSON.stringify({ passed: checks, errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
