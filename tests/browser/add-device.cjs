// Equipment, Add, PDU / KVM / Rack (devices/AddDeviceDialog.jsx), on the isolated fixture (start it fresh); what it adds
// is deleted at the end.
// AD-1 one request however often the button is pressed (DASH-1); the new PDU is in the list once and its window opens;
// AD-2 the racks to choose from are the lab's, each once, after "No rack"; none is chosen unless the page shows one rack;
// an empty lab has only "No rack" (DASH-4); AD-3 what is wrong is said at its field before anything is sent, and names are
// sent trimmed (DASH-5); AD-4 a refusal of the server is shown in the dialog, which stays with everything that was typed
// and has the focus again (DASH-2); while it is being added the dialog cannot be left; AD-5 Escape: at once while nothing
// is typed, else it asks; AD-6 a KVM and a rack, and Main storage, which cannot be edited; AD-7 an Operator reads that
// this needs the Admin role, a Viewer has no Add.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8940';
const MARKER = 'LOCAL PREVIEW - TEST DATA';
const DEVICES = '/api/devices/';
// Contract C4 text (B01) for a PDU/KVM address that another PDU/KVM already uses.
const C4_DETAIL = 'PDU 01 (PDU) already uses this address. Each PDU or KVM needs its own address.';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const checks = [], errors = [], unexpectedWrites = [], created = new Map();   // id -> { kind, name }
  let context, csrf;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function login(username) {
    const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    // What's new opens over the page in a fresh profile; it is not under test here.
    await c.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await c.route('**/*', route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) return route.abort();
      const { pathname } = new URL(request.url());
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && pathname !== DEVICES) {
        unexpectedWrites.push(request.method() + ' ' + pathname); return route.abort();
      }
      return route.continue();
    });
    const answer = await c.request.post(origin + '/api/auth/login', { data: { username, password: 'test-password-123' } });
    assert.equal(answer.status(), 200, username + ' signs in on the fixture');
    return { context: c, csrf: (await answer.json()).csrf_token };
  }
  try {
    ({ context, csrf } = await login('admin'));
    const version = await (await context.request.get(origin + '/api/version')).json();
    assert.equal(version.version, MARKER, 'Refuse any real lab environment');

    const serverDevices = async () => {
      const response = await context.request.get(origin + DEVICES);
      assert.equal(response.status(), 200);
      return response.json();
    };
    const before = await serverDevices();
    // The racks of the lab: every one that a device names, and the ones that hold only units.
    const units = await (await context.request.get(origin + '/api/rack-items')).json();
    const expectedRacks = [...new Set([...before.map(d => d.rack).filter(Boolean), ...Object.keys(units)])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    // latency: ms to hold each device POST; emptyLab: the lab's lists read as empty;
    // reply: fulfil the POST with this {status, json} instead of reaching the fixture.
    async function openPage({ latency = 0, emptyLab = false, reply = null, list = 'type=pdu' } = {}) {
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      const posts = [];
      // Refusals are shown in the dialog (role="alert"); a native dialog is a failure.
      page.on('dialog', dialog => { errors.push('native dialog: ' + dialog.message()); dialog.dismiss().catch(() => {}); });
      page.on('response', async response => {
        if (response.request().method() !== 'POST' || new URL(response.url()).pathname !== DEVICES || response.status() !== 201) return;
        try { const { id, kind, name } = await response.json(); created.set(id, { kind, name }); } catch {}
      });
      if (emptyLab) await page.route('**/api/rack-items', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
      await page.route(url => url.pathname === DEVICES, async route => {
        const request = route.request();
        if (request.method() === 'GET' && emptyLab) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        if (request.method() !== 'POST') return route.continue();
        posts.push(request.postDataJSON());
        if (latency) await sleep(latency);
        if (reply) return route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.json) });
        return route.continue();
      });
      await page.goto(`${origin}/?tab=inventory&${list}`);
      await page.locator('[data-page="equipment"] .eq-body[aria-busy="false"]').waitFor();
      return { page, posts };
    }
    const notice = dialog => dialog.locator('[data-notice-for="add-device"][role="alert"]');
    async function openDialog(page, kind = 'PDU') {
      await page.locator('[data-page="equipment"]').getByRole('button', { name: 'Add', exact: true }).click();
      await page.getByRole('menuitem', { name: kind, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: `Add a ${kind === 'Rack' ? 'rack' : kind}`, exact: true });
      await dialog.waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'name', 'the name has the focus');
      for (const [role, name] of [['textbox', 'Name'], ...(kind === 'Rack' ? [] : [['textbox', 'Address'], ['combobox', `Rack A ${kind} stays in the rack it is added to`], ['combobox', 'Model'], ['textbox', 'User name']])]) {
        assert.equal(await dialog.getByRole(role, { name, exact: true }).count(), 1, `${role} "${name}"`);
      }
      return dialog;
    }
    const submitButton = dialog => dialog.locator('[data-action="confirm-add-device"]');
    const cancelButton = dialog => dialog.getByRole('button', { name: 'Cancel', exact: true });
    const field = (dialog, name) => dialog.locator(`[name="${name}"]`);
    async function fill(dialog, name, ip) {
      await field(dialog, 'name').fill(name);
      await field(dialog, 'ip').fill(ip);
    }
    const windowOf = (page, kind, name) => page.locator(`[data-window="${kind}"]`).filter({ has: page.getByRole('heading', { name, exact: true }) });
    async function expectOneDevice(page, name, kind = 'pdu') {
      await windowOf(page, kind, name).waitFor();
      await sleep(400); // room for a duplicate request or line to show up
      // The list behind the window is inert, so it is not asked by its roles.
      const lines = await page.locator('[data-page="equipment"] [data-uid] [data-focus]').evaluateAll(links => links.map(a => a.textContent.trim()));
      assert.equal(lines.filter(line => line === name).length, 1, name + ' is in the list once: ' + lines.join(', '));
      assert.equal((await serverDevices()).filter(d => d.name === name).length, 1, name + ' stored once');
    }
    async function expectBusy(page, dialog, label) {
      await submitButton(dialog).filter({ hasText: /^Adding$/ }).waitFor({ timeout: 2000 });
      assert.equal(await submitButton(dialog).isDisabled(), true, label + ': the button is off');
      // The request cannot be taken back any more, so the dialog stays until its answer is there.
      assert.equal(await cancelButton(dialog).isDisabled(), true, label + ': Cancel is off');
      await page.keyboard.press('Escape');
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      assert.equal(await dialog.count(), 1, label + ': Escape and Close wait too');
      assert.equal(await page.locator('[data-dialog="confirm"]').count(), 0, label + ': and ask nothing');
    }

    // ---- AD-1 a double click at 0 ms and 800 ms latency, two clicks 60 ms apart, two clicks in one task ----
    for (const latency of [0, 800]) {
      const name = `QA-DBL-${latency}`;
      const { page, posts } = await openPage({ latency });
      const dialog = await openDialog(page);
      await fill(dialog, name, `192.0.2.${latency ? 161 : 160}`);
      const done = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === DEVICES);
      await submitButton(dialog).dblclick();
      if (latency) await expectBusy(page, dialog, name);
      assert.equal((await done).status(), 201);
      await dialog.waitFor({ state: 'detached' });
      await expectOneDevice(page, name);
      assert.equal(posts.length, 1, name + ' POST count');
      await page.close();
      checks.push(`AD-1 a double click at ${latency} ms latency adds one PDU and opens its window${latency ? '; meanwhile the button says Adding and the dialog cannot be left' : ''}`);
    }
    for (const mode of ['mouse 60 ms', 'same task']) {
      const name = mode === 'same task' ? 'QA-SYNC' : 'QA-60MS';
      const { page, posts } = await openPage({ latency: 400 });
      const dialog = await openDialog(page);
      await fill(dialog, name, mode === 'same task' ? '192.0.2.163' : '192.0.2.162');
      if (mode === 'same task') {
        await submitButton(dialog).evaluate(button => { button.click(); button.click(); });
      } else {
        const box = await submitButton(dialog).boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await sleep(60);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      }
      await dialog.waitFor({ state: 'detached' });
      await expectOneDevice(page, name);
      assert.equal(posts.length, 1, name + ' POST count');
      await page.close();
      checks.push(`AD-1 two clicks (${mode}) send one POST`);
    }

    // ---- AD-2 the racks ----
    const rackOptions = dialog => field(dialog, 'rack').locator('option').evaluateAll(list => list.map(o => [o.value, o.textContent]));
    {
      const { page, posts } = await openPage();
      let dialog = await openDialog(page);
      const options = await rackOptions(dialog);
      assert.deepEqual(options[0], ['', 'No rack']);
      // "Storage-Main" is only the key of Main storage.
      const values = options.slice(1).map(([value, text]) => { assert.equal(text, value === 'Storage-Main' ? 'Main storage' : value); return value; });
      assert.equal(new Set(values).size, values.length, 'rack options are unique');
      assert.deepEqual(values, expectedRacks, 'rack options match the lab racks, so nothing is hard-coded');
      assert.equal(await field(dialog, 'rack').inputValue(), '', 'no rack is chosen for the person');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'add', 'the focus is back on Add');
      await page.goto(origin + '/?tab=inventory&type=pdu&rack=Rack-03');
      await page.locator('[data-page="equipment"] [data-action="rack"]').filter({ hasText: 'Rack-03' }).waitFor();
      dialog = await openDialog(page);
      assert.equal(await field(dialog, 'rack').inputValue(), 'Rack-03', 'the rack the page shows is chosen');
      assert.equal(posts.length, 0);
      await page.close();
      checks.push(`AD-2 the rack options are "No rack" and the ${values.length} racks of the lab, once each; "No rack" is chosen, or the rack the page is filtered by; Escape closes and gives the focus back`);
    }
    {
      const { page, posts } = await openPage({ emptyLab: true });
      const dialog = await openDialog(page);
      assert.deepEqual(await rackOptions(dialog), [['', 'No rack']]);
      await fill(dialog, 'QA-EMPTY', '192.0.2.164');
      await submitButton(dialog).click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(posts, [{ kind: 'pdu', name: 'QA-EMPTY', ip: '192.0.2.164', rack: '', model: 'Raritan PDU', port_count: 24, username: 'ftlab', password: '' }]);
      await page.close();
      checks.push('AD-2 an empty lab shows only "No rack" and posts rack ""');
    }

    // ---- AD-3 what is wrong is said at its field, and nothing is sent ----
    {
      const { page, posts } = await openPage();
      const dialog = await openDialog(page);
      const pdu1 = before.find(d => d.id === 'pdu1');
      for (const [name, ip, at, says] of [['   ', '192.0.2.165', 'name', 'Type a name for the PDU.'], ['QA-X', '  ', 'ip', 'Type the address of the PDU.'],
        ['pdu 01', '192.0.2.165', 'name', 'PDU 01 is already the name of another PDU.'], ['QA-X', pdu1.ip, 'ip', 'PDU 01 has this address already. Every PDU and KVM needs its own.'],
        ['QA-X', 'http://192.0.2.165/', 'ip', 'Type only the address: an IP address or a host name, without http:// and without a path.']]) {
        await fill(dialog, name, ip);
        await submitButton(dialog).click();
        assert.deepEqual(await dialog.getByRole('alert').allInnerTexts(), [says], `"${name}" at "${ip}"`);
        assert.deepEqual(await page.evaluate(() => [document.activeElement?.getAttribute('name'), document.activeElement?.getAttribute('aria-invalid')]), [at, 'true'], 'the field that is wrong has the focus');
        assert.equal(await submitButton(dialog).isDisabled(), false);
      }
      await sleep(300);
      assert.equal(posts.length, 0, 'nothing is sent');
      checks.push('AD-3 a blank or taken name and a blank, taken or wrong address are said at their field, which gets the focus; no POST');

      await fill(dialog, ' PDU-X ', ' 192.0.2.165 ');
      await field(dialog, 'ip').press('Enter');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(posts.length, 1);
      assert.deepEqual([posts[0].name, posts[0].ip], ['PDU-X', '192.0.2.165']);
      await expectOneDevice(page, 'PDU-X');
      await page.close();
      checks.push('AD-3 " PDU-X " is sent and shown as "PDU-X"; Enter in a field adds it');
    }

    // ---- AD-4 the server refuses (409, B01 contract C4) ----
    async function expectRefused(page, dialog, detail, label) {
      await submitButton(dialog).filter({ hasText: /^Add PDU$/ }).waitFor();
      assert.equal(await notice(dialog).innerText(), `The PDU was not added: ${detail}`, label + ': the reason is in the dialog');
      assert.equal(await submitButton(dialog).isDisabled(), false, label + ': it can be sent again');
      assert.equal(await cancelButton(dialog).isDisabled(), false, label + ': and left again');
      assert.equal(await page.evaluate(() => !!document.activeElement?.closest('[data-dialog="add-device"]')), true, label + ': the focus stays in the dialog');
      assert.equal(await field(dialog, 'name').inputValue(), 'QA-DUP', label + ': what was typed is kept');
    }
    {
      const { page, posts } = await openPage({ latency: 300, reply: { status: 409, json: { detail: C4_DETAIL } } });
      const dialog = await openDialog(page);
      await fill(dialog, 'QA-DUP', '192.0.2.166');
      await submitButton(dialog).click();
      await expectBusy(page, dialog, 'mocked 409');
      await expectRefused(page, dialog, C4_DETAIL, 'mocked 409');
      assert.equal(posts.length, 1);
      await cancelButton(dialog).click();
      await dialog.waitFor({ state: 'detached' });
      await page.close();
      checks.push('AD-4 a refusal is shown in the dialog; it stays with what was typed, the button is on again and the focus inside');
    }
    {
      // The page does not know PDU 01 (its list reads as empty), so the address reaches the server.
      const { page, posts } = await openPage({ emptyLab: true });
      const dialog = await openDialog(page);
      await fill(dialog, 'QA-DUP', before.find(d => d.kind === 'pdu').ip);
      const done = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === DEVICES);
      await submitButton(dialog).click();
      const response = await done;
      assert.equal(response.status(), 409, 'the fixture backend refuses an address that is taken');
      await expectRefused(page, dialog, (await response.json()).detail, 'server 409');
      assert.equal(posts.length, 1);
      await page.close();
      checks.push('AD-4 the fixture backend itself refuses a taken address, and its reason is shown');
    }

    // ---- AD-5 leaving ----
    {
      const { page, posts } = await openPage();
      const dialog = await openDialog(page), question = page.locator('[data-dialog="confirm"]');
      await fill(dialog, 'QA-LEFT', '');
      await page.keyboard.press('Escape');
      assert.match(await question.innerText(), /Close without saving\?[^]*The new PDU is not added yet\./);
      await question.getByRole('button', { name: 'Cancel', exact: true }).click();
      await question.waitFor({ state: 'detached' });
      assert.equal(await field(dialog, 'name').inputValue(), 'QA-LEFT');
      await page.keyboard.press('Escape');
      await question.waitFor();
      await sleep(450);
      await question.locator('[data-action="confirm"]').click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(posts.length, 0);
      await page.close();
      checks.push('AD-5 Escape over something typed asks first; nothing is added');
    }

    // ---- AD-6 a KVM and a rack ----
    {
      const { page, posts } = await openPage({ list: 'type=kvm' });
      let dialog = await openDialog(page, 'KVM');
      await fill(dialog, 'QA-KVM', '192.0.2.170');
      await field(dialog, 'rack').selectOption('Rack-02');
      await dialog.getByRole('group', { name: 'Number of ports', exact: true }).getByRole('button', { name: '8', exact: true }).click();
      await submitButton(dialog).click();
      await dialog.waitFor({ state: 'detached' });
      await expectOneDevice(page, 'QA-KVM', 'kvm');
      assert.deepEqual(posts, [{ kind: 'kvm', name: 'QA-KVM', ip: '192.0.2.170', rack: 'Rack-02', model: 'Raritan Dominion KX III', port_count: 8, username: 'admin', password: '' }]);
      posts.length = 0;
      await page.goto(origin + '/?tab=inventory&type=rack');
      await page.locator('[data-page="equipment"] .eq-body[aria-busy="false"]').waitFor();
      dialog = await openDialog(page, 'Rack');
      await field(dialog, 'name').fill('rack-01');
      await submitButton(dialog).click();
      assert.deepEqual(await dialog.getByRole('alert').allInnerTexts(), ['Rack-01 exists already.']);
      await field(dialog, 'name').fill('QA-Rack-90');
      await dialog.getByRole('button', { name: /^Storage/ }).click();
      await submitButton(dialog).click();
      await dialog.waitFor({ state: 'detached' });
      await windowOf(page, 'rack', 'QA-Rack-90').waitFor();
      assert.deepEqual(posts, [{ kind: 'rack', name: 'QA-Rack-90', rack: 'QA-Rack-90', model: 'Storage', ip: '0.0.0.0', port_count: 0 }]);
      await page.goto(origin + '/?tab=inventory&open=rack:Storage-Main');
      const main = windowOf(page, 'rack', 'Main storage');
      const edit = main.getByRole('button', { name: 'Edit', exact: true });
      await edit.waitFor();
      assert.deepEqual([await edit.isDisabled(), await edit.getAttribute('title')], [true, 'Main storage keeps its name and its shelves']);
      await page.close();
      checks.push('AD-6 a KVM with its rack and number of ports, and a storage rack; both open in their window; a rack name that is taken is refused; Main storage is called so, and its Edit is off with the reason');
    }

    // ---- AD-7 roles ----
    for (const role of ['operator', 'viewer']) {
      const other = await login(role), page = await other.context.newPage();
      page.on('pageerror', error => errors.push(role + ': ' + error.message));
      await page.goto(origin + '/?tab=inventory&type=pdu');
      await page.locator('[data-page="equipment"] .eq-body[aria-busy="false"]').waitFor();
      const add = page.locator('[data-page="equipment"]').getByRole('button', { name: 'Add', exact: true });
      if (role === 'viewer') assert.equal(await add.count(), 0, 'a Viewer adds nothing');
      else {
        await add.click();
        for (const kind of ['PDU', 'KVM', 'Rack']) {
          const entry = page.getByRole('menuitem', { name: new RegExp(`^${kind}`) });
          assert.equal(await entry.getAttribute('aria-disabled'), 'true', kind);
          assert.match(await entry.innerText(), /Needs the Admin role/, kind);
        }
      }
      await other.context.close();
    }
    checks.push('AD-7 an Operator reads "Needs the Admin role" at PDU, KVM and Rack; a Viewer has no Add');

    assert.deepEqual(unexpectedWrites, [], 'only device writes');
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    // The one delete path (POST /api/lab/delete: preview, then apply), as a person would clean up.
    for (const [id, { kind, name }] of created) {
      try {
        const body = { targets: [kind === 'rack' ? { kind: 'rack', id: name } : { kind: 'device', id }] };
        const send = data => context.request.post(origin + '/api/lab/delete', { headers: { 'x-dcim-csrf': csrf }, data });
        const preview = await send({ ...body, dry_run: true });
        const response = preview.ok() ? await send({ ...body, plan_revision: (await preview.json()).plan_revision }) : preview;
        if (![200, 204, 404].includes(response.status())) { errors.push(`cleanup of ${name}: ${response.status()} ${await response.text()}`); process.exitCode = 1; }
      } catch (error) { errors.push('cleanup ' + error.message); process.exitCode = 1; }
    }
    await browser.close();
  }
  console.log(JSON.stringify({ passed: checks, cleanedUp: created.size, writes: unexpectedWrites, errors }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
