// What is done with a server from its window and from the Lab page's details band: power, its ping monitor, Console and
// SSH, and what its Activity tells. (Name, owner, switch port and Delete: server-window-identity.cjs; the console itself:
// kvm-launch.cjs.)
//  1 The Ping monitor shows a server beside its list and "Open server" opens its window over that page; a monitor that is
//    no server has no window. History in the band and sec=activity open the window on Activity: its failures, its last 60
//    checks, and what is not recorded there.
//  2 The address it is pinged at: in the window's row, in the band, in the monitor's settings. One that another session saved
//    meanwhile is said and never replaced unseen; the typed text stays, also when the settings are folded, and the window
//    asks before it closes over it.
//  3 Unticking "Monitor this server" asks first.   4 A server without a monitor gets one.
//  5 The removal log is for Admins; a removed server is read only.
//  6 Power always asks, also with confirm_power off: Cancel has the focus and sends nothing; the whole server or one feed.
//  7 The question says whom it cuts off: somebody on the server's console, its owners. Not when the server keeps its power.
//  8 A PDU in maintenance: why, and what is refused; the API refuses just that.
//  9 Monitor settings (its address has the focus once the monitors were read, unless the person went on) and SSH settings
//    in More; Console and SSH say why they cannot be used.
// 10 A Viewer reads; the API answers 403.   11 A unit's move reads as places.
// Fixture: DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1. It switches fixture outlets only (made-up PDUs) and puts them back.
const { chromium } = require('playwright');
// The 3D twin is switched off (frontend/src/twinLinks.js TWIN_ENABLED false): the window then has no 3D tool, and the
// 3D steps below run only while it is on.
const TWIN = /export const TWIN_ENABLED = true;/.test(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../frontend/src/twinLinks.js'), 'utf8'));
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9730';
const PASSWORD = 'test-password-123';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], writes = [];
  async function login(username, { viewport = { width: 1440, height: 1000 }, preferences = {} } = {}) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', async route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) return route.abort();
      // confirm_power off: the question comes anyway (v1 §0.9).
      if (new URL(request.url()).pathname === '/api/auth/status') {
        const response = await route.fetch();
        const json = await response.json();
        if (json.user?.preferences) json.user.preferences = { ...json.user.preferences, confirm_power: false, ...preferences };
        return route.fulfill({ response, json });
      }
      // A request that was on its way while a route of the page was taken away has gone out already: continue() then refuses.
      return route.continue().catch(() => {});
    });
    const answer = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(answer.status(), 200, `${username} signs in`);
    const headers = { 'X-DCIM-CSRF': (await answer.json()).csrf_token };
    assert.equal((await (await context.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push(`${username} native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    page.on('request', r => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && !/\/api\/auth\//.test(r.url())) writes.push(`${username} ${r.method()} ${new URL(r.url()).pathname}`); });
    return { context, page, headers };
  }
  const words = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const param = (page, name) => new URL(page.url()).searchParams.get(name);
  const toast = (page, text) => page.locator('.lab-toast').filter({ hasText: text });
  // The server in its window over the Power page (or the whole window over the Lab page, with sec), and in the band.
  const win = page => page.locator('[data-window="server"]');
  // (In the band the mark "Console in use" stands in the heading as well.)
  const titled = (scope, name) => scope.locator('h2, h2 > span').filter({ hasText: new RegExp(`^${name}$`) }).first();
  async function open(page, tab, key, name = key.toUpperCase(), sec = '') {
    await page.goto(`${origin}/?tab=${tab}&srv=${key}${sec && `&sec=${sec}`}`);
    const scope = tab === 'lab' && !sec ? page.locator('section.dock[data-dock="server"]') : win(page);
    await titled(scope, name).waitFor();
    return scope;
  }
  // One entry of the open menu, by its first words; a refused one carries its reason after them.
  const entry = (page, name) => page.getByRole('menu').getByRole('menuitem').filter({ hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) });
  const refused = async locator => assert.equal(await locator.getAttribute('aria-disabled'), 'true', `${await words(locator)}: refused`);
  async function more(page, scope, name) {
    await scope.getByRole('button', { name: /^More for / }).click();
    await entry(page, name).click();
  }
  const api = async (context, path) => (await context.request.get(origin + path)).json();
  const target = async (context, id) => (await api(context, '/api/monitoring')).targets.find(t => t.id === id);
  const outletState = async (context, pdu, n) => (await api(context, `/api/pdus/${pdu}/status`)).outlets.find(o => o.number === n)?.state;
  const countWrites = prefix => writes.filter(w => w.includes(prefix)).length;
  const until = async (check, what) => { for (let i = 0; i < 50; i++) { if (await check()) return; await new Promise(ok => setTimeout(ok, 200)); } assert.fail(what); };
  // The power question: its action button works 400 ms after it opened (a double click must never switch a server off).
  const question = page => page.locator('[data-dialog="power"]');
  const notice = page => question(page).locator('[data-power-notice]');
  const says = (page, text) => notice(page).and(page.getByText(text, { exact: true })).waitFor();   // the owners may be read a moment later
  const cancel = page => question(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  const asks = (page, title) => question(page).getByRole('heading', { name: title, exact: true }).waitFor();
  async function agree(page, action) {
    await page.waitForTimeout(550);
    await question(page).locator(`button[data-action="${action}"]`).click();
    await question(page).waitFor({ state: 'detached' });
  }
  async function power(page, scope, server, item) {
    await scope.locator('[data-action="power"]').click();
    await page.getByRole('menu', { name: `Power of ${server}`, exact: true }).waitFor();
    if (item) await entry(page, item).click();
  }

  try {
    const admin = await login('admin');
    const devices = await api(admin.context, '/api/devices/');
    assert.ok(devices.some(d => d.id === 'pdu8'), 'Start the fixture with DCIM_FIXTURE_ONE_PLACE=1 (PDU-Rack-08 is missing)');
    const a = admin.page, w = win(a);
    const operator = await login('operator'), o = operator.page, ow = win(o);
    // Another session's save of OPT12's address.
    async function theirs(host) {
      const now = await target(admin.context, 't12');
      const r = await admin.context.request.put(origin + '/api/monitoring/targets/t12', { headers: admin.headers, data: { host, enabled: true, revision: now.revision } });
      assert.equal(r.status(), 200, await r.text());
    }

    // 1. From the Ping monitor to a server, and its Activity.
    await a.goto(origin + '/?tab=monitoring');
    const line = name => a.getByRole('table', { name: 'Servers and their ping monitors' }).getByRole('button', { name, exact: true });
    const beside = name => a.getByRole('region', { name: `Details of ${name}`, exact: true });
    await line('OPT11').click();
    await beside('OPT11').locator('[data-check-strip] > i').nth(59).waitFor();
    assert.equal(await win(a).count(), 0, 'a line opens beside the list, not a window');
    await beside('OPT11').getByRole('button', { name: 'Open server', exact: true }).click();
    await titled(w, 'OPT11').waitFor();
    assert.deepEqual([param(a, 'tab'), param(a, 'srv')], ['monitoring', 'opt11'], 'the window is over the Ping monitor');
    await w.getByRole('button', { name: 'Close', exact: true }).click();
    await w.waitFor({ state: 'detached' });
    await beside('OPT11').waitFor();
    await line('Lab printer').click();
    await beside('Lab printer').getByText('Not a server of the lab', { exact: false }).waitFor();
    assert.equal(await beside('Lab printer').getByRole('button', { name: 'Open server' }).count(), 0, 'a monitor that is no server has no window');
    await line('optn85').click();
    await beside('optn85').getByRole('button', { name: 'Open server', exact: true }).click();
    await titled(w, 'optn85').waitFor();                       // known only to the monitor, and still a server
    await w.locator('[data-section="monitor"]').getByRole('button', { name: /^Details/ }).click();
    await w.locator('[data-monitor-details]').waitFor();
    await a.goto(origin + '/?tab=monitoring&view=failures');   // the list of failures leads there too
    await a.getByRole('table', { name: 'Recorded failures, newest first' }).getByRole('button', { name: /^OPT11\b/ }).first().click();
    await beside('OPT11').getByRole('button', { name: 'Open server', exact: true }).click();
    await titled(w, 'OPT11').waitFor();
    const history = await open(o, 'lab', 'opt11');
    await history.getByRole('button', { name: 'History', exact: true }).click();
    await titled(ow, 'OPT11').waitFor();
    assert.equal(param(o, 'sec'), 'activity');
    await ow.locator('[data-check-strip] > i').nth(59).waitFor();
    assert.equal(await ow.locator('[data-check-strip] > i').count(), 60, 'the last 60 checks are open at once');
    const events = ow.locator('[data-activity-timeline]');
    await events.locator('[data-kind="incident"]').nth(1).waitFor();
    assert.equal(await events.locator('[data-kind="incident"]').count(), 2, 'its two closed failures');
    await events.getByText('reply received', { exact: false }).first().waitFor();
    await events.getByText('Moves, renames and owner changes made elsewhere are not recorded yet.', { exact: true }).waitFor();
    checks.push('the Ping monitor shows OPT11 beside its list (60 checks) and "Open server" opens its window over that page, from the list of failures too; "Lab printer" has no window, optn85 (only monitored) has one; History in the band opens the window on Activity: 2 failures, 60 checks, and that moves made elsewhere are not recorded');

    // 2. The address it is pinged at. In the window's row:
    await open(a, 'power', 'opt12');
    const address = w.locator('[data-edit="address"]'), form = w.locator('[data-edit-form="address"]'), host = form.getByLabel('IP address or DNS name', { exact: true });
    await address.click();
    assert.equal(await host.inputValue(), 'opt12');
    await host.fill('opt12-qa');
    const [put] = await Promise.all([a.waitForResponse(r => r.request().method() === 'PUT' && r.url() === `${origin}/api/monitoring/targets/t12`), host.press('Enter')]);
    assert.equal(put.status(), 200);
    await toast(a, 'OPT12 is checked at opt12-qa now.').waitFor();
    await address.filter({ hasText: /^opt12-qa$/ }).waitFor();
    assert.equal((await target(admin.context, 't12')).host, 'opt12-qa');
    await a.waitForFunction(() => document.activeElement?.matches('[data-edit="address"]'));   // the keyboard goes on from the value
    await address.click();
    await host.fill('opt12-mine');
    await theirs('opt12-live');
    await form.getByText('It was changed meanwhile: opt12-live now. Saving replaces it.', { exact: true }).waitFor();
    assert.equal(await host.inputValue(), 'opt12-mine', 'the typed address stays');
    await a.keyboard.press('Escape');
    await address.filter({ hasText: /^opt12-live$/ }).waitFor();
    assert.equal(await w.count(), 1, 'Escape closes the field, not the window');
    // In the band, where a save meets an address that is newer than the one the field opened with:
    const b12 = await open(o, 'lab', 'opt12');
    await b12.getByText('opt12-live', { exact: true }).waitFor();
    await b12.locator('[data-action="network"]').click();
    await entry(o, 'Address to ping').click();
    const bandHost = b12.getByLabel('IP or DNS name', { exact: true });
    assert.equal(await bandHost.inputValue(), 'opt12-live');
    await bandHost.fill('opt12-band');
    await theirs('opt12-theirs');
    await b12.getByRole('button', { name: 'Save', exact: true }).click();
    await b12.getByRole('alert').getByText('Its address is opt12-theirs now: somebody else changed it meanwhile. Save again to replace that.', { exact: true }).waitFor();
    assert.equal((await target(admin.context, 't12')).host, 'opt12-theirs', 'nothing was replaced unseen');
    assert.equal(await bandHost.inputValue(), 'opt12-band', 'the typed address stays');
    await b12.getByRole('button', { name: 'Save', exact: true }).click();
    await toast(o, 'OPT12 will be checked at opt12-band.').waitFor();
    assert.equal((await target(admin.context, 't12')).host, 'opt12-band');
    // In the monitor's settings, with its name and whether it is checked at all:
    await open(a, 'power', 'opt12', 'OPT12', 'activity');
    const addr = w.getByLabel('Address for OPT12', { exact: true }), save = w.getByRole('button', { name: 'Save settings', exact: true });
    const savedBy = page => page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === `${origin}/api/monitoring/targets/t12`);
    await addr.fill('opt12-qa');
    const [saved] = await Promise.all([savedBy(a), save.click()]);
    assert.equal(saved.status(), 200);
    await w.locator('[data-monitor-settings]').getByRole('status').filter({ hasText: /^Saved$/ }).waitFor();
    await open(o, 'power', 'opt12', 'OPT12', 'activity');
    await addr.fill('opt12-mine');
    await ow.getByLabel('Address for OPT12', { exact: true }).fill('opt12-other');
    const [other] = await Promise.all([savedBy(o), ow.getByRole('button', { name: 'Save settings', exact: true }).click()]);
    assert.equal(other.status(), 200);
    const conflict = w.getByRole('alert').filter({ hasText: 'Someone else changed this server while you were editing. Your changes are not saved yet.' });
    await conflict.waitFor({ timeout: 10000 });   // the change feed brings the new revision within seconds
    await conflict.getByText('opt12-other', { exact: true }).waitFor();
    assert.equal(await addr.inputValue(), 'opt12-mine', 'the typed address stays');
    assert.equal(await save.isDisabled(), true);
    await conflict.getByRole('button', { name: 'Load current values', exact: true }).click();
    assert.equal(await addr.inputValue(), 'opt12-other');
    await addr.fill('opt12');
    await Promise.all([savedBy(a), save.click()]);
    await until(async () => (await target(admin.context, 't12')).host === 'opt12', 'the address is put back');
    checks.push('the address of OPT12 is saved from the window\'s row, from the band and in the monitor\'s settings; one saved by another session meanwhile is said ("It was changed meanwhile", "somebody else changed it meanwhile", "Someone else changed this server"), nothing is replaced unseen and the typed text stays; put back');

    // Typed and not saved: it is still there after folding, and the window asks before it closes. Taken back, nothing is asked.
    await w.locator('[data-monitor-settings]').getByRole('status').filter({ hasText: /^Saved$/ }).waitFor();
    const fold = w.getByRole('button', { name: /^Details: the settings / }), leave = a.getByRole('alertdialog', { name: 'Close without saving?' });
    const closeIt = () => w.getByRole('button', { name: 'Close', exact: true }).click();
    await addr.fill('opt12-not-saved');
    await fold.click();
    await addr.waitFor({ state: 'hidden' });
    await closeIt();
    await leave.getByText('You changed the ping monitor\'s settings of OPT12 and did not save it.', { exact: true }).waitFor();
    await leave.getByRole('button', { name: 'Cancel', exact: true }).click();
    await leave.waitFor({ state: 'detached' });
    await fold.click();
    assert.equal(await addr.inputValue(), 'opt12-not-saved', 'the typed address is still there');
    await addr.fill('opt12');
    await closeIt();
    await w.waitFor({ state: 'detached' });
    assert.equal(await leave.count(), 0, 'what was taken back is not asked about');
    checks.push('an address typed in the monitor\'s settings and not saved is still there after folding them, and the window asks before it closes over it; when it was taken back nothing is asked');
    await open(a, 'power', 'opt12', 'OPT12', 'activity');

    // 3. Unticking "Monitor this server" asks first; Keep monitoring sends nothing; Stop monitoring + Save pauses it.
    const monitored = w.getByRole('checkbox', { name: 'Monitor this server', exact: true });
    const putsBefore = countWrites('/api/monitoring/targets/t12');
    await monitored.uncheck();
    const ask = w.getByRole('group', { name: 'Stop monitoring?' });
    await ask.getByText(/^Stop monitoring OPT12\? An open failure is closed, not marked as answered/).waitFor();
    assert.equal(await save.isDisabled(), true, 'no save while it asks');
    await ask.getByRole('button', { name: 'Keep monitoring', exact: true }).click();
    await ask.waitFor({ state: 'detached' });
    assert.equal(await monitored.isChecked(), true);
    assert.equal(countWrites('/api/monitoring/targets/t12'), putsBefore, 'Keep monitoring sends nothing');
    await monitored.uncheck();
    await ask.getByRole('button', { name: 'Stop monitoring', exact: true }).click();
    const [paused] = await Promise.all([savedBy(a), save.click()]);
    assert.equal(paused.status(), 200);
    assert.equal((await target(admin.context, 't12')).enabled, false);
    await w.locator('[data-section="monitor"]').getByText('Paused', { exact: true }).first().waitFor();
    await save.waitFor();
    await monitored.check();
    assert.equal(await ask.count(), 0, 'ticking it again does not ask');
    await save.click();
    await until(async () => (await target(admin.context, 't12')).enabled, 'it is monitored again');
    checks.push('unticking "Monitor this server" asks first (Keep monitoring sends nothing; Stop monitoring and Save settings pause it); ticking it again does not ask');

    // 4. A server without a monitor (OPT90, only on a KVM), as an Operator.
    await open(o, 'power', 'opt90', 'OPT90', 'activity');
    const add = ow.locator('[data-monitor-add]');
    await add.getByRole('button', { name: 'Monitor this server', exact: true }).click();
    assert.equal(await add.getByLabel('IP address or DNS name', { exact: true }).inputValue(), 'opt90', 'its name is the address to start from');
    const [created] = await Promise.all([o.waitForResponse(r => r.request().method() === 'POST' && r.url() === `${origin}/api/monitoring/targets`),
      add.getByRole('button', { name: 'Save', exact: true }).click()]);
    assert.equal(created.status(), 201);
    await toast(o, 'OPT90 is monitored now, at opt90.').waitFor();
    await ow.getByLabel('Address for OPT90', { exact: true }).waitFor();
    const opt90 = (await api(admin.context, '/api/monitoring')).targets.find(t => t.server_key === 'opt90');
    assert.equal(opt90?.host, 'opt90');
    checks.push('"Monitor this server" starts a monitor at the server\'s own name and the window shows its settings');

    // 5. The timeline of the removed OPT74: the removal log for Admins only; nothing to change.
    await open(a, 'power', 'opt74', 'OPT74', 'activity');
    await w.locator('[data-kind="removal"]').nth(2).waitFor();
    assert.equal(await w.locator('[data-kind="removal"]').count(), 3, 'removed, restored, removed');
    await w.locator('[data-kind="removal"]').filter({ hasText: 'Fixture: the machine left the lab' }).waitFor();
    assert.equal(await w.locator('[data-monitor-settings], button[data-edit], [data-power], [data-tool]').count(), 0, 'a removed server is read only');
    await open(o, 'power', 'opt74', 'OPT74', 'activity');
    await ow.locator('[data-monitor-details]').waitFor();
    assert.equal(await ow.locator('[data-kind="removal"]').count(), 0, 'Operators see no removal log');
    checks.push('the removal log shows in Activity for Admins only (3 entries for OPT74); a removed server is read only');

    // 6. Power, as an Operator with confirm_power off: the whole two-feed server, then one feed, always through the
    //    question; Cancel sends nothing.
    await open(o, 'power', 'opt53');
    await o.waitForFunction(() => document.querySelector('[data-feed="pdu5:4"]')?.dataset.state === 'on');
    await power(o, ow, 'OPT53');
    const offered = (await o.getByRole('menu').getByRole('menuitem').allInnerTexts()).map(t => t.split('\n')[0]);
    assert.deepEqual(offered, ['Power on all feeds', 'Power off all feeds', 'Power on OPT53 (PSU1)', 'Power off OPT53 (PSU1)', 'Power cycle OPT53 (PSU1)', 'Power on OPT53 (PSU2)', 'Power off OPT53 (PSU2)', 'Power cycle OPT53 (PSU2)']);
    await refused(entry(o, 'Power on all feeds'));             // both are on
    await o.keyboard.press('Escape');
    await o.getByRole('menu').waitFor({ state: 'detached' });
    assert.equal(await ow.count(), 1, 'Escape closes the menu, not the window');
    const ask53 = question(o);
    await power(o, ow, 'OPT53', 'Power off all feeds');
    await asks(o, 'Power off OPT53?');
    const feeds = (await ask53.locator('.power-feed').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
    assert.equal(feeds.length, 2);
    for (const [i, n] of [[0, 3], [1, 4]]) assert.match(feeds[i], new RegExp(`^PDU 05 outlet ${n} OPT53 \\(PSU${i + 1}\\).* On, goes off$`));
    assert.equal(await o.evaluate(() => document.activeElement?.textContent), 'Cancel', 'Cancel has the focus');
    await ask53.getByText('OPT53 loses power at once. Unsaved work on it is lost.', { exact: true }).waitFor();
    assert.equal(await words(notice(o)), 'Its owners are Alice Feed and Bob Feed.');
    await ask53.getByRole('radio', { name: 'Only this feed, OPT53 (PSU1)' }).check();
    await ask53.getByText('OPT53 keeps its power from PDU 05 outlet 4.', { exact: true }).waitFor();
    assert.equal(await notice(o).count(), 0, 'it keeps its power, so nobody is cut off');
    await ask53.getByRole('radio', { name: 'Whole server, 2 feeds' }).check();
    await notice(o).waitFor();
    await cancel(o);
    await ask53.waitFor({ state: 'detached' });
    assert.equal(countWrites('/api/pdus/'), 0, 'Cancel switches nothing');
    await power(o, ow, 'OPT53', 'Power off all feeds');
    await agree(o, 'off');
    await toast(o, 'OPT53 is off').waitFor();
    assert.deepEqual([await outletState(admin.context, 'pdu5', 3), await outletState(admin.context, 'pdu5', 4)], ['off', 'off']);
    await ow.locator('[data-feed="pdu5:3"][data-state="off"]').waitFor();
    checks.push('Power, Power off all feeds asks although confirm_power is off (both outlets, Cancel with the focus, "Its owners are Alice Feed and Bob Feed."; one feed alone cuts nobody off); Cancel sends nothing, then both feeds go off');
    await ow.getByRole('button', { name: 'On, PDU 05 outlet 3', exact: true }).click();
    await asks(o, 'Power on feed OPT53 (PSU1) of OPT53?');
    await ask53.getByText('Only this feed is switched on. PDU 05 outlet 4 stays off.', { exact: true }).waitFor();
    assert.equal(await notice(o).count(), 0, 'switching on cuts nobody off');
    await agree(o, 'on');
    await ow.locator('[data-feed="pdu5:3"][data-state="on"]').waitFor();
    assert.equal(await outletState(admin.context, 'pdu5', 4), 'off', 'only that feed');
    const b53 = await open(o, 'lab', 'opt53');
    await b53.getByText('Outlet 4, off', { exact: true }).waitFor();
    await b53.getByRole('button', { name: 'Power on all feeds, OPT53', exact: true }).click();
    await asks(o, 'Power on OPT53?');
    assert.match(await words(ask53.locator('[data-skipped]')), /^PDU 05 outlet 3 .*On already, stays$/);
    await agree(o, 'on');
    await b53.getByText(/^Outlet 4, on, \d+ W$/).waitFor();
    assert.deepEqual([await outletState(admin.context, 'pdu5', 3), await outletState(admin.context, 'pdu5', 4)], ['on', 'on']);
    const switches = countWrites('/api/pdus/');
    await power(o, b53, 'OPT53', 'Power off all feeds');
    await asks(o, 'Power off OPT53?');
    assert.equal(await words(notice(o)), 'Its owners are Alice Feed and Bob Feed.');
    await cancel(o);
    assert.equal(countWrites('/api/pdus/'), switches, 'the band asks in the same way');
    checks.push('one feed from its row in the window (its own question), then the whole server on again from the band (the feed that is on already stays); the band\'s Power asks the same question');

    // 7. Somebody is on the console of OPT11: the window, the band and the menu say so, and the power question before it cuts
    //    them off. The mark of one's own console is one's own.
    const mark = await admin.context.request.post(origin + '/api/kvms/kvm1/ports/1/mark-in-use', { headers: admin.headers });
    assert.equal(mark.status(), 200, await mark.text());
    const { lease } = await mark.json();
    await open(o, 'power', 'opt11');
    await ow.locator('.lab-window-badge').getByText('Console in use', { exact: true }).waitFor();
    assert.equal(await ow.locator('[data-tool="console"]').getAttribute('data-in-use'), 'true');
    assert.equal(await ow.locator('[data-tool="console"]').getAttribute('aria-label'), 'Console. Open the console of OPT11 (KVM 01, port 1, in use)');
    assert.equal(await words(ow.locator('[data-place-kvm] .sv-flag')), 'In use');
    await power(o, ow, 'OPT11', 'Power off');
    await asks(o, 'Power off OPT11?');
    await says(o, 'Its console is in use now, and its owner is Fixture owner.');
    assert.equal(await o.evaluate(() => document.activeElement?.textContent), 'Cancel');
    await cancel(o);
    const b11 = await open(o, 'lab', 'opt11');
    await b11.locator('.d-flag').getByText('Console in use', { exact: true }).waitFor();
    await b11.getByRole('button', { name: 'Power cycle, OPT11', exact: true }).click();
    await asks(o, 'Power cycle OPT11?');
    await says(o, 'Its console is in use now, and its owner is Fixture owner.');
    await cancel(o);
    assert.equal((await admin.context.request.post(origin + '/api/kvms/kvm1/ports/1/mark-free', { headers: admin.headers, data: { lease } })).status(), 200);
    await b11.locator('.d-flag').waitFor({ state: 'detached' });
    await b11.locator('[data-action="console"]').click();
    const own = o.locator('[data-console-pane]');
    await own.waitFor();
    await until(async () => (await api(admin.context, '/api/kvms/kvm1/status')).ports.find(p => p.number === 1)?.in_use, 'its port is marked in use');
    await o.waitForTimeout(2500);                              // the page has read that by now
    await own.getByRole('button', { name: 'Power off, OPT11', exact: true }).click();
    await asks(o, 'Power off OPT11?');
    assert.equal(await words(notice(o)), 'Its owner is Fixture owner.', 'one\'s own console is no one else\'s');
    await cancel(o);
    await own.locator('[data-action="close-console"]').click();
    await own.waitFor({ state: 'detached' });
    await until(async () => !(await api(admin.context, '/api/kvms/kvm1/status')).ports.find(p => p.number === 1)?.in_use, 'its port is free again');
    assert.equal(countWrites('/api/pdus/'), switches, 'nothing was switched');
    checks.push('with KVM 01 port 1 in use the window and the band say "Console in use", its Console button says so too, and switching OPT11 off or cycling it says "Its console is in use now, and its owner is Fixture owner."; from one\'s own open console only the owner is named');

    // 8. PDU 04 is in maintenance: the reason stands at the feed, what is refused is refused in the menu and on the
    //    buttons, and the API refuses just that.
    await open(o, 'power', 'opt41');
    const feed41 = ow.locator('[data-feed="pdu4:1"]');
    await feed41.getByText(/^PDU 04 is in maintenance: Fixture: rewiring Rack-04 \(started by admin .+\)\. Power on and cycle are refused until its power is restored\.$/).waitFor();
    await power(o, ow, 'OPT41');
    for (const item of ['Power on', 'Power cycle']) {
      await refused(entry(o, item));
      assert.match(await words(entry(o, item)), /PDU 04 is in maintenance$/);
    }
    await entry(o, 'Power on').click({ force: true });          // pressed all the same (Playwright waits for a refused one)
    assert.equal(await question(o).count(), 0, 'a refused entry asks nothing');
    await o.keyboard.press('Escape');
    for (const action of ['on', 'cycle']) await refused(feed41.locator(`[data-power="${action}"]`));
    const b41 = await open(o, 'lab', 'opt41');
    await b41.getByText(/^In maintenance: Fixture: rewiring Rack-04 \(started by admin/).waitFor();
    await refused(b41.locator('[data-power="on"]'));
    assert.equal(countWrites('/api/pdus/'), switches);
    const answers = [];
    for (const action of ['on', 'cycle', 'off']) answers.push((await operator.context.request.post(origin + '/api/pdus/pdu4/outlets/1/power', { headers: operator.headers, data: { action } })).status());
    assert.deepEqual(answers, [409, 409, 200], 'on and cycle are refused, off is not (it is off already)');
    checks.push('a PDU in maintenance: the feed says why, since when and that Power on and cycle are refused; the menu, the row and the band refuse them with the reason, and the API answers 409 to just these two');

    // 9. More, Monitor settings opens the monitor at its address, however long the monitors take to come (here over 5 s),
    // unless the person went on to something else; SSH settings (Admin) goes to Admin. Console and SSH.
    const monitors = url => url.pathname === '/api/monitoring';
    async function hold() {
      let go; const held = new Promise(done => { go = done; });
      await o.route(monitors, async route => { await held; await route.continue().catch(() => {}); });
      return async () => { go(); await o.unroute(monitors); };
    }
    let read = await hold();
    await open(o, 'power', 'opt13');
    assert.equal(await ow.locator('[data-section="monitor"]').getAttribute('data-open'), null, 'closed until it is asked for');
    await ow.getByRole('button', { name: /^More for / }).click();
    await entry(o, 'Monitor settings').waitFor();
    assert.equal(await entry(o, 'SSH settings').count(), 0, 'SSH settings is for Admins');
    await entry(o, 'Monitor settings').click();
    await o.waitForTimeout(5500);
    await read();
    await o.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Address for OPT13', null, { timeout: 10000 })
      .catch(async e => { throw new Error(`Monitor settings: the focus is on ${await o.evaluate(() => document.activeElement?.outerHTML?.slice(0, 160))} (${e.message})`); });
    read = await hold();
    await open(o, 'power', 'opt13');
    await more(o, ow, 'Monitor settings');
    await o.keyboard.press('Tab');
    await read();
    await ow.getByLabel('Address for OPT13', { exact: true }).waitFor();
    assert.notEqual(await o.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Address for OPT13', 'a person who went on meanwhile keeps the focus');
    const b13 = await open(o, 'lab', 'opt13');
    await b13.locator('[data-action="network"]').click();
    await entry(o, 'Ping monitor settings').click();
    await ow.getByLabel('Address for OPT13', { exact: true }).waitFor();
    await open(a, 'power', 'opt13');
    await more(a, w, 'SSH settings');
    await w.waitFor({ state: 'detached' });
    assert.deepEqual([param(a, 'tab'), param(a, 'section'), param(a, 'focus')], ['admin', 'ssh', 'opt13']);
    await open(o, 'power', 'opt11');
    assert.equal(await ow.locator('[data-tool="console"]').getAttribute('aria-disabled'), null);
    const ssh = ow.getByRole('button', { name: 'SSH to OPT11 unavailable: SSH is off here, because this site is not encrypted. Use Console.', exact: true });
    await ssh.click({ force: true });
    await toast(o, 'SSH is off here, because this site is not encrypted. Use Console.').waitFor();
    for (const tab of ['power', 'lab']) {
      const scope = await open(o, tab, 'opt96', 'opt96');
      const console96 = scope.getByRole('button', { name: /^Console\b/ });
      await refused(console96);
      assert.match(await console96.getAttribute('title') || '', /No (KVM|console) port carries this server's name\. Choose one in More, Choose ports\./);
    }
    await open(o, 'power', 'opt53');
    if (TWIN) {
      await ow.locator('[data-tool="3d"]').click();
      await ow.waitFor({ state: 'detached' });
      assert.equal(param(o, 'tab'), 'twin');
      assert.equal(param(o, 'select'), 'srv:opt53 (psu1)', '3D selects srv:<first DCIM id>');
    } else assert.equal(await ow.locator('[data-tool="3d"]').count(), 0, 'no 3D tool while the 3D is off');
    checks.push(`More, Monitor settings opens the ping monitor on its address, also when the monitors come 5 s later, and takes the focus from nobody who went on; the band's entry opens it too; More, SSH settings (Admin) opens Admin, SSH at opt13; Console without a port and SSH on a site that is not encrypted say why; ${TWIN ? '3D opens the Twin on srv:opt53 (psu1)' : 'no 3D tool (3D off)'}`);

    // 10. Viewer: reads all of it, and the API refuses power and monitor writes.
    const viewer = await login('viewer'), v = viewer.page;
    const vw = await open(v, 'power', 'opt11', 'OPT11', 'activity');
    await vw.getByText('Read only. Changes need the Operator role.', { exact: true }).waitFor();
    await vw.locator('[data-check-strip]').waitFor();
    const switching = '[data-power], [data-action="power"], [data-tool="console"], [data-tool="ssh"], [data-action="console"], .srv-feed-actions, [data-monitor-settings], button[data-edit], a[href*="ssh"]';
    assert.equal(await vw.locator(switching).count(), 0, 'a Viewer has nothing to switch or to change in the window');
    assert.equal(await vw.getByRole('button', { name: /^(Console|SSH|Power|Move)/ }).count(), 0);
    if (TWIN) await vw.locator('[data-tool="3d"]').waitFor();
    await open(v, 'power', 'opt96', 'opt96', 'activity');
    await vw.getByText('Nothing checks this server', { exact: true }).waitFor();
    assert.equal(await vw.getByRole('button', { name: 'Monitor this server' }).count(), 0);
    const vb = await open(v, 'lab', 'opt11');
    await vb.getByText('Read only', { exact: true }).waitFor();
    assert.equal(await vb.locator(switching).count(), 0, 'nor in the band');
    const answered = await v.evaluate(async () => {
      const post = (path, body, method = 'POST') => fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.status);
      return [await post('/api/pdus/pdu1/outlets/1/power', { action: 'off' }), await post('/api/monitoring/targets/t11', { host: 'x', enabled: false, revision: 0 }, 'PUT')];
    });
    assert.deepEqual(answered, [403, 403], 'the API refuses a Viewer');
    assert.equal(await outletState(admin.context, 'pdu1', 1), 'on');
    checks.push('a Viewer reads the window and the band and has no Power, Console, SSH or monitor settings; power and monitor writes answer 403');

    // 11. A unit's move as the backend records it ({ rack, u, position }) reads as places in the timeline: OPT53 swaps
    //     with OPT51 and Tray 53 follows it from floor 3 to floor 1 (move-server with units_follow, as the move dialog).
    const swapped = await a.evaluate(async () => {
      const post = async body => { const r = await fetch('/api/devices/move-server', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
      const body = { server: 'OPT53 (PSU1)', target_server: 'OPT51', swap: true, units_follow: true };
      const dry = await post({ ...body, dry_run: true });
      return [dry.status, (await post({ ...body, plan_revision: dry.json?.plan_revision })).status];
    });
    assert.deepEqual(swapped, [200, 200], 'the swap is applied');
    await open(a, 'power', 'opt53', 'OPT53', 'activity');
    const unitMove = w.locator('[data-activity-timeline] [data-kind="unit"]').filter({ hasText: 'Tray 53' }).first();
    await unitMove.getByText(/^From Rack-05, floor 3 to Rack-05, floor 1\b/).waitFor();
    assert.doesNotMatch(await unitMove.innerText(), /object/i, 'no [object Object]');
    checks.push('a unit that moved with its server reads "From Rack-05, floor 3 to Rack-05, floor 1" in the timeline');

    assert.deepEqual(errors, [], 'No browser JavaScript errors');
    const unexpected = writes.filter(w => !/ (PUT \/api\/monitoring\/targets\/t12|POST \/api\/monitoring\/targets|POST \/api\/pdus\/pdu5\/outlets\/[34]\/power|POST \/api\/pdus\/pdu1\/outlets\/1\/power|PUT \/api\/monitoring\/targets\/t11|POST \/api\/devices\/move-server)$|^operator POST \/api\/kvms\/kvm1\/ports\/1\/mark-(in-use|free)$/.test(w));
    assert.deepEqual(unexpected, [], 'only the writes this suite means to make');
    console.log(JSON.stringify({ passed: checks }, null, 2));
    for (const ctx of [admin.context, operator.context, viewer.context]) { await ctx.unrouteAll({ behavior: 'ignoreErrors' }); await ctx.close(); }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
