// "SSH use" of the SSH settings (?tab=admin&section=ssh&show=use), end to end in Microsoft Edge against
// tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_TEST_SERVER_USE=1 (temporary data; the servers are made up
// by server_use_fixture.py and nobody is contacted):
//   USE-1 the part stands after Servers; before anybody turned it on it says Off and shows no result; USE-2 turned on with
//     the keyboard it says that it reads, and the result comes without a reload; USE-3 a server that could not be read says
//     why and leads to the part that puts it right, and its name opens the server; USE-4 how often: one press, and another
//     window follows; USE-5 "Check all now"; USE-6 a VM that cannot check says why and cannot be turned on; USE-7 a number
//     of the result leads to the same servers on the map, and Back returns
//   NAME-1 a name is typed in place with the keyboard and shows in the other window; NAME-2 Escape leaves it as it was;
//     NAME-3 a live update never touches what is being typed and says what changed; NAME-4 a name that somebody gave a moment
//     ago, not seen here yet, is shown and not replaced; NAME-5 the likely person with one press, the engineers in the field;
//     NAME-6 a refused name says why and keeps the text, an empty one takes the name away
//   COUNT-1 a tool that does not count makes its server free, and Undo takes that back
//   ROLE-1 what an Operator can do and what not; ROLE-2 a Viewer has neither the page nor an address
//   FIND-1 the search filters both lists, Up and Down go from line to line; PHONE-1 390 px without sideways scrolling
//   LOG-1 the audit log says what was done; OFF-1 turned off: the results are gone, the names stay
//
//   DCIM_TEST_ACCOUNTS=1 DCIM_TEST_SERVER_USE=1 DCIM_PREVIEW_DIST=<built frontend> python tests/browser/preview-server.py 8770
//   DCIM_PREVIEW_URL=http://127.0.0.1:8770 node tests/browser/server-use-settings.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8770';
const MARKER = 'LOCAL PREVIEW - TEST DATA', PASSWORD = 'test-password-123', PART = '/?tab=admin&section=ssh&show=use';
const DANA = '10.7.12.33', NOAM = '10.7.12.40', TOOL = '10.7.12.99';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  const pass = line => { checks.push(line); console.log('ok ', line); };

  // routes: what a page is told instead of the fixture's own answer, set before it loads.
  async function open(username, path = PART, { routes, ...options } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    assert.equal((await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } })).status(), 200, `${username} signs in`);
    const page = await context.newPage();
    page.writes = [];
    page.on('pageerror', error => errors.push(`${username}: ${error.message}`));
    page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) page.writes.push(`${r.method()} ${new URL(r.url()).pathname} ${r.postData() || ''}`.trim()); });
    await page.addInitScript(v => { try { localStorage.setItem('dcim.seenVersion', v); } catch {} }, MARKER);
    if (routes) await routes(page);
    await page.goto(origin + path);
    return { context, page, part: page.locator('.ss-part[data-part="use"]') };
  }
  const close = async ({ context, page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); };
  // A request of the signed-in person, sent by the page itself.
  const call = (page, method, path, body) => page.evaluate(async ([method, path, body]) => {
    const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  }, [method, path, body]);
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const until = async (test, what, ms = 8000) => { for (const end = Date.now() + ms; ;) { if (await test()) return; assert.ok(Date.now() < end, what); await new Promise(done => setTimeout(done, 100)); } };
  const line = (part, key) => part.locator(`[data-key="${key}"]`);
  const text = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const tally = async part => Object.fromEntries(await part.locator('[data-tally]').evaluateAll(list => list.map(el => [el.dataset.tally, el.textContent])));
  const counted = (part, wanted, what) => until(async () => JSON.stringify(await tally(part)) === JSON.stringify(wanted), what);
  const RESULT = { in_use: '2 in use', running: '2 running a job', idle: '1 with an idle session', free: '20 free', unknown: '3 not known' };
  const rail = page => page.getByRole('navigation', { name: 'SSH settings' });
  const add = address => `Add a name for ${address}`, change = (name, address) => `${name}, change the name of ${address}`;

  const admin = await open('admin'), { page, part } = admin;
  assert.equal((await call(page, 'GET', '/api/version')).body.version, MARKER, 'Refuse any real lab environment');

  // ── the option ──
  const toggle = part.getByRole('switch', { name: 'Check who uses the servers' });
  await toggle.waitFor();
  assert.deepEqual((await rail(page).getByRole('link').allInnerTexts()).slice(0, 2).map(t => t.replace(/\s+/g, ' ').trim().split(' ').slice(0, 2).join(' ')), [(await text(rail(page).getByRole('link').first())).split(' ').slice(0, 2).join(' '), 'SSH use']);
  assert.equal(await text(rail(page).getByRole('link', { name: 'SSH use' })), 'SSH use Off');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  assert.equal(await part.locator('[data-tally], table').count(), 0, 'nothing was read, so nothing is said');
  assert.match(await text(part), /signs in to every server that SSH is allowed for, every few minutes.*only reads there and changes nothing on a server\. The server writes each check to its own log.*Once a day.*from which PXE image each server was installed/);
  assert.equal(await part.getByRole('group', { name: 'How often' }).getByRole('button', { pressed: true }).innerText().then(t => t.replace(/\s+/g, ' ')), '5 minutes');
  pass('USE-1 the part stands after Servers and is off at first');

  await page.evaluate(() => { window.__same = true; });
  await toggle.focus();
  await page.keyboard.press('Space');
  await part.getByRole('status').filter({ hasText: 'Reading the servers now.' }).waitFor();
  await part.getByText(/^Last check \d\d:\d\d, the next one \d\d:\d\d\.$/).waitFor({ timeout: 20000 });
  await counted(part, RESULT, 'the result of the round');
  assert.ok(await page.evaluate(() => window.__same), 'without a reload');
  assert.deepEqual([await toggle.getAttribute('aria-checked'), await focused(toggle)], ['true', true], 'the switch keeps the focus');
  assert.deepEqual(page.writes, ['PUT /api/ssh/use {"enabled":true}']);
  assert.equal(await text(rail(page).getByRole('link', { name: 'SSH use' })), 'SSH use 2 in use');
  pass('USE-2 turned on with the keyboard: it reads, then the result, without a reload');

  const reasons = { opt21: /^OPT21 It did not accept Lab Manager's sign-in \d\d:\d\d Sign-in keys/, opt22: /^OPT22 It did not answer \d\d:\d\d$/, opt23: /^OPT23 Its SSH port is closed \d\d:\d\d$/ };
  const unread = part.locator('[data-table="unread"]');
  assert.equal(await unread.locator('tbody tr').count(), 3);
  for (const [key, said] of Object.entries(reasons)) assert.match(await text(line(unread, key)), said);
  await part.getByText(/is tried again an hour later/).waitFor();
  await line(unread, 'opt21').getByRole('link', { name: 'Sign-in keys, for OPT21' }).click();
  await page.getByRole('heading', { name: 'Sign-in keys', level: 2 }).waitFor();
  assert.match(page.url(), /show=keys/);
  await page.goBack();
  await line(unread, 'opt22').getByRole('link', { name: 'OPT22' }).click();
  await page.getByRole('dialog').filter({ hasText: 'OPT22' }).first().waitFor();
  assert.match(page.url(), /srv=OPT22/i);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await until(() => focused(line(unread, 'opt22').getByRole('link', { name: 'OPT22' })), 'the focus is back on the name');
  pass('USE-3 the servers that could not be read: why, where it is put right, and the server itself');

  const operator = await open('operator');
  await operator.part.getByText('The check is on, every 5 minutes.').waitFor();
  await operator.page.evaluate(() => { window.__same = true; });
  page.writes.length = 0;
  await part.getByRole('button', { name: '10 minutes' }).click();
  await until(async () => await part.getByRole('button', { name: '10 minutes' }).getAttribute('aria-pressed') === 'true', 'the new interval is pressed');
  await operator.part.getByText('The check is on, every 10 minutes.').waitFor({ timeout: 8000 });
  assert.ok(await operator.page.evaluate(() => window.__same));
  assert.deepEqual(page.writes, ['PUT /api/ssh/use {"interval_minutes":10}']);
  pass('USE-4 how often: one press saves it and the other window follows');

  const before = (await call(page, 'GET', '/api/ssh/use')).body.checked_at, all = button(part, 'Check all now');
  await all.focus();
  await page.keyboard.press('Enter');
  await until(async () => { const { checked_at, checking } = (await call(page, 'GET', '/api/ssh/use')).body; return !checking && checked_at > before; }, 'a new round', 15000);
  await until(async () => await all.getAttribute('aria-disabled') == null, 'it can be pressed again');
  assert.ok(await focused(all), 'the button keeps the focus');
  await counted(part, RESULT, 'the same result again');
  assert.equal(page.writes.at(-1), 'POST /api/ssh/use/check');
  pass('USE-5 “Check all now” reads every server at once');

  for (const enabled of [false, true]) {
    const stopped = await open('admin', PART, { routes: page => page.route('**/api/ssh/use', async route => {
      const answer = await route.fetch(), body = await answer.json();
      await route.fulfill({ response: answer, json: { ...body, enabled, can_check: false, why_not: 'This VM cannot run the ssh command.', checking: false, servers: enabled ? body.servers : {} } });
    }) });
    const own = stopped.part.getByRole('switch');
    await stopped.part.getByText(`${enabled ? 'Nothing is checked now.' : 'It cannot be turned on now.'} This VM cannot run the ssh command.`).waitFor();
    assert.equal(await own.isDisabled(), !enabled, 'it can still be turned off');
    assert.equal(await text(rail(stopped.page).getByRole('link', { name: 'SSH use' })), enabled ? 'SSH use Stopped' : 'SSH use Off');
    if (enabled) assert.equal(await button(stopped.part, 'Check all now').getAttribute('aria-disabled'), 'true');
    await close(stopped);
  }
  pass('USE-6 a VM that cannot check says why');

  assert.deepEqual(await part.locator('[data-tally] a').evaluateAll(list => list.map(a => a.getAttribute('href'))), ['inuse', 'job', 'idle', 'free'].map(show => `/?tab=lab&show=${show}`));
  await part.getByRole('link', { name: '20 free', exact: true }).click();
  await page.getByRole('button', { name: /^20 free/, pressed: true }).waitFor();
  assert.match(page.url(), /\?tab=lab&show=free$/);
  await page.goBack();
  await counted(part, RESULT, 'Back returns to the result');
  pass('USE-7 a number of the result leads to those servers on the map');

  // ── the names ──
  const other = operator.part, field = (part, address) => part.getByLabel(`Name for ${address}`, { exact: true });
  page.writes.length = 0;
  await button(part, add(DANA)).focus();
  await page.keyboard.press('Enter');
  await until(() => focused(field(part, DANA)), 'the field takes the focus');
  await page.keyboard.type('  Dana  Levi ');
  await page.keyboard.press('Enter');
  await page.getByText(`${DANA} is Dana Levi now.`).waitFor();
  await until(() => focused(button(part, change('Dana Levi', DANA))), 'the name has the focus again');
  assert.deepEqual(page.writes, [`PUT /api/ssh/use/addresses {"address":"${DANA}","name":"Dana Levi"}`]);
  await button(other, change('Dana Levi', DANA)).waitFor({ timeout: 8000 });
  assert.ok(await operator.page.evaluate(() => window.__same), 'the other window shows it without a reload');
  assert.ok((await call(page, 'GET', '/api/ssh/use')).body.servers.opt11.people.some(p => p.name === 'Dana Levi' && p.kind === 'named'));
  assert.match(await text(line(part, DANA)), /^Dana Levi 10\.7\.12\.33 dana-vm\.lab\.example OPT11 OPT14 Yes$/);
  pass('NAME-1 an address gets its name with the keyboard, and every window shows it');

  page.writes.length = 0;
  await button(part, change('Dana Levi', DANA)).click();
  await page.keyboard.type('Nobody');
  await page.keyboard.press('Escape');
  await until(() => focused(button(part, change('Dana Levi', DANA))), 'Escape gives the focus back to the name');
  assert.deepEqual(page.writes, []);
  pass('NAME-2 Escape leaves the name as it was');

  const order = () => part.locator('[data-table="from"] tbody tr').evaluateAll(rows => rows.map(row => row.dataset.key));
  const first = await order();
  await button(part, add(NOAM)).click();
  await page.keyboard.type('Noam B');
  assert.equal((await call(operator.page, 'PUT', '/api/ssh/use/addresses', { address: NOAM, name: 'Somebody Else' })).status, 200);
  await line(part, NOAM).getByText('It was changed meanwhile: Somebody Else now. Saving replaces it.').waitFor({ timeout: 8000 });
  assert.deepEqual([await field(part, NOAM).inputValue(), await focused(field(part, NOAM)), await order()], ['Noam B', true, first], 'the text, the focus and the order stay');
  await line(part, NOAM).getByRole('link', { name: 'OPT11' }).click();
  await page.getByRole('dialog').first().waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await field(part, NOAM).inputValue(), 'Noam B', 'a look at the server keeps the text');
  await button(line(part, NOAM), 'Save').click();
  await button(part, change('Noam B', NOAM)).waitFor();
  pass('NAME-3 a live update never touches what is being typed');

  // This page hears of no change now, as in the two seconds before the next look at the change feed. What it asked before
  // is answered first: an answer that is still on its way would bring it the new name.
  let looks = 0, asked = 0;
  const reads = r => r.method() === 'GET' && r.url().startsWith(origin + '/api/ssh/use');
  const sentOne = r => { if (reads(r)) asked += 1; }, gotOne = r => { if (reads(r)) asked -= 1; };
  await page.route('**/api/changes', route => { looks += 1; return route.abort(); });
  await until(() => looks > 0, 'the page looks for changes in vain', 15000);
  page.on('request', sentOne); page.on('requestfinished', gotOne); page.on('requestfailed', gotOne);
  await new Promise(done => setTimeout(done, 1500));
  await until(() => asked <= 0, 'nothing is on its way to the page', 15000);
  for (const [name, seen] of [['request', sentOne], ['requestfinished', gotOne], ['requestfailed', gotOne]]) page.off(name, seen);
  assert.equal((await call(operator.page, 'PUT', '/api/ssh/use/addresses', { address: TOOL, name: 'LaunchPad' })).status, 200);
  page.writes.length = 0;
  await button(part, add(TOOL)).click();
  await page.keyboard.type('Dashboard');
  await page.keyboard.press('Enter');
  await line(part, TOOL).getByText('It was changed meanwhile: LaunchPad now. Saving replaces it.').waitFor();
  assert.deepEqual([await field(part, TOOL).inputValue(), await focused(field(part, TOOL)), page.writes], ['Dashboard', true, []], 'nothing was sent, the text is still there');
  await page.keyboard.press('Escape');
  await button(part, change('LaunchPad', TOOL)).waitFor();
  await page.unroute('**/api/changes');
  pass('NAME-4 a name that somebody gave a moment ago is shown, not replaced');

  assert.equal((await call(page, 'PUT', '/api/ssh/use/addresses', { address: NOAM, name: '' })).status, 200);
  const guess = await open('admin', PART, { routes: page => page.route('**/api/ssh/use/addresses', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const answer = await route.fetch(), body = await answer.json();
    await route.fulfill({ response: answer, json: { addresses: body.addresses.map(a => (a.address === NOAM && !a.name ? { ...a, suggested: 'Noam Bar' } : a)) } });
  }) });
  await button(guess.part, add(NOAM)).click();
  const engineers = (await call(guess.page, 'GET', '/api/engineers')).body.filter(p => p.active).map(p => p.name);
  const offered = await field(guess.part, NOAM).evaluate(el => [...el.list.options].map(o => o.value));
  assert.equal(offered[0], 'Noam Bar', 'the likely person first');
  assert.ok(engineers.length > 0 && engineers.every(name => offered.includes(name)), 'then every active engineer');
  await guess.page.keyboard.press('Escape');
  guess.page.writes.length = 0;
  await button(guess.part, `Name it Noam Bar, ${NOAM}`).click();
  await button(guess.part, change('Noam Bar', NOAM)).waitFor();
  assert.deepEqual(guess.page.writes, [`PUT /api/ssh/use/addresses {"address":"${NOAM}","name":"Noam Bar"}`]);
  await close(guess);
  pass('NAME-5 the likely person is one press away, the engineers are offered in the field');

  await button(part, change('Noam Bar', NOAM)).click({ timeout: 8000 });
  assert.equal(await field(part, NOAM).getAttribute('maxlength'), '60');
  await page.route('**/api/ssh/use/addresses', route => route.request().method() === 'PUT' ? route.fulfill({ status: 400, json: { detail: 'Use at most 60 characters' } }) : route.continue());
  await field(part, NOAM).fill('Somebody new');
  await button(line(part, NOAM), 'Save').click();
  await line(part, NOAM).getByRole('alert').filter({ hasText: 'Use at most 60 characters' }).waitFor();
  assert.deepEqual([await field(part, NOAM).inputValue(), await focused(field(part, NOAM))], ['Somebody new', true]);
  await page.unroute('**/api/ssh/use/addresses');
  await field(part, NOAM).fill('');
  await page.keyboard.press('Enter');
  await page.getByText(`${NOAM} has no name now.`).waitFor();
  await button(part, add(NOAM)).waitFor();
  pass('NAME-6 a refused name says why and keeps the text; an empty one takes the name away');

  // ── what counts ──
  const tick = part.getByRole('checkbox', { name: `Counts as use, LaunchPad, ${TOOL}` });
  page.writes.length = 0;
  await tick.focus();
  await page.keyboard.press('Space');
  await counted(part, { ...RESULT, in_use: '1 in use', free: '21 free' }, 'OPT32 is free now');
  assert.deepEqual(page.writes, [`PUT /api/ssh/use/addresses {"address":"${TOOL}","counts":false}`]);
  assert.equal((await call(page, 'GET', '/api/ssh/use')).body.servers.opt32.state, 'free');
  assert.match(await text(line(part, TOOL)), /OPT32 No, a tool$/);
  await page.getByText('Connections from LaunchPad do not count as use now.').waitFor();
  await button(page.locator('.lab-toasts'), 'Undo').click();
  await counted(part, RESULT, 'as before');
  assert.equal(await tick.isChecked(), true);
  await tick.click();
  await counted(part, { ...RESULT, in_use: '1 in use', free: '21 free' }, 'OPT32 is free again');
  pass('COUNT-1 a tool that does not count makes its server free, and Undo takes that back');

  // ── the roles ──
  await other.getByText('Only an Admin can turn the check on or off and say that an address does not count as use.').waitFor();
  assert.equal(await other.getByRole('switch').count() + await other.getByRole('checkbox').count() + await other.getByRole('group', { name: 'How often' }).count(), 0);
  await until(async () => /No, a tool$/.test(await text(line(other, TOOL))), 'the Operator sees that it does not count');
  operator.page.writes.length = 0;
  await button(other, 'Check all now').click();
  await until(async () => operator.page.writes.includes('POST /api/ssh/use/check'), 'an Operator checks');
  await button(other, add(NOAM)).click();
  await operator.page.keyboard.type('Noam Bar');
  await operator.page.keyboard.press('Enter');
  await operator.page.getByText(`${NOAM} is Noam Bar now.`).waitFor();
  assert.deepEqual([(await call(operator.page, 'PUT', '/api/ssh/use', { enabled: false })).status, (await call(operator.page, 'PUT', '/api/ssh/use/addresses', { address: NOAM, counts: false })).status], [403, 403]);
  pass('ROLE-1 an Operator checks and names; the option and what counts are an Admin’s');

  const viewer = await open('viewer');
  await viewer.page.locator('main h1').waitFor();
  assert.deepEqual([await viewer.part.count(), await viewer.page.getByRole('heading', { name: 'SSH' }).count()], [0, 0]);
  assert.deepEqual([(await call(viewer.page, 'GET', '/api/ssh/use/addresses')).status, (await call(viewer.page, 'POST', '/api/ssh/use/check')).status, (await call(viewer.page, 'PUT', '/api/ssh/use/addresses', { address: NOAM, name: 'x' })).status], [403, 403, 403]);
  assert.ok(!/10\.7\.12\./.test(JSON.stringify((await call(viewer.page, 'GET', '/api/ssh/use')).body)), 'no address for a Viewer');
  await close(viewer);
  pass('ROLE-2 a Viewer has neither the page nor an address');

  // ── finding, the keyboard, a phone ──
  await page.locator('body').click({ position: { x: 5, y: 500 } });
  await page.keyboard.press('/');
  await page.keyboard.type('opt22');
  await until(async () => await unread.locator('tbody tr').count() === 1 && await part.locator('[data-table="from"]').count() === 0, 'one server is left');
  await part.getByRole('heading', { name: 'Could not be read (1 of 3)' }).waitFor();
  await page.keyboard.press('ArrowDown');
  await until(() => focused(line(unread, 'opt22').getByRole('link', { name: 'OPT22' })), 'Down goes from the search to the first line');
  await page.keyboard.press('/');
  await page.keyboard.type('nothing like it');
  await part.getByText('No server and no address matches', { exact: false }).waitFor();
  await button(part, 'Show all').click();
  await button(part, change('Dana Levi', DANA)).focus();
  await page.keyboard.press('ArrowDown');
  assert.ok(await focused(button(part, change('Noam Bar', NOAM))), 'Down goes to the next address');
  await page.keyboard.press('ArrowUp');
  assert.ok(await focused(button(part, change('Dana Levi', DANA))));
  pass('FIND-1 the search filters both lists, and the arrow keys go from line to line');

  const phone = await open('admin', PART, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await counted(phone.part, { ...RESULT, in_use: '1 in use', free: '21 free' }, 'the result on a phone');
  const wide = () => phone.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(await wide(), 0);
  await button(phone.part, change('Dana Levi', DANA)).click();
  await field(phone.part, DANA).fill('A name that is as long as a name of sixty characters can be.');
  assert.equal(await wide(), 0, 'also with an open field');
  const small = await phone.part.locator('button, a, input:not([type="checkbox"]), label').evaluateAll(list => list.map(el => ({ name: el.getAttribute('aria-label') || el.textContent, h: el.getBoundingClientRect().height }))
    .filter(x => x.h && x.h < 40).map(x => `${x.name}: ${x.h}`));
  assert.deepEqual(small, [], 'everything that is pressed is large enough for a finger');
  await phone.page.keyboard.press('Escape');
  await phone.page.getByRole('button', { name: 'SSH use, choose another part' }).click();
  assert.match(await text(phone.page.getByRole('menuitem', { name: 'SSH use' })), /^SSH use 1 in use$/);
  await close(phone);
  pass('PHONE-1 390 px: nothing scrolls sideways and nothing is too small');

  // ── the log, and off again ──
  const logged = async () => page.locator('[data-table="log"] tbody tr').evaluateAll(rows => rows.map(row => `${row.cells[1].textContent}|${row.cells[4].textContent}`));
  await rail(page).getByRole('link', { name: 'Audit log' }).click();
  await until(async () => (await logged()).includes(`Counts as use changed|${TOOL}`), 'the log is read when it opens');
  const said = await logged();
  for (const wanted of ['SSH use turned on|', 'SSH use interval changed|', `Address named|${DANA}`, `Address named|${NOAM}`]) assert.ok(said.includes(wanted), `the log says ${wanted}`);
  await page.goBack();
  await toggle.click();
  await until(async () => await toggle.getAttribute('aria-checked') === 'false', 'off');
  await until(async () => (await part.locator('[data-tally], [data-table="unread"]').count()) === 0, 'no result any more');
  assert.match(await text(line(part, DANA)), /^Dana Levi 10\.7\.12\.33 dana-vm\.lab\.example Last seen \d\d:\d\d Yes$/);
  assert.equal(await text(rail(page).getByRole('link', { name: 'SSH use' })), 'SSH use Off');
  assert.deepEqual((await call(page, 'GET', '/api/ssh/use')).body.servers, {});
  pass('OFF-1 turned off: the results are gone, the names stay');
  await rail(page).getByRole('link', { name: 'Audit log' }).click();
  await until(async () => (await logged()).includes('SSH use turned off|'), 'also what was done last');
  pass('LOG-1 the audit log says what was done, in words');

  assert.deepEqual(errors, []);
  await browser.close();
  console.log(JSON.stringify({ passed: checks.length, pageErrors: errors.length }));
})().catch(error => { console.error(error); process.exit(1); });
