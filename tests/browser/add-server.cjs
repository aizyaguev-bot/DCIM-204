// Add server, for an Operator and up. On the Lab page every floor without a server has the button "Add server", and the
// one in the line over the map opens the first free floor of a rack with a PDU; both show the fields of a new server in
// the details band (map/DockPlace.jsx). A phone, every other page and a link (?add=server&rack=Rack-05) ask the same in
// a dialog (server/AddServerDialog.jsx). Both save through server/addServerSave.js.
//  AS-1 The button stands on every free floor, never on a floor with a server or on a shelf. The one in the line opens
//       Rack-05, floor 2 with the cursor in Name; only an outlet that names no server is offered (PDU 05 outlet 2,
//       chosen by its number); no console port is free there. Without a name nothing is sent.
//  AS-2 "Spare", a server that exists and one that was removed are refused with the reason; the button and Enter send
//       nothing. "Show it" selects the first, "Open it" opens the record of the second.
//  AS-3 Another session names the outlet meanwhile: nothing is added, the floor's pin is taken back, the other session's
//       name and the typed one stay. Then it is added: the floor first, then the outlet's name (the PDU's saved labels,
//       If-Match). The new server is selected; another account's Power page and map show it within 5 s.
//  AS-4 The same name again is refused; its floor has no button any more; floor 4 says why no server fits there now.
//  AS-5 A 390 px phone: the dialog fits, lists only free places and says why the other racks have none; the outlet is
//       asked for, never guessed; a console port and an owner go along; the new server is selected.
//  AS-6 A Viewer can add a server nowhere: not on the Lab page, in a rack, in the menu, in Equipment or by a link, and
//       the API answers 403.
// Fixture: tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1 (Rack-05: PDU 05 outlet 2
// "Spare", floors 2 and 4 free). Everything it changes is put back and checked. Only fixture data; no hardware.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9800';
const PASSWORD = 'test-password-123';
const LIVE_MS = Number(process.env.LIVE_MS || 5000);
const NAME = 'OPT52', KEY = 'opt52', OWNER = 'Adam Cohen';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], passed = [];
  let putBack = null;
  async function session(username, viewport = { width: 1440, height: 1000 }) {
    const c = await browser.newContext({ viewport });
    c.setDefaultTimeout(20000);
    await c.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await c.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
    const login = await c.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(login.status(), 200, `${username} signs in`);
    const headers = { 'X-DCIM-CSRF': (await login.json()).csrf_token }, page = await c.newPage(), writes = [];
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push(`${username} native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method()) && r.url().startsWith(origin + '/api/')) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
    return { c, headers, page, writes };
  }
  const words = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const param = (page, name) => new URL(page.url()).searchParams.get(name);
  // The Lab page, once the lab and the units were read.
  const settled = page => page.waitForFunction(() => document.querySelector('.lab[data-view] [data-floor]') && !document.querySelector('[title="The units are not read yet"]'), null, { timeout: 30000 });
  const lab = async page => { await page.goto(origin + '/?tab=lab'); await settled(page); };
  const window_ = page => page.locator('[data-window="server"]');
  try {
    const admin = await session('admin'), operator = await session('operator'), viewer = await session('viewer');
    const get = async address => { const r = await admin.c.request.get(origin + address); assert.equal(r.status(), 200, address); return { data: await r.json(), etag: r.headers().etag }; };
    assert.equal((await get('/api/version')).data.version, 'LOCAL PREVIEW - TEST DATA', 'fixture marker');
    const device = async id => (await get('/api/devices/')).data.find(d => d.id === id);
    const slots = async () => (await get('/api/rack-slots')).data, owners = async () => (await get('/api/opt-owners')).data;
    async function putLabels(id, labels) {
      const r = await admin.c.request.patch(`${origin}/api/devices/${id}/labels`, { data: labels, headers: admin.headers });
      assert.equal(r.status(), 200, await r.text());
    }
    // The names on a device; "Port 4" on port 4 is none (a name that is taken off is saved like that).
    const names = async id => Object.fromEntries(Object.entries((await device(id)).labels).filter(([n, text]) => !new RegExp(`^(Outlet|Port) ${n}$`).test(text)));
    const now = async () => ({ pdu5: await names('pdu5'), kvm3: await names('kvm3'), slots: await slots(), owners: await owners() }), start = await now();
    putBack = async () => {
      for (const id of ['pdu5', 'kvm3']) if (JSON.stringify(await names(id)) !== JSON.stringify(start[id])) await putLabels(id, start[id]);
      const { data, etag } = await get('/api/rack-slots');
      if (JSON.stringify(data) !== JSON.stringify(start.slots)) {
        const r = await admin.c.request.put(origin + '/api/rack-slots', { data: start.slots, headers: { ...admin.headers, 'If-Match': etag } });
        assert.equal(r.status(), 200, await r.text());
      }
      if ((await owners())[KEY]) {
        const r = await admin.c.request.put(`${origin}/api/opt-owners/${KEY}`, { data: { engineer_id: null }, headers: admin.headers });
        assert.equal(r.status(), 200, await r.text());
      }
      assert.deepEqual(await now(), start, 'everything is as it was');
    };
    assert.equal(start.pdu5['2'], 'Spare', 'start the fixture with DCIM_FIXTURE_ONE_PLACE=1 (PDU 05 outlet 2 "Spare")');
    const locations = (await get('/api/devices/locations')).data;
    assert.equal(locations.servers.some(s => s.key === KEY), false, `no server ${NAME} yet`);

    // Two other accounts watch: the Admin's Power page, the Viewer's map.
    const outlet = admin.page.locator('[data-pdus] [data-o="pdu5:2"] strong'), floorOf = (page, key) => page.locator(`[data-floor="${key}"]`);
    await admin.page.goto(origin + '/?tab=power'); await outlet.filter({ hasText: /^No name$/ }).waitFor({ timeout: 30000 });   // "Spare" names nothing
    await lab(viewer.page);

    // ── AS-1 where the button stands, and what the band offers ──
    const p = operator.page, writes = operator.writes;
    await lab(p);
    const buttons = p.getByRole('button', { name: /^Add server on / }), free = p.locator('section.dock[data-dock="free"]');
    const taken = new Set(locations.servers.filter(s => s.drawn).map(s => `${s.drawn.rack}.${s.drawn.u}`));
    const racks = await p.locator('.map-rack').evaluateAll(els => els.filter(e => e.querySelector('.map-floor')).map(e => e.getAttribute('aria-label')));
    assert.ok(racks.length === 9 && taken.size > 15, `the map has its nine racks (${racks}) and their servers (${taken.size})`);
    assert.deepEqual(await buttons.evaluateAll(els => els.map(e => [e.getAttribute('aria-label'), e.innerText.trim()])),
      racks.flatMap(rack => [1, 2, 3, 4].filter(n => !taken.has(`${rack}.${n}`)).map(n => [`Add server on ${rack}, floor ${n}`, 'Add server'])), 'every floor without a server has the button, and nothing else has it');
    const inLine = p.locator('.lab-tools').getByRole('button', { name: 'Add server', exact: true });
    await inLine.click();
    await free.getByRole('heading', { name: 'Rack-05, floor 2', exact: true }).waitFor();
    assert.equal(param(p, 'open'), 'floor:Rack-05.2');
    const name = free.getByLabel('Name', { exact: true }), add = free.getByRole('button', { name: 'Add server', exact: true }), refusal = free.locator('.d-free', { has: p.getByLabel('Name', { exact: true }) }).getByRole('alert');
    await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Name');
    const outlets = free.getByRole('group', { name: 'Outlets of PDU 05', exact: true }).getByRole('button');
    assert.deepEqual(await outlets.evaluateAll(els => els.map(e => [e.innerText.trim(), e.getAttribute('aria-pressed'), e.title.split(',')[0]])), [['2', 'true', 'Spare']], 'only the outlet that names no server');
    await free.getByRole('heading', { name: 'No free console port', exact: true }).waitFor();
    assert.equal(await refusal.count(), 0, 'nothing is refused before something was typed');
    await add.click();
    assert.equal(await words(refusal), "Type the server's name.");
    assert.equal(await p.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Name', 'the cursor is back in the field to fill in');
    assert.deepEqual(writes, []);
    passed.push(`AS-1 "Add server" stands on all ${await buttons.count()} floors without a server and nowhere else; the one in the line opens Rack-05, floor 2 with the cursor in Name, with PDU 05 outlet 2 (Spare) as the only outlet, chosen, and no free console port; without a name nothing is sent`);

    // ── AS-2 names that cannot be used ──
    for (const [typed, says] of [['Spare', /^“Spare” is not a server name /], ['opt51', /^OPT51 already exists \(Rack-05, floor 1\)\./], ['OPT74', /^OPT74 was removed from the lab\. Restore it, or choose another name\./]]) {
      await name.fill(typed);
      await refusal.filter({ hasText: says }).waitFor();
      assert.equal(await name.getAttribute('aria-invalid'), 'true', typed);
      await add.click(); await name.press('Enter');
    }
    await sleep(500);
    assert.deepEqual(writes, [], 'a refused name sends nothing');
    await refusal.getByRole('button', { name: 'Open it', exact: true }).click();
    await window_(p).getByRole('heading', { name: 'OPT74', exact: true }).waitFor();
    assert.match(await words(window_(p)), /Not in the lab/);
    await p.keyboard.press('Escape'); await window_(p).waitFor({ state: 'detached' });
    assert.equal(await name.inputValue(), 'OPT74', 'the floor and what was typed are still there');
    await name.fill('opt51');
    await refusal.getByRole('button', { name: 'Show it', exact: true }).click();
    const band = p.locator('section.dock[data-dock="server"]');
    await band.getByRole('heading', { name: 'OPT51', exact: true }).waitFor();
    assert.deepEqual([param(p, 'srv'), await p.locator('.map-floor.is-sel').getAttribute('data-key')], ['opt51', 'opt51']);
    passed.push('AS-2 "Spare", "opt51" (exists on Rack-05, floor 1) and "OPT74" (removed) are refused with the reason, and neither the button nor Enter sends anything; "Open it" opens OPT74\'s record and the typed text is still there after it; "Show it" selects OPT51');

    // ── AS-3 a conflict, then the save ──
    await p.getByRole('button', { name: 'Add server on Rack-05, floor 2', exact: true }).click();
    await name.fill(NAME);
    assert.equal(await refusal.count(), 0, `${NAME} is a new name`);
    await p.route('**/api/devices/pdu5/labels', async r => { await putLabels('pdu5', { ...start.pdu5, 2: 'OPT54' }); await r.continue(); }, { times: 1 });
    await add.click();
    await free.getByRole('alert').filter({ hasText: 'Nothing was added: The port names of PDU 05 were changed in another session.' }).waitFor({ timeout: 30000 });
    assert.deepEqual(writes, ['PUT /api/rack-slots', 'PATCH /api/devices/pdu5/labels', 'PUT /api/rack-slots'], 'the floor, the refused name, and the floor taken back');
    assert.deepEqual([await slots(), (await device('pdu5')).labels['2'], await name.inputValue()], [start.slots, 'OPT54', NAME], 'no pin is left, the other name was not written over, and the typed one is kept');
    await p.waitForFunction(() => !document.querySelector('.dock [data-chips="outlet"] button'));   // outlet 2 has a server's name now
    await putLabels('pdu5', start.pdu5);
    await outlets.first().waitFor(); await p.waitForFunction(() => document.querySelector('.dock [data-action="create-server"]')?.disabled === false);
    const before = await device('pdu5');
    writes.length = 0;
    // The lists that are read again while it is saved have the new server already: the band must not say then that its name
    // exists or that its outlet is taken.
    await p.evaluate(() => {
      const look = () => { for (const el of document.querySelectorAll('section.dock[data-dock="free"] :is([role=alert], .k-warn, h3)')) if (el.matches('[role=alert], .k-warn') || /No free/.test(el.innerText)) window.__said.add(el.innerText); };
      window.__said = new Set(); new MutationObserver(look).observe(document.querySelector('section.dock').parentElement, { childList: true, subtree: true, characterData: true });
    });
    const [sent] = await Promise.all([p.waitForRequest(r => r.method() === 'PATCH' && r.url().endsWith('/api/devices/pdu5/labels')), add.click()]);
    const t0 = Date.now(), shown = async locator => { await locator.waitFor({ timeout: LIVE_MS + 5000 }); return Date.now() - t0; };
    const seen = await Promise.all([shown(outlet.filter({ hasText: new RegExp(`^${NAME}$`) })), shown(viewer.page.locator(`[data-floor="Rack-05.2"][data-key="${KEY}"]`))]);
    assert.ok(seen.every(ms => ms <= LIVE_MS), `the Admin's Power page and the Viewer's map show ${NAME} after ${seen.join(' and ')} ms (limit ${LIVE_MS} ms)`);
    assert.deepEqual(JSON.parse(sent.postData()), { ...start.pdu5, 2: NAME }, 'the saved names of the PDU with the new one on outlet 2');
    assert.equal(sent.headers()['if-match'], before.labels_revision, 'sent with the revision of those names');
    await p.locator('.lab-toast', { hasText: `Added ${NAME}: Rack-05, floor 2, PDU 05 outlet 2.` }).waitFor({ timeout: 30000 });
    await band.getByRole('heading', { name: NAME, exact: true }).waitFor();
    assert.deepEqual((await p.evaluate(() => [...window.__said])).filter(x => x !== 'No free console port'), [], 'while it is saved the band says nothing about its own name and outlet');
    assert.match(await words(band), /Rack-05, floor 2 .*PDU 05 Outlet 2, on/);
    assert.deepEqual([param(p, 'srv'), await floorOf(p, 'Rack-05.2').getAttribute('data-key')], [KEY, KEY], 'selected, and drawn on its floor');
    assert.deepEqual(writes, ['PUT /api/rack-slots', 'PATCH /api/devices/pdu5/labels'], 'the floor is pinned first, then the name');
    assert.deepEqual([(await slots())['Rack-05'][KEY], (await device('pdu5')).labels['2']], [2, NAME]);
    passed.push(`AS-3 another session names outlet 2 OPT54 while ${NAME} is saved: "Nothing was added", the pin of floor 2 is taken back, OPT54 is not written over and the typed name stays; then PUT rack-slots and PATCH the saved names of PDU 05 with If-Match, the message, ${NAME} selected on Rack-05, floor 2; the Admin's Power page shows it after ${seen[0]} ms, the Viewer's map after ${seen[1]} ms`);

    // ── AS-4 the lab is full now ──
    assert.equal(await p.getByRole('button', { name: 'Add server on Rack-05, floor 2', exact: true }).count(), 0, 'a floor with a server has no button');
    await p.getByRole('button', { name: 'Add server on Rack-05, floor 4', exact: true }).click();
    await free.getByRole('heading', { name: 'Rack-05, floor 4', exact: true }).waitFor();
    assert.match(await words(free), /Rack-05 has no free outlet that Lab Manager knows of\./);
    assert.deepEqual([await add.isDisabled(), await name.isDisabled(), await outlets.count()], [true, true, 0], 'nothing can be filled in where nothing can be added');
    writes.length = 0;
    await p.goto(origin + '/?tab=power&add=server&rack=Rack-05');
    const dialog = p.locator('[data-dialog="add-server"]');
    await dialog.getByText('There is no free place for a server now.', { exact: true }).waitFor({ timeout: 30000 });
    assert.match(await words(dialog.locator('[data-add-blocked="asked"]')), /^Rack-05 has no free outlet that Lab Manager knows of\.$/);
    const typed = scope => scope.getByRole('textbox', { name: 'Name', exact: true });   // the refusal beside it is no part of its name
    await typed(dialog).fill(KEY);
    assert.match(await words(dialog.getByRole('alert')), new RegExp(`^${NAME} already exists \\(Rack-05, floor 2\\)\\..* Open ${NAME}$`));
    await typed(dialog).press('Enter'); await sleep(500);
    assert.deepEqual(writes, []);
    await p.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    assert.equal(param(p, 'add'), null, 'a closed dialog is not in the address any more');
    await lab(p); await putBack();
    await p.getByRole('button', { name: 'Add server on Rack-05, floor 2', exact: true }).waitFor();
    passed.push(`AS-4 with ${NAME} on it floor 2 has no button; floor 4 says "Rack-05 has no free outlet that Lab Manager knows of." and cannot be filled in; the dialog of ?add=server&rack=Rack-05 says that no place is free and refuses "${KEY}" with "Open ${NAME}"; when the name is taken off again, the button is back on the open page`);

    // ── AS-5 a phone; KVM 03 serves Rack-05 too, so its free ports are offered ──
    await putLabels('kvm3', { ...start.kvm3, 4: 'OPT51' });
    await p.getByRole('button', { name: 'Add server on Rack-05, floor 2', exact: true }).click();
    const bandPorts = free.getByRole('group', { name: 'Ports of KVM 03', exact: true }).getByRole('button');
    await bandPorts.first().waitFor({ timeout: 30000 });
    assert.deepEqual(await bandPorts.evaluateAll(els => els.map(e => [e.innerText.trim(), e.getAttribute('aria-pressed')])), [['2', 'false'], ['3', 'false']], 'the band of the free floor offers them too, and chooses none of another rack');
    const phone = await session('operator', { width: 390, height: 844 }), m = phone.page, ask = m.locator('[data-dialog="add-server"]');
    const fits = async what => { const fit = await ask.evaluate(d => { const r = d.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, page: document.documentElement.scrollWidth, inside: d.scrollWidth - d.clientWidth }; });
      assert.ok(fit.left >= 0 && fit.right <= 390 && fit.top >= 0 && fit.bottom <= 844 && fit.page <= 390 && fit.inside <= 0, `${what}: the dialog fits 390 px (${JSON.stringify(fit)})`); };
    await m.goto(origin + '/?tab=power');
    await m.getByRole('button', { name: 'Menu', exact: true }).click(); await m.getByRole('menuitem', { name: 'Add server', exact: true }).click();
    await ask.waitFor(); await m.keyboard.press('Escape'); await ask.waitFor({ state: 'detached' });
    await lab(m);
    await m.locator('.lab-tools').getByRole('button', { name: 'Add server', exact: true }).click();
    const places = ask.getByRole('group', { name: 'Free place', exact: true }).getByRole('radio');
    await ask.getByLabel('Rack-05, floor 4', { exact: true }).waitFor({ timeout: 30000 });
    await m.waitForFunction(() => !document.querySelector('[data-dialog="add-server"] [data-add-reading]'));
    assert.equal(await words(ask.getByRole('heading')), 'Add a server');
    assert.deepEqual(await places.evaluateAll(els => els.map(e => [e.closest('label').innerText.trim(), e.checked])), [['Rack-05, floor 2', false], ['Rack-05, floor 4', false]], 'only free places with a free outlet, none chosen for the person');
    assert.match(await words(ask.locator('[data-add-blocked=""]')), /^Rack-01, Rack-02, Rack-03 and Rack-04 have no free floor\. Rack-06 has no free outlet that Lab Manager knows of\./);
    await fits('as it opens');
    const phoneName = typed(ask), save = ask.getByRole('button', { name: 'Add server', exact: true });
    await phoneName.fill('opt51');
    assert.match(await words(ask.getByRole('alert')), /^OPT51 already exists \(Rack-05, floor 1\)\..* Open OPT51$/);
    await phoneName.fill(NAME); await save.click();
    await ask.getByRole('alert').filter({ hasText: 'Choose where it stands.' }).waitFor();
    await ask.getByLabel('Rack-05, floor 4', { exact: true }).check();
    const feeds = ask.getByRole('group', { name: 'Free outlets of PDU 05', exact: true }).getByRole('button'), ports = ask.getByRole('group', { name: 'Free ports of KVM 03', exact: true }).getByRole('button');
    assert.deepEqual(await feeds.evaluateAll(els => els.map(e => [e.innerText.trim(), e.getAttribute('aria-pressed')])), [['2', 'false']], 'the outlet of floor 4 is not guessed');
    await save.click();
    await ask.getByRole('alert').filter({ hasText: 'Choose its outlet.' }).waitFor();
    assert.deepEqual(phone.writes, [], 'nothing is sent before the place and the outlet were chosen');
    await feeds.first().click();
    assert.deepEqual(await ports.evaluateAll(els => els.map(e => [e.innerText.trim(), e.getAttribute('aria-pressed')])), [['2', 'false'], ['3', 'false']]);
    await ports.first().click();
    await ask.getByRole('combobox', { name: /^Owner/ }).selectOption({ label: OWNER });
    await fits('filled in');
    await save.click();
    await m.locator('.dock').getByRole('heading', { name: NAME, exact: true }).waitFor({ timeout: 30000 });
    assert.equal(await ask.count(), 0, 'the dialog closed');
    assert.equal(param(m, 'srv'), KEY);
    await m.waitForFunction(owner => ['Rack-05, floor 4', 'PDU 05 Outlet 2', 'KVM 03 port 2', owner].every(x => document.querySelector('.dock').innerText.replace(/\s+/g, ' ').includes(x)), OWNER);
    assert.deepEqual(phone.writes, ['PUT /api/rack-slots', 'PATCH /api/devices/pdu5/labels', 'PATCH /api/devices/kvm3/labels', `PUT /api/opt-owners/${KEY}`], 'the floor, its outlet, then what is optional');
    assert.deepEqual([(await slots())['Rack-05'][KEY], await names('pdu5'), await names('kvm3'), (await owners())[KEY]], [4, { ...start.pdu5, 2: NAME }, { ...start.kvm3, 2: NAME, 4: 'OPT51' }, OWNER]);
    await phone.c.close(); await putBack();
    passed.push(`AS-5 390 px: "Add server" in the menu of another page and on the Lab page opens the dialog; it fits without sideways scroll, offers Rack-05, floors 2 and 4 only and says why the other racks have none; an existing name, no place and no outlet are asked for and nothing is sent; floor 4 with PDU 05 outlet 2, KVM 03 port 2 and ${OWNER} is saved in that order, and the window of ${NAME} shows all four`);

    // ── AS-6 a Viewer ──
    const v = viewer.page, nowhere = async where => assert.equal(await v.getByRole('button', { name: /^Add (a )?server/ }).count() + await v.getByRole('menuitem', { name: /^(Add (a )?s|S)erver$/ }).count(), 0, `a Viewer: ${where}`);
    await lab(v); await nowhere('the map');
    await floorOf(v, 'Rack-05.2').locator('.map-srv').click();
    await v.locator('section.dock[data-dock="free"]').getByText('Read only', { exact: true }).waitFor(); await nowhere('a free floor');
    await v.goto(origin + '/?tab=lab&open=rack:Rack-05&sec=full'); await v.locator('[data-window="rack"]').getByRole('heading', { name: 'Rack-05', exact: true }).waitFor(); await nowhere('the window of a rack');
    await v.goto(origin + '/?tab=inventory'); await v.locator('main[data-page] h1').waitFor(); await v.getByText('OPT300', { exact: true }).first().waitFor(); await nowhere('Equipment');
    assert.equal(await v.getByRole('button', { name: 'Add', exact: true }).count(), 0, 'Equipment has no Add');
    await v.setViewportSize({ width: 390, height: 844 });
    await v.goto(origin + '/?tab=power&add=server&rack=Rack-05'); await v.locator('[data-pdus] [data-o="pdu5:2"]').waitFor({ timeout: 30000 });
    await v.getByRole('button', { name: 'Menu', exact: true }).click(); await v.getByRole('menuitem', { name: 'Power', exact: true }).waitFor(); await nowhere('the menu of a phone');
    assert.equal(await v.locator('[data-dialog]').count(), 0, 'a link opens no dialog either');
    const refused = await viewer.c.request.patch(origin + '/api/devices/pdu5/labels', { data: { ...start.pdu5, 2: NAME }, headers: viewer.headers });
    assert.equal(refused.status(), 403, 'the API refuses it too');
    assert.deepEqual(viewer.writes, []);
    passed.push('AS-6 a Viewer has no Add server on the map, in a free floor\'s band ("Read only"), in a rack\'s window, in Equipment, in the phone\'s menu or by a link, and the API answers 403');

    assert.deepEqual(errors, [], 'no page errors');
  } catch (e) {
    console.error(e); process.exitCode = 1;
  } finally {
    try { await putBack?.(); } catch (e) { console.error('put back:', e.message); process.exitCode = 1; }
    await browser.close();
    passed.forEach(x => console.log('PASS', x));
    console.log(process.exitCode ? 'FAILED' : `OK ${passed.length} checks`);
  }
})();
