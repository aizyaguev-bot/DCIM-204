// Remote install (simulated PXE) in the browser: hidden selections, drafts left by a reload or the API,
// the failed-job warning and the global run limit. Runs only against tests/browser/preview-server.py
// (DCIM_TEST_ACCOUNTS=1); every job uses the simulated console, nothing touches a KVM, PDU or computer.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = (process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8944').replace(/\/$/, '');
const PASSWORD = 'test-password-123';
const START = 'Reboot and open boot menu';
const RELEASED = 'An Admin acknowledged this job: the computer is released for new installs.';
const NOT_SENT = 'No install command was sent, but the GRUB menu may have booted an entry on its own. Do not start again before you looked at the console. A new job for this computer needs Admin acknowledgement.';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], blocked = [], unexpectedWrites = [];
  const until = async (fn, what, ms = 30000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await fn();
      if (value) return value;
      if (Date.now() > end) throw new Error('Timed out waiting for ' + what);
      await new Promise(r => setTimeout(r, 250));
    }
  };

  // The list of computers, and the job in the same tab, are two addresses: ?tab=pxe[&server=<key>] and ?tab=pxe&show=<job id>.
  async function login(username, address = '/?tab=pxe') {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    // What's new opens over the page in a fresh profile; it is not under test here.
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) { blocked.push(request.url()); return route.abort(); }
      const path = new URL(request.url()).pathname;
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && !/^\/api\/(auth\/login$|pxe\/)/.test(path)) {
        unexpectedWrites.push(`${request.method()} ${path}`); return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(`${username}: ${error.message}`));
    // Job actions ask in the app (ConfirmDialog); a native dialog is a failure.
    page.on('dialog', dialog => { errors.push(`${username} native dialog: ${dialog.message()}`); dialog.dismiss().catch(() => {}); });
    await page.goto(origin + address);
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('heading', { name: 'Remote install', exact: true }).waitFor();
    const version = await (await context.request.get(origin + '/api/version')).json();
    assert.equal(version.version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    return { context, page };
  }

  // Same-origin API calls from the page, so the app's fetch wrapper adds the CSRF header.
  const api = (page, method, path, body) => page.evaluate(async ([method, path, body]) => {
    const response = await fetch(path.startsWith('/api/') ? path : '/api/pxe' + path, {
      method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await response.json(); } catch {}
    return { status: response.status, data };
  }, [method, path, body]);
  const job = async (page, id) => (await api(page, 'GET', `/jobs/${id}`)).data;
  const jobs = async page => (await api(page, 'GET', '/jobs')).data;

  try {
    const op = await login('operator');
    const p = op.page;
    // The fixture labels KVM ports 2-4 only in its live status; reading it maps OPT12-OPT14 to the KVM.
    assert.equal((await api(p, 'GET', '/api/kvms/kvm1/status')).status, 200);
    const computers = (await api(p, 'GET', '/computers')).data;
    const keyOf = name => computers.find(c => c.name === name)?.key;
    for (const name of ['OPT11', 'OPT12', 'OPT13', 'OPT14']) {
      const c = computers.find(c => c.name === name);
      assert.ok(c, `${name} is a remote install computer`);
      assert.deepEqual([c.eligible, c.active_job_id, c.blockers], [true, null, []], `${name} starts free`);
    }
    const baseline = new Set((await jobs(p)).map(j => j.id));
    const newJobs = async () => (await jobs(p)).filter(j => !baseline.has(j.id));

    // The computers are a table; what is chosen there and how it restarts stands beside it, under "New install on <name>".
    const list = p.getByRole('region', { name: 'Computers', exact: true });
    const picker = p.getByRole('region', { name: /^New install/ });
    const radio = name => list.getByRole('radio', { name: `Select ${name}`, exact: true });
    const row = name => list.getByRole('row').filter({ has: p.getByRole('radio', { name: `Select ${name}`, exact: true }) });
    const choose = async name => {
      await row(name).getByText(name, { exact: true }).click();
      await picker.getByRole('heading', { name: `New install on ${name}`, exact: true }).waitFor();
      assert.equal(await radio(name).isChecked(), true);
    };
    const method = name => picker.getByRole('radio', { name });
    const startButton = picker.getByRole('button', { name: START, exact: true });
    const refresh = p.getByRole('button', { name: 'Refresh list', exact: true });
    const search = p.getByLabel('Search the lab', { exact: true });
    const pduWarning = picker.getByText(/^PDU power cycle cuts power to PDU 01 outlet 1/);
    const hiddenNote = picker.getByText('The selected computer (OPT11) is hidden by the search.', { exact: false });
    const panel = p.getByRole('main');   // an open job is the whole page
    await refresh.click();
    await radio('OPT14').waitFor();

    // PXE-1: a selection the search hides cannot be started; clearing the search restores it with its warning.
    await choose('OPT11');
    await picker.getByText(/^Rack-01, floor \d/).waitFor();
    await method(/^PDU power cycle/).check();
    await pduWarning.waitFor();
    assert.equal(await startButton.isEnabled(), true);
    await search.fill('OPT12');
    await hiddenNote.waitFor();
    assert.equal(await startButton.isDisabled(), true, 'start is disabled while the selection is hidden');
    assert.equal(await radio('OPT11').count(), 0);
    assert.equal(await picker.getByRole('heading', { name: 'New install on OPT11', exact: true }).count(), 1, 'what is chosen stays in sight');
    await search.fill('');
    await pduWarning.waitFor();
    assert.equal(await startButton.isEnabled(), true);
    assert.equal(await hiddenNote.count(), 0);
    await search.fill('OPT13');
    await hiddenNote.waitFor();
    await picker.getByRole('button', { name: 'Clear search', exact: true }).click();
    await radio('OPT11').waitFor();
    await pduWarning.waitFor();
    assert.equal(await search.inputValue(), '');
    assert.equal(await startButton.isEnabled(), true);
    assert.deepEqual(await newJobs(), [], 'nothing was created');
    checks.push('PXE-1 hidden selection disables start; clearing the search restores it with the PDU warning');

    // PXE-3: a draft left by a failed confirmation is cancelled when the page is reloaded (pagehide + keepalive).
    await method(/^Ctrl\+Alt\+Del/).check();
    await startButton.click();
    let dialog = p.getByRole('dialog', { name: START });
    await dialog.getByLabel(/Reason/).fill('B14 wrong password');
    await dialog.locator('input[type=password]').fill('wrong-password-b14');
    await dialog.getByRole('button', { name: 'Reboot', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Password is incorrect' }).waitFor();
    const left = (await newJobs()).find(j => j.computer_name === 'OPT11' && j.state === 'draft');
    assert.ok(left, 'the failed confirmation left a draft');
    await p.reload();
    await p.getByRole('heading', { name: 'Remote install', exact: true }).waitFor();
    const cancelled = await until(async () => { const j = await job(p, left.id); return j.state === 'cancelled' && j; }, 'the draft to be cancelled', 10000);
    assert.ok(cancelled.events.some(e => e.action === 'cancel' && e.actor === 'operator'), 'cancelled by the leaving page, not by expiry');
    await refresh.click();
    await row('OPT11').getByText('Ready', { exact: true }).waitFor();
    checks.push('PXE-3 wrong password then reload: draft cancelled (event cancel), row Ready');

    // PXE-3 / D11: a draft created through the API offers Start in its panel; closing that dialog keeps the draft.
    const created = await api(p, 'POST', '/jobs', { computer_key: keyOf('OPT12'), reboot_method: 'kvm_cad', sim_scenario: 'kvm_disconnect' });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const apiId = created.data.id;
    await refresh.click();
    await row('OPT12').getByRole('button', { name: `Job ${apiId.slice(0, 8)} is open`, exact: true }).click();
    await p.getByRole('heading', { name: 'Install on OPT12', exact: true }).waitFor();
    assert.equal(new URL(p.url()).searchParams.get('show'), apiId, 'an open job has its own address');
    await panel.getByText('The job has not started. Confirm with the password to reboot the computer.', { exact: true }).waitFor();
    const resume = panel.getByRole('button', { name: START, exact: true });
    await resume.click();
    dialog = p.getByRole('dialog', { name: START });
    await dialog.getByText(`Starts the existing job #${apiId.slice(0, 8)}, created by operator.`, { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await p.waitForTimeout(1000);
    assert.equal((await job(p, apiId)).state, 'draft', 'closing a resumed draft does not cancel it');
    await resume.click();
    await dialog.getByLabel(/Reason/).fill('B14 resumed API draft');
    await dialog.locator('input[type=password]').fill(PASSWORD);
    await dialog.getByRole('button', { name: 'Reboot', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    const started = await until(async () => { const j = await job(p, apiId); return j.state !== 'draft' && j; }, 'the API draft to start');
    assert.ok(started.events.some(e => e.action === 'start' && e.actor === 'operator' && e.from_state === 'draft' && e.to_state === 'rebooting'), 'started into rebooting');
    assert.equal((await newJobs()).filter(j => j.computer_name === 'OPT12').length, 1, 'no second job was created');
    await panel.getByText('The job has not started.', { exact: false }).waitFor({ state: 'detached' });
    checks.push('PXE-3 API draft shows Start in its panel; closing keeps it; the right password moves it to rebooting');

    // PXE-5: kvm_disconnect fails in GRUB before any install command: the warning says none was sent.
    await panel.getByRole('heading', { name: /^Choose the network boot entry/ }).waitFor({ timeout: 60000 });
    const options = panel.getByRole('list', { name: 'Options on screen' });
    const option = options.getByRole('button', { name: /IPv4 Intel/ });
    await option.waitFor();
    assert.ok(await options.getByRole('button', { disabled: true }).count() > 0, 'entries that do not boot from the network cannot be chosen');
    await p.waitForTimeout(450);   // a press in the first moment does not count
    const send = panel.getByRole('button', { name: /^Boot from this entry/ });
    assert.equal(await options.locator('[aria-pressed="true"]').count(), 1, 'the recommended entry is marked at first');
    await option.click();          // a press marks it, the button under the list sends it
    assert.equal(await option.getAttribute('aria-pressed'), 'true');
    assert.equal((await job(p, apiId)).state, 'waiting_for_choice', 'nothing was sent yet');
    await send.click();
    await panel.getByRole('alert').filter({ hasText: NOT_SENT }).waitFor({ timeout: 60000 });
    await panel.getByText('kvm_disconnected', { exact: true }).waitFor();
    assert.equal(await panel.getByText('The install command may already have been sent.', { exact: false }).count(), 0);
    const failed = await job(p, apiId);
    assert.equal(failed.install_sent_at, null);
    assert.equal(failed.needs_acknowledge, true);
    checks.push('PXE-5 kvm_disconnect: "No install command was sent…" and Admin acknowledgement needed');

    // PXE-2 with B15 (C9): another running install blocks every other computer before a draft exists.
    await panel.getByRole('button', { name: 'Back to the computers', exact: true }).click();
    await choose('OPT11');   // selected while still eligible; the run limit then blocks it in place
    assert.equal(await startButton.isEnabled(), true);
    const running = await api(p, 'POST', '/jobs', { computer_key: keyOf('OPT13'), reboot_method: 'kvm_cad' });
    assert.equal(running.status, 201, JSON.stringify(running.data));
    const startRun = await api(p, 'POST', `/jobs/${running.data.id}/start`, { password: PASSWORD, reason: 'B14 run limit' });
    assert.equal(startRun.status, 200, JSON.stringify(startRun.data));
    await until(async () => (await job(p, running.data.id)).state === 'waiting_for_choice', 'the running job to wait for a choice');
    const serverLimit = (await api(p, 'GET', '/computers')).data.find(c => c.name === 'OPT14').blockers.includes('run_limit');
    const before = (await jobs(p)).length;
    if (serverLimit) {
      const refused = await api(p, 'POST', '/jobs', { computer_key: keyOf('OPT14'), reboot_method: 'kvm_cad' });
      assert.equal(refused.status, 409);
      assert.equal(refused.data.detail, 'Another remote install is running; wait until it finishes');
      assert.equal((await jobs(p)).length, before, 'no draft was created');
      checks.push('PXE-2 server run_limit: create refused with 409, no draft');
    } else {
      // Backend without C9: the start is refused after the draft exists; the dialog reloads the list and its close cancels the draft.
      await choose('OPT14');
      const loads = [];
      const onRequest = request => { if (new URL(request.url()).pathname === '/api/pxe/computers') loads.push(Date.now()); };
      p.on('request', onRequest);
      await startButton.click();
      dialog = p.getByRole('dialog', { name: START });
      await dialog.getByLabel(/Reason/).fill('B14 while another runs');
      await dialog.locator('input[type=password]').fill(PASSWORD);
      await dialog.getByRole('button', { name: 'Reboot', exact: true }).click();
      await dialog.getByRole('alert').filter({ hasText: 'Another remote install is running; wait until it finishes' }).waitFor();
      await until(() => loads.length > 0, 'the computer list to reload after the 409', 5000);
      p.off('request', onRequest);
      const draft = (await newJobs()).find(j => j.computer_name === 'OPT14' && j.state === 'draft');
      assert.ok(draft, 'the old backend created a draft before refusing the start');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await until(async () => (await job(p, draft.id)).state === 'cancelled', 'the refused draft to be cancelled on close', 10000);
      await choose('OPT11');
      checks.push('PXE-2 409 on start reloads the computer list; closing cancels the still-unstarted draft');
    }
    // The run_limit row: its label, and neither computer can be started: the button is off and says why. Without C9 the
    // blocker is injected into the real list.
    const inject = async route => {
      const response = await route.fetch();
      const list = await response.json();
      for (const c of list) if (c.active_job_id == null && !c.blockers.includes('run_limit')) { c.blockers.push('run_limit'); c.eligible = false; }
      await route.fulfill({ response, json: list });
    };
    if (!serverLimit) await p.route('**/api/pxe/computers', inject);
    const refused = picker.getByText('This computer cannot be installed remotely right now: another install is running.', { exact: true });
    await refresh.click();
    await row('OPT14').getByText('Another install is running', { exact: true }).waitFor();
    for (const name of ['OPT11', 'OPT14']) {
      if (name !== 'OPT11') await choose(name);
      await refused.waitFor();
      assert.equal(await startButton.isDisabled(), true, `${name} cannot be started`);
    }
    await p.getByRole('region', { name: 'Running job', exact: true }).getByText('OPT13', { exact: true }).waitFor();
    if (!serverLimit) await p.unroute('**/api/pxe/computers', inject);
    assert.equal((await jobs(p)).length, before + (serverLimit ? 0 : 1), 'no further draft was created');
    checks.push(`PXE-2 run_limit row: label, start disabled with the reason, and the job that runs named (${serverLimit ? 'from the server' : 'blocker injected; backend without C9'})`);

    // PXE-4: after an Admin acknowledges, both the Admin's and the Operator's panels say the computer is released.
    await row('OPT12').getByRole('button', { name: 'Needs an Admin', exact: true }).click();
    await panel.getByRole('alert').filter({ hasText: NOT_SENT }).waitFor();
    assert.equal(await panel.getByRole('button', { name: 'Acknowledge (Admin)', exact: true }).count(), 0, 'an Operator cannot acknowledge');
    // The address of the held computer: the list stays although a job runs, the panel says why it cannot start and opens its job.
    const admin = await login('admin', '/?tab=pxe&server=opt12');
    const a = admin.page;
    const adminPicker = a.getByRole('region', { name: 'New install on OPT12', exact: true });
    await adminPicker.getByText('This computer cannot be installed remotely right now: an Admin has to acknowledge its last job first.', { exact: true }).waitFor();
    await adminPicker.getByRole('button', { name: 'Open its job', exact: true }).click();
    const adminPanel = a.getByRole('main');
    await a.getByRole('heading', { name: 'Install on OPT12', exact: true }).waitFor();
    await adminPanel.getByRole('button', { name: 'Acknowledge (Admin)', exact: true }).click();
    const question = a.locator('[data-dialog="confirm"]');
    await question.waitFor();
    assert.equal(await question.locator('h2').innerText(), `Acknowledge the failed job for OPT12 (#${apiId.slice(0, 8)})?`);
    await question.getByText('This allows a new install job for OPT12.', { exact: true }).waitFor();
    await a.waitForTimeout(450);
    await question.locator('[data-action="confirm"]').click();
    await adminPanel.getByText(RELEASED, { exact: false }).waitFor();
    assert.equal(await adminPanel.getByText('needs Admin acknowledgement', { exact: false }).count(), 0);
    await panel.getByText(RELEASED, { exact: false }).waitFor({ timeout: 20000 });
    assert.equal((await job(p, apiId)).needs_acknowledge, false);
    checks.push('PXE-4 after an Admin acknowledge the job says "released" (Admin at once, Operator on the next list refresh)');

    const stop = await api(p, 'POST', `/jobs/${running.data.id}/cancel`);
    assert.equal(stop.status, 200);
    assert.deepEqual(errors, [], 'no page errors');
    assert.deepEqual(unexpectedWrites, [], 'no writes outside remote install');
    assert.deepEqual(blocked, [], 'no request left the fixture');
    console.log(JSON.stringify({ passed: checks, errors, serverRunLimit: serverLimit }));
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
