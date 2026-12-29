// Owners and the Ping monitor, end to end in Microsoft Edge against tests/browser/preview-server.py with
// DCIM_TEST_ACCOUNTS=1 (temporary data, no hardware, nothing is pinged). Covers:
//   the owner menus (Equipment list, Lab page, server window): the ten names of the list, and an owner who is not in it is
//     kept; a chosen owner is saved and survives a reload; a new name on the Engineers page is the owner's name everywhere;
//     an inactive engineer is still the owner and cannot be chosen; a Viewer reads the names only;
//   the display name of a monitor: a name of its own changes no address and no outlet, and the inventory name comes back;
//   a PDU that could not be read says why, once for the PDU;
//   MON-1, MON-3 the details open in view beside the list, or under the line on a phone, from the first line, the last one
//     and a failure; Enter opens them, Enter again goes into them, Escape and Close bring the focus back;
//   an overdue check keeps the last failed reply in sight;
//   a narrow window (a laptop at 125 %) keeps the names of the servers in both lists, and no list lies under the panel;
//   MON-4 two people edit one monitor, in the Ping monitor's panel and in the server window: new data never replaces what
//     was typed, a conflict offers both choices, and an own save is not taken for somebody else's.
// It changes OPT11's owner, one engineer's name and state, and the addresses of a few monitors. Restart the fixture before
// repeating it. The 3D Twin, which this check opened too, is switched off now: no-twin.cjs says that nothing leads to it.
//
//   DCIM_TEST_ACCOUNTS=1 DCIM_PREVIEW_DIST=<built frontend> python tests/browser/preview-server.py 8770
//   DCIM_PREVIEW_URL=http://127.0.0.1:8770 node tests/browser/owners-monitor.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8770';
const TARGET = `${origin}/api/monitoring/targets/`;
const FEED = 35000;     // the change feed answers in seconds; the page itself reads every 15 s

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  const pass = line => { checks.push(line); console.log('ok ', line); };

  async function login(username, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...options });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const answer = await context.request.post(origin + '/api/auth/login', { data: { username, password: 'test-password-123' } });
    assert.equal(answer.status(), 200, `${username} signs in`);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(`${username}: ${error.message}`));
    return { context, page };
  }
  const admin = await login('admin');
  const api = async path => (await admin.context.request.get(origin + path)).json();
  assert.equal((await api('/api/version')).version, 'LOCAL PREVIEW - TEST DATA');
  const targetOf = async id => (await api('/api/monitoring')).targets.find(t => t.id === id);
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const focused = locator => locator.evaluate(el => el === document.activeElement);

  // ── owners ──
  const menu = page => page.locator('.k-pop [role="menuitem"]');
  const labels = page => menu(page).locator('span[dir="auto"]').evaluateAll(list => list.map(el => el.firstChild.textContent));      // without the note under a name
  // The owner's button in the line of a server: its name says the owner and the server.
  const ownerOf = (page, server) => page.locator(`[data-uid="server:${server.toLowerCase()}"] [data-action="owner"]`).and(page.getByRole('button', { name: server }));
  const ownerButton = (page, server, owner) => ownerOf(page, server).and(page.getByRole('button', { name: owner }));
  async function servers(page) {
    await page.goto(`${origin}/?tab=inventory&type=server`);
    await page.getByRole('heading', { name: /^Servers/, level: 1 }).waitFor();
  }

  async function owners() {
    const { page } = admin;
    const names = (await api('/api/engineers')).filter(e => e.active).map(e => e.name);
    assert.equal(names.length, 10);
    await servers(page);
    await ownerButton(page, 'OPT11', 'Fixture owner').click();
    const items = await labels(page);
    assert.deepEqual([...items].sort(), ['Fixture owner', ...names, 'No owner'].sort());
    assert.equal(await menu(page).filter({ hasText: 'Fixture owner' }).getAttribute('aria-disabled'), 'true');
    await menu(page).filter({ hasText: 'Fixture owner' }).getByText('Not in the list of engineers').waitFor();
    pass('the owner menu has the ten names, and says that the owner of now is not in the list');

    await menu(page).filter({ hasText: 'Roy Mendelson' }).click();
    await ownerButton(page, 'OPT11', 'Roy Mendelson').waitFor();
    assert.equal((await api('/api/opt-owners')).opt11, 'Roy Mendelson');
    await page.reload();
    await ownerButton(page, 'OPT11', 'Roy Mendelson').waitFor();
    pass('a chosen owner is saved and survives a reload');

    // The other two places offer the same people.
    await page.goto(`${origin}/?tab=lab&srv=opt11`);
    await page.locator('.dock[data-dock="server"] [data-action="owner"]').click();
    assert.deepEqual((await labels(page)).sort(), [...names, 'No owner'].sort());
    await page.keyboard.press('Escape');
    await page.goto(`${origin}/?tab=lab&srv=opt11&sec=full`);
    await page.locator('[data-window="server"] [data-action="owner"]').click();
    assert.deepEqual((await labels(page)).sort(), [...names, 'No owner'].sort());
    pass('the Lab page and the server window offer the same ten names');
  }

  async function engineers() {
    const { page } = admin, was = 'Roy Mendelson', now = 'Roy QA Updated';
    const row = name => page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    const engineersPage = async () => { await page.goto(`${origin}/?tab=admin&section=engineers`); await page.getByRole('heading', { name: 'Engineers', exact: true, level: 1 }).waitFor(); };
    await engineersPage();
    await row(was).getByRole('button', { name: /rename$/ }).click();
    await page.getByLabel(`New name for ${was}`).fill(now);
    await page.keyboard.press('Enter');
    await row(now).getByRole('link', { name: 'OPT11', exact: true }).waitFor();
    await servers(page);
    await ownerButton(page, 'OPT11', now).waitFor();
    assert.equal((await api('/api/opt-owners')).opt11, now);
    pass('a new name of an engineer is the name of the owner everywhere');

    await engineersPage();
    await button(page, `Deactivate ${now}`).click();
    await row(now).getByRole('cell', { name: 'Inactive', exact: true }).waitFor();
    await servers(page);
    await ownerButton(page, 'OPT11', now).click();
    assert.equal(await menu(page).filter({ hasText: now }).getAttribute('aria-disabled'), 'true');
    await menu(page).filter({ hasText: now }).getByText('Inactive, so not offered any more').waitFor();
    await page.keyboard.press('Escape');
    await ownerOf(page, 'OPT12').click();
    const offered = await labels(page);
    assert.equal(offered.length, 10, 'nine active engineers, and nobody');
    assert.ok(!offered.includes(now) && !offered.includes(was));
    await page.keyboard.press('Escape');
    assert.equal((await api('/api/opt-owners')).opt11, now, 'still the owner');
    pass('an inactive engineer is still the owner and cannot be chosen again');
  }

  // ── the Ping monitor ──
  const line = (page, id) => page.locator(`[data-row="${id}"]`);
  const lineButton = (page, id) => line(page, id).locator('[data-focus]');
  const details = (page, name) => page.getByRole('region', { name: `Details of ${name}`, exact: true });
  const search = page => page.getByRole('combobox', { name: 'Search the lab' });
  const windowOf = page => page.locator('[data-window="server"]');
  async function monitorPage(page, query = '') {
    await page.goto(`${origin}/?tab=monitoring${query}`);
    await page.getByRole('heading', { name: 'Ping monitor', exact: true, level: 1 }).waitFor();
    await page.locator('[data-row]').first().waitFor();
  }
  async function openDetails(page, id, name) {
    await lineButton(page, id).click();
    await details(page, name).locator(`[data-monitor-details="${id}"]`).waitFor();
    return details(page, name);
  }
  // The same settings in the server window, by the link that opens it at the monitor.
  async function openWindow(page, key, id) {
    await page.goto(`${origin}/?tab=lab&srv=${key}&sec=activity`);
    const part = windowOf(page).locator('[data-section="monitor"]');
    await part.locator(`[data-monitor-details="${id}"]`).waitFor();
    return part;
  }
  const isPut = id => response => response.request().method() === 'PUT' && response.url() === TARGET + id;
  // One press of Save settings (or Enter): the answer's status, once the form is ready for the next one.
  async function save(page, scope, id, press = () => button(scope, 'Save settings').click()) {
    const [answer] = await Promise.all([page.waitForResponse(isPut(id), { timeout: FEED + 5000 }), press()]);
    await button(scope, 'Save settings').waitFor();
    return answer.status();
  }

  async function displayName() {
    const { page } = admin;
    await monitorPage(page);
    await openDetails(page, 't11', 'OPT11');
    assert.equal(new URL(page.url()).searchParams.get('focus'), 'opt11', 'the address names the open server');
    assert.equal(await lineButton(page, 't11').getAttribute('aria-pressed'), 'true');
    pass('a line opens its details, and the address keeps them');
    const form = page.locator('[data-monitor-settings="t11"]'), follows = form.getByRole('checkbox', { name: 'Use the inventory name', exact: true });
    assert.notEqual(await form.getByLabel('Display name', { exact: true }).getAttribute('readonly'), null, 'the name follows the inventory');
    await follows.uncheck();
    await form.getByLabel('Display name', { exact: true }).fill('Bench display QA');
    assert.equal(await save(page, form, 't11'), 200);
    await form.getByLabel('Address for Bench display QA', { exact: true }).waitFor();
    await details(page, 'Bench display QA').getByText('Server OPT11,', { exact: false }).waitFor();
    await lineButton(page, 't11').filter({ hasText: 'Bench display QA' }).waitFor();
    let saved = await targetOf('t11');
    assert.deepEqual([saved.name, saved.name_synced, saved.host, saved.pdu[0].port], ['Bench display QA', false, 'opt11', '1']);
    pass('a display name of its own changes no address and no outlet; the details still name the server');
    await follows.check();
    assert.equal(await save(page, form, 't11'), 200);
    await details(page, 'OPT11').getByLabel('Address for OPT11', { exact: true }).waitFor();
    await lineButton(page, 't11').filter({ hasText: 'OPT11' }).waitFor();
    saved = await targetOf('t11');
    assert.deepEqual([saved.name_synced, saved.host], [true, 'opt11']);
    pass('the inventory name comes back');
  }

  async function deviceProblem() {
    const { page } = admin;
    await monitorPage(page);
    const trouble = page.locator('[data-device-problem="pdu7"]');
    await trouble.getByText('PDU 07 could not be read').waitFor();
    const why = button(trouble, 'Why PDU 07 could not be read');
    assert.equal(await why.getAttribute('aria-expanded'), 'false');
    await why.click();
    await trouble.getByText('Device check failed. Network, credentials or device API may be unavailable.', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-device-problem="pdu7"]').count(), 1, 'said once for the PDU, not for every server on it');
    pass('a PDU that could not be read says why');
  }

  async function viewer() {
    const { context, page } = await login('viewer');
    await servers(page);
    await page.getByRole('row').filter({ has: page.getByText('OPT11', { exact: true }) }).getByText('Roy QA Updated', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-action="owner"]').count(), 0, 'no owner to change in the list');
    await monitorPage(page);
    await page.getByText('An Operator can check, add and change monitors.', { exact: true }).waitFor();
    const side = await openDetails(page, 't11', 'OPT11');
    assert.equal(await page.getByLabel('Display name').count(), 0);
    assert.equal(await page.locator('[data-monitor-settings]').count(), 0);
    assert.equal(await button(page, 'Check all now').count() + await button(page, 'Add monitor').count(), 0);
    assert.equal(await button(side, 'Console').count(), 0, 'a console needs an Operator');
    const part = await openWindow(page, 'opt11', 't11');
    assert.equal(await part.locator('[data-monitor-settings]').count(), 0);
    assert.equal(await windowOf(page).locator('[data-action="owner"]').count(), 0);
    pass('a Viewer reads owners and monitors, and changes nothing');
    await context.close();
  }

  // Monitors that are no server. The fixture has none, so two (without a server_key) are added to the page's own answer:
  // one first in the list, one last. The fixture never pings either, so one failure stands in for the record.
  const device = (id, name, host, status) => ({ id, name, host, rack: '', server_key: null, source: 'manual', status, last_result: status, enabled: true, revision: 1,
    name_synced: true, inventory_name: name, pdu: [], kvm: [], checked_at: null, last_up_at: null, rtt_ms: null, detail: '' });
  const FIRST = 'qa-dev-first', LAST = 'qa-dev-last';
  const DEVICES = [device(FIRST, 'Bench printer', 'bench-printer', 'down'), device(LAST, 'Zz lab router', 'zz-router', 'paused')];
  const FAILURE = { id: 'qa-incident', target_id: LAST, name: 'Zz lab router', rack: '', host: 'zz-router', previous_up_at: null, first_failed_at: new Date(Date.now() - 600000).toISOString(),
    last_failed_at: new Date(Date.now() - 300000).toISOString(), ended_at: new Date(Date.now() - 240000).toISOString(), end_reason: 'recovered', failed_checks: 2, observed_seconds: 300 };
  async function withDevices(page, change = () => {}) {
    await page.route(origin + '/api/monitoring', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch(), body = await response.json();
      for (const target of body.targets) change(target);
      body.targets.push(...DEVICES);
      return route.fulfill({ response, json: body });
    });
    await page.route(url => url.pathname.startsWith('/api/monitoring/targets/qa-dev-'), route => route.fulfill({ json: [] }));
    await page.route(origin + '/api/monitoring/incidents', route => route.fulfill({ json: [FAILURE] }));
  }
  const failureOf = page => page.getByRole('region', { name: 'Latest failures' }).getByRole('button', { name: /^Zz lab router/ });
  const close = async ({ context, page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); };

  // MON-1, MON-3: where the details of a line are at rest (a smooth scroll may still run) and where the focus is.
  async function inView(page, panel, focus, label) {
    await panel.waitFor();
    const read = () => panel.evaluate(el => { const box = el.getBoundingClientRect(); return { top: box.top, height: innerHeight, scroll: scrollY, active: document.activeElement?.outerHTML.slice(0, 120) }; });
    let state = await read(), last;
    for (let i = 0; i < 30 && state.scroll !== last; i++) { last = state.scroll; await page.waitForTimeout(150); state = await read(); }
    assert.ok(state.top >= 0 && state.top < state.height * .75, `${label}: the details start at ${state.top} of ${state.height}`);
    assert.equal(await focused(focus), true, `${label}: the focus is on ${state.active}`);
  }
  async function revealed(width, height) {
    const s = await login('admin', { viewport: { width, height }, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    const { page } = s, phone = width <= 1000;
    await withDevices(page);
    await monitorPage(page);
    assert.deepEqual([await page.locator('[data-row]').first().getAttribute('data-row'), await page.locator('[data-row]').last().getAttribute('data-row')], [FIRST, LAST]);
    const panel = id => (phone ? line(page, id).locator('.pm-under') : page.getByRole('complementary', { name: `Details of ${DEVICES.find(d => d.id === id).name}`, exact: true }));
    await lineButton(page, FIRST).click();
    await inView(page, panel(FIRST), lineButton(page, FIRST), `${width} px, first line`);
    await lineButton(page, LAST).click();
    await inView(page, panel(LAST), lineButton(page, LAST), `${width} px, last line`);
    await lineButton(page, FIRST).click();
    await inView(page, panel(FIRST), lineButton(page, FIRST), `${width} px, first line again`);
    if (!phone) await page.keyboard.press('Escape');               // the failures stand where the details were
    await failureOf(page).click();
    await inView(page, panel(LAST), lineButton(page, LAST), `${width} px, a failure`);
    assert.equal(await page.getByRole('button', { name: 'Open server' }).count(), 0, 'a monitor that is no server has no window');
    pass(`${width} px: the details are in view from the first line, the last one and a failure, and the focus is on the line`);
    await close(s);
  }

  async function keyboard() {
    const s = await login('admin');
    const { page } = s;
    await withDevices(page);
    await monitorPage(page);
    const first = lineButton(page, FIRST), panel = details(page, 'Bench printer');
    await first.focus();
    await page.keyboard.press('Enter');
    await panel.waitFor();
    assert.equal(await focused(first), true, 'the focus stays on the line, so the arrows walk on');
    await page.keyboard.press('Enter');
    assert.equal(await focused(panel.getByRole('heading', { name: 'Bench printer', exact: true })), true, 'Enter again goes into the details');
    await page.keyboard.press('Tab');
    assert.equal(await focused(button(panel, 'Close the details')), true);
    pass('keyboard: Enter opens the details, Enter again goes into them, one Tab reaches Close');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    assert.equal(await focused(first), true);
    await page.keyboard.press('Enter');
    await button(panel, 'Close the details').click();
    await panel.waitFor({ state: 'detached' });
    await page.waitForFunction(id => document.activeElement?.closest('[data-row]')?.dataset.row === id, FIRST);
    pass('Escape and Close bring the focus back to the line');

    await first.click();
    await search(page).fill('OPT13');
    await first.waitFor({ state: 'detached' });
    await button(panel, 'Close the details').click();
    await page.waitForFunction(() => document.activeElement?.closest('[data-row]')?.dataset.row === 't13');
    await line(page, 't13').locator('[data-focus]').click();
    await search(page).fill('nothing has this name');
    await button(page, 'Show all servers').waitFor();
    await button(details(page, 'OPT13'), 'Close the details').click();
    await page.waitForFunction(() => document.activeElement?.textContent === 'Show all servers');
    pass('a line that the search took away: Close goes to the first line that is left, or to the button that shows them all');

    await monitorPage(page, '&show=down');
    await line(page, LAST).waitFor({ state: 'detached' });
    await failureOf(page).click();
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-panel-heading'));
    assert.equal(await line(page, LAST).count(), 0);
    pass('a failure whose server the filter hides: its details open, and the focus goes into them');

    await monitorPage(page);
    await lineButton(page, 't12').focus();
    await page.keyboard.press('Enter');
    await details(page, 'OPT12').waitFor();
    await button(details(page, 'OPT12'), 'Open server').press('Enter');
    await windowOf(page).getByRole('heading', { name: 'OPT12' }).first().waitFor();
    await page.keyboard.press('Escape');
    await windowOf(page).waitFor({ state: 'detached' });
    assert.equal(await focused(button(details(page, 'OPT12'), 'Open server')), true);
    pass('Open server by keyboard: Escape closes the window and the focus is back on the button');
    await close(s);
  }

  // The names take what the other columns leave: less and less of them is shown on a narrower window, never less name.
  async function narrow() {
    const s = await login('admin');
    const { page } = s;
    await withDevices(page);
    for (const [query, name] of [['', 'Servers and their ping monitors'], ['&view=failures', 'Recorded failures, newest first']]) {
      await page.goto(`${origin}/?tab=monitoring${query}`);
      const list = page.getByRole('table', { name, exact: true });
      await list.locator('tbody tr').first().waitFor();
      for (const width of [1001, 1024, 1101, 1201, 1341]) {
        await page.setViewportSize({ width, height: 800 });
        const at = await list.evaluate(el => ({ names: el.querySelector('thead th').getBoundingClientRect().width, right: el.getBoundingClientRect().right, panel: document.querySelector('main aside').getBoundingClientRect().left }));
        assert.ok(at.names >= 110, `${width} px, ${name}: the servers' names have ${at.names} px`);
        assert.ok(at.right <= at.panel, `${width} px, ${name}: the list ends at ${at.right}, under the panel that starts at ${at.panel}`);
      }
    }
    pass('a narrow window keeps the names of the servers in both lists, beside the panel');
    await close(s);
  }

  // stale is forced on the page's own answer: the last reply of OPT71 was a failure, the one of OPT11 was not.
  async function overdue() {
    const s = await login('admin');
    const { page } = s;
    await withDevices(page, target => { if (['t71', 't11'].includes(target.id)) target.status = 'stale'; });
    await monitorPage(page);
    const ping = id => line(page, id).locator('[data-c="ping"]').innerText();
    assert.equal(await ping('t71'), 'Check overdue, was no reply');
    assert.equal(await ping('t11'), 'Check overdue');
    await openDetails(page, 't71', 'OPT71');
    await details(page, 'OPT71').getByText('Last known: no reply', { exact: true }).waitFor();
    await openDetails(page, 't11', 'OPT11');
    assert.equal(await details(page, 'OPT11').getByText('Last known', { exact: false }).count(), 0);
    pass('an overdue check keeps the last failed reply, in the list and in the details');
    await close(s);
  }

  // MON-4. The change feed brings a save of one person to the other in seconds. Holding a page's feed (/api/changes) holds
  // its data, as a slow connection does, so that its save meets the server's 409.
  async function conflicts() {
    const A = await login('admin'), B = await login('operator');
    const a = A.page, b = B.page;
    const NOTICE = 'Someone else changed this server while you were editing. Your changes are not saved yet.';
    const holdFeed = (page, on) => (on ? page.route(origin + '/api/changes', route => route.abort()) : page.unroute(origin + '/api/changes'));
    const address = (scope, name) => scope.getByLabel(`Address for ${name}`, { exact: true });
    const notice = scope => scope.getByRole('alert').filter({ hasText: 'Someone else changed this server' });
    const holds = async (field, value) => { await field.page().waitForFunction(([label, text]) => document.querySelector(`input[aria-label="${label}"]`)?.value === text, [await field.getAttribute('aria-label'), value], { timeout: FEED }); };
    const saveAs = async (page, scope, id, name, host) => { await address(scope, name).fill(host); assert.equal(await save(page, scope, id), 200, `${host} is saved`); };

    await monitorPage(a);
    const panel = await openDetails(a, 't13', 'OPT13'), part = await openWindow(b, 'opt13', 't13');
    const field = address(panel, 'OPT13');
    await saveAs(b, part, 't13', 'OPT13', 'opt13-b1');
    await holds(field, 'opt13-b1');
    assert.equal(await notice(panel).count(), 0);
    await line(a, 't13').getByText('opt13-b1', { exact: true }).waitFor();
    pass('a form nobody typed in follows the server');

    await field.fill('opt13-a1');
    await saveAs(b, part, 't13', 'OPT13', 'opt13-b2');
    await notice(panel).filter({ hasText: NOTICE }).waitFor({ timeout: FEED });
    assert.equal(await field.inputValue(), 'opt13-a1');
    await notice(panel).getByText('opt13-b2', { exact: true }).waitFor();
    assert.equal(await button(notice(panel), 'Load current values').count() + await button(notice(panel), 'Keep my changes').count(), 2);
    assert.equal(await button(panel, 'Save settings').isDisabled(), true);
    pass('new data keeps the typed address, and says whose value is saved with both choices');
    await button(notice(panel), 'Load current values').click();
    await notice(panel).waitFor({ state: 'detached' });
    assert.equal(await field.inputValue(), 'opt13-b2');
    assert.equal(await focused(field), true);
    pass('Load current values takes the saved ones, and the focus is on the address');

    await holdFeed(a, true);
    await field.fill('opt13-a3');
    await saveAs(b, part, 't13', 'OPT13', 'opt13-b3');
    assert.equal(await save(a, panel, 't13', () => field.press('Enter')), 409);
    await notice(panel).waitFor();
    assert.equal(await field.inputValue(), 'opt13-a3');
    await notice(panel).getByText('opt13-b3', { exact: true }).waitFor();
    assert.notEqual(await a.evaluate(() => document.activeElement?.tagName), 'BODY');
    pass('a refused save (409) keeps what was typed and shows the saved values');
    await holdFeed(a, false);
    await button(notice(panel), 'Keep my changes').click();
    await notice(panel).waitFor({ state: 'detached' });
    assert.equal(await field.inputValue(), 'opt13-a3');
    assert.equal(await focused(button(panel, 'Save settings')), true);
    assert.equal(await save(a, panel, 't13'), 200);
    await a.waitForFunction(() => document.activeElement && document.activeElement !== document.body);
    assert.equal((await targetOf('t13')).host, 'opt13-a3');
    assert.equal(await field.inputValue(), 'opt13-a3');
    pass('Keep my changes, then Save: it is saved, and the focus stays in the form');

    // The same the other way round: the window keeps what was typed in it.
    await address(part, 'OPT13').fill('opt13-b4');
    await saveAs(a, panel, 't13', 'OPT13', 'opt13-a4');
    await notice(part).filter({ hasText: NOTICE }).waitFor({ timeout: FEED });
    assert.equal(await address(part, 'OPT13').inputValue(), 'opt13-b4');
    await notice(part).getByText('opt13-a4', { exact: true }).waitFor();
    await button(notice(part), 'Load current values').click();
    assert.equal(await address(part, 'OPT13').inputValue(), 'opt13-a4');
    pass('the server window keeps a typed address as well');

    // New data that carries what A's own save is just writing: its answer is held until the list has the new address.
    const own = await openDetails(a, 't23', 'OPT23');
    await a.evaluate(() => {
      window.__notice = false;
      new MutationObserver(() => { if ([...document.querySelectorAll('[role="alert"]')].some(el => el.textContent.includes('Someone else changed this server'))) window.__notice = true; })
        .observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    let saving = -1;
    await a.route(TARGET + 't23', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const response = await route.fetch();
      await line(a, 't23').getByText('opt23-self', { exact: true }).waitFor({ timeout: FEED });
      saving = await button(own, 'Saving').count();
      return route.fulfill({ response });
    });
    await address(own, 'OPT23').fill('opt23-self');
    assert.equal(await save(a, own, 't23'), 200);
    await a.unroute(TARGET + 't23');
    await a.waitForTimeout(2500);                                  // the change feed's own reading after the save
    assert.equal(saving, 1, 'the list had the new address while the save was still running');
    assert.equal(await a.evaluate(() => window.__notice), false);
    assert.equal(await address(own, 'OPT23').inputValue(), 'opt23-self');
    pass('an own save is not taken for somebody else\'s');

    // A form nobody typed in, saved against an old revision: the page says that it was read again, until the next key.
    const third = await openDetails(a, 't31', 'OPT31'), other = await openWindow(b, 'opt31', 't31');
    await holdFeed(a, true);
    await saveAs(b, other, 't31', 'OPT31', 'opt31-b');
    assert.equal(await save(a, third, 't31'), 409);
    const again = third.getByRole('alert').filter({ hasText: 'Someone else changed this server. The form now shows the current values.' });
    await again.waitFor();
    await holds(address(third, 'OPT31'), 'opt31-b');
    await address(third, 'OPT31').fill('opt31-a-typing');
    await again.waitFor({ state: 'detached', timeout: 3000 });
    assert.equal(await notice(third).count(), 0);
    assert.equal(await address(third, 'OPT31').inputValue(), 'opt31-a-typing');
    await holdFeed(a, false);
    pass('a form nobody typed in says that it was read again, and typing removes the note');

    // What was typed is not lost by one key or one click.
    await lineButton(a, 't12').click();
    const ask = a.locator('[data-dialog="confirm"]');
    await ask.getByRole('heading', { name: 'Close without saving?' }).waitFor();
    await button(ask, 'Cancel').click();
    await ask.waitFor({ state: 'detached' });
    assert.equal(await address(third, 'OPT31').inputValue(), 'opt31-a-typing');
    await lineButton(a, 't12').click();
    await a.waitForTimeout(450);
    await ask.locator('[data-action="confirm"]').click();
    await details(a, 'OPT12').waitFor();
    assert.equal((await targetOf('t31')).host, 'opt31-b');
    pass('another line asks before it drops what was typed');
    await close(A);
    await close(B);
  }

  try {
    await owners();
    await engineers();
    await displayName();
    await deviceProblem();
    await viewer();
    for (const [width, height] of [[1440, 1000], [1100, 900], [390, 844]]) await revealed(width, height);
    await keyboard();
    await narrow();
    await overdue();
    await conflicts();
    assert.deepEqual(errors, [], 'No page errors');
    console.log(JSON.stringify({ passed: checks.length, errors }));
  } catch (error) { console.error('passed before the failure:', checks.length, 'page errors:', errors); throw error; }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
