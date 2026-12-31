// Who uses a server over SSH, on the Lab page: the map, its filters, the search, the table and its file, the details band
// and the server's window. End to end in Microsoft Edge against tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1
// DCIM_TEST_SERVER_USE=1 (temporary data; the servers are made up by server_use_fixture.py and nobody is contacted). Where
// it is turned on and the addresses get their names has its own suite, server-use-settings.cjs.
//   OFF-1 before anybody turned it on nothing of it shows; only an Admin reads that it is off, with a link to the option
//   MAP-1 turned on, the words come to every open page without a reload; the tooltip and the accessible name say who, since
//     when and what runs; the legend says what the words mean; a server with a problem keeps its own word
//   SHOW-1 the filters, ?show= in the address, and More; FIND-1 the search by address, DNS name, program and name
//   TABLE-1 the column, its order, and no sideways scrolling at 1280 and 1440; FILE-1 the CSV file
//   BAND-1 who, what was left running, the load, who was there last, and why nothing is known; WINDOW-1 the window says the
//     same, with every address; CONSOLE-1 a KVM console in use is called that, beside the use over SSH
//   CHECK-1 "Check now" with the keyboard: what came out, or why not; NAME-1 an address gets a name in place, and the other
//     pages show it within 5 s; NAME-2 a name that somebody gave a moment ago is told, not replaced
//   ROLE-1 a Viewer reads the state and the given names, and gets no address; PHONE-1 390 px
//   OFF-2 turned off again: all of it leaves every open page
//
//   DCIM_TEST_ACCOUNTS=1 DCIM_TEST_SERVER_USE=1 DCIM_PREVIEW_DIST=<built frontend> python tests/browser/preview-server.py 8770
//   DCIM_PREVIEW_URL=http://127.0.0.1:8770 node tests/browser/server-use.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8770';
const MARKER = 'LOCAL PREVIEW - TEST DATA', PASSWORD = 'test-password-123', LIVE_MS = 5000;
const DANA = '10.7.12.33', NOAM = '10.7.12.40', TOOL = '10.7.12.99', TIME = '\\d\\d:\\d\\d';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  const pass = line => { checks.push(line); console.log('ok ', line); };

  async function open(username, path = '/?tab=lab', options = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...options });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    // The fixture pings nothing by itself, so its answers would be overdue after some minutes: they are told as new here.
    await context.route('**/api/monitoring', async route => {
      const answer = await route.fetch(), data = await answer.json().catch(() => null);
      for (const target of data?.targets || []) { if (target.status === 'stale') target.status = /^opt7/.test(target.server_key) ? 'down' : 'up'; if (target.checked_at) target.checked_at = new Date().toISOString(); }
      return data ? route.fulfill({ response: answer, json: data }) : route.fulfill({ response: answer });
    });
    assert.equal((await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } })).status(), 200, `${username} signs in`);
    const page = await context.newPage();
    page.writes = [];
    page.on('pageerror', error => errors.push(`${username}: ${error.message}`));
    page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) page.writes.push(`${r.method()} ${new URL(r.url()).pathname} ${r.postData() || ''}`.trim()); });
    await page.addInitScript(v => { try { localStorage.setItem('dcim.seenVersion', v); } catch {} }, MARKER);
    await go(page, path);
    return { context, page };
  }
  async function go(page, path) {
    await page.goto(origin + path);
    await page.locator('.lab [data-floor], .lab [data-row]').first().waitFor({ timeout: 25000 });
    await page.evaluate(() => { window.__same = true; });
  }
  const same = page => page.evaluate(() => window.__same === true);
  const close = async ({ context, page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); };
  // A request of the signed-in person, sent by the page itself.
  const call = (page, method, path, body) => page.evaluate(async ([method, path, body]) => {
    const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  }, [method, path, body]);
  const until = async (test, what, ms = 8000) => { for (const end = Date.now() + ms; ;) { if (await test()) return Date.now(); assert.ok(Date.now() < end, typeof what === 'function' ? what() : what); await new Promise(done => setTimeout(done, 100)); } };
  const text = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  async function says(locator, wanted, what = '', ms = 8000) {
    let now = '';
    await until(async () => { now = await locator.count() ? await text(locator.first()) : ''; return wanted instanceof RegExp ? wanted.test(now) : now === wanted; }, () => `${what} says "${now}" and not ${wanted}`, ms);
    return Date.now();
  }
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const flat = (page, box = 'html') => page.locator(box).first().evaluate(el => el.scrollWidth - el.clientWidth);

  const tile = (page, place) => page.locator(`[data-map] [data-floor="${place}"]`);
  const word = async (page, place) => { const use = tile(page, place).locator('.use-word:visible'); return (await use.count()) ? use.innerText() : null; };
  const WORDS = { 'Rack-01.1': 'In use', 'Rack-01.2': 'Job', 'Rack-01.3': 'Free', 'Rack-01.4': 'Idle', 'Rack-02.1': '?', 'Rack-02.2': '?', 'Rack-02.3': '?', 'Rack-02.4': 'Job', 'Rack-03.1': 'Free', 'Rack-03.2': 'In use', 'Rack-07.1': null };
  const words = async (page, who) => { for (const [place, wanted] of Object.entries(WORDS)) await until(async () => (await word(page, place)) === wanted, `${who}: ${place} says ${wanted}`, 15000); };
  const chip = (page, key) => page.locator(`.lab-filters [data-filter="${key}"]`);
  const band = page => page.locator('.dock'), use = page => band(page).locator('.use');
  const row = (page, key) => page.locator(`.lab-table [data-row="${key}"]`);
  const heads = page => page.locator('.lab-table thead th[data-c]').evaluateAll(list => list.map(th => th.textContent));
  const more = async page => { await page.locator('.lab-more').click(); const items = await page.getByRole('menu').getByRole('menuitem').allInnerTexts(); await page.keyboard.press('Escape'); return items.map(t => t.replace(/\s+/g, ' ').trim()); };
  // Nothing of the option on a page: no word, no filter, no column, no line of the legend.
  const traces = page => page.evaluate(() => [...document.querySelectorAll('.use-word, .use, [data-use-block], [data-filter="inuse"], [data-filter="job"], [data-filter="free"], th[data-c="use"], .lab-line[data-use]')].map(el => el.className || el.tagName)
    .concat(/over SSH/.test(document.querySelector('.map-key')?.textContent || '') ? ['legend'] : []));

  const admin = await open('admin', '/?tab=lab&srv=opt13'), { page } = admin;
  assert.equal((await call(page, 'GET', '/api/version')).body.version, MARKER, 'Refuse any real lab environment');
  const operator = await open('operator', '/?tab=lab&srv=opt13'), viewer = await open('viewer', '/?tab=lab&srv=opt13'), table = await open('operator', '/?tab=lab&view=table&srv=opt13');
  const pages = [page, operator.page, viewer.page, table.page];

  // ── off ──
  const offLine = page => page.locator('[data-use-off]');
  await says(offLine(page), 'SSH use is not checked. Turn it on');
  const asked = [], ping = (await call(page, 'GET', '/api/monitoring')).body.targets.find(t => t.server_key === 'opt13');
  operator.page.on('request', r => asked.push(new URL(r.url()).pathname));
  assert.equal((await call(page, 'PUT', `/api/monitoring/targets/${ping.id}`, { revision: ping.revision, host: ping.host, enabled: true })).status, 200);
  await until(() => asked.includes('/api/monitoring'), 'the monitors are read again', LIVE_MS);
  for (const p of pages) {
    await band(p).getByRole('heading', { name: 'OPT13' }).waitFor();
    assert.deepEqual(await traces(p), [], 'nothing of it shows');
    assert.ok(!(await more(p)).some(t => /idle session|SSH/i.test(t)), 'nor in More');
  }
  for (const p of pages.slice(1)) assert.equal(await offLine(p).count(), 0, 'only an Admin can turn it on');
  assert.ok(!asked.includes('/api/ssh/use'), 'a new ping asks nothing about it');
  assert.ok(!(await heads(table.page)).includes('SSH use'));
  await offLine(page).getByRole('button', { name: 'Turn it on' }).click();
  await page.getByRole('switch', { name: 'Check who uses the servers' }).waitFor();
  assert.match(page.url(), /tab=admin&section=ssh&show=use/);
  await go(page, '/?tab=lab&srv=opt13');
  pass('OFF-1 off: no word, no filter, no column; an Admin reads that it is off and where it is turned on');

  // ── the map ──
  assert.equal((await call(page, 'PUT', '/api/ssh/use', { enabled: true })).status, 200);
  for (const [who, p] of Object.entries({ Admin: page, Operator: operator.page, Viewer: viewer.page })) await words(p, who);
  assert.match(await text(tile(page, 'Rack-07.1')), /No reply/, 'a server with a problem keeps its own word');
  for (const p of pages) assert.ok(await same(p), 'without a reload');
  const about = RegExp(`In use over SSH by dana-vm and noam-vm since ${TIME}, running bringup\\.py`), srv = tile(page, 'Rack-01.1').locator('.map-srv');
  assert.match(await srv.getAttribute('aria-label'), about);
  assert.match(await srv.getAttribute('aria-label'), /^OPT11 .*Fixture owner In use, Rack-01, floor 1/, 'the name begins with what the tile shows');
  assert.match(await srv.evaluate(el => [el.title, ...[...el.querySelectorAll('[title]'), el.closest('[data-floor]')].map(e => e.title)].join('\n')), about, 'and so does the tooltip');
  assert.match(await tile(page, 'Rack-02.1').locator('.map-srv').getAttribute('aria-label'), /SSH use not known: it did not accept Lab Manager's sign-in/);
  const legend = await text(page.locator('.map-key'));
  for (const line of ['In use over SSH', 'Job left running', 'Idle no key for an hour', '? not known']) assert.ok(legend.includes(line), `the legend: ${line}`);
  pass('MAP-1 the words, the sentences behind them and the legend, on three open pages without a reload');

  // ── the filters ──
  for (const [key, wanted] of Object.entries({ inuse: '2 in use', job: '2 running a job', free: '20 free servers' })) await says(chip(page, key), wanted, 'the line');
  await chip(page, 'inuse').click();
  await says(page.locator('.dock [role="status"]').first(), '2 servers, in use');
  assert.match(page.url(), /show=inuse/);
  assert.deepEqual(await page.locator('[data-map] .map-floor.is-hit').evaluateAll(list => list.map(el => el.dataset.floor)), ['Rack-01.1', 'Rack-03.2']);
  assert.match(await text(page.locator('.dock .d-row').first()), about);
  await chip(page, 'inuse').click();
  assert.doesNotMatch(page.url(), /show=/);
  await page.locator('.lab-more').click();
  assert.match(await text(page.getByRole('menuitem', { name: /^With an idle session/ })), / 1$/);
  await page.getByRole('menuitem', { name: /^With no SSH reading 3$/ }).click();
  await says(page.locator('.dock [role="status"]').first(), '3 servers, with no SSH reading');
  assert.match(await text(page.locator('.dock .d-row').filter({ hasText: 'OPT23' })), /SSH use not known: its SSH port is closed/);
  await go(page, '/?tab=lab&show=free');
  await says(page.locator('.dock [role="status"]').first(), '20 free servers');
  assert.equal(await chip(page, 'free').getAttribute('aria-pressed'), 'true');
  await chip(page, 'free').click();
  pass('SHOW-1 the filters in the line and in More, and in the address');

  // ── the search ──
  const box = page.getByRole('combobox', { name: 'Search the lab' });
  const find = async (q, wanted) => {
    await box.fill(q);
    await until(async () => { const rows = await page.locator('.dock .d-row').evaluateAll(list => list.map(el => `${el.querySelector('.d-nm').textContent}: ${el.querySelector('.d-why').textContent}`)); return JSON.stringify(rows) === JSON.stringify(wanted); }, `"${q}" finds ${wanted.join(', ')}`);
  };
  await find(DANA, [`OPT11: Used by dana-vm (${DANA})`, `OPT14: Idle session of dana-vm (${DANA})`]);
  await find('noam-vm.lab.example', ['OPT11: Used by noam-vm (noam-vm.lab.example)']);
  await find('stress.sh', ['OPT12: Runs stress.sh, left by noam-vm']);
  await find('launchpad', ['OPT32: Used by launchpad']);
  await box.fill('');
  pass('FIND-1 a server is found by the address, the DNS name and the program of who is on it');

  // ── the table and its file ──
  const grid = table.page, cell = key => row(grid, key).locator('td').nth(1);
  await says(cell('opt11'), /^In use, dana-vm/);
  assert.deepEqual((await heads(grid)).slice(0, 4), ['Server', 'Status', 'SSH use', 'Owner']);
  assert.match(await cell('opt11').getAttribute('title'), about);
  assert.deepEqual([await text(cell('opt12')), await text(cell('opt13')), await text(cell('opt14')), await text(cell('opt21'))], ['Running a job, stress.sh', 'Free', 'Idle session, dana-vm', 'Not known']);
  const sorted = async () => { await grid.getByRole('columnheader', { name: 'SSH use' }).getByRole('button').click(); return grid.locator('.lab-table [data-row]').evaluateAll(list => list.map(tr => tr.cells[2].querySelector('.use-word').dataset.use)); };
  const kinds = list => list.filter((s, i) => s !== list[i - 1]).join(' ');
  assert.equal(kinds(await sorted()), 'free idle running in_use unknown');
  assert.equal(kinds(await sorted()), 'in_use running idle free unknown', 'what is not known stays last');
  for (const [width, height, job] of [[1280, 720, 'Job, stress.sh'], [1440, 900, 'Running a job, stress.sh']]) {
    await grid.setViewportSize({ width, height });
    await says(cell('opt12'), job);
    assert.deepEqual([await flat(grid), await flat(grid, '.lab-table')], [0, 0], `no sideways scrolling at ${width}`);
  }
  pass('TABLE-1 the column after the status, free first, and it fits');
  await grid.getByRole('button', { name: 'Shelf labels, cooling units and more' }).click();
  const [file] = await Promise.all([grid.waitForEvent('download'), grid.getByRole('menuitem', { name: 'Save the list as a CSV file' }).click()]);
  const lines = readFileSync(await file.path(), 'utf8').replace(/^\ufeff/, '').trim().split(/\r?\n/).map(l => l.split(',').map(c => c.replace(/^"|"$/g, '')));
  assert.deepEqual(lines[0].slice(0, 5), ['Server', 'Status', 'SSH use', 'Used by', 'Owner']);
  const saved = Object.fromEntries(lines.slice(1).map(l => [l[0], l.slice(2, 4)]));
  assert.deepEqual([saved.OPT11, saved.OPT12, saved.OPT13, saved.OPT21], [['In use', 'dana-vm; noam-vm'], ['Running a job', 'noam-vm'], ['Free', ''], ['Not known', '']]);
  await grid.getByRole('columnheader', { name: 'SSH use' }).getByRole('button').click();
  pass('FILE-1 the file has the word and everybody by name');

  // ── the band and the window ──
  const ops = operator.page;
  const select = async (p, place, name) => { await tile(p, place).locator('.map-srv').click(); await band(p).getByRole('heading', { name }).waitFor(); };
  await select(ops, 'Rack-01.1', 'OPT11');
  await says(use(ops), RegExp(`^In use over SSH since ${TIME} Read at ${TIME} Check now dana-vm ${DANA} runs bringup\\.py Name it noam-vm ${NOAM} last active \\d+ min ago Name it Load 3\\.2 on 32 cores, mostly bringup\\.py$`));
  await select(ops, 'Rack-01.2', 'OPT12');
  await says(use(ops), RegExp(`^Running a job since ${TIME} Read at ${TIME} Check now stress\\.sh left running by noam-vm since ${TIME}$`));
  await select(ops, 'Rack-02.4', 'OPT24');
  await says(use(ops), RegExp(`^Running a job, seen since ${TIME} Read at ${TIME} Check now Load 12\\.4 on 16 cores, mostly qemu-kvm$`));
  await select(ops, 'Rack-01.3', 'OPT13');
  await says(use(ops), RegExp(`^Free, no SSH session Read at ${TIME} Check now Not seen in use yet$`));
  const why = RegExp(`^SSH use not known Tried at ${TIME} Check now It did not accept Lab Manager's sign-in`);
  await select(ops, 'Rack-02.1', 'OPT21');
  await says(use(ops), why);
  assert.equal(await use(ops).getByRole('button', { name: 'SSH settings' }).count(), 0, 'the settings are an Admin\'s');
  await select(page, 'Rack-02.1', 'OPT21');
  await says(use(page), RegExp(`${why.source}\\. SSH settings$`));
  await use(page).getByRole('button', { name: 'SSH settings' }).click();
  await page.getByRole('heading', { name: 'Sign-in keys', level: 2 }).waitFor();
  await go(page, '/?tab=lab&srv=opt12');
  pass('BAND-1 who and what runs, the job that was left, the load, a free server, and why one is not known');

  await select(ops, 'Rack-01.1', 'OPT11');
  await band(ops).getByRole('button', { name: 'More for OPT11' }).click();
  await ops.getByRole('menuitem', { name: 'All details' }).click();
  const block = ops.locator('[data-window="server"] [data-use-block]');
  await says(block, RegExp(`^SSH use In use over SSH since ${TIME} Read at ${TIME} Check now dana-vm ${DANA} runs bringup\\.py Name it dana-vm\\.lab\\.example, connected since ${TIME}, as root noam-vm ${NOAM} last active \\d+ min ago Name it noam-vm\\.lab\\.example, connected since ${TIME}, as root Load 3\\.2 on 32 cores, mostly bringup\\.py Lab Manager signs in to the server every 5 minutes and asks which SSH sessions are open\\. It knows a person by the address \\(IP\\) of the computer or VM they come from\\.$`));
  await ops.keyboard.press('Escape');
  await ops.locator('[data-window="server"]').waitFor({ state: 'detached' });
  pass('WINDOW-1 the window says the same, with every address and DNS name');

  await select(ops, 'Rack-01.1', 'OPT11');
  const marked = await call(page, 'POST', '/api/kvms/kvm1/ports/1/mark-in-use');
  assert.equal(marked.status, 200);
  await says(band(ops).locator('.d-flag'), 'Console in use');
  assert.equal((await call(page, 'POST', '/api/kvms/kvm1/ports/1/mark-free', { lease: marked.body.lease })).status, 200);
  await band(ops).locator('.d-flag').waitFor({ state: 'detached' });
  pass('CONSOLE-1 a KVM console in use is not taken for the use over SSH');

  // ── Check now ──
  const check = use(ops).locator('[data-action="check-use"]'), came = use(ops).locator('[role="status"]');
  let answer, refuse = false;
  const held = new Promise(done => { answer = done; });
  await ops.route('**/api/ssh/use/*/check', async route => { await held; return refuse ? route.fulfill({ status: 409, json: { detail: 'The SSH use is not checked: an Admin turns it on in the SSH settings' } }) : route.continue(); });
  await select(ops, 'Rack-01.3', 'OPT13');
  ops.writes.length = 0;
  await check.focus();
  await ops.keyboard.press('Enter');
  await says(check, 'Checking');
  await ops.keyboard.press('Enter');
  answer();
  await says(came, 'Checked just now: free');
  assert.deepEqual([await focused(check), await text(check)], [true, 'Check now'], 'the button keeps the focus');
  assert.deepEqual(ops.writes, ['POST /api/ssh/use/opt13/check'], 'one press, one check');
  await until(async () => (await came.innerText()) === '', 'after a while the time is back', 12000);
  assert.match(await text(use(ops)), RegExp(`Read at ${TIME}`));
  await select(ops, 'Rack-02.2', 'OPT22');
  await check.click();
  await says(came, 'Checked just now: it did not answer');
  refuse = true;
  await check.click();
  await says(use(ops).getByRole('alert'), 'Not checked: The SSH use is not checked: an Admin turns it on in the SSH settings');
  assert.ok(await focused(check));
  await ops.unroute('**/api/ssh/use/*/check');
  pass('CHECK-1 "Check now": it says that it checks, what came out, and why not');

  // ── a name for an address ──
  await select(ops, 'Rack-01.1', 'OPT11');
  const nameIt = address => use(ops).locator(`[data-address="${address}"]`), form = use(ops).locator('.use-form'), field = form.getByRole('combobox', { name: `Name for ${NOAM}` });
  assert.equal(await nameIt(NOAM).getAttribute('aria-label'), `Name it, ${NOAM}`);
  await nameIt(NOAM).click();
  assert.ok(await focused(field), 'the field has the focus');
  const team = (await call(ops, 'GET', '/api/engineers')).body.filter(p => p.active).map(p => p.name), offered = await form.locator('datalist option').evaluateAll(list => list.map(o => o.value));
  assert.ok(team.length && team.every(name => offered.includes(name)), 'the engineers are offered');
  assert.match(await text(use(ops)), RegExp(`noam-vm ${NOAM}`));
  assert.doesNotMatch(await text(use(ops)), /dana-vm/, 'the form takes the room of the others');
  assert.ok(await use(ops).evaluate(el => { const b = el.parentElement.getBoundingClientRect(), f = el.querySelector('.use-form').getBoundingClientRect(); return f.bottom <= b.bottom + 1 && f.right <= b.right + 1; }), 'and is wholly in sight');
  await ops.keyboard.press('Escape');
  await form.waitFor({ state: 'detached' });
  await until(() => focused(nameIt(NOAM)), 'Escape closes only the form, and the focus is back on its link');
  await band(ops).getByRole('heading', { name: 'OPT11' }).waitFor();
  await ops.keyboard.press('Enter');
  await field.waitFor();
  await ops.keyboard.press('Enter');
  await says(form.getByRole('alert'), 'Type a name first.');
  ops.writes.length = 0;
  await field.fill('  Noam Bar ');
  await ops.keyboard.press('Enter');
  await form.waitFor({ state: 'detached' });
  const at = Date.now(), took = [];
  await ops.getByText(`${NOAM} is Noam Bar now.`).waitFor();
  assert.deepEqual(ops.writes, [`PUT /api/ssh/use/addresses {"address":"${NOAM}","name":"Noam Bar"}`]);
  await says(use(ops), RegExp(`Noam Bar last active \\d+ min ago Load`));
  assert.equal(await nameIt(NOAM).count(), 0);
  await until(async () => (await use(ops).locator('[data-action="check-use"]').count()) && focused(use(ops).locator('[data-action="check-use"]')), 'the focus stays in the band');
  // The Admin has OPT12 open, the table shows everybody, and a Viewer gets the given names.
  await select(viewer.page, 'Rack-01.1', 'OPT11');
  took.push(await says(use(page), /left running by Noam Bar since/, 'the Admin\'s band', LIVE_MS) - at);
  took.push(await until(async () => /Noam Bar/.test(await cell('opt11').getAttribute('title')), 'the table', LIVE_MS) - at);
  took.push(await until(async () => /by Noam Bar and 1 more/.test(await tile(viewer.page, 'Rack-01.1').locator('.map-srv').getAttribute('aria-label')), 'the Viewer\'s map', LIVE_MS) - at);
  for (const p of [page, grid, viewer.page]) assert.ok(await same(p));
  pass(`NAME-1 an address gets a name in place with the keyboard; the other pages show it after ${took.join(', ')} ms`);

  await select(ops, 'Rack-03.2', 'OPT32');
  await nameIt(TOOL).click();
  const tool = form.getByRole('combobox', { name: `Name for ${TOOL}` });
  await tool.fill('My VM');
  assert.equal((await call(page, 'PUT', '/api/ssh/use/addresses', { address: TOOL, name: 'Nightly tests' })).status, 200);
  await form.getByRole('button', { name: 'Save' }).click();
  await says(form.getByRole('alert'), `${TOOL} is Nightly tests by now.`);
  assert.equal(await tool.inputValue(), 'My VM', 'what was typed is kept');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await says(use(ops), /Nightly tests/);
  await until(() => focused(check), 'the link is gone, so the focus is on Check now');
  // The same while the focus is on the link itself.
  const named = async name => assert.equal((await call(page, 'PUT', '/api/ssh/use/addresses', { address: TOOL, name })).status, 200);
  await named('');
  await nameIt(TOOL).focus();
  await named('Nightly tests');
  await nameIt(TOOL).waitFor({ state: 'detached' });
  await until(() => focused(check), 'and again');
  pass('NAME-2 a name that somebody gave a moment ago is told and not replaced, and the focus stays in the band');

  // ── a Viewer ──
  const eye = viewer.page, leak = said => /10\.7\.12\.\d+|lab\.example|noam-vm|dana-vm|launchpad|bringup|stress\.sh|qemu|:"root"|as root/.exec(said)?.[0], onPage = () => eye.evaluate(() => document.documentElement.outerHTML);
  await says(use(eye), RegExp(`^In use over SSH since ${TIME} Read at ${TIME} Noam Bar last active \\d+ min ago Somebody active now$|^In use over SSH since ${TIME} Read at ${TIME} Somebody active now Noam Bar last active \\d+ min ago$`));
  const told = await call(eye, 'GET', '/api/ssh/use');
  assert.equal(told.status, 200);
  assert.equal(leak(JSON.stringify(told.body)), undefined, 'the answer itself tells no address');
  assert.equal(leak(await onPage()), undefined, 'nor does the page');
  await go(eye, '/?tab=lab&view=table&srv=opt11&sec=full');
  await eye.locator('[data-window="server"] [data-use-block]').waitFor();
  assert.equal(leak(await onPage()), undefined, 'nor the table and the window');
  assert.equal(await eye.locator('[data-action="check-use"], [data-action="name-address"], [data-use-off]').count(), 0, 'and nothing to change it');
  assert.deepEqual([(await call(eye, 'POST', '/api/ssh/use/opt11/check')).status, (await call(eye, 'GET', '/api/ssh/use/addresses')).status], [403, 403]);
  await go(eye, `/?tab=lab&q=${NOAM}`);
  await words(eye, 'Viewer');
  await says(eye.locator('.dock [role="status"]').first(), `Nothing found for “${NOAM}”`, 'an address finds nothing for him:');
  await go(eye, '/?tab=lab&q=noam%20bar');
  await says(eye.locator('.dock .d-row').first(), /^OPT11 Used by Noam Bar/);
  assert.deepEqual(eye.writes, ['POST /api/ssh/use/opt11/check'], 'his page asked for nothing else');
  pass('ROLE-1 a Viewer reads the state and the given names, and no address anywhere');

  // ── a phone ──
  const phone = await open('operator', '/?tab=lab', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await words(phone.page, 'phone');
  assert.equal(await flat(phone.page), 0);
  await select(phone.page, 'Rack-01.1', 'OPT11');
  await says(use(phone.page), RegExp(`^In use over SSH since ${TIME} Read at ${TIME} Check now .*dana-vm ${DANA} runs bringup\\.py Name it dana-vm\\.lab\\.example, connected since ${TIME}`));
  // Each link answers over 40 px, however close the next line is: a finger never opens the wrong one.
  const reach = await use(phone.page).locator('button').evaluateAll(list => list.map(b => { const { left, right, top, bottom } = b.getBoundingClientRect(); let n = 0; for (let y = top; y < bottom; y++) n += document.elementFromPoint((left + right) / 2, y + .5)?.closest('button') === b; return n; }));
  assert.ok(reach.length > 1 && reach.every(px => px >= 40), `large enough for a finger: ${reach}`);
  await use(phone.page).getByRole('button', { name: `Name it, ${DANA}` }).tap();
  await use(phone.page).getByRole('combobox', { name: `Name for ${DANA}` }).waitFor();
  await use(phone.page).getByRole('button', { name: 'Cancel' }).tap();
  await use(phone.page).locator('.use-form').waitFor({ state: 'detached' });
  assert.equal(await flat(phone.page), 0);
  await go(phone.page, '/?tab=lab&view=table');
  await says(row(phone.page, 'opt11'), /Up, in use$/);
  await says(row(phone.page, 'opt13'), /Up, free$/);
  await says(row(phone.page, 'opt21'), /Up$/, 'what is not known is not said:');
  assert.equal(await flat(phone.page), 0);
  await go(phone.page, '/?tab=lab');
  pass('PHONE-1 the words, the details and the list on 390 px');

  // ── off again ──
  await go(eye, '/?tab=lab&show=free');
  await says(eye.locator('.dock [role="status"]').first(), '20 free servers');
  await go(ops, '/?tab=lab&srv=opt11&sec=full');
  await ops.locator('[data-window="server"] [data-use-block]').waitFor();
  assert.equal((await call(page, 'PUT', '/api/ssh/use', { enabled: false })).status, 200);
  for (const [who, p] of Object.entries({ Admin: page, Operator: ops, table: grid, Viewer: eye, phone: phone.page })) {
    await until(async () => !(await traces(p)).length, `nothing of it is left: ${who}`, LIVE_MS + 1000);
    assert.ok(await same(p), `${who}: without a reload`);
  }
  assert.ok(!(await heads(grid)).includes('SSH use'));
  assert.equal(await eye.locator('[data-map] .map-floor.is-hit').count(), await eye.locator('[data-map] .map-floor').count(), 'a filter that is gone hides nothing');
  await says(offLine(page), 'SSH use is not checked. Turn it on');
  pass('OFF-2 turned off again: all of it leaves every open page');

  assert.deepEqual(errors, []);
  for (const one of [admin, operator, viewer, table, phone]) await close(one);
  await browser.close();
  console.log(`\n${checks.length} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
