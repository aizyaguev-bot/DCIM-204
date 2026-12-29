// Accounts frontend, end to end in Microsoft Edge against tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1
// (temporary data, no hardware). Covers:
//   the Admin menu of an Admin and of a Viewer, and that ?tab=admin opens the first page the account may see;
//   ACC-1 a role or status change needs a confirm (the role menu, Disable and Enable); the arrow keys alone change nothing;
//   ACC-3 a session ended underneath the page: explained, page kept under an inert overlay, same user keeps unsaved
//         input, another user gets a fresh page, a deliberate Sign out shows no message;
//   ACC-4 the same with a dialog open: Tab and Escape belong to the sign-in, the dialog and its text are still there after;
//   ACC-5 Sign out after the session was already revoked ends on the sign-in screen without an error;
//   ACC-2 a sign-out or sign-in in a second tab reaches the first tab within 2 s (timed from the server's answer), the
//         notice sits in the page flow and stays until dismissed, and a legitimate 403 costs one status check.
// It changes only fixture users (roles and enabled flags, restored; one preference of operator) and their sessions.
// Restart the fixture before repeating it. DEBUG_ACCOUNTS=1 prints each tab's sign-in traffic with timestamps.
//
//   DCIM_TEST_ACCOUNTS=1 DCIM_PREVIEW_DIST=<built frontend> python tests/browser/preview-server.py 8942
//   DCIM_PREVIEW_URL=http://127.0.0.1:8942 node tests/browser/accounts.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8942';
const PASSWORD = 'test-password-123';
const MARKER = 'LOCAL PREVIEW - TEST DATA';
const ENDED = 'Your session ended: it expired or an administrator changed your account.';
const KEPT = 'Unsaved input on this page is kept if you sign in as the same user.';
// The only writes this check may send.
const ALLOWED = [/^POST \/api\/auth\/(login|logout)$/, /^PATCH \/api\/users\/(viewer|operator)$/, /^PUT \/api\/me\/preferences$/];

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], patches = [];
  const started = Date.now();
  const passed = { push: line => { passed.lines.push(line); console.log(`ok ${((Date.now() - started) / 1000).toFixed(0)} s  ${line}`); }, lines: [] };

  async function newContext() {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    // The note after an update stands over the page in a fresh profile; it is not under test here.
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) return route.abort();
      const line = `${request.method()} ${new URL(request.url()).pathname}`;
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && !ALLOWED.some(rule => rule.test(line))) {
        errors.push('unexpected write: ' + line); return route.abort();
      }
      return route.continue();
    });
    return context;
  }
  // Account changes ask in the app (ConfirmDialog); each expectation answers exactly one question and resolves to its
  // text ("<question> <impact>", the words the browser confirm used to show). A native dialog is a failure.
  async function newPage(context, name) {
    const page = await context.newPage();
    // DEBUG_ACCOUNTS=1 prints each tab's sign-in traffic and failed requests with timestamps.
    if (process.env.DEBUG_ACCOUNTS) {
      const at = () => ((Date.now() - started) / 1000).toFixed(2);
      page.on('response', async r => {
        const u = new URL(r.url());
        if (!u.pathname.startsWith('/api/auth') && r.status() < 400) return;
        const who = u.pathname === '/api/auth/status' ? await r.json().then(data => data.user?.username ?? 'nobody', () => '?') : '';
        console.log(at(), name, r.request().method(), u.pathname, r.status(), who);
      });
      page.on('console', m => console.log(at(), name, 'console', m.type(), m.text().slice(0, 200)));
    }
    page.on('pageerror', error => errors.push('pageerror: ' + error.message));
    page.on('request', request => { if (request.method() === 'PATCH') patches.push(new URL(request.url()).pathname); });
    page.on('dialog', dialog => { errors.push('unexpected native dialog: ' + dialog.message()); return dialog.dismiss(); });
    page.expectDialog = async accept => {
      const dialog = page.locator('[data-dialog="confirm"]');
      await dialog.waitFor({ timeout: 10000 });
      const message = `${(await dialog.locator('h2').innerText()).trim()} ${(await dialog.locator('[id$="-body"] p').last().innerText()).trim()}`;
      if (accept) { await page.waitForTimeout(450); await dialog.locator('[data-action="confirm"]').click(); }
      else await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      return message;
    };
    return page;
  }
  async function signIn(page, username) {
    assert.equal(await page.getByRole('checkbox', { name: 'Keep me signed in', exact: true }).isChecked(), false, 'each new sign-in requires opt-in');
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  }
  // The account button of the bar says who is signed in, and as what.
  const signedInAs = (page, role) => page.getByRole('button', { name: new RegExp(`^Account: .+, ${role}$`) });
  const nav = page => page.getByRole('navigation', { name: 'Main' });
  const items = page => page.locator('.k-pop [role="menuitem"]');
  // A menu button and one of its entries, by its data-item.
  async function choose(page, button, item) {
    await button.click();
    await page.locator(`.k-pop [data-item="${item}"]`).click();
  }
  const account = (page, item) => choose(page, page.locator('.sh-me'), item);
  async function adminMenu(page) {
    await nav(page).getByRole('button', { name: 'Admin' }).click();
    await items(page).first().waitFor();
    const read = async list => (await list.locator('span').allInnerTexts()).map(text => text.trim());
    const menu = { pages: await read(items(page)), open: await read(page.locator('.k-pop [aria-current="page"]')) };
    await page.keyboard.press('Escape');
    await page.locator('.k-pop').waitFor({ state: 'detached' });
    return menu;
  }
  const overlay = page => page.locator('[role="dialog"][aria-modal="true"][aria-labelledby="sign-in-title"]');
  const userRow = (page, username) => page.getByRole('row').filter({ has: page.getByRole('cell', { name: username, exact: true }) });
  const roleButton = (page, username) => page.getByRole('button', { name: new RegExp(`^Role for ${username}: `) });
  const setRole = (page, username, role) => choose(page, roleButton(page, username), role);
  // Disable and Enable are one entry of the row's menu; its words say which of the two it is now.
  async function setEnabled(page, username, word) {
    await userRow(page, username).getByRole('button', { name: `Actions for ${username}`, exact: true }).click();
    await page.getByRole('menuitem', { name: word, exact: true }).click();
  }
  const patchDone = (page, username) => page.waitForResponse(response =>
    response.request().method() === 'PATCH' && new URL(response.url()).pathname === `/api/users/${username}` && response.status() === 200);
  const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function revoke(admin, username) {
    // Disable then Enable: the account keeps its role, every session of it ends.
    const row = userRow(admin, username);
    let asked = admin.expectDialog(true); let done = patchDone(admin, username);
    await setEnabled(admin, username, 'Disable'); await asked; await done;
    await row.getByRole('cell', { name: 'Disabled', exact: true }).waitFor();
    asked = admin.expectDialog(true); done = patchDone(admin, username);
    await setEnabled(admin, username, 'Enable'); await asked; await done;
    await row.getByRole('cell', { name: 'Active', exact: true }).waitFor();
  }
  // Where 12 presses of Tab put the focus. Like a native modal dialog, Tab may pass to the browser itself (body), but
  // never into the page underneath, and it does walk the sign-in's own fields.
  async function assertTabStays(page, when) {
    const stops = [], fields = new Set();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      const [place, field] = await page.evaluate(() => { const el = document.activeElement;
        return [el?.closest('[role="dialog"][aria-labelledby="sign-in-title"]') ? 'overlay' : !el || el === document.body ? 'browser' : 'page', el?.name || el?.innerText || '']; });
      stops.push(place); if (place === 'overlay') fields.add(field);
    }
    assert.ok(!stops.includes('page') && stops.filter(place => place === 'overlay').length >= 8 && fields.size >= 4,
      `Tab stays out of the inert page ${when}: ${stops.join(',')}; ${[...fields].join(', ')}`);
  }

  try {
    const adminContext = await newContext();
    // Before any sign-in or write: this must be the isolated test fixture.
    assert.equal((await (await adminContext.request.get(origin + '/api/version')).json()).version, MARKER, 'Refuse any real lab environment');
    const admin = await newPage(adminContext, 'admin-tab');
    await admin.goto(origin + '/?tab=admin');
    await signIn(admin, 'admin');
    await signedInAs(admin, 'Admin').waitFor();
    // One place (R1): the Admin menu has only these pages, and a bare ?tab=admin opens the first one (Users).
    await roleButton(admin, 'viewer').waitFor();
    assert.equal(await admin.getByRole('heading', { level: 1 }).innerText(), 'Users', '?tab=admin opens Users');
    assert.deepEqual(await adminMenu(admin), { pages: ['Users', 'Engineers', 'SSH', 'AI assistant', 'Help & About', 'What’s new'], open: ['Users'] }, 'the Admin menu, and the page that is open, for a screen reader too');
    passed.push('Admin menu: Users, Engineers, SSH, AI assistant, Help & About, What’s new; ?tab=admin opens Users');

    // ---- ACC-1: the role menu asks first; Cancel changes nothing, and the arrow keys only walk the menu ----
    const shownRole = async () => (await roleButton(admin, 'viewer').innerText()).trim();
    await roleButton(admin, 'viewer').focus();
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'Escape']) { await admin.keyboard.press(key); await settle(100); }
    await admin.locator('.k-pop').waitFor({ state: 'detached' });
    assert.equal(await admin.locator('[data-dialog="confirm"]').count(), 0, 'walking the menu with the arrow keys asks nothing');
    let asked = admin.expectDialog(false);
    await setRole(admin, 'viewer', 'Operator');
    assert.equal(await asked, 'Change viewer from Viewer to Operator? Their sessions will end.');
    await settle(700);
    assert.deepEqual(patches, [], 'Cancel and the arrow keys send no PATCH');
    assert.equal(await shownRole(), 'Viewer', 'Cancel keeps the saved role on screen');
    asked = admin.expectDialog(true); let done = patchDone(admin, 'viewer');
    await setRole(admin, 'viewer', 'Operator');
    await asked; await done;
    await admin.getByRole('button', { name: 'Role for viewer: Operator', exact: true }).waitFor();
    await settle(500);
    assert.deepEqual(patches, ['/api/users/viewer'], 'OK sends exactly one PATCH');
    asked = admin.expectDialog(true); done = patchDone(admin, 'viewer');
    await setRole(admin, 'viewer', 'Viewer');
    assert.equal(await asked, 'Change viewer from Operator to Viewer? Their sessions will end.');
    await done;
    await admin.getByRole('button', { name: 'Role for viewer: Viewer', exact: true }).waitFor();
    asked = admin.expectDialog(false);
    await setEnabled(admin, 'viewer', 'Disable');
    assert.match(await asked, /^Disable viewer\? Their sessions will end/);
    await settle(700);
    assert.equal(patches.length, 2, 'Disable with Cancel sends no PATCH');
    await userRow(admin, 'viewer').getByRole('cell', { name: 'Active', exact: true }).waitFor();
    passed.push('ACC-1: a role and Disable ask first; Cancel sends nothing and keeps the role, OK sends one PATCH; the arrow keys alone change nothing');

    // ---- ACC-3: the session ends underneath an operator who is typing ----
    const operatorContext = await newContext();
    const operator = await newPage(operatorContext, 'operator');
    await operator.goto(origin + '/?tab=monitoring');
    await signIn(operator, 'operator');
    await signedInAs(operator, 'Operator').waitFor();
    const addMonitor = operator.getByRole('main').getByRole('button', { name: 'Add monitor', exact: true }).first();
    await addMonitor.click();
    const typed = { 'Server name': 'QA keep me', 'Address, an IP or a DNS name': 'qa-keep.example', 'Rack (optional)': 'Rack-QA' };
    for (const [label, value] of Object.entries(typed)) await operator.getByLabel(label, { exact: true }).fill(value);

    let revokedAt = Date.now();
    await revoke(admin, 'operator');
    // Enable with Cancel leaves the account disabled.
    asked = admin.expectDialog(true); done = patchDone(admin, 'operator');
    await setEnabled(admin, 'operator', 'Disable'); await asked; await done;
    asked = admin.expectDialog(false);
    await setEnabled(admin, 'operator', 'Enable');
    assert.equal(await asked, 'Enable operator? They can sign in again with their current password.');
    await settle(700);
    await userRow(admin, 'operator').getByRole('cell', { name: 'Disabled', exact: true }).waitFor();
    asked = admin.expectDialog(true); done = patchDone(admin, 'operator');
    await setEnabled(admin, 'operator', 'Enable'); await asked; await done;
    passed.push('ACC-1: Enable asks first too; Cancel keeps the account disabled');

    const alert = overlay(operator).getByRole('alert');
    await alert.filter({ hasText: ENDED }).waitFor({ timeout: 20000 });
    const seconds = (Date.now() - revokedAt) / 1000;
    assert.ok((await alert.innerText()).includes(KEPT));
    assert.equal(await operator.getByLabel('Username', { exact: true }).inputValue(), 'operator', 'the ended user is suggested');
    assert.equal(await operator.locator('div[inert]').count(), 1, 'the page under the overlay is inert');
    await assertTabStays(operator, 'over a page');
    await signIn(operator, 'operator');
    await overlay(operator).waitFor({ state: 'detached' });
    await signedInAs(operator, 'Operator').waitFor();
    for (const [label, value] of Object.entries(typed)) assert.equal(await operator.getByLabel(label, { exact: true }).inputValue(), value, label + ' kept');
    assert.deepEqual(await operator.evaluate(() => [...document.querySelectorAll('[inert]')].map(node => node.outerHTML.slice(0, 120))), [], 'nothing stays inert');
    passed.push(`ACC-3: session end explained after ${seconds.toFixed(1)} s; the same user signs in again and keeps the typed server`);

    revokedAt = Date.now();
    await revoke(admin, 'operator');
    await alert.filter({ hasText: ENDED }).waitFor({ timeout: 20000 });
    await signIn(operator, 'admin');
    await overlay(operator).waitFor({ state: 'detached' });
    await signedInAs(operator, 'Admin').waitFor();
    await addMonitor.waitFor();
    assert.equal(await operator.getByLabel('Server name', { exact: true }).count(), 0, 'another user does not get the open form');
    await addMonitor.click();
    for (const label of Object.keys(typed)) assert.equal(await operator.getByLabel(label, { exact: true }).inputValue(), '', label + ' empty for another user');
    passed.push('ACC-3: a different user gets a fresh page with empty inputs');

    await account(operator, 'sign-out');
    await operator.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    await settle(500);
    assert.equal(await overlay(operator).count(), 0, 'a deliberate sign-out is not an overlay');
    assert.equal(await operator.getByRole('alert').count(), 0, 'a deliberate sign-out shows no message');
    passed.push('ACC-3: a deliberate Sign out shows the plain sign-in screen, no message');

    // ---- ACC-4: the session ends while a dialog is open ----
    await operator.goto(origin + '/?tab=inventory&type=server');
    await signIn(operator, 'operator');
    await signedInAs(operator, 'Operator').waitFor();
    await choose(operator, operator.locator('[data-action="add"]'), 'server');
    const dialog = operator.locator('[data-dialog="add-server"]');
    const nameField = dialog.getByLabel('Name', { exact: true });
    await nameField.fill('QA dialog server');
    await revoke(admin, 'operator');
    await alert.filter({ hasText: ENDED }).waitFor({ timeout: 20000 });
    assert.equal(await operator.evaluate(() => document.activeElement?.name), 'password', 'the password has the focus');
    await assertTabStays(operator, 'over a dialog');
    await operator.keyboard.press('Escape');
    await settle(300);
    // By its attribute: the page under the sign-in, and with it the dialog, is not in the accessibility tree now.
    await operator.locator('input[name="password"]').fill(PASSWORD);
    await operator.locator('input[name="password"]').press('Enter');
    await overlay(operator).waitFor({ state: 'detached' });
    assert.equal(await dialog.count(), 1, 'Escape on the sign-in left the dialog open');
    assert.equal(await nameField.inputValue(), 'QA dialog server', 'and its text');
    passed.push('ACC-4: with a dialog open, Tab and Escape belong to the sign-in; the dialog and its text are still there after');

    // ---- ACC-5: Sign out after an administrator already ended the session ----
    await operator.goto(origin + '/?tab=account');
    await operator.getByRole('group', { name: 'Read the devices every' }).getByRole('button', { name: '60 s', exact: true }).click();
    await operator.getByRole('button', { name: 'Save preferences', exact: true }).click();
    await operator.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
    // From here nothing but Sign out may meet the ended session: the page's own reads (every 2 s and slower) are held back.
    await operator.route('**/api/**', route => (route.request().method() === 'GET' ? route.abort() : route.fallback()));
    await operator.locator('.sh-me').click();
    const signOut = operator.getByRole('menuitem', { name: 'Sign out', exact: true });
    await signOut.waitFor();
    await revoke(admin, 'operator');
    assert.equal(await overlay(operator).count(), 0, 'the page has not noticed the end of its session yet');
    const loggedOut = operator.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/logout');
    await signOut.click();
    assert.equal((await loggedOut).status(), 401, 'the server already ended this session');
    await operator.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    await settle(500);
    assert.equal(await operator.getByRole('alert').count(), 0, 'no red error');
    assert.equal(await overlay(operator).count(), 0);
    passed.push('ACC-5: Sign out of a revoked session (401) shows the sign-in screen without an error');
    await operatorContext.close();

    // ---- ACC-2: two tabs, one browser session ----
    // The first tab stands where an Admin can do the most: the maintenance of the PDUs, with a shutdown for each.
    await nav(admin).getByRole('link', { name: 'Power', exact: true }).click();
    await choose(admin, admin.getByRole('button', { name: 'Maintenance and equipment', exact: true }), 'maintenance');
    const shutdowns = () => admin.evaluate(() => { const all = [...document.querySelectorAll('button[aria-label^="Shut down all outlets on"]')];
      return { shown: all.length, enabled: all.filter(b => !b.disabled && b.getAttribute('aria-disabled') !== 'true').length }; });
    await admin.waitForFunction(() => [...document.querySelectorAll('button[aria-label^="Shut down all outlets on"]')].some(b => !b.disabled && b.getAttribute('aria-disabled') !== 'true'));
    const second = await newPage(adminContext, 'second-tab');
    await second.goto(origin + '/');
    await signedInAs(second, 'Admin').waitFor();
    const secondOut = second.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/logout');
    await account(second, 'sign-out');
    assert.equal((await secondOut).status(), 200);
    const signedOutAt = Date.now();
    await overlay(admin).getByRole('alert').filter({ hasText: 'You signed out in another tab.' }).waitFor({ timeout: 15000 });
    const covered = (Date.now() - signedOutAt) / 1000;
    assert.ok(covered <= 2, `the other tab is covered within 2 s (took ${covered.toFixed(1)} s)`);
    await second.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await second.getByRole('alert').count(), 0, 'the tab that signed out shows no message');
    passed.push(`ACC-2: signing out in one tab covers the other tab after ${covered.toFixed(1)} s`);

    const statusCalls = [];
    admin.on('request', request => { if (new URL(request.url()).pathname === '/api/auth/status') statusCalls.push(Date.now()); });
    const loggedIn = second.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/login');
    await signIn(second, 'viewer');
    assert.equal((await loggedIn).status(), 200);
    const switchedAt = Date.now();
    // The other tab takes the new account (overlay gone, notice says who is signed in), then its fresh page shows the
    // Viewer in the bar. Both are timed from the sign-in response and must take at most 2 s.
    const notice = admin.getByRole('status').filter({ hasText: 'Signed in as Viewer (Viewer) from another tab or window.' });
    await notice.waitFor({ timeout: 15000 });
    const took = (Date.now() - switchedAt) / 1000;
    assert.equal(await overlay(admin).count(), 0, 'the sign-in overlay is gone');
    await signedInAs(admin, 'Viewer').waitFor({ timeout: 15000 });
    const header = (Date.now() - switchedAt) / 1000;
    assert.ok(took <= 2 && header <= 2, `the other tab follows within 2 s (notice after ${took.toFixed(1)} s, bar after ${header.toFixed(1)} s)`);
    await signedInAs(second, 'Viewer').waitFor();
    // The notice sits above the bar in the page flow and never covers its controls.
    const [noticeBox, headerBox] = [await notice.boundingBox(), await admin.locator('.sh-bar').boundingBox()];
    assert.ok(noticeBox.y + noticeBox.height <= headerBox.y + 0.5, `notice ${JSON.stringify(noticeBox)} must not overlap the bar ${JSON.stringify(headerBox)}`);
    // The maintenance of the PDUs has loaded for the new account: a Viewer gets no enabled Shut down button.
    await admin.getByRole('region', { name: 'Maintenance', exact: true }).getByText('Read only: both need the Operator role.', { exact: true }).waitFor();
    const left = await shutdowns();
    assert.ok(left.shown > 0 && left.enabled === 0, `no enabled shutdown button for a Viewer: ${JSON.stringify(left)}`);
    assert.deepEqual(await adminMenu(admin), { pages: ['Help & About', 'What’s new'], open: [] }, 'a Viewer\'s Admin menu has no Users; the open page is Power');
    await choose(admin, nav(admin).getByRole('button', { name: 'Admin' }), 'help');
    await admin.getByRole('heading', { level: 1, name: 'Help & About', exact: true }).waitFor();
    passed.push(`ACC-2: the other tab follows the Viewer sign-in (notice after ${took.toFixed(1)} s, bar after ${header.toFixed(1)} s); Power and the Admin menu follow the role`);

    await settle(1500);
    statusCalls.length = 0;
    const forbidden = await admin.evaluate(() => fetch('/api/devices/connections').then(response => response.status));
    assert.equal(forbidden, 403);
    await settle(1500);
    assert.equal(statusCalls.length, 1, 'one status check per legitimate 403');
    await signedInAs(admin, 'Viewer').waitFor();
    assert.equal(await overlay(admin).count(), 0);
    statusCalls.length = 0;
    await settle(2000);
    assert.equal(statusCalls.length, 0, 'no status polling loop');
    passed.push('ACC-2: a legitimate 403 causes exactly one status check and changes nothing');

    await admin.getByRole('button', { name: 'Dismiss account notice', exact: true }).click();
    await notice.waitFor({ state: 'detached' });
    passed.push('ACC-2: the account notice stays until Dismiss, which removes it');

    // The address of the user table opens nothing for a Viewer.
    await admin.goto(origin + '/?tab=admin&section=users');
    await admin.getByRole('heading', { level: 1, name: 'Help & About', exact: true }).waitFor();
    assert.equal(await roleButton(admin, 'viewer').count(), 0, 'the user table is gone');
    passed.push('A Viewer who opens the address of Users gets Help & About');

    assert.deepEqual(errors, [], 'No browser errors, unexpected dialogs or writes');
    console.log(`accounts.cjs: ${passed.lines.length} checks passed in ${((Date.now() - started) / 1000).toFixed(0)} s, 0 errors`);
  } finally {
    if (errors.length) console.error('browser errors:', errors);
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
