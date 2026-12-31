// The Admin pages, the sign-in form and the two notes that can stand over a page, end to end in Microsoft Edge against
// tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1 (temporary data, no hardware):
//   ENG-1 an owner who is not in the list of engineers joins it with one click and still owns the server; ENG-2 a new name
//     goes to the servers too; ENG-3 a deactivated engineer still owns them and is offered no more, and Undo takes it back;
//     ENG-4 an empty name, a name that exists and Escape send nothing; ENG-5 only an Admin has the page
//   USER-1 a new user: a username and a password are suggested and shown once, the first sign-in asks for a new password
//     and opens nothing before; USER-2 a reset password ends the sessions, and a removed user cannot sign in; USER-3 what
//     Admins cannot do to their own account says why
//   KEY-1 the assistant's key: one that cannot be a key is not sent, and no key and no password stays in the form
//   SIGN-1 "Keep me signed in" is not ticked at first, says what it does and is sent as it stands (the site and the lab
//     display, 390 and 1440 px); SIGN-2 on the tab Create account it starts without a tick again
//   NEWS-1 after an update one line says so until somebody closes it; What's new opens and marks what came since the last
//     visit; NEWS-2 without a version from the server there is no such line, and About says it
//   NOTE-1 the notice of another account does not make a page scroll that fills the window
//   HELP-1 to HELP-10 the things of Help & About, each done by an Operator as its sentence says (which servers are free:
//     server-use.cjs); HELP-11 its links
// Role changes, disabling and a session that ends: accounts.cjs. Every question about power or a move is left unanswered.
// What it changes in the fixture: OPT11's owner joins the engineers and gets another name; the user and the outlet's name
// it adds are gone at the end.
//
//   DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1 DCIM_PREVIEW_DIST=<built frontend> python tests/browser/preview-server.py 8770
//   DCIM_PREVIEW_URL=http://127.0.0.1:8770 node tests/browser/admin-pages.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8770';
const MARKER = 'LOCAL PREVIEW - TEST DATA', PASSWORD = 'test-password-123';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  const pass = line => { checks.push(line); console.log('ok ', line); };

  // seen: the version this browser saw last (the line after an update shows for any other one); null: none.
  async function newPage(context, name, seen = MARKER) {
    const page = await context.newPage();
    page.writes = [];
    page.on('pageerror', error => errors.push(`${name}: ${error.message}`));
    page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) page.writes.push(`${r.method()} ${decodeURIComponent(new URL(r.url()).pathname)}`); });
    if (seen != null) await page.addInitScript(v => { try { if (!localStorage.getItem('dcim.seenVersion')) localStorage.setItem('dcim.seenVersion', v); } catch {} }, seen);
    return page;
  }
  const signIn = async (context, username, password = PASSWORD) => (await context.request.post(origin + '/api/auth/login', { data: { username, password } })).status();
  async function open(username, path, { seen, ...options } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    if (username) assert.equal(await signIn(context, username), 200, `${username} signs in`);
    const page = await newPage(context, username || 'nobody', seen);
    if (path) await page.goto(origin + path);
    return { context, page };
  }
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const title = (page, name) => page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const menuItem = (page, name) => page.locator('.k-pop').getByRole('menuitem', { name });
  // Answers the app's question and returns what it said.
  async function answer(page, action) {
    const ask = page.locator('[data-dialog="confirm"]');
    await ask.waitFor();
    const said = (await ask.innerText()).replace(/\s+/g, ' ');
    await page.waitForTimeout(450);                                // a question takes no answer in its first moment
    await button(ask, action).click();
    await ask.waitFor({ state: 'detached' });
    return said;
  }

  const probe = await open('admin');
  assert.equal((await (await probe.context.request.get(origin + '/api/version')).json()).version, MARKER, 'Refuse any real lab environment');
  const api = async path => (await probe.context.request.get(origin + path)).json();

  // ── Engineers ──
  async function engineers() {
    const { context, page } = await open('admin', '/?tab=admin&section=engineers');
    await title(page, 'Engineers');
    const row = name => page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    const status = (name, text) => row(name).getByRole('cell', { name: text, exact: true }).waitFor();
    const owns = (name, server) => row(name).getByRole('link', { name: server, exact: true });
    const owner = async () => (await api('/api/opt-owners')).opt11;
    const listed = async name => (await api('/api/engineers')).find(e => e.name === name);
    await status('Fixture owner', 'Not in the list');
    await owns('Fixture owner', 'OPT11').waitFor();
    await button(page, 'Add to the list: Fixture owner').click();
    await status('Fixture owner', 'Active');
    assert.equal((await listed('Fixture owner')).active, true);
    assert.equal(await owner(), 'Fixture owner');
    assert.equal(await owns('Fixture owner', 'OPT11').count(), 1);
    pass('ENG-1 an owner who is not in the list joins it with one click and still owns the server');

    page.writes.length = 0;
    const add = page.getByLabel('Name of the new engineer', { exact: true });
    await button(page, 'Add engineer').click();
    assert.equal(await focused(add), true, 'an empty name puts the focus into the field');
    await add.fill('roy MENDELSON');
    await add.press('Enter');
    await page.getByRole('alert').filter({ hasText: 'Roy Mendelson is already in the list.' }).waitFor();
    assert.equal(await add.inputValue(), 'roy MENDELSON', 'what was typed stays');
    await add.fill('');
    const rename = async (name, to) => { await row(name).getByRole('button', { name: /rename$/ }).click(); const field = page.getByLabel(`New name for ${name}`, { exact: true }); await field.fill(to); await field.press('Enter'); return field; };
    const field = await rename('Fixture owner', 'Roy Mendelson');
    await page.getByRole('alert').filter({ hasText: 'Roy Mendelson is already in the list.' }).waitFor();
    await field.press('Escape');
    await field.waitFor({ state: 'detached' });
    assert.deepEqual(page.writes, []);
    pass('ENG-4 an empty name, a name that exists and Escape send nothing');

    await rename('Fixture owner', 'QA Renamed');
    await owns('QA Renamed', 'OPT11').waitFor();
    assert.equal(await owner(), 'QA Renamed');
    assert.equal(await row('Fixture owner').count(), 0, 'the old name is nowhere');
    pass('ENG-2 a new name goes to the servers too');

    const offered = async () => {
      const other = await newPage(context, 'admin, Add server');
      await other.goto(origin + '/?tab=lab&add=server');
      const names = other.getByRole('dialog', { name: 'Add a server' }).getByRole('combobox', { name: 'Owner', exact: true }).locator('option');
      await names.filter({ hasText: 'Roy Mendelson' }).waitFor({ state: 'attached' });
      const list = await names.allInnerTexts();
      await other.close();
      return list;
    };
    assert.ok((await offered()).includes('QA Renamed'), 'an active engineer can be chosen');
    await button(row('QA Renamed'), 'Actions for QA Renamed').click();
    await menuItem(page, /^Deactivate/).click();
    await status('QA Renamed', 'Inactive');
    assert.equal(await owner(), 'QA Renamed', 'still the owner');
    assert.equal((await offered()).includes('QA Renamed'), false);
    await button(page, 'Undo').click();
    await status('QA Renamed', 'Active');
    assert.equal((await listed('QA Renamed')).active, true);
    pass('ENG-3 a deactivated engineer still owns the server and is offered no more; Undo takes it back');

    for (const role of ['operator', 'viewer']) {
      const other = await open(role, '/?tab=admin&section=engineers');
      await title(other.page, role === 'operator' ? /^SSH/ : 'Help & About');     // the first Admin page of the role
      assert.equal(await other.page.getByLabel('Name of the new engineer').count(), 0);
      await other.context.close();
    }
    pass('ENG-5 only an Admin has the page');
    await context.close();
  }

  // ── Users ──
  async function users() {
    const { context, page } = await open('admin', '/?tab=admin&section=users', { permissions: ['clipboard-read', 'clipboard-write'] });
    await title(page, 'Users');
    const row = name => page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });
    await button(page, 'Add user').click();
    const form = page.getByRole('dialog', { name: 'Add user' });
    await form.getByLabel('Full name').fill('Dana Levi');
    assert.equal(await form.getByLabel('Username').inputValue(), 'dlevi');
    assert.match(await form.getByLabel('Temporary password').inputValue(), /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    assert.equal(await form.getByRole('radio', { name: /^Viewer/ }).isChecked(), true, 'the smallest role');
    await form.getByLabel('Username').fill('operator');
    await button(form, 'Add user').click();
    await form.getByRole('alert').waitFor();
    assert.equal(await focused(form.getByLabel('Username')), true, 'a username that is taken: the focus goes there and the rest stays');
    assert.equal(await form.getByLabel('Full name').inputValue(), 'Dana Levi');
    await form.getByLabel('Username').fill('dlevi');
    const first = await form.getByLabel('Temporary password').inputValue();
    await button(form, 'Add user').click();
    const slip = page.getByRole('dialog', { name: 'Sign-in details' });
    await button(slip, 'Copy sign-in details').click();
    await slip.getByText('Copied. Send it privately.').waitFor();
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, ''),
      `Lab Manager, Lab 204\nAddress: ${origin}/\nUsername: dlevi\nTemporary password: ${first}\nYou choose your own password when you first sign in.`);
    await button(slip, 'Done').click();
    await row('dlevi').getByText('temporary password').waitFor();

    const dana = await open(null, '/?tab=power');
    const enter = async password => { await dana.page.getByLabel('Username').fill('dlevi'); await dana.page.getByLabel('Password', { exact: true }).fill(password); await button(dana.page, 'Sign in').click(); };
    await enter(first);
    await title(dana.page, 'Change your temporary password');
    assert.equal(await dana.page.getByRole('navigation', { name: 'Main' }).count(), 0, 'nothing else opens before');
    const own = 'own-password-of-dana';
    const change = async again => {
      for (const [label, value] of [['Temporary password', first], ['New password', own], ['New password again', again]]) await dana.page.getByLabel(label, { exact: true }).fill(value);
      await button(dana.page, 'Save and continue').click();
    };
    await change('another-password');
    await dana.page.getByRole('alert').filter({ hasText: 'The two new passwords are not the same.' }).waitFor();
    await change(own);
    await title(dana.page, 'Power');
    pass('USER-1 a new user: suggested username and password, shown and copied once; the first sign-in asks for a new password, then the page of the link opens');

    await page.reload();
    await row('dlevi').getByRole('cell', { name: 'Active', exact: true }).waitFor();
    assert.equal(await row('dlevi').getByText('temporary password').count(), 0);
    await button(page, 'Reset password of dlevi').click();
    assert.match(await answer(page, 'Reset password'), /Reset the password for dlevi\?.*Their sessions will end\./);
    const reset = page.getByRole('dialog', { name: 'Temporary password for dlevi' });
    const second = await reset.locator('code').innerText();
    await button(reset, 'Done').click();
    await dana.page.getByRole('alert').filter({ hasText: 'Your session ended:' }).waitFor();
    const other = await browser.newContext();
    assert.equal(await signIn(other, 'dlevi', own), 401, 'the old password is no longer good');
    assert.equal(await signIn(other, 'dlevi', second), 200);
    await button(row('dlevi'), 'Actions for dlevi').click();
    await menuItem(page, /^Remove/).click();
    assert.match(await answer(page, 'Remove'), /Remove dlevi\?.*they can no longer sign in\./);
    await row('dlevi').waitFor({ state: 'detached' });
    assert.equal(await signIn(other, 'dlevi', second), 401);
    await other.close();
    await dana.context.close();
    pass('USER-2 a reset password ends the sessions and works once as a temporary one; a removed user cannot sign in');

    await button(row('admin'), 'Actions for admin').click();
    const refused = { 'Reset password': 'Change your own password in Account settings', 'End sessions': 'Sign out your other browsers in Account settings', Disable: 'You cannot disable your own account', Remove: 'You cannot remove your own account' };
    for (const [name, why] of Object.entries(refused)) {
      const item = menuItem(page, new RegExp(`^${name}`));
      assert.equal(await item.getAttribute('aria-disabled'), 'true', name);
      await item.getByText(why).waitFor();
    }
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Role for admin: Admin' }).click();
    await page.locator('.k-pop').getByText('Only another Admin can change your role').waitFor();
    assert.equal(await page.locator('.k-pop [role="menuitem"]:not([aria-disabled="true"])').count(), 0);
    await page.keyboard.press('Escape');
    pass('USER-3 what Admins cannot do to their own account is in the menu and says why');
    await context.close();
  }

  // ── AI assistant ── The server's answers are made up: the fixture cannot keep a key.
  async function assistantKey() {
    const { context, page } = await open('admin');
    const sent = [], none = { source: 'none', hint: null, set_by: null, set_at: null, master_key_configured: true, mode: 'demo', reason: 'No API key is set.', reason_code: 'no_api_key', stored_key_unreadable: false };
    await page.route(origin + '/api/assistant/key', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: none });
      sent.push(route.request().method());
      return route.fulfill({ status: 403, json: { detail: 'Wrong password' } });
    });
    await page.goto(origin + '/?tab=admin&section=assistant');
    await title(page, 'AI assistant');
    const key = page.getByLabel('Anthropic API key'), password = page.getByLabel('Your password');
    const save = async value => { await key.fill(value); await password.fill('typed-by-the-check'); await button(page, 'Save the key').click(); await page.getByRole('alert').waitFor(); };
    await save('not-a-key');
    assert.deepEqual(sent, [], 'a text that is no key is not sent');
    assert.deepEqual([await key.inputValue(), await password.inputValue()], ['', '']);
    await save('sk-ant-' + 'x'.repeat(40));
    await page.waitForFunction(() => !document.querySelector('fieldset[disabled]'));
    assert.equal(sent.length, 1);
    assert.deepEqual([await key.inputValue(), await password.inputValue()], ['', ''], 'not kept when the server refuses');
    assert.equal((await page.locator('main').innerText()).includes('xxxx'), false, 'the key is nowhere on the page');
    pass('KEY-1 a text that is no key is not sent; neither the key nor the password stays in the form');
    await context.close();
  }

  // ── the sign-in form ── The answers of /api/auth are made up, so that every way in can be tried without an account.
  async function signInForm() {
    const viewer = await browser.newContext();
    const identity = await (await viewer.request.post(origin + '/api/auth/login', { data: { username: 'viewer', password: PASSWORD } })).json();
    const nobody = { mode: 'accounts', registration_enabled: true, setup_required: false, user: null, csrf_token: null };
    const remember = page => page.getByRole('checkbox', { name: 'Keep me signed in', exact: true });
    const help = page => remember(page).evaluate(el => el.getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id).innerText).join(' '));
    const page = await newPage(viewer, 'sign-in'), sent = [];
    await page.route(origin + '/api/auth/status', route => route.fulfill({ json: nobody }));
    await page.route(url => /^\/api\/auth\/(login|register)$/.test(url.pathname), route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: identity }); });
    for (const width of [390, 1440]) for (const display of [false, true]) {
      await page.setViewportSize({ width, height: 844 });
      sent.length = 0;
      for (const tick of [false, true]) {
        await page.goto(origin + (display ? '/?tab=display' : '/'));
        await remember(page).waitFor();
        if (display) await page.getByRole('heading', { name: /^Lab display signed out/ }).waitFor();
        assert.equal(await remember(page).isChecked(), false);
        assert.match(await help(page), display ? /tick this box to keep the wall display signed in/i : /leave this unticked on a shared computer/i);
        if (tick) { await remember(page).check(); assert.match(await help(page), /renews while .*in use.*administrator can end it/i); }
        await page.getByLabel('Username', { exact: true }).fill('viewer');
        await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
        await button(page, 'Sign in').click();
        await remember(page).waitFor({ state: 'detached' });
      }
      assert.deepEqual(sent.map(body => body.remember), [false, true], `${width} px${display ? ', display' : ''}`);
    }
    pass('SIGN-1 "Keep me signed in": no tick at first, what it does is said beside it, and it is sent as it stands');
    sent.length = 0;
    await page.goto(origin);
    await remember(page).check();
    await page.getByRole('tab', { name: 'Create account' }).click();
    assert.equal(await remember(page).isChecked(), false);
    await page.getByLabel('Full name').fill('Viewer');
    await page.getByLabel('Username').fill('viewer');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByLabel('Confirm password').fill(PASSWORD + '4');
    await button(page, 'Create account').click();
    await page.getByRole('alert').filter({ hasText: 'The two passwords are not the same.' }).waitFor();
    assert.deepEqual(sent, []);
    await page.getByLabel('Confirm password').fill(PASSWORD);
    await button(page, 'Create account').click();
    await remember(page).waitFor({ state: 'detached' });
    assert.deepEqual(sent, [{ name: 'Viewer', username: 'viewer', password: PASSWORD, remember: false }]);
    pass('SIGN-2 Create account starts without the tick, and compares the two passwords before anything is sent');
    await viewer.close();
  }

  // ── the line after an update, and What's new ──
  async function news() {
    const log = '## Unreleased\n- Pending\n## v9.2.0 (2026-12-20)\n- Newest note\n## v9.1.0\n- Middle note\n## v9.0.0\n- Seen note';
    async function visit(version, path = '/?tab=admin&section=help') {
      const s = await open('viewer', null, { seen: 'v9.0.0' });
      await s.page.route('**/api/version', route => (version == null ? route.fulfill({ status: 500, body: 'x' }) : route.fulfill({ json: { version } })));
      await s.page.route('**/api/changelog', route => route.fulfill({ json: { changelog: log } }));
      await s.page.goto(origin + path);
      return s;
    }
    const seen = page => page.evaluate(() => localStorage.getItem('dcim.seenVersion'));
    const about = page => page.locator('main').getByText(/^Lab Manager .* built on/).innerText();
    const line = page => page.getByRole('complementary', { name: 'Update' });
    let s = await visit('v9.2.0');
    await line(s.page).getByText('Updated to v9.2.0').waitFor();
    assert.match(await about(s.page), /^Lab Manager v9\.2\.0,/);
    assert.equal(await seen(s.page), 'v9.0.0', 'nobody has looked at it or closed it yet');
    await button(line(s.page), 'Got it').click();
    await line(s.page).waitFor({ state: 'detached' });
    assert.equal(await seen(s.page), 'v9.2.0');
    await s.page.reload();
    await title(s.page, 'Help & About');
    await s.page.waitForTimeout(1200);
    assert.equal(await line(s.page).count(), 0, 'once for each version');
    await s.context.close();
    s = await visit('v9.2.0');
    await button(line(s.page), 'See what’s new').click();
    await title(s.page, 'What’s new');
    const version = name => s.page.getByRole('button', { name: new RegExp(`^${name.replace(/\./g, '\\.')}`) });
    await version('v9.2.0').getByText('Running now').waitFor();
    await version('v9.1.0').getByText('New', { exact: true }).waitFor();
    assert.deepEqual(await Promise.all(['v9.2.0', 'v9.1.0', 'v9.0.0'].map(name => version(name).getAttribute('aria-expanded'))), ['true', 'true', 'false']);
    await s.page.getByText('Middle note').waitFor();
    assert.equal(await line(s.page).count(), 0);
    assert.equal(await seen(s.page), 'v9.2.0', 'looked at');
    await s.context.close();
    s = await visit('1a2b3c4');
    await line(s.page).getByText('Updated to v9.2.0').waitFor();
    await button(line(s.page), 'See what’s new').click();
    await s.page.getByText('This site runs v9.2.0, build 1a2b3c4.').waitFor();
    await s.page.getByRole('button', { name: /^v9\.2\.0/ }).getByText('Running now').waitFor();
    assert.equal(await seen(s.page), '1a2b3c4');
    await s.context.close();
    pass('NEWS-1 one line after an update, until it is closed or What’s new is opened, which opens and marks what came since the last visit; an installation named by its commit runs the newest version');

    for (const [version, says] of [['unknown', /^Lab Manager unknown,/], ['', /^Lab Manager \(the version could not be read\),/], [null, /^Lab Manager \(the version could not be read\),/]]) {
      s = await visit(version);
      await title(s.page, 'Help & About');
      await s.page.waitForTimeout(1200);
      assert.equal(await line(s.page).count(), 0, `no line for the version ${JSON.stringify(version)}`);
      assert.match(await about(s.page), says);
      await s.context.close();
    }
    pass('NEWS-2 without a version from the server there is no such line, and About says what is known');
  }

  // ── the notice of another account ── It stands over the bar and moves the page down; a page that fills the window gives
  // that much of its height.
  async function notice() {
    for (const tab of ['lab', 'power', 'ssh', 'consoles']) {
      const { context, page } = await open('operator', `/?tab=${tab}`);
      const fits = async when => {
        await page.waitForTimeout(1000);
        const [under, end] = await page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, Math.round(document.querySelector('.sh-app').getBoundingClientRect().bottom - innerHeight)]);
        assert.deepEqual([under, end], [0, 0], `${tab}, ${when}: how far the page and its app go under the window`);
      };
      await page.locator('h1').first().waitFor({ state: 'attached' });
      await fits('at first');
      await signIn(context, 'admin');
      await page.evaluate(() => window.dispatchEvent(new Event('dcim-session-check')));
      const note = page.getByRole('status').filter({ hasText: 'Signed in as Lab Admin (Admin) from another tab or window.' });
      await note.waitFor();
      await fits('under the notice');
      await button(page, 'Dismiss account notice').click();
      await note.waitFor({ state: 'detached' });
      await fits('after it');
      await context.close();
    }
    pass('NOTE-1 the notice of another account does not make a page scroll that fills the window');
  }

  // ── Help & About ── One Operator does what its ten sentences say.
  async function help() {
    const { context, page } = await open('operator');
    // One server gets an address of its own and one unit a P/N, so that the search has something to find.
    const changed = (path, change) => page.route(origin + path, async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch(), body = await response.json();
      change(body);
      return route.fulfill({ response, json: body });
    });
    await changed('/api/monitoring', body => { body.targets.find(target => target.id === 't32').host = 'bench-32.lab'; });
    await changed('/api/rack-items', body => { body['Rack-02'].find(unit => unit.id === 'ci-2').part_number = 'QA-PN-9700'; });
    const map = page.locator('[data-map]'), dock = page.locator('.dock');
    const floor = key => map.locator(`.map-floor[data-key="${key}"]`), server = key => floor(key).locator('.map-srv');
    const chosen = key => map.locator(`.map-floor.is-sel[data-key="${key}"]`).waitFor();
    const lab = async () => { await page.goto(origin + '/?tab=lab'); await server('opt11').waitFor(); page.writes.length = 0; };
    const helpPage = async () => { await page.goto(origin + '/?tab=admin&section=help'); await title(page, 'Help & About'); };
    const search = page.getByRole('combobox', { name: 'Search the lab' });
    const quiet = () => assert.deepEqual(page.writes.filter(w => /outlets|power|dcim|servers/.test(w) && !/preview/.test(w)), [], 'nothing is sent before the answer');
    const equipment = async name => { await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Equipment/ }).click(); await menuItem(page, name).click(); };

    await lab();
    await page.keyboard.press('/');
    assert.equal(await focused(search), true, '"/" goes to the search');
    for (const [what, words, key] of [['its name', 'OPT22', 'opt22'], ['its owner', 'Hardware team', 'opt21'], ['its address', 'bench-32', 'opt32'], ['a P/N', 'qa-pn-97', 'opt22'], ['an S/N', 'TEST-003', 'opt32']]) {
      await lab();
      await page.keyboard.press('/');
      await page.keyboard.type(words);
      await page.waitForFunction(() => /^\?.*q=/.test(location.search));
      await page.keyboard.press('Enter');
      await chosen(key).catch(() => assert.fail(`${what}: "${words}" does not show ${key} on the map`));
    }
    await helpPage();
    await page.keyboard.press('/');
    await page.keyboard.type('OPT1');
    const options = page.getByRole('option');
    await options.filter({ hasText: 'OPT14' }).waitFor();
    await page.keyboard.press('ArrowDown');
    const at = (await page.locator('[role="option"][aria-selected="true"]').innerText()).match(/OPT\d+/)[0];
    await page.keyboard.press('Enter');
    await chosen(at.toLowerCase());
    pass('HELP-1 find a server: "/" and its name, owner, address, a P/N or an S/N; the arrow keys choose, Enter shows it on the map');

    await lab();
    await server('opt11').click();
    const [consoleButton, ssh] = [button(dock, 'Console'), dock.getByRole('button', { name: /^SSH/ })];
    const [a, b] = [await consoleButton.boundingBox(), await ssh.boundingBox()];
    assert.ok(Math.abs(a.y - b.y) < 4 && b.x > a.x && b.x - a.x - a.width < 16, 'SSH is beside Console');
    await consoleButton.click();
    await page.getByRole('dialog', { name: 'Console of OPT11' }).waitFor();
    pass('HELP-2 open its console: a click on the server, then Console, with SSH beside it');

    await lab();
    await map.locator('[data-device="pdu1"] .map-o[data-o="2"]').click();
    const press = word => button(dock, `Power ${word.toLowerCase()}, PDU 01 outlet 2`), question = page.locator('[aria-modal="true"]');
    for (const word of ['On', 'Off', 'Cycle']) assert.equal(await press(word).innerText(), word);
    for (const word of ['Off', 'Cycle']) {
      await press(word).click();
      await question.filter({ hasText: 'OPT12' }).waitFor();
      await page.keyboard.press('Escape');
      await question.waitFor({ state: 'detached' });
    }
    await server('opt53').click();
    await dock.locator('[data-action="power"]').click();
    await menuItem(page, /^Power off all feeds/).click();
    await question.filter({ hasText: 'OPT53' }).waitFor();
    assert.equal((await question.innerText()).match(/PDU 05 outlet \d/g).filter((x, i, all) => all.indexOf(x) === i).length, 2, 'both outlets of the server');
    await page.keyboard.press('Escape');
    await question.waitFor({ state: 'detached' });
    quiet();
    pass('HELP-3 switch an outlet: On, Off or Cycle under it, Power for all outlets of a server; it asks first');

    const moving = page.locator('[data-dialog="server-move"]');
    const preview = async words => { await moving.waitFor(); for (const text of words) await moving.getByText(text, { exact: false }).first().waitFor(); await page.keyboard.press('Escape'); await moving.waitFor({ state: 'detached' }); };
    const free = map.locator('.map-floor.is-free[data-floor="Rack-05.4"]');
    await lab();
    await server('opt11').click();
    await button(dock, 'Move').click();
    await free.locator('.map-srv').click({ position: { x: 6, y: 15 } });
    await preview(['OPT11', 'Rack-05']);
    await lab();
    await server('opt11').click();
    await button(dock, 'Move').click();
    await server('opt12').click();
    await preview(['Swap', 'OPT11', 'OPT12']);
    await lab();
    await server('opt44').dragTo(free);
    await preview(['OPT44', 'Rack-05']);
    quiet();
    const phone = await open('operator', '/?tab=lab', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.page.locator('.map-floor[data-key="opt11"] .map-srv').tap();
    await phone.page.locator('.dock').getByRole('button', { name: /^More for OPT11/ }).tap();
    await menuItem(phone.page, /^Move or swap on the map/).tap();
    await phone.page.getByRole('status').filter({ hasText: 'Move OPT11: choose a free floor, or a server to swap with' }).waitFor();
    await phone.context.close();
    pass('HELP-4 move a server: Move and a floor, or drag it; a floor with a server swaps; a preview first; on a phone in the menu with three dots');

    await lab();
    const add = page.locator('.lab-tools').getByRole('button', { name: 'Add server', exact: true });
    const [over, area] = [await add.boundingBox(), await map.boundingBox()];
    assert.ok(over.y + over.height <= area.y + 2 && over.x > 1000, 'over the map at the right');
    const asks = async () => { await dock.getByLabel('Name', { exact: true }).waitFor(); const text = await dock.innerText(); for (const words of [/outlet/i, /console port/i]) assert.match(text, words); };
    await add.click();
    await asks();
    await lab();
    await free.locator('.map-srv').click({ position: { x: 6, y: 15 } });
    await asks();
    pass('HELP-5 add a server: over the map at the right, or a click on a free floor; name, outlet and console port');

    await lab();
    await equipment(/^Scan & Track/);
    await title(page, 'Scan & Track');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Scan barcode');
    const main = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    assert.match(main, /Scan the label of a place.*Scan every unit that lies there.*/);
    pass('HELP-6 scan a unit: Equipment, Scan & Track; the place, then every unit that lies there');

    await lab();
    const outlet = (more = '') => map.locator(`[data-device="pdu5"] .map-o[data-o="2"]${more}`), label = async () => (await api('/api/pdus/pdu5/status')).outlets[1].label;
    const before = await label();
    await outlet().click();
    await button(dock, 'Name').click();
    const name = dock.getByRole('textbox', { name: /^Name of / });
    await name.fill('OPT51');
    await name.press('Enter');
    await dock.getByText('Saving makes this the second outlet of OPT51. Power off then switches both.').waitFor();
    assert.equal(await label(), before, 'not saved before that is confirmed');
    await button(dock, 'Save as its second outlet').click();
    await outlet('[data-key="opt51"]').waitFor();
    assert.equal(await label(), 'OPT51');
    await button(dock, 'Rename').waitFor();
    await button(page, 'Undo').last().click();
    await outlet(':not([data-key])').waitFor();
    assert.equal(await label(), before);
    pass('HELP-7 name an outlet: Name or Rename under it; with the name of a server it belongs to that server');

    await lab();
    await page.locator('.lab-tools .k-btn').last().click();
    await menuItem(page, /^Print shelf labels/).click();
    await page.locator('[data-dialog="shelf-labels"]').waitFor();
    pass('HELP-8 print shelf labels: Lab, the menu with three dots over the map');

    await lab();
    const counts = page.locator('.lab-filters');
    await page.waitForFunction(() => /^\d/.test(document.querySelector('.lab-filters')?.innerText.trim() || ''));      // "–" until the ping monitors are read
    assert.match((await counts.innerText()).replace(/\s+/g, ' '), /^4 no reply 0 check failed /);
    await counts.locator('[data-filter="down"]').click();
    await map.locator('.map-floor.is-hit').first().waitFor();
    assert.deepEqual(await map.locator('.map-floor.is-hit').evaluateAll(list => list.map(f => f.dataset.key).sort()), ['opt71', 'opt72', 'opt73'], 'the fourth stands on no floor');
    await equipment(/^Ping monitor/);
    await title(page, 'Ping monitor');
    await page.getByRole('region', { name: 'Latest failures' }).waitFor();
    pass('HELP-9 see what is down: the counts over the map show only those servers; Equipment, Ping monitor');

    await lab();
    await page.keyboard.press('ArrowDown');
    await chosen('opt11');
    await page.keyboard.press('ArrowRight');
    await chosen('opt21');
    await page.keyboard.press('Escape');
    await map.locator('.is-sel').first().waitFor({ state: 'detached' });
    await server('opt12').click();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Console of OPT12' }).waitFor();
    pass('HELP-10 the keyboard: the arrows walk over the floors, Enter opens the console, Esc goes back');

    const links = { 'Switch an outlet': 'Power', 'Add a server': null, 'Scan a unit': 'Scan & Track', 'See what is down': null, 'See what a server was installed from': 'PXE images', 'Burn a PXE image on a server': 'PXE images', Lab: null, Equipment: /^All equipment/, 'What’s new': 'What’s new' };
    await helpPage();
    assert.deepEqual(await page.locator('main').getByRole('link').allInnerTexts(), Object.keys(links));
    await page.evaluate(() => { window.__same = true; });
    for (const [text, heading] of Object.entries(links)) {
      const link = page.locator('main').getByRole('link', { name: text, exact: true }), href = await link.getAttribute('href');
      await link.click();
      if (heading) await title(page, heading); else await server('opt11').waitFor();
      const want = Object.fromEntries(new URL(href, origin).searchParams), now = Object.fromEntries(new URL(page.url()).searchParams);
      for (const key of Object.keys(want).filter(k => k !== 'add')) assert.equal(now[key], want[key], `${text}: ${key}`);
      assert.equal(await page.evaluate(() => window.__same), true, 'without loading the site again');
      const dialog = page.getByRole('dialog', { name: 'Add a server' });
      if (want.add) await dialog.waitFor();
      await page.goBack();
      await title(page, 'Help & About');
      await dialog.waitFor({ state: 'detached' });
    }
    const role = page.locator('main').getByText('Operator, your role');
    await role.waitFor();
    pass('HELP-11 every link of Help opens its page, and Back returns to Help');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  }

  try {
    await help();
    await engineers();
    await users();
    await assistantKey();
    await signInForm();
    await news();
    await notice();
    assert.deepEqual(errors, [], 'No page errors');
    console.log(JSON.stringify({ passed: checks.length, errors }));
  } catch (error) { console.error('passed before the failure:', checks.length, 'page errors:', errors); throw error; }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
