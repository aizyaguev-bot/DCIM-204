// The windows of a PDU and of a KVM (?open=dev:<id>; pages/PduDetail.jsx, pages/KvmDetail.jsx, devices/), on the isolated
// fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1). Everything it changes is put back; no hardware.
//   DK-1  the ways to them: Equipment, the Consoles page, the Lab page's details band
//   DK-2  names, PDU and KVM: somebody else saves meanwhile, so Save gets a 409: the editor stays with the typed names and
//         the keyboard focus, shows the other change and never asks for a reload, and the second Save is taken; before a
//         Save the other change simply appears beside what is typed
//   DK-3  one outlet: the question names it, Cancel has the focus and sends nothing; Turn on all outlets is off with the
//         reason while every outlet is on, else it sends exactly the outlets that are off once the PDU's name is typed
//   DK-4  what cannot be switched says why: maintenance (Restore power is there), a disabled PDU, one that does not answer,
//         a protected outlet, a list of protected outlets that cannot be read
//   DK-5  a KVM port in use, and Mark free
//   DK-6  an LX II has no banner and opens like any other KVM
//   DK-7  a Viewer and an Operator are told what their role may not do
//   DK-8  the console over the window: Tab stays in it and the bar, Escape closes only it, the focus is back on the port
//   DK-9  a typed name: the window asks before it closes over it, and it never shows on another PDU of the history
//   DK-10 Delete opens the one Delete dialog: a preview, and Cancel deletes nothing
//   DK-11 a server that was removed from the lab: its outlet reads as one without a name, and saving another name keeps it
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8936';
const PASSWORD = 'test-password-123';
// Fixture-only writes this check may make; anything else is aborted and fails the run.
const ALLOWED_WRITES = [
  /^\/api\/devices\/(pdu1|pdu2|kvm1)\/labels$/,
  /^\/api\/devices\/rename-opt$/,   // the rename preview (dry run); this check always answers "Only this outlet/port"
  /^\/api\/devices\/(kvm1|pdu3)$/,
  /^\/api\/pdus\/pdu1\/outlets\/\d+\/power$/,
  /^\/api\/pdus\/pdu2\/maintenance\/(shutdown|restore)$/,
  /^\/api\/kvms\/kvm1\/(ports\/\d+\/mark-(in-use|free)|mark-free)$/,
  /^\/api\/lab\/delete$/,           // previews only (checked below)
  /^\/api\/removed-servers(\/restore)?$/,
];

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], unexpectedWrites = [];
  // Path -> how it is answered for now, by the one route below. (Playwright continues a request that is on its way when
  // its route is taken away, and "Route is already handled" then ends the suite.)
  const instead = new Map();

  async function login(username) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch { /* ignore */ } });
    await context.route('**/*', async route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) return route.abort();
      const url = new URL(request.url());
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && !ALLOWED_WRITES.some(re => re.test(url.pathname))) {
        unexpectedWrites.push(request.method() + ' ' + url.pathname); return route.abort();
      }
      if (instead.has(url.pathname)) return instead.get(url.pathname)(route);
      // The page reads everything again once an hour only: what shows up earlier came from the change feed or a Save.
      if (url.pathname === '/api/auth/status') {
        const response = await route.fetch(), json = await response.json();
        if (json.user?.preferences) json.user.preferences.refresh_seconds = 3600;
        return route.fulfill({ response, json });
      }
      return route.continue();
    });
    const signedIn = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(signedIn.status(), 200, `${username} signs in`);
    assert.equal((await (await context.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(username + ': ' + error.message));
    // Outlet switches ask in the app (ConfirmDialog); a native dialog is a failure.
    page.on('dialog', dialog => { errors.push(username + ' native dialog: ' + dialog.message()); dialog.dismiss().catch(() => {}); });
    await page.goto(origin + '/?tab=consoles');
    await page.locator('[data-page="consoles"] li[data-row]').first().waitFor();
    return { context, page };
  }
  const question = page => page.locator('[data-dialog="confirm"]');
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  // The question of the app: its title; the phrase typed when it asks for one; confirmed once armed (400 ms).
  async function answerConfirm(page, { phrase = '' } = {}) {
    const dialog = question(page);
    await dialog.waitFor();
    const title = (await dialog.locator('h2').innerText()).trim();
    if (phrase) {
      assert.equal(await dialog.locator('[data-action="confirm"]').isDisabled(), true, 'the button waits for the typed name');
      await dialog.locator('[data-confirm="phrase"]').fill(phrase);
    }
    await page.waitForTimeout(450);
    await dialog.locator('[data-action="confirm"]').click();
    await dialog.waitFor({ state: 'detached' });
    return title;
  }

  // Requests through the page so the app's account wrapper adds the CSRF header.
  const call = (page, method, path, body, headers = {}) => page.evaluate(async ({ method, path, body, headers }) => {
    const response = await fetch(path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, etag: response.headers.get('etag'), body: await response.json().catch(() => null) };
  }, { method, path, body, headers });
  const device = async (page, id) => (await call(page, 'GET', '/api/devices/')).body.find(d => d.id === id);
  async function saveNames(page, id, labels) {
    const now = await device(page, id);
    const saved = await call(page, 'PATCH', `/api/devices/${id}/labels`, labels, { 'If-Match': now.labels_revision });
    assert.equal(saved.status, 200, `the names of ${id} are saved`);
  }
  const namesSaved = (page, id) => page.waitForResponse(r => new URL(r.url()).pathname === `/api/devices/${id}/labels` && r.request().method() === 'PATCH');
  // Typing a new server name over a server asks "Rename X to Y?" (rename-everywhere.cjs covers it): answer each one with
  // "Only this outlet/port" until the names are sent, so this check keeps testing the save of one device.
  async function onlyThisPort(page, response) {
    let done = false;
    response.then(() => { done = true; }, () => { done = true; });
    while (!done) {
      const only = page.locator('[data-dialog="rename-everywhere"] [data-choice="only"]');
      if (await only.count()) await only.click().catch(() => {});
      else await page.waitForTimeout(100);
    }
    return response;
  }

  const DEVICES = { pdu1: ['pdu', 'PDU 01'], pdu2: ['pdu', 'PDU 02'], pdu3: ['pdu', 'PDU 03'], pdu7: ['pdu', 'PDU 07'], kvm1: ['kvm', 'KVM 01'] };
  const windowOf = (page, id) => page.locator(`[data-window="${DEVICES[id][0]}"]`).filter({ has: page.getByRole('heading', { name: DEVICES[id][1], exact: true }) });
  const row = (w, n) => w.locator(`li[data-n="${n}"]`);
  // The window by its address, over a page that shows none of its names.
  async function openDetail(page, id, tab = 'scan') {
    await page.goto(`${origin}/?tab=${tab}&open=dev:${id}`);
    const w = windowOf(page, id);
    await row(w, 1).waitFor();
    await w.locator('.lab-window-state').filter({ hasNotText: 'No reading yet' }).waitFor();
    return w;
  }
  const item = (page, name) => page.getByRole('menuitem', { name });
  const more = (w, id) => w.getByRole('button', { name: `More for ${DEVICES[id][1]}`, exact: true });
  // What a menu item says when it cannot be used now ('' when it can).
  async function whyNot(page, name) {
    const entry = item(page, name);
    const text = (await entry.innerText()).split('\n').map(t => t.trim()).filter(Boolean);
    return (await entry.getAttribute('aria-disabled')) === 'true' ? text.slice(1).join(' ') || 'no reason given' : '';
  }
  const closeMenu = async page => { await page.keyboard.press('Escape'); await page.locator('.k-pop').waitFor({ state: 'detached' }); };
  const switchOf = (w, n) => row(w, n).locator('.dv-state');

  // Another session saves names of the device while this one edits: the 409 keeps the editor and what was typed.
  async function namesConflict({ page, other, id, noun, typed, theirsPort, theirs }) {
    const [, name] = DEVICES[id], w = await openDetail(page, id), start = (await device(other, id)).labels;
    await w.getByRole('button', { name: 'Edit names' }).click();
    const field = port => w.getByLabel(`Name of ${noun} ${port} on ${name}`, { exact: true });
    for (const [port, text] of Object.entries(typed)) await field(port).fill(text);
    // The page hears of a change within two seconds; held back here, so Save is the first to meet it.
    instead.set('/api/changes', route => route.abort());
    await saveNames(other, id, { ...start, [theirsPort]: theirs });
    const conflict = namesSaved(page, id), save = w.getByRole('group', { name: 'Names', exact: true }).getByRole('button', { name: 'Save', exact: true });
    await save.press('Enter');
    assert.equal((await onlyThisPort(page, conflict)).status(), 409);
    await page.waitForFunction(({ label, value }) => document.querySelector(`input[aria-label="${label}"]`)?.value === value,
      { label: `Name of ${noun} ${theirsPort} on ${name}`, value: theirs }, { timeout: 5000 });
    for (const [port, text] of Object.entries(typed)) assert.equal(await field(port).inputValue(), text, `${noun} ${port} keeps the typed text`);
    const note = (await w.locator('[data-names-note]').innerText()).trim();
    assert.match(note, new RegExp(`Somebody else saved names here.*What you typed for ${noun}s ${Object.keys(typed).join(', ')} is kept`), 'a note explains the change');
    assert.doesNotMatch(note, /reload/i, 'the note never asks for a reload');
    assert.equal(await w.getByRole('alert').filter({ hasText: 'Not saved' }).count(), 0);
    assert.equal(await focused(save), true, 'the keyboard is still on Save');
    const saved = namesSaved(page, id);
    await save.press('Enter');
    assert.equal((await onlyThisPort(page, saved)).status(), 200, 'the second Save is accepted');
    await w.getByRole('group', { name: 'Names', exact: true }).waitFor({ state: 'detached' });
    assert.equal(await focused(w.getByRole('button', { name: 'Edit names' })), true, 'then it is back on Edit names');
    const after = await device(other, id);
    for (const [port, text] of Object.entries(typed)) assert.equal(after.labels[port], text);
    assert.equal(after.labels[theirsPort], theirs, "the other session's change is kept");
    instead.delete('/api/changes');
    // The names as they were, all four: one that is only left out is saved as cleared ("Port 2").
    await saveNames(other, id, { 1: 'OPT11', 2: 'OPT12', 3: 'OPT13', 4: 'OPT14' });
  }

  try {
    const admin = await login('admin');
    const operator = await login('operator');
    const { page } = admin;

    // ── DK-1 the ways to the windows ──
    await page.goto(origin + '/?tab=inventory&type=pdu');
    await page.locator('[data-page="equipment"]').getByRole('button', { name: 'PDU 01', exact: true }).or(page.locator('[data-page="equipment"]').getByRole('link', { name: 'PDU 01', exact: true })).first().click();
    await windowOf(page, 'pdu1').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('open'), 'dev:pdu1', 'the window is in the address');
    await windowOf(page, 'pdu1').getByRole('button', { name: 'Close', exact: true }).click();
    await windowOf(page, 'pdu1').waitFor({ state: 'detached' });
    await page.goto(origin + '/?tab=consoles');
    await page.getByRole('button', { name: 'KVM 01', exact: true }).click();
    await windowOf(page, 'kvm1').waitFor();
    for (const [id, name] of [['pdu1', 'Open PDU'], ['kvm1', 'Open KVM']]) {
      await page.goto(`${origin}/?tab=lab&open=dev:${id}`);
      await page.locator(`.dock[data-dock="${DEVICES[id][0]}"]`).getByRole('button', { name, exact: true }).click();
      await row(windowOf(page, id), 1).waitFor();
    }
    checks.push('DK-1 the windows open from Equipment, the Consoles page and the Lab page\'s details');

    // ── DK-2 names ──
    await namesConflict({ page, other: operator.page, id: 'pdu1', noun: 'outlet', typed: { 1: 'MY-NEW-SERVER-1', 2: 'MY-OTHER-SERVER-1' }, theirsPort: '4', theirs: 'ADMIN-CHANGED-4' });
    await namesConflict({ page, other: operator.page, id: 'kvm1', noun: 'port', typed: { 2: 'MY-KVM-PORT-2', 3: 'MY-KVM-PORT-3' }, theirsPort: '4', theirs: 'ADMIN-KVM-4' });
    checks.push('DK-2 PDU and KVM: after a 409 the editor stays open, keeps the typed names and the focus and shows the other session\'s; the second Save is 200');
    {
      const w = await openDetail(page, 'pdu1'), start = (await device(operator.page, 'pdu1')).labels;
      await row(w, 2).hover();
      await row(w, 2).getByRole('button', { name: 'Rename outlet 2 on PDU 01', exact: true }).click();
      const field = w.getByLabel('Name of outlet 2 on PDU 01', { exact: true });
      await field.fill('TYPING-NOW');
      await saveNames(operator.page, 'pdu1', { ...start, 4: 'LIVE-CHANGE-4' });
      await row(w, 4).getByText('LIVE-CHANGE-4', { exact: true }).waitFor({ timeout: 5000 });
      await w.locator('[data-names-note]').getByText(/What you typed for outlet 2 is kept/).waitFor();
      assert.equal(await field.inputValue(), 'TYPING-NOW');
      assert.equal(await field.evaluate(el => el === document.activeElement), true, 'the field keeps the focus');
      const saved = namesSaved(page, 'pdu1');
      await w.getByRole('button', { name: 'Save', exact: true }).click();
      assert.equal((await onlyThisPort(page, saved)).status(), 200, 'the names that came in meanwhile are the ones the save builds on');
      await field.waitFor({ state: 'detached' });
      const after = (await device(operator.page, 'pdu1')).labels;
      assert.deepEqual([after[2], after[4]], ['TYPING-NOW', 'LIVE-CHANGE-4']);
      await saveNames(operator.page, 'pdu1', start);
      checks.push('DK-2 a name saved elsewhere appears while another one is typed: the typed text and the focus stay, and Save is taken at once');
    }

    // ── DK-3 switching: nothing to turn on means no question; one outlet off means exactly one POST ──
    {
      const w = await openDetail(page, 'pdu1'), posts = [];
      page.on('request', request => { const path = new URL(request.url()).pathname; if (request.method() === 'POST' && /\/outlets\/\d+\/power$/.test(path)) posts.push(`${path} ${request.postData()}`); });
      await more(w, 'pdu1').click();
      assert.equal(await whyNot(page, /^Turn on all outlets/), 'Every outlet is on already');
      await item(page, /^Turn on all outlets/).click({ force: true });
      await page.waitForTimeout(300);
      assert.equal(await question(page).count(), 0, 'no question when every outlet is on');
      await closeMenu(page);
      const powerOff = async () => { await switchOf(w, 3).click(); await item(page, 'Power off').click(); await question(page).waitFor(); };
      await powerOff();
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'cancel', 'Cancel has the focus');
      assert.match(await question(page).locator('[data-list="targets"]').innerText(), /OPT13 \(PDU 01 outlet 3\), on now/, 'the question names the outlet and its state');
      await page.keyboard.press('Escape');
      await question(page).waitFor({ state: 'detached' });
      assert.equal(await w.count(), 1, 'Escape closes the question, not the window');
      assert.deepEqual(posts, [], 'Cancel sends nothing');
      await powerOff();
      const off = page.waitForResponse(r => new URL(r.url()).pathname === '/api/pdus/pdu1/outlets/3/power');
      assert.equal(await answerConfirm(page), 'Power off OPT13 (PDU 01 outlet 3)?', 'the window names the outlet before it switches');
      assert.equal((await off).status(), 200);
      await switchOf(w, 3).filter({ hasText: 'Off' }).waitFor();
      await page.locator('.lab-toasts').getByText('PDU 01 outlet 3 (OPT13) is off.').waitFor();
      posts.length = 0;
      await more(w, 'pdu1').click();
      assert.equal(await whyNot(page, /^Turn on all outlets/), '');
      await item(page, /^Turn on all outlets/).click();
      const on = page.waitForResponse(r => new URL(r.url()).pathname === '/api/pdus/pdu1/outlets/3/power');
      assert.equal(await answerConfirm(page, { phrase: 'PDU 01' }), 'Turn on outlet 3 of PDU 01?');
      assert.equal((await on).status(), 200);
      await switchOf(w, 3).filter({ hasText: 'On' }).waitFor();
      await page.waitForTimeout(300);
      assert.deepEqual(posts, ['/api/pdus/pdu1/outlets/3/power {"action":"on"}'], 'Turn on all sends exactly the outlets that are off');
      await w.locator('[data-notice-for="turn-on-all"][role="status"]').filter({ hasText: 'Turned on 1 outlet of PDU 01: 3.' }).waitFor();
      checks.push('DK-3 a switch asks and names its outlet, Cancel has the focus and sends nothing; Turn on all says "Every outlet is on already", and with one outlet off it sends exactly one POST once the PDU\'s name is typed');
    }

    // ── DK-4 what cannot be switched says why ──
    {
      const LOCKED = 'PDU 02 is in maintenance; restore its power first';
      const shutdown = await call(page, 'POST', '/api/pdus/pdu2/maintenance/shutdown', { password: PASSWORD, reason: 'DK-4 detail check' });
      assert.equal(shutdown.status, 200);
      try {
        const w = await openDetail(page, 'pdu2');
        await w.locator('[data-maintenance]').getByText(/^In maintenance since .* by /).waitFor();
        await w.locator('[data-maintenance]').getByText('DK-4 detail check', { exact: true }).waitFor();
        await switchOf(w, 1).filter({ hasText: 'Off' }).waitFor();
        for (const n of [1, 4]) {
          await switchOf(w, n).click();
          assert.deepEqual([await whyNot(page, /^Power on/), await whyNot(page, /^Power cycle/)], [LOCKED, LOCKED], `outlet ${n}`);
          await closeMenu(page);
        }
        await more(w, 'pdu2').click();
        assert.equal(await whyNot(page, /^Turn on all outlets/), LOCKED);
        await closeMenu(page);
        assert.equal(await w.getByRole('button', { name: 'Restore power', exact: true }).isEnabled(), true, 'the way out is in the window');
      } finally {
        assert.equal((await call(page, 'POST', '/api/pdus/pdu2/maintenance/restore', { password: PASSWORD })).status, 200);
      }
      {
        const w = await openDetail(page, 'pdu3'), dialog = page.locator('[data-dialog="device-edit"]');
        // More, Edit details, State: disabling asks once more, enabling does not.
        const setState = async state => {
          await more(w, 'pdu3').click();
          await item(page, 'Edit details').click();
          await dialog.getByRole('group', { name: 'State', exact: true }).getByRole('button', { name: state, exact: true }).click();
          await dialog.getByRole('button', { name: 'Save', exact: true }).click();
          if (state === 'Disabled') assert.equal(await answerConfirm(page), 'Save these changes to PDU 03?');
          await dialog.waitFor({ state: 'detached' });
          assert.equal((await device(page, 'pdu3')).enabled, state === 'Enabled');
        };
        await setState('Disabled');
        await w.locator('.lab-window-state').getByText('Disabled', { exact: true }).waitFor();
        await switchOf(w, 1).click();
        assert.equal(await whyNot(page, /^Power off/), 'PDU 03 is disabled in Lab Manager');
        await closeMenu(page);
        await more(w, 'pdu3').click();
        assert.equal(await whyNot(page, /^Turn on all outlets/), 'PDU 03 is disabled in Lab Manager');
        await closeMenu(page);
        await setState('Enabled');
        await w.locator('.lab-window-state').getByText('Online', { exact: true }).waitFor();
        await switchOf(w, 1).click();
        assert.equal(await whyNot(page, /^Power off/), '');
        await closeMenu(page);
      }
      // PDU 07 never answers in this fixture.
      const desk = page.viewportSize(), UNREACHED = 'PDU 07 is not reachable, so its outlets cannot be switched';
      for (const size of [{ width: 390, height: 844 }, desk]) {
        await page.setViewportSize(size);
        const w = await openDetail(page, 'pdu7');
        await w.getByRole('alert').getByText(/^PDU 07 does not answer: .*its outlets cannot be switched now\.$/).waitFor();
        await switchOf(w, 1).filter({ hasText: 'No reading' }).waitFor();
        assert.equal(await switchOf(w, 1).evaluate(b => b.scrollWidth > b.clientWidth), false, `"No reading" and the arrow of its menu are whole at ${size.width} px`);
        await switchOf(w, 1).click();
        assert.deepEqual([await whyNot(page, /^Power on/), await whyNot(page, /^Power off/)], [UNREACHED, UNREACHED]);
        await closeMenu(page);
      }
      for (const [state, outlet, why] of [[{ protection: 'ok', protected: { pdu1: [4] } }, 4, 'Protected: it is never switched off from Lab Manager'],
        [{ protection: 'invalid', protected: {} }, 1, 'The list of protected outlets cannot be read, so nothing is switched off']]) {
        instead.set('/api/pdus/maintenance', async route => { const response = await route.fetch(); await route.fulfill({ response, json: { ...await response.json(), ...state } }); });
        const w = await openDetail(page, 'pdu1');
        await page.waitForTimeout(300);
        await switchOf(w, outlet).click();
        assert.deepEqual([await whyNot(page, /^Power off/), await whyNot(page, /^Power cycle/)], [why, why]);
        await closeMenu(page);
        instead.delete('/api/pdus/maintenance');
      }
      checks.push('DK-4 maintenance (Restore power is in the window), a disabled PDU, one that does not answer (on a phone too), a protected outlet and an unreadable list of them: what cannot be switched says why');
    }

    // ── DK-5 a port marked in use ──
    assert.equal((await call(page, 'POST', '/api/kvms/kvm1/ports/2/mark-in-use')).status, 200);
    try {
      const w = await openDetail(page, 'kvm1');
      await row(w, 2).getByText('In use', { exact: true }).waitFor({ timeout: 5000 });
      await row(w, 2).getByText('OPT12', { exact: true }).waitFor();
      assert.equal(await row(w, 2).getByRole('button', { name: 'Open the console of OPT12, in use now', exact: true }).count(), 1);
      assert.match(await w.locator('[data-in-use="1"]').innerText(), /In use now: OPT12 on port 2\. Somebody may be working on it\./);
      assert.equal(await w.getByText('In use', { exact: true }).count(), 1, 'only that port');
      assert.equal(await row(w, 3).getByRole('button', { name: 'Open the console of OPT13', exact: true }).count(), 1);
      await w.locator('[data-action="mark-free"]').press('Enter');
      assert.equal(await answerConfirm(page), 'Mark all ports of KVM 01 free?');
      await w.locator('[data-in-use]').waitFor({ state: 'detached' });
      assert.equal(await row(w, 2).getByText('In use', { exact: true }).count(), 0);
      assert.equal(await focused(row(w, 2).getByRole('button', { name: 'Open the console of OPT12', exact: true })), true, 'the keyboard goes on at the port');
      checks.push('DK-5 a port in use says so in its row, in the name of its button and above the ports, and keeps its name; Mark free asks and frees it');
    } finally {
      assert.equal((await call(page, 'POST', '/api/kvms/kvm1/ports/2/mark-free')).status, 200);
    }

    // ── DK-6 an LX II unit shows no native-viewer banner or note; its ports open the console like any other ──
    const consoleOf = (p, name) => p.getByRole('dialog', { name: `Console of ${name}`, exact: true });
    const portMarked = (p, n, action) => p.waitForResponse(r => new URL(r.url()).pathname === `/api/kvms/kvm1/ports/${n}/${action}` && r.status() === 200);
    const kvm = await device(page, 'kvm1');
    const asLx = { name: kvm.name, kind: kvm.kind, model: 'Raritan Dominion LX II', ip: kvm.ip, rack: kvm.rack, port_count: kvm.port_count, notes: kvm.notes || '' };
    assert.equal((await call(page, 'PUT', '/api/devices/kvm1', asLx)).status, 200);
    try {
      const w = await openDetail(page, 'kvm1', 'consoles');
      await w.locator('[data-facts]').getByText('Raritan Dominion LX II', { exact: true }).waitFor();
      assert.equal(await page.getByText(/native viewer|viewer opens in a new tab|LX II unit/i).count(), 0);
      const used = portMarked(page, 2, 'mark-in-use');
      await row(w, 2).getByRole('button', { name: 'Open the console of OPT12', exact: true }).click();
      await consoleOf(page, 'OPT12').waitFor();
      assert.equal(await page.locator('iframe[title="KVM console viewer"]').getAttribute('src'), '/api/kvms/kvm1/autologin?port=2');
      await used;
      const freed = portMarked(page, 2, 'mark-free');
      await consoleOf(page, 'OPT12').getByRole('button', { name: 'Close', exact: true }).click(); await freed;
      checks.push('DK-6 an LX II: no banner or note; port 2 opens autologin?port=2');
    } finally {
      assert.equal((await call(page, 'PUT', '/api/devices/kvm1', { ...asLx, model: kvm.model })).status, 200);
    }

    // ── DK-7 roles: what a role may not do is said, and nothing is offered that would be refused ──
    const viewer = await login('viewer');
    for (const [id, says] of [['pdu1', 'Read only. Changes need the Operator role.'], ['kvm1', 'Read only. Opening a console and changing a name need the Operator role.']]) {
      const w = await openDetail(viewer.page, id);
      await w.getByText(says, { exact: true }).waitFor();
      await row(w, 1).getByText('OPT11', { exact: true }).waitFor();
      assert.deepEqual(await w.locator('button').evaluateAll(all => all.filter(b => /^(Edit names|Maintenance|Restore power|Mark free|Open|Compare)$/.test(b.textContent.trim()) || /^(Rename|Name) (outlet|port)/.test(b.getAttribute('aria-label') || '')).map(b => b.textContent)), [], `${id}: no control that would be refused`);
      await more(w, id).click();
      assert.deepEqual((await viewer.page.getByRole('menuitem').allInnerTexts()).map(t => t.trim()), ['Show on the map', 'Copy link'], `${id}: More`);
      await closeMenu(viewer.page);
    }
    assert.equal(await windowOf(viewer.page, 'kvm1').locator('.dv-state').count(), 0);
    await viewer.context.close();
    for (const id of ['pdu1', 'kvm1']) {
      const w = await openDetail(operator.page, id);
      await more(w, id).click();
      for (const name of [/^Delete/, /^Edit details/]) assert.equal(await whyNot(operator.page, name), 'Needs the Admin role', `${id}: ${name}`);
      await closeMenu(operator.page);
      assert.equal(await w.getByRole('button', { name: 'Edit names' }).isEnabled(), true);
      if (id === 'pdu1') { await switchOf(w, 1).click(); assert.equal(await whyNot(operator.page, /^Power off/), ''); await closeMenu(operator.page); }
      assert.equal(await w.locator('.lab-window-readonly').count(), 0);
    }
    checks.push('DK-7 a Viewer reads that changes need the Operator role and is offered none; an Operator sees that Delete and Edit details need the Admin role');

    // ── DK-8 the console over the window ──
    {
      const p = operator.page, w = await openDetail(p, 'kvm1');
      const open3 = row(w, 3).getByRole('button', { name: 'Open the console of OPT13', exact: true }), used3 = portMarked(p, 3, 'mark-in-use');
      await open3.click();
      const dialog = consoleOf(p, 'OPT13');
      await dialog.waitFor();
      await p.frameLocator('iframe[title="KVM console viewer"]').getByRole('heading', { name: 'Console preview' }).waitFor();
      await used3;
      const place = () => p.evaluate(() => { const at = document.activeElement; return at.closest('[data-console-pane]') ? 'console' : at.closest('.sh-bar') ? 'bar' : at === document.body ? 'browser' : 'behind'; });
      assert.equal(await place(), 'console', 'the focus starts in the console');
      for (const key of ['Tab', 'Shift+Tab']) {
        const seen = { console: 0, bar: 0, browser: 0 };
        for (let i = 0; i < 30; i++) {
          await p.keyboard.press(key);
          const at = await place();
          assert.ok(at in seen, `${key} #${i + 1} reached the window behind the console`);
          seen[at]++;
        }
        assert.ok(seen.console >= 10 && seen.bar >= 5, `${key} goes round the console and the bar: ${JSON.stringify(seen)}`);
      }
      await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
      const freed3 = portMarked(p, 3, 'mark-free');
      await p.keyboard.press('Escape');
      await freed3;
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await w.count(), 1, 'Escape closes the console, not the window under it');
      await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Open the console of OPT13');
      checks.push('DK-8 over a window 30 Tab and 30 Shift+Tab stay in the console and the bar; Escape closes only the console, frees the port and gives the focus back to it');
    }

    // ── DK-9 a typed name ──
    {
      const w = await openDetail(page, 'pdu1'), writes = [];
      page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) writes.push(new URL(r.url()).pathname); });
      const field = w.getByLabel('Name of outlet 1 on PDU 01', { exact: true });
      const type = async () => { await row(w, 1).hover(); await row(w, 1).getByRole('button', { name: 'Rename outlet 1 on PDU 01', exact: true }).click(); await field.fill('DRAFT-PDU01'); };
      await type();
      await w.getByRole('button', { name: 'Close', exact: true }).click();
      assert.match(await question(page).innerText(), /Close without saving\?[^]*the name of outlet 1 of PDU 01/);
      await question(page).getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(await field.inputValue(), 'DRAFT-PDU01', 'the window and the typed name stay');
      // PDU 02 reached through the history opens clean: its window by the address, and the Lab page's details by an entry
      // that an older Lab Manager wrote.
      const clean = async where => {
        assert.equal(await page.locator('[data-window] input, .dock input').count(), 0, `${where}: PDU 02 opens without the name editor of PDU 01`);
        assert.equal(await page.getByText('DRAFT-PDU01').count(), 0, where);
      };
      await page.evaluate(() => { for (const id of ['pdu2', 'pdu1']) history.pushState(null, '', `/?tab=scan&open=dev:${id}`); history.back(); });
      await row(windowOf(page, 'pdu2'), 1).getByText('OPT21', { exact: true }).waitFor();
      await clean('the window');
      await openDetail(page, 'pdu1');
      await type();
      await page.evaluate(() => { for (const id of ['pdu2', 'pdu1']) history.pushState({ view: { kind: 'pdu', id }, tab: 'dashboard' }, ''); history.back(); });
      await page.locator('.dock[data-dock="pdu"]').getByText('OPT21', { exact: true }).first().waitFor();
      await clean('the details on the Lab page');
      assert.deepEqual(writes, [], 'nothing was saved');
      checks.push('DK-9 a typed name: closing the window asks first and Cancel keeps it; PDU 02 reached through the history never shows it');
    }

    // ── DK-10 Delete: only the preview of the one Delete dialog is sent ──
    {
      const sent = [];
      page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) sent.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() }); });
      for (const id of ['pdu1', 'kvm1']) {
        const w = await openDetail(page, id), dialog = page.locator('[data-dialog="delete"]');
        await more(w, id).click();
        assert.equal(await item(page, 'Delete').count(), 1, 'one Delete');
        await item(page, 'Delete').click();
        await dialog.getByRole('heading', { name: new RegExp(DEVICES[id][1]) }).waitFor();
        await page.waitForFunction(() => document.querySelector('[data-dialog="delete"]')?.getAttribute('aria-busy') === 'false');
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
        assert.equal(await w.count(), 1, `${id}: the window stays open after Cancel`);
      }
      assert.ok(sent.length >= 2 && sent.every(s => s.path === '/api/lab/delete' && s.body?.dry_run === true && s.body.targets?.[0]?.kind === 'device'), 'only delete previews: ' + JSON.stringify(sent));
      assert.ok(await device(page, 'pdu1') && await device(page, 'kvm1'), 'both are still there');
      checks.push('DK-10 PDU and KVM: More, Delete opens the one Delete dialog (preview only; Cancel deletes nothing and keeps the window)');
    }

    // ── DK-11 a server that was removed from the lab ──
    {
      const gone = await call(page, 'POST', '/api/removed-servers', { name: 'OPT24', reason: 'DK-11 detail check' }, { 'If-Match': (await call(page, 'GET', '/api/removed-servers')).etag });
      assert.equal(gone.status, 200, JSON.stringify(gone.body));
      const start = (await device(page, 'pdu2')).labels;
      try {
        const w = await openDetail(page, 'pdu2');
        await row(w, 4).getByText('No name', { exact: true }).waitFor();
        await row(w, 3).getByText('OPT23', { exact: true }).waitFor();
        assert.equal(await page.locator('body').getByText('OPT24').count(), 0, 'its name shows nowhere in the window');
        await row(w, 3).hover();
        await row(w, 3).getByRole('button', { name: 'Rename outlet 3 on PDU 02', exact: true }).click();
        await w.getByLabel('Name of outlet 3 on PDU 02', { exact: true }).fill('DK11-SERVER-1');
        const saved = namesSaved(page, 'pdu2');
        await w.getByRole('button', { name: 'Save', exact: true }).click();
        assert.equal((await onlyThisPort(page, saved)).status(), 200);
        const after = (await device(page, 'pdu2')).labels;
        assert.deepEqual([after[3], after[4]], ['DK11-SERVER-1', 'OPT24'], 'the name on the outlet is still saved');
      } finally {
        await saveNames(page, 'pdu2', start);
        const back = await call(page, 'POST', '/api/removed-servers/restore', { key: 'opt24' }, { 'If-Match': (await call(page, 'GET', '/api/removed-servers')).etag });
        assert.equal(back.status, 200, JSON.stringify(back.body));
      }
      const w = await openDetail(page, 'pdu2');
      await row(w, 4).getByText('OPT24', { exact: true }).waitFor();
      checks.push('DK-11 the name of a removed server reads as an outlet without a name; saving another name keeps it, and it is back once the server is restored');
    }
    await operator.context.close();
    await admin.context.close();

    assert.deepEqual(errors, [], 'No browser JavaScript errors');
    assert.deepEqual(unexpectedWrites, [], 'Only fixture writes listed in ALLOWED_WRITES');
    console.log(JSON.stringify({ passed: checks, errors }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
