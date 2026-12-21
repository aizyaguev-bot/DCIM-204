// Step 1.4 (F9a): risky decisions go through the in-app ConfirmDialog (components/ConfirmDialog.jsx), results and
// errors through inline notices, and no native confirm()/alert() is left in the build.
// Microsoft Edge against the guarded preview on 47813 (temporary build, temporary data, FakePdu, simulated KVM and PXE;
// DCIM_FIXTURE_ONE_PLACE=1 for a unit on a server's floor). Remote install jobs are simulated jobs made through the API.
// Every write the app may send is listed in WRITES; any other write is aborted and fails the case, and so does any
// native dialog. Failures and changed states are simulated with page.route (nothing reaches the fixture then).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { sleep, waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';

const PORT = 47813;
const ARMED_MS = 450;   // the confirm button works 400 ms after the dialog opened
const WRITES = [
  /^POST \/api\/auth\/login$/,
  /^POST \/api\/kvms\/kvm1\/ports\/[1-4]\/mark-(in-use|free)$/,
  /^POST \/api\/kvms\/kvm1\/mark-free$/,
  /^POST \/api\/pdus\/pdu[13]\/outlets\/[1-4]\/power$/,
  /^POST \/api\/users$/,
  /^(PATCH|DELETE) \/api\/users\/[\w-]+$/,
  /^POST \/api\/users\/[\w-]+\/(end-sessions|reset-password)$/,
  /^POST \/api\/pxe\/jobs$/,
  /^POST \/api\/pxe\/jobs\/[\w-]+\/(start|choose-boot|cancel|takeover|acknowledge)$/,
];
// The failures this case simulates with page.route (the browser logs a failed response as a console error).
const EXPECTED_CONSOLE = [/Failed to load resource: the server responded with a status of (409|502)/];
const FIXTURE_FAILURE = { status: 502, contentType: 'application/json', body: JSON.stringify({ detail: 'Fixture: the PDU did not answer' }) };

// The shipped release before this step (v2.47.1): its committed frontend/dist is the baseline of the bundle scan.
const BASELINE = 'f279ca474d2661d679de2a7d24b00a8bb33df542';
// The one native call left in emitted code is vendored: xterm.js OscLinkProvider.defaultActivate, which xterm uses only for
// a terminal without a linkHandler. pages/SshTerminal.jsx always sets one, so it never runs; it is pinned by its text.
const XTERM_FALLBACK = /^confirm\(`Do you want to navigate to \$\{/;

// Native confirm()/alert() calls in minified JavaScript: window. / globalThis. / self. / top. / parent. / frames. (also ?.
// and ["…"]) and bare calls that are neither a property (x.confirm) nor a declaration (function confirm(…), confirm(e){…}).
function nativeCalls(source) {
  const member = /\b(?:window|globalThis|self|top|parent|frames)\s*(?:\??\.\s*|\[\s*["'`])(confirm|alert)\b(?:["'`]\s*\])?\s*(?:\?\.\s*)?\(/g;
  const bare = /(?<![\w$.\]"'`])(confirm|alert)\s*(?:\?\.\s*)?\(/g;
  const found = [];
  for (const [kind, pattern] of [['member', member], ['bare', bare]]) {
    for (const match of source.matchAll(pattern)) {
      const at = match.index + match[0].indexOf(match[1]);
      const text = source.slice(at, at + 120);
      if (kind === 'bare' && (/(?:function|async|get|set)\s*\*?\s*$/.test(source.slice(Math.max(0, at - 16), at))
        || /^(confirm|alert)\s*\([\w$,\s={}[\].]*\)\s*\{/.test(text))) continue;
      found.push({ name: match[1], kind, text: text.slice(0, 70) });
    }
  }
  return found;
}
const gitShow = (root, spec) => execFileSync('git', ['show', spec], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const confirmDialog = page => page.locator('[data-dialog="confirm"]');
const confirmButton = page => confirmDialog(page).locator('[data-action="confirm"]');

// The writes the app sent since `from` (an index into launchIsolated's request log), as "METHOD /path".
function writesSince(requests, from, pattern = /./) {
  return requests.slice(from).filter(r => !['GET', 'HEAD', 'OPTIONS'].includes(r.method))
    .map(r => `${r.method} ${new URL(r.url).pathname}`).filter(line => pattern.test(line));
}

async function signIn(page, origin, username) {
  await page.goto(`${origin}/?tab=dashboard`);
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PREVIEW_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
}

// role, aria-modal and the texts the dialog is named and described by.
function accessible(dialog) {
  return dialog.evaluate(el => {
    const text = ids => (ids || '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.textContent || '').join(' ').trim();
    return { role: el.getAttribute('role'), modal: el.getAttribute('aria-modal'), name: text(el.getAttribute('aria-labelledby')),
      description: text(el.getAttribute('aria-describedby')) };
  });
}

const focused = page => page.evaluate(() => {
  const el = document.activeElement;
  return { action: el?.dataset?.action || null, inDialog: !!el?.closest('[data-dialog="confirm"]'), tag: el?.tagName || null };
});

// Cancel has the focus first; Tab and Shift+Tab never leave the dialog; Escape cancels; the opener gets the focus back.
async function keyboardCancels(page, opener) {
  assert.equal((await focused(page)).action, 'cancel', 'Cancel has the focus first');
  for (const key of [...Array(5).fill('Tab'), ...Array(5).fill('Shift+Tab')]) {
    await page.keyboard.press(key);
    assert.equal((await focused(page)).inDialog, true, `${key} keeps the focus inside the dialog`);
  }
  await page.keyboard.press('Escape');
  await confirmDialog(page).waitFor({ state: 'detached' });
  assert.equal(await opener.evaluate(el => el === document.activeElement), true, 'the focus returns to the control that opened it');
}

async function cancelWith(page, how) {
  const dialog = confirmDialog(page);
  await dialog.waitFor();
  if (how === 'button') await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  else if (how === 'enter') { assert.equal((await focused(page)).action, 'cancel'); await page.keyboard.press('Enter'); }
  else if (how === 'backdrop') await page.mouse.click(6, 6);
  else await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
}

async function accept(page) {
  await confirmDialog(page).waitFor();
  await sleep(ARMED_MS);
  await confirmButton(page).click();
}

// FakePdu's outlet states as the fixture reports them: { number: state }.
async function outletStates(page, origin, pduId) {
  const status = await (await page.request.get(`${origin}/api/pdus/${pduId}/status`)).json();
  return Object.fromEntries((status.outlets || []).map(o => [o.number, o.state]));
}

// Rewrites a JSON GET for as long as the returned undo() is not called; served() counts the answers it changed.
async function rewriteJson(page, pattern, change) {
  let served = 0;
  const handler = async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    served += 1;
    return route.fulfill({ response, json: change(json) });
  };
  await page.route(pattern, handler);
  return { served: () => served, undo: () => page.unroute(pattern, handler) };
}

// A JSON request through the page's own fetch (it adds the session's CSRF header): what another session does meanwhile.
const pageFetch = (page, method, url, body) => page.evaluate(async ([method, url, body]) => {
  const response = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, body: await response.json().catch(() => null) };
}, [method, url, body]);

// The page's own fetch (it carries the session's CSRF header): another session's IN USE mark, or its release.
const kvmMark = (page, port, action, lease) => page.evaluate(async ([port, action, lease]) => {
  const response = await fetch(`/api/kvms/kvm1/ports/${port}/${action}`, lease
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lease }) } : { method: 'POST' });
  return { status: response.status, body: await response.json().catch(() => null) };
}, [port, action, lease]);

export default async function (t) {
  const build = buildFrontend(t);

  await t.check('bundle scan: the scanner finds every native confirm()/alert() of the v2.47.1 entry (baseline, measured)', async () => {
    const html = gitShow(t.root, `${BASELINE}:frontend/dist/index.html`);
    const entry = /<script\b[^>]*\btype="module"[^>]*\bsrc="\/([^"]+)"/.exec(html)?.[1];
    assert.ok(entry, 'the baseline index.html names its entry script');
    const source = gitShow(t.root, `${BASELINE}:frontend/dist/${entry}`);
    const plain = { confirm: source.split('confirm(').length - 1, alert: source.split('alert(').length - 1 };
    const calls = nativeCalls(source);
    const scanned = { confirm: calls.filter(c => c.name === 'confirm').length, alert: calls.filter(c => c.name === 'alert').length };
    t.measure('baseline v2.47.1 entry', { file: `/${entry}`, 'confirm(': plain.confirm, 'alert(': plain.alert, scanned });
    assert.deepEqual(scanned, plain, 'every confirm( / alert( of the old entry is a native call the scanner finds');
    assert.ok(plain.confirm > 0 && plain.alert > 0, 'the baseline had native dialogs to find');
  });

  await t.check('bundle scan: no emitted JavaScript file calls native confirm() or alert() (xterm.js fallback pinned)', async () => {
    const files = build.files.filter(file => file.path.endsWith('.js'));
    assert.ok(files.length >= 2, 'the entry and the lazy terminal chunk');
    const perFile = {}, offending = [], vendored = [];
    for (const file of files) {
      const calls = nativeCalls(readFileSync(path.join(build.dir, file.path), 'utf8'));
      const xterm = calls.filter(c => XTERM_FALLBACK.test(c.text));
      const app = calls.filter(c => !XTERM_FALLBACK.test(c.text));
      perFile[file.path] = { confirm: app.filter(c => c.name === 'confirm').length, alert: app.filter(c => c.name === 'alert').length,
        xtermFallback: xterm.length };
      offending.push(...app.map(c => `${file.path}: ${c.text}`));
      vendored.push(...xterm.map(c => `${file.path}: ${c.text}`));
    }
    t.measure('native calls per emitted file', perFile);
    assert.deepEqual(offending, [], 'no native confirm()/alert() call');
    assert.equal(vendored.length, 1, `exactly the one known xterm.js fallback: ${vendored.join(' | ')}`);
    assert.ok(!vendored[0].includes(build.entry), 'it is in the lazy terminal chunk, not the entry');
    const terminal = readFileSync(path.join(t.root, 'frontend', 'src', 'pages', 'SshTerminal.jsx'), 'utf8');
    assert.match(terminal, /linkHandler: \{\s*allowNonHttpProtocols: false,\s*activate:/, 'the terminal always sets a linkHandler, so xterm never uses its fallback');
    t.note('xterm.js keeps its own confirm() for terminals without a linkHandler (OscLinkProvider.defaultActivate); it is vendored and unreachable here');
  });
  const preview = await startPreview(t, { port: PORT, dist: build.dir, env: { DCIM_FIXTURE_ONE_PLACE: '1' } });
  const origin = preview.origin;
  const lab = await launchIsolated(t, { origin, allowWrites: WRITES, expectConsole: EXPECTED_CONSOLE });
  const page = await lab.newPage();
  const version = await (await page.request.get(`${origin}/api/version`)).json();
  assert.equal(version.version, 'LOCAL PREVIEW - TEST DATA', 'the isolated preview only');
  // Readings every 5 s, so a state changed while a question is open reaches the page quickly.
  await page.route('**/api/auth/status', async route => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.user?.preferences) json.user.preferences = { ...json.user.preferences, refresh_seconds: 5 };
    return route.fulfill({ response, json });
  });
  await signIn(page, origin, 'admin');
  await page.reload();   // the sign-in answer carries the saved preferences; the status read after a reload has 5 s
  await page.getByText('Auto-refreshes every 5s').waitFor();

  await t.check('the confirmation lives in the always-loaded entry and stays closed until something asks', async () => {
    const entry = build.files.find(file => file.path === build.entry);
    assert.ok(entry, 'the build has an entry script');
    const source = readFileSync(path.join(build.dir, build.entry), 'utf8');
    assert.match(source, /"data-dialog":"confirm"/, 'ConfirmDialog is part of the entry chunk');
    assert.equal(await confirmDialog(page).count(), 0);
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    t.measure('entry', { path: build.entry, bytes: entry.bytes, gzip9: entry.gzip9 });
  });

  // ── KVM: a console on a port marked IN USE, and Mark KVM free ────────────────────────────────────────────────────
  await page.goto(`${origin}/?tab=consoles`);
  const kvmCard = page.locator('section[aria-label="KVM 01"]');
  const tile = label => kvmCard.locator('.kvm-port-tile').filter({ hasText: label });
  await tile('OPT11').waitFor();
  const otherMark = await kvmMark(page, 1, 'mark-in-use');   // another session works on OPT11
  assert.equal(otherMark.status, 200);
  await kvmCard.locator('.kvm-port-tile[data-in-use="true"]').filter({ hasText: 'OPT11' }).waitFor({ timeout: 20_000 });
  const popups = [];
  lab.context.on('page', popup => popups.push(popup));
  const consoleOpened = async from => {
    await waitFor(() => writesSince(lab.requests, from, /mark-in-use$/).length > 0, 10_000, 'no mark-in-use');
    await sleep(1500);
  };
  const closeConsoles = async () => {
    for (const popup of popups.splice(0)) await popup.close().catch(() => {});
    const inline = page.getByRole('button', { name: 'Close KVM console' });
    if (await inline.count()) await inline.click();
  };

  await t.check('KVM IN USE: an accessible alertdialog that names the port; Cancel focused, Tab stays inside, Escape cancels', async () => {
    const from = lab.requests.length;
    await tile('OPT11').click();
    const dialog = page.getByRole('alertdialog', { name: 'Open the console of OPT11 on KVM 01?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.deepEqual([a11y.role, a11y.modal, a11y.name], ['alertdialog', 'true', 'Open the console of OPT11 on KVM 01?']);
    assert.match(a11y.description, /OPT11 \(P1\) on KVM 01/);
    assert.match(a11y.description, /is marked IN USE\. Someone else may be working on it now\./);
    await keyboardCancels(page, tile('OPT11'));
    assert.deepEqual(writesSince(lab.requests, from), [], 'nothing marked');
    assert.equal(popups.length, 0, 'nothing opened');
  });

  await t.check('KVM IN USE: Cancel, Enter on Cancel and the backdrop open and mark nothing', async () => {
    const from = lab.requests.length;
    for (const how of ['button', 'enter', 'backdrop']) {
      await tile('OPT11').click();
      await cancelWith(page, how);
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal(popups.length, 0);
    assert.equal(await page.getByRole('dialog', { name: 'KVM console', exact: true }).count(), 0);
  });

  await t.check('KVM IN USE: a port relabelled while the question is open is refused; nothing opens or marks', async () => {
    await tile('OPT11').click();
    await confirmDialog(page).waitFor();
    let served = 0;
    await page.route('**/api/kvms/kvm1/status', async route => {
      const response = await route.fetch();
      const json = await response.json();
      json.ports = (json.ports || []).map(p => (p.number === 1 ? { ...p, label: 'OPT99' } : p));
      served += 1;
      return route.fulfill({ response, json });
    });
    const from = lab.requests.length;
    try {
      await waitFor(() => served > 0, 20_000, 'the page did not read the KVM again');
      await sleep(500);
      await accept(page);
      const refusal = confirmDialog(page).getByRole('alert');
      await refusal.waitFor();
      assert.match(await refusal.innerText(), /Port 1 on KVM 01 is OPT99 now, not OPT11\. Nothing was opened/);
      assert.equal(await confirmButton(page).count(), 0, 'a refused decision cannot be confirmed again');
      await confirmDialog(page).getByRole('button', { name: 'Close', exact: true }).click();
      await confirmDialog(page).waitFor({ state: 'detached' });
    } finally {
      await page.unroute('**/api/kvms/kvm1/status');
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal(popups.length, 0);
    await tile('OPT11').waitFor({ timeout: 20_000 });
  });

  await t.check('KVM IN USE: Open anyway opens one console and marks the port once, even when clicked twice at once', async () => {
    const from = lab.requests.length;
    await tile('OPT11').click();
    await confirmDialog(page).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await consoleOpened(from);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/ports/1/mark-in-use']);
    const inline = await page.getByRole('dialog', { name: 'KVM console', exact: true }).count();
    assert.equal(popups.length + inline, 1, 'exactly one console');
    if (popups.length) assert.equal(new URL(popups[0].url()).pathname, '/api/kvms/kvm1/autologin');
    // Script clicks carry no user activation: a refused popup must still open the inline console.
    t.note(`a script double click on Open anyway opened ${popups.length ? 'a popup' : 'the inline console (popup refused without user activation)'}`);
    await closeConsoles();
    await waitFor(() => writesSince(lab.requests, from, /ports\/1\/mark-free$/).length === 1, 15_000, 'the console did not free its port');
  });

  await t.check('KVM IN USE: Enter twice on Open anyway opens one console; the second Enter only asks again', async () => {
    const from = lab.requests.length;
    await tile('OPT11').click();
    await confirmDialog(page).waitFor();
    await page.keyboard.press('Tab');
    assert.equal((await focused(page)).action, 'confirm');
    await sleep(ARMED_MS);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await consoleOpened(from);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/ports/1/mark-in-use']);
    assert.equal(popups.length, 1, 'a real key press: the console popup opens inside the confirm activation, not inline');
    if (await confirmDialog(page).count()) await cancelWith(page, 'escape');
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/ports/1/mark-in-use']);
    await closeConsoles();
    await waitFor(() => writesSince(lab.requests, from, /ports\/1\/mark-free$/).length === 1, 15_000, 'the console did not free its port');
  });

  await t.check('Mark KVM free: names the IN USE ports; Cancel keeps them; a changed set clears nothing; Mark free clears once', async () => {
    const markFree = kvmCard.getByRole('button', { name: 'Mark KVM free' });
    let from = lab.requests.length;
    await markFree.click();
    const dialog = page.getByRole('alertdialog', { name: 'Mark KVM 01 free?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, /OPT11 \(P1\)/);
    assert.match(a11y.description, /1 port marked IN USE/);
    await keyboardCancels(page, markFree);
    await markFree.click();
    await cancelWith(page, 'button');
    assert.deepEqual(writesSince(lab.requests, from), []);

    await markFree.click();
    await confirmDialog(page).waitFor();
    const third = await kvmMark(page, 3, 'mark-in-use');   // another session starts on OPT13 meanwhile
    assert.equal(third.status, 200);
    from = lab.requests.length;
    await accept(page);
    const refusal = confirmDialog(page).getByRole('alert');
    await refusal.waitFor();
    assert.match(await refusal.innerText(), /The ports marked IN USE on KVM 01 changed: OPT11 \(P1\), OPT13 \(P3\)\. Nothing was cleared/);
    await confirmDialog(page).getByRole('button', { name: 'Close', exact: true }).click();
    assert.deepEqual(writesSince(lab.requests, from), [], 'a stale set clears nothing');

    await markFree.click();
    await confirmDialog(page).waitFor();
    assert.match((await accessible(confirmDialog(page))).description, /OPT11 \(P1\)[\s\S]*OPT13 \(P3\)[\s\S]*2 ports marked IN USE/);
    from = lab.requests.length;
    await accept(page);
    await confirmDialog(page).waitFor({ state: 'detached' });
    await kvmCard.locator('.kvm-port-tile[data-in-use="true"]').first().waitFor({ state: 'detached', timeout: 20_000 });
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/mark-free']);
  });

  // ── Outlets: the PDU card (confirm_power), the PDU window (always asks) and Turn on all outlets ──────────────────
  await page.goto(`${origin}/?tab=power`);
  const pdu1 = page.locator('section[aria-label="PDU 01"]');
  const cell = label => pdu1.locator('.pdu-outlet-cell').filter({ hasText: label });
  const menuItem = name => page.getByRole('menu').getByRole('menuitem', { name });
  // The card's outlet menu closes on any scroll, and the page may still settle after it loads: open it until it stays.
  const outletMenu = async (label, item) => {
    for (let attempt = 0; attempt < 4 && !(await menuItem(item).isVisible()); attempt++) {
      await cell(label).click();
      await menuItem(item).waitFor({ timeout: 2000 }).catch(() => {});
    }
    await menuItem(item).click();
  };
  await cell('OPT13').waitFor();
  assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on');

  await t.check('PDU card: Turn off asks (confirm_power) with the outlet, its state and the impact; keyboard and Cancel send nothing', async () => {
    const from = lab.requests.length;
    await outletMenu('OPT13', 'Turn off');
    const dialog = page.getByRole('alertdialog', { name: 'Power off OPT13 (PDU 01 · outlet 3)?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.deepEqual([a11y.role, a11y.modal], ['alertdialog', 'true']);
    assert.match(a11y.description, /OPT13 \(PDU 01 · outlet 3\) · On → Off/);
    assert.match(a11y.description, /loses power immediately; unsaved work on it is lost/);
    assert.equal(await confirmButton(page).innerText(), 'Power off');
    await keyboardCancels(page, cell('OPT13'));
    for (const how of ['button', 'enter', 'backdrop']) {
      await outletMenu('OPT13', 'Turn off');
      await cancelWith(page, how);
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on', 'FakePdu unchanged');
  });

  await t.check('PDU card: an outlet switched elsewhere while the question is open is refused; nothing is sent', async () => {
    await outletMenu('OPT13', 'Turn off');
    await confirmDialog(page).waitFor();
    const changed = await rewriteJson(page, '**/api/pdus/pdu1/status', json => ({
      ...json, outlets: json.outlets.map(o => (o.number === 3 ? { ...o, state: 'off' } : o)) }));
    const from = lab.requests.length;
    try {
      await accept(page);
      const refusal = confirmDialog(page).getByRole('alert');
      await refusal.waitFor();
      assert.match(await refusal.innerText(), /^OPT13 \(PDU 01 · outlet 3\) is Off now\. Nothing was switched/);
      assert.ok(changed.served() > 0, 'the outlet was read again');
      await confirmDialog(page).getByRole('button', { name: 'Close', exact: true }).click();
      await confirmDialog(page).waitFor({ state: 'detached' });
    } finally {
      await changed.undo();
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on', 'FakePdu unchanged');
    await pdu1.locator('.pdu-outlet-cell[data-state="on"]').filter({ hasText: 'OPT13' }).waitFor({ timeout: 20_000 });
  });

  await t.check('PDU card: Power off is sent once for a double activation; Power on is sent at once without a question', async () => {
    let from = lab.requests.length;
    await outletMenu('OPT13', 'Turn off');
    await confirmDialog(page).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await confirmDialog(page).waitFor({ state: 'detached' });
    await waitFor(async () => (await outletStates(page, origin, 'pdu1'))[3] === 'off', 10_000, 'outlet 3 did not switch off');
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu1/outlets/3/power']);
    await pdu1.locator('.pdu-outlet-cell[data-state="off"]').filter({ hasText: 'OPT13' }).waitFor({ timeout: 20_000 });
    from = lab.requests.length;
    await outletMenu('OPT13', 'Turn on');
    await waitFor(async () => (await outletStates(page, origin, 'pdu1'))[3] === 'on', 10_000, 'outlet 3 did not switch on');
    assert.equal(await confirmDialog(page).count(), 0, 'Power on does not ask (confirm_power covers Off and Cycle)');
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu1/outlets/3/power']);
  });

  await t.check('PDU card: a failed switch shows its reason in the card (role=alert), not in a browser alert', async () => {
    await pdu1.locator('.pdu-outlet-cell[data-state="on"]').filter({ hasText: 'OPT13' }).waitFor({ timeout: 20_000 });
    let refused = 0;
    const handler = route => { refused += 1; return route.fulfill(FIXTURE_FAILURE); };
    await page.route('**/api/pdus/pdu1/outlets/3/power', handler);
    try {
      await outletMenu('OPT13', 'Turn off');
      await accept(page);
      const notice = pdu1.locator('[data-notice-for="outlet"][role="alert"]');
      await notice.waitFor();
      assert.match(await notice.innerText(), /Action failed: Fixture: the PDU did not answer/);
      assert.equal(refused, 1, 'one request, answered by the simulated failure');
      await notice.getByRole('button', { name: 'Dismiss' }).click();
      await notice.waitFor({ state: 'detached' });
    } finally {
      await page.unroute('**/api/pdus/pdu1/outlets/3/power', handler);
    }
    assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on', 'FakePdu unchanged');
  });

  await page.goto(`${origin}/?tab=power&open=dev:pdu3`);
  const pduWindow = page.locator('[data-window="pdu"]');
  await pduWindow.getByRole('button', { name: 'Power off OPT32' }).waitFor();
  const turnOnAll = pduWindow.getByRole('button', { name: /Turn on all outlets/ });

  await t.check('PDU window: every switch asks (Power on too); Cancel sends nothing; a confirmed switch is sent once', async () => {
    let from = lab.requests.length;
    await pduWindow.getByRole('button', { name: 'Power off OPT32' }).click();
    await page.getByRole('alertdialog', { name: 'Power off OPT32 (PDU 03 · outlet 2)?' }).waitFor();
    await keyboardCancels(page, pduWindow.getByRole('button', { name: 'Power off OPT32' }));
    assert.deepEqual(writesSince(lab.requests, from), []);
    for (const [name, number] of [['Power off OPT32', 2], ['Power off OPT34', 4]]) {
      await pduWindow.getByRole('button', { name }).click();
      await accept(page);
      await waitFor(async () => (await outletStates(page, origin, 'pdu3'))[number] === 'off', 10_000, `${name} did not switch`);
    }
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu3/outlets/2/power', 'POST /api/pdus/pdu3/outlets/4/power']);
    await pduWindow.getByRole('button', { name: 'Power on OPT34' }).waitFor({ timeout: 20_000 });
    from = lab.requests.length;
    await pduWindow.getByRole('button', { name: 'Power on OPT34' }).click();
    await page.getByRole('alertdialog', { name: 'Power on OPT34 (PDU 03 · outlet 4)?' }).waitFor();
    await cancelWith(page, 'button');
    assert.deepEqual(writesSince(lab.requests, from), [], 'Power on asks in the PDU window, and Cancel sends nothing');
  });

  await t.check('Turn on all outlets: lists the outlets and needs "PDU 03" typed; missing or wrong text sends nothing', async () => {
    const from = lab.requests.length;
    await turnOnAll.click();
    const dialog = page.getByRole('alertdialog', { name: 'Turn ON outlets 2, 4 of PDU 03?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, /Outlet 2 · OPT32 · Off → On[\s\S]*Outlet 4 · OPT34 · Off → On[\s\S]*2 outlets/);
    await keyboardCancels(page, turnOnAll);
    await turnOnAll.click();
    await dialog.waitFor();
    const phrase = dialog.locator('[data-confirm="phrase"]');
    assert.equal(await dialog.getByLabel('Type PDU 03 to confirm').count(), 1, 'the phrase field is labelled with the identifier');
    assert.equal(await confirmButton(page).isDisabled(), true, 'nothing typed: the button does not work');
    for (const wrong of ['pdu 03', 'PDU 3', 'PDU 033']) {
      await phrase.fill(wrong);
      assert.equal(await confirmButton(page).isDisabled(), true, `"${wrong}" does not confirm`);
      await phrase.press('Enter');
      await sleep(ARMED_MS);
      await confirmButton(page).click({ force: true });
    }
    assert.equal(await dialog.count(), 1, 'still open');
    await cancelWith(page, 'button');
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    const states = await outletStates(page, origin, 'pdu3');
    assert.deepEqual([states[2], states[4]], ['off', 'off'], 'FakePdu unchanged');
  });

  await t.check('Turn on all outlets: another set of outlets off when it is confirmed is refused; nothing is sent', async () => {
    await turnOnAll.click();
    await confirmDialog(page).waitFor();
    const changed = await rewriteJson(page, '**/api/pdus/pdu3/status', json => ({
      ...json, outlets: json.outlets.map(o => (o.number === 1 ? { ...o, state: 'off' } : o)) }));
    const from = lab.requests.length;
    try {
      await confirmDialog(page).locator('[data-confirm="phrase"]').fill('PDU 03');
      await accept(page);
      const refusal = confirmDialog(page).getByRole('alert');
      await refusal.waitFor();
      assert.match(await refusal.innerText(), /^The outlets to turn on changed: now 1, 2, 4, not 2, 4\. Nothing was switched/);
      await confirmDialog(page).getByRole('button', { name: 'Close', exact: true }).click();
      await confirmDialog(page).waitFor({ state: 'detached' });
    } finally {
      await changed.undo();
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    const states = await outletStates(page, origin, 'pdu3');
    assert.deepEqual([states[1], states[2], states[4]], ['on', 'off', 'off'], 'FakePdu unchanged');
  });

  await t.check('Turn on all outlets: one outlet failing (502) does not stop the other; per-outlet results show next to the button', async () => {
    let refused = 0;
    const handler = route => { refused += 1; return route.fulfill(FIXTURE_FAILURE); };
    await page.route('**/api/pdus/pdu3/outlets/2/power', handler);
    const from = lab.requests.length;
    try {
      await turnOnAll.click();
      await page.getByRole('alertdialog', { name: 'Turn ON outlets 2, 4 of PDU 03?' }).waitFor();
      await confirmDialog(page).locator('[data-confirm="phrase"]').fill('PDU 03');
      await accept(page);
      const notice = pduWindow.locator('[data-notice-for="turn-on-all"][role="alert"]');
      await notice.waitFor({ timeout: 15_000 });
      const text = await notice.innerText();
      assert.match(text, /Turn on all outlets: 1 of 2 outlets failed \(2\)\. Fixture: the PDU did not answer/);
      assert.match(text, /Outlet 2 · OPT32: failed: Fixture: the PDU did not answer/);
      assert.match(text, /Outlet 4 · OPT34: switched on/);
    } finally {
      await page.unroute('**/api/pdus/pdu3/outlets/2/power', handler);
    }
    assert.equal(refused, 1);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu3/outlets/4/power'], 'the other outlet was still switched');
    const states = await outletStates(page, origin, 'pdu3');
    assert.deepEqual([states[2], states[4]], ['off', 'on']);
  });

  await t.check('Turn on all outlets: a double click sends each outlet once; the result is announced (role=status); nothing left is a no-op', async () => {
    await page.getByRole('button', { name: 'Power on OPT32' }).waitFor({ timeout: 20_000 });
    let from = lab.requests.length;
    await turnOnAll.click();
    await page.getByRole('alertdialog', { name: 'Turn ON outlet 2 of PDU 03?' }).waitFor();
    await confirmDialog(page).locator('[data-confirm="phrase"]').fill('PDU 03');
    await sleep(ARMED_MS);
    await confirmButton(page).dblclick();
    await pduWindow.locator('[data-notice-for="turn-on-all"][role="status"]').filter({ hasText: 'Turned on 1 outlet of PDU 03: 2.' }).waitFor({ timeout: 15_000 });
    await sleep(1000);
    if (await confirmDialog(page).count()) {   // the second click landed on another switch: that one only asks
      t.note(`the second click of the double click opened: ${await confirmDialog(page).locator('h2').innerText()}`);
      await cancelWith(page, 'button');
    }
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu3/outlets/2/power']);
    assert.deepEqual(Object.values(await outletStates(page, origin, 'pdu3')), ['on', 'on', 'on', 'on']);
    await waitFor(async () => await turnOnAll.isDisabled(), 20_000, 'Turn on all did not see every outlet on');
    assert.equal(await turnOnAll.getAttribute('title'), 'All outlets are already on');
    from = lab.requests.length;
    await turnOnAll.click({ force: true });
    await sleep(500);
    assert.equal(await confirmDialog(page).count(), 0, 'nothing to turn on: no question');
    assert.deepEqual(writesSince(lab.requests, from), []);
  });

  // ── Admin → Users: every account change asks and names the user (a fake user made for this case) ────────────────
  const created = await pageFetch(page, 'POST', '/api/users', { name: 'QA Dialogs', username: 'qadialogs', role: 'Viewer', password: 'qa-dialogs-only-1' });
  assert.equal(created.status, 201, 'the fixture user for the account checks');
  const userId = created.body.id;
  await page.goto(`${origin}/?tab=admin&section=users`);
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'qadialogs', exact: true }) });
  const roleSelect = page.getByLabel('Role for qadialogs', { exact: true });
  await roleSelect.waitFor();
  const userWrites = from => writesSince(lab.requests, from, /\/api\/users\//);

  await t.check('Users: a role change asks with the user and the impact; Escape and Cancel keep the saved role and send nothing', async () => {
    const from = lab.requests.length;
    await roleSelect.focus();
    await page.keyboard.press('ArrowUp');   // a stray arrow key on the focused select (Admin, Operator, Viewer)
    const dialog = page.getByRole('alertdialog', { name: 'Change qadialogs from Viewer to Operator?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, /QA Dialogs \(qadialogs\) · Viewer · Active[\s\S]*Their sessions will end\./);
    assert.equal(await roleSelect.inputValue(), 'Viewer', 'the select shows the saved role while it asks');
    await keyboardCancels(page, roleSelect);
    await roleSelect.selectOption('Admin');
    await cancelWith(page, 'button');
    await sleep(500);
    assert.equal(await roleSelect.inputValue(), 'Viewer');
    assert.deepEqual(userWrites(from), []);
  });

  await t.check('Users: a user another admin changed while the question is open is refused; the list shows the change', async () => {
    await row.getByRole('button', { name: 'Disable', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Disable qadialogs?' }).waitFor();
    assert.equal((await pageFetch(page, 'PATCH', `/api/users/${userId}`, { role: 'Operator' })).status, 200, 'another admin changes the role');
    const from = lab.requests.length;
    await accept(page);
    const refusal = confirmDialog(page).getByRole('alert');
    await refusal.waitFor();
    assert.match(await refusal.innerText(), /^qadialogs was changed by someone else meanwhile \(now Operator, active\)\. Nothing was changed/);
    await confirmDialog(page).getByRole('button', { name: 'Close', exact: true }).click();
    await confirmDialog(page).waitFor({ state: 'detached' });
    assert.deepEqual(userWrites(from), [], 'Disable was not sent');
    assert.equal(await roleSelect.inputValue(), 'Operator', 'the list was read again');
    await row.getByRole('cell', { name: 'Active', exact: true }).waitFor();
  });

  await t.check('Users: a confirmed role change and Disable / Enable are sent once each', async () => {
    const from = lab.requests.length;
    await roleSelect.selectOption('Viewer');
    await page.getByRole('alertdialog', { name: 'Change qadialogs from Operator to Viewer?' }).waitFor();
    await accept(page);
    await waitFor(async () => (await roleSelect.inputValue()) === 'Viewer', 10_000, 'the role did not change');
    await row.getByRole('button', { name: 'Disable', exact: true }).click();
    await accept(page);
    await row.getByRole('cell', { name: 'Disabled', exact: true }).waitFor();
    await row.getByRole('button', { name: 'Enable', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Enable qadialogs?' }).waitFor();
    await accept(page);
    await row.getByRole('cell', { name: 'Active', exact: true }).waitFor();
    assert.deepEqual(userWrites(from), [`PATCH /api/users/${userId}`, `PATCH /api/users/${userId}`, `PATCH /api/users/${userId}`]);
  });

  await t.check('Users: End sessions is sent once for a double activation and reports its result (role=status)', async () => {
    const from = lab.requests.length;
    await row.getByRole('button', { name: 'End sessions', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'End every session of qadialogs?' }).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await page.getByRole('status').filter({ hasText: 'qadialogs: 0 sessions ended.' }).waitFor();
    await sleep(500);
    assert.deepEqual(userWrites(from), [`POST /api/users/${userId}/end-sessions`]);
  });

  await t.check('Users: Reset password asks, then shows the one-time password; Remove asks, Cancel keeps the user, OK removes it once', async () => {
    let from = lab.requests.length;
    await row.getByRole('button', { name: 'Reset password', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Reset the password for qadialogs?' }).waitFor();
    await cancelWith(page, 'backdrop');
    assert.deepEqual(userWrites(from), []);
    await row.getByRole('button', { name: 'Reset password', exact: true }).click();
    await accept(page);
    const temporary = page.getByRole('dialog', { name: 'Temporary password' });
    await temporary.waitFor();
    assert.match(await temporary.locator('code').innerText(), /^\S{16,}$/);
    await temporary.getByRole('button', { name: 'Done', exact: true }).click();
    assert.deepEqual(userWrites(from), [`POST /api/users/${userId}/reset-password`]);
    from = lab.requests.length;
    await row.getByRole('button', { name: 'Remove', exact: true }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Remove qadialogs?' });
    await dialog.waitFor();
    assert.match((await accessible(dialog)).description, /The account is deleted and its sessions end; they can no longer sign in\./);
    await cancelWith(page, 'enter');
    assert.equal(await row.count(), 1);
    await row.getByRole('button', { name: 'Remove', exact: true }).click();
    await accept(page);
    await row.waitFor({ state: 'detached' });
    assert.deepEqual(userWrites(from), [`DELETE /api/users/${userId}`]);
  });

  // ── Remote install (simulated jobs made through the API): manual takeover, Acknowledge (Admin), Cancel job ────────
  await page.goto(`${origin}/?tab=pxe`);
  const picker = page.getByRole('region', { name: 'New install' });
  await picker.waitFor();
  const pxeWrites = from => writesSince(lab.requests, from, /\/api\/pxe\//);
  const jobOf = async id => (await page.request.get(`${origin}/api/pxe/jobs/${id}`)).json();
  const jobState = async id => (await jobOf(id)).state;
  const computerKey = async name => {
    const list = await (await page.request.get(`${origin}/api/pxe/computers`)).json();
    return (Array.isArray(list) ? list : list.computers || []).find(c => c.name === name)?.key;
  };
  // A simulated job, started like the start dialog does (the fixture user's own password), then shown in its panel.
  const startedJob = async (name, scenario, ready, what) => {
    const made = await pageFetch(page, 'POST', '/api/pxe/jobs', { computer_key: await computerKey(name), reboot_method: 'kvm_cad', sim_scenario: scenario });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const started = await pageFetch(page, 'POST', `/api/pxe/jobs/${made.body.id}/start`, { password: PREVIEW_PASSWORD, reason: 'F9a dialogs check (simulated)' });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    await waitFor(async () => ready(await jobOf(made.body.id)), 90_000, `the ${name} job did not reach ${what}`);
    return made.body.id;
  };
  const jobPanel = async (name, id) => {
    await picker.getByRole('button', { name: 'Refresh list', exact: true }).click();
    await page.getByRole('button', { name: `Active job #${id.slice(0, 8)}`, exact: true }).click();
    const panel = page.getByRole('region', { name: `${name} · Job #${id.slice(0, 8)}`, exact: true });
    await panel.waitFor();
    return panel;
  };
  const running = await startedJob('OPT13', 'happy', job => job.can?.takeover && job.can?.choose_boot, 'its boot menu');
  const runningPanel = await jobPanel('OPT13', running);
  const takeoverButton = runningPanel.getByRole('button', { name: 'Manual takeover (simulation)', exact: true });
  await takeoverButton.waitFor({ timeout: 20_000 });

  await t.check('Remote install: takeover asks with the simulation wording and names the job; keyboard and Cancel send nothing', async () => {
    const from = lab.requests.length;
    await takeoverButton.click();
    const dialog = page.getByRole('alertdialog', { name: 'Stop the simulated job?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, new RegExp(`OPT13 \\(#${running.slice(0, 8)}\\)[\\s\\S]*No real console is opened in simulation\\.`));
    await keyboardCancels(page, takeoverButton);
    await takeoverButton.click();
    await cancelWith(page, 'button');
    await sleep(500);
    assert.deepEqual(pxeWrites(from), []);
    assert.equal((await jobOf(running)).can?.takeover, true, 'the job still waits, untouched');
  });

  await t.check('Remote install: a job that no longer offers takeover when it is answered is refused; nothing is sent', async () => {
    await takeoverButton.click();
    await confirmDialog(page).waitFor();
    const changed = await rewriteJson(page, `**/api/pxe/jobs/${running}`, json => ({ ...json, can: { ...json.can, takeover: false } }));
    const from = lab.requests.length;
    try {
      await accept(page);
      const refusal = confirmDialog(page).getByRole('alert');
      await refusal.waitFor();
      assert.match(await refusal.innerText(), /^The job for OPT13 is .+ now; this is no longer possible\. Nothing was sent/);
      await confirmDialog(page).getByRole('button', { name: 'Close', exact: true }).click();
      await confirmDialog(page).waitFor({ state: 'detached' });
    } finally {
      await changed.undo();
    }
    assert.deepEqual(pxeWrites(from), []);
    assert.equal((await jobOf(running)).can?.takeover, true);
    await takeoverButton.waitFor({ timeout: 20_000 });
  });

  await t.check('Remote install: Enter twice on the confirmed takeover sends it once; the job stops for manual work', async () => {
    const from = lab.requests.length;
    await takeoverButton.click();
    await confirmDialog(page).waitFor();
    await page.keyboard.press('Tab');
    assert.equal((await focused(page)).action, 'confirm');
    await sleep(ARMED_MS);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await waitFor(async () => (await jobState(running)) === 'manual_takeover', 15_000, 'the job was not taken over');
    await sleep(1000);
    if (await confirmDialog(page).count()) await cancelWith(page, 'escape');   // the second Enter reached the button again
    assert.deepEqual(pxeWrites(from), [`POST /api/pxe/jobs/${running}/takeover`]);
    await runningPanel.getByText(/Automation stopped\. Simulation/).waitFor({ timeout: 15_000 });
  });

  await t.check('Remote install: Acknowledge (Admin) of a failed job asks and names it; the backdrop cancels; a double activation sends it once', async () => {
    // kvm_disconnect waits for the boot entry (chosen in its panel, as remote-install.cjs does), then fails in GRUB.
    const failed = await startedJob('OPT12', 'kvm_disconnect', job => job.can?.choose_boot, 'its boot menu');
    const panel = await jobPanel('OPT12', failed);
    await panel.getByRole('heading', { name: 'Choose the network boot entry' }).waitFor({ timeout: 60_000 });
    await panel.locator('label').filter({ hasText: /IPv4 Intel/ }).getByRole('radio').check();
    await panel.getByRole('button', { name: 'Select', exact: true }).click();
    const acknowledgeButton = panel.getByRole('button', { name: 'Acknowledge (Admin)', exact: true });
    await acknowledgeButton.waitFor({ timeout: 90_000 });
    assert.equal((await jobOf(failed)).needs_acknowledge, true);
    const from = lab.requests.length;
    await acknowledgeButton.click();
    const dialog = page.getByRole('alertdialog', { name: `Acknowledge the failed job for OPT12 (#${failed.slice(0, 8)})?` });
    await dialog.waitFor();
    assert.match((await accessible(dialog)).description, /This allows a new install job for OPT12\./);
    await cancelWith(page, 'backdrop');
    assert.deepEqual(pxeWrites(from), []);
    await acknowledgeButton.click();
    await confirmDialog(page).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await acknowledgeButton.waitFor({ state: 'detached', timeout: 15_000 });
    await sleep(500);
    assert.deepEqual(pxeWrites(from), [`POST /api/pxe/jobs/${failed}/acknowledge`]);
  });

  await t.check('Remote install: Cancel job on a draft asks and names it; Cancel keeps the draft; OK cancels it once', async () => {
    const draft = await pageFetch(page, 'POST', '/api/pxe/jobs', { computer_key: await computerKey('OPT14'), reboot_method: 'kvm_cad' });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    const id = draft.body.id;
    const panel = await jobPanel('OPT14', id);
    const cancelJob = panel.getByRole('button', { name: 'Cancel job', exact: true });
    await cancelJob.waitFor();
    const from = lab.requests.length;
    await cancelJob.click();
    const dialog = page.getByRole('alertdialog', { name: `Cancel the job for OPT14 (#${id.slice(0, 8)})?` });
    await dialog.waitFor();
    assert.match((await accessible(dialog)).description, /The automation stops before anything is installed/);
    await keyboardCancels(page, cancelJob);
    assert.equal(await jobState(id), 'draft');
    await cancelJob.click();
    await accept(page);
    await waitFor(async () => (await jobState(id)) === 'cancelled', 15_000, 'the draft was not cancelled');
    await sleep(500);
    assert.deepEqual(pxeWrites(from), [`POST /api/pxe/jobs/${id}/cancel`]);
  });

  // ── Unit window: Open <server> with unsaved unit edits (Tray 53 is on OPT53's floor in the one-place fixture) ─────
  await page.goto(`${origin}/?tab=racks&open=unit:u-tray53`);
  const unitWindow = page.locator('[data-window="unit"]');
  await unitWindow.locator('h2', { hasText: 'Tray 53' }).waitFor();
  const openOwner = unitWindow.locator('[data-action="open-owner-server"]');
  await openOwner.waitFor();
  const ownerServer = (await openOwner.innerText()).replace(/^Open\s+/, '').trim();
  const serverWindow = page.locator('[data-window="server"]');
  const notes = unitWindow.locator('#unit-form-notes');

  await t.check('Unit window: without unsaved edits Open <server> opens it at once; closing it returns to the unit', async () => {
    const from = lab.requests.length;
    await openOwner.click();
    await serverWindow.locator('h2', { hasText: ownerServer }).waitFor();
    assert.equal(await confirmDialog(page).count(), 0, 'nothing to lose: no question');
    await page.keyboard.press('Escape');
    await unitWindow.locator('h2', { hasText: 'Tray 53' }).waitFor();
    assert.deepEqual(writesSince(lab.requests, from), []);
  });

  await t.check('Unit window: with unsaved edits Open <server> asks and names both; keyboard and Cancel keep the window and the edit', async () => {
    const from = lab.requests.length;
    await notes.fill('F9a unsaved note');
    await openOwner.click();
    const dialog = page.getByRole('alertdialog', { name: `Discard your unsaved changes to Tray 53 and open ${ownerServer}?` });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, new RegExp(`Tray 53: unsaved changes[\\s\\S]*Opens ${ownerServer}[\\s\\S]*Your unsaved changes to Tray 53 are lost\\.`));
    await keyboardCancels(page, openOwner);
    await openOwner.click();
    await cancelWith(page, 'button');
    assert.equal(await notes.inputValue(), 'F9a unsaved note', 'the unsaved edit is kept');
    assert.equal(await serverWindow.count(), 0);
    assert.deepEqual(writesSince(lab.requests, from), []);
  });

  await t.check('Unit window: Discard and open opens the server once and saves nothing; the discarded edit is not brought back', async () => {
    const from = lab.requests.length;
    await openOwner.click();
    await confirmDialog(page).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await serverWindow.locator('h2', { hasText: ownerServer }).waitFor();
    await unitWindow.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await unitWindow.locator('h2', { hasText: 'Tray 53' }).waitFor();
    assert.notEqual(await notes.inputValue(), 'F9a unsaved note');
    assert.deepEqual(writesSince(lab.requests, from), [], 'opening the server saves nothing');
  });

  // ── SSH terminal (lazy chunk): a link in the terminal output asks before it opens ───────────────────────────────
  // No SSH session exists: the page is told OPT11 is reachable (GET /api/ssh/status answered here) and its terminal
  // socket is answered by this case (page.routeWebSocket, never connected to the fixture), which prints one OSC 8 link.
  const linkUrl = `${origin}/?tab=changelog`;
  const socket = { auth: 0, messages: 0 };
  await page.route('**/api/ssh/status*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    enabled: true, installed: true, available: true, key_source: 'system', system_ssh: { available: true }, key_exists: false,
    servers: [{ key: 'opt11', name: 'OPT11', host: 'opt11.test', approved_host: 'opt11.test', user: 'qa', allowed: true }] }) }));
  await page.routeWebSocket(/\/api\/ssh\/opt11\/terminal$/, ws => {
    ws.onMessage(message => {
      socket.messages += 1;
      if (!String(message).includes('"type":"auth"')) return;
      socket.auth += 1;
      ws.send(JSON.stringify({ type: 'status', state: 'connected' }));
      ws.send(JSON.stringify({ type: 'output', data: `Fixture terminal. Docs: \x1b]8;;${linkUrl}\x07OPEN-DOCS\x1b]8;;\x07\r\n$ ` }));
    });
  });
  await page.goto(`${origin}/?tab=ssh&server=opt11`);
  const linkText = page.locator('.xterm-rows span').filter({ hasText: 'OPEN-DOCS' }).first();
  await linkText.waitFor({ timeout: 30_000 });
  assert.equal(socket.auth, 1, 'the terminal socket was answered by this case, not by the fixture');
  // xterm finds a link when the pointer moves onto it: come from outside the link every time.
  const clickLink = async () => {
    const box = await linkText.boundingBox();
    await page.mouse.move(box.x + box.width + 120, box.y + box.height * 3, { steps: 2 });
    await page.mouse.move(box.x + 4, box.y + box.height / 2, { steps: 4 });
    await sleep(300);
    await page.mouse.click(box.x + 4, box.y + box.height / 2);
  };

  await t.check('SSH link: a terminal link asks with its address; Cancel and Escape open nothing; the terminal gets the focus back', async () => {
    const pages = lab.context.pages().length;
    await clickLink();
    const dialog = page.getByRole('alertdialog', { name: 'Open this link from the terminal in a new tab?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.ok(a11y.description.includes(linkUrl), 'the address is shown');
    assert.match(a11y.description, /comes from the server's terminal output/);
    assert.equal((await focused(page)).action, 'cancel');
    await cancelWith(page, 'button');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea')), true, 'focus back in the terminal');
    await clickLink();
    await cancelWith(page, 'escape');
    await sleep(500);
    assert.equal(lab.context.pages().length, pages, 'no tab opened');
  });

  await t.check('SSH link: Open link opens exactly one new tab at that address, also for a double click', async () => {
    const pages = lab.context.pages().length;
    const opened = lab.context.waitForEvent('page', { timeout: 15_000 }).catch(error => error);
    await clickLink();
    await confirmDialog(page).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).dblclick();   // trusted input: the tab opens inside the click (user activation)
    const tab = await opened;
    assert.ok(!(tab instanceof Error), 'a tab opened');
    await tab.waitForURL(url => url.href === linkUrl);
    await sleep(1000);
    assert.equal(lab.context.pages().length, pages + 1, 'exactly one tab');
    assert.equal(await tab.evaluate(() => window.opener), null, 'noopener');
    await tab.close();
  });

  // ── Add device (Dashboard): what stops an add is shown in the dialog; no device is created by this case ──────────
  await page.goto(`${origin}/?tab=dashboard`);
  const addDevice = page.locator('button.device-add');
  await addDevice.waitFor();
  const addDialog = page.getByRole('dialog', { name: 'Add device' });
  const addNotice = addDialog.locator('[data-notice-for="add-device"][role="alert"]');

  await t.check('Add device: a missing name or IP is shown in the dialog (role=alert) and nothing is sent', async () => {
    const from = lab.requests.length;
    await addDevice.click();
    await addDialog.waitFor();
    await addDialog.getByLabel('Display name', { exact: true }).fill('   ');
    await addDialog.getByLabel('IP address', { exact: true }).fill('192.0.2.170');
    await addDialog.getByRole('button', { name: 'Add device', exact: true }).click();
    await addNotice.waitFor();
    assert.equal(await addNotice.innerText(), 'Name and IP are required.');
    assert.equal(await addDialog.isVisible(), true, 'the dialog stays open');
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), true, 'focus stays in the dialog');
    assert.deepEqual(writesSince(lab.requests, from), []);
  });

  await t.check('Add device: a refused create shows "Failed to add device: <reason>" in the dialog; the form stays', async () => {
    let posted = 0;
    const refuse = route => {
      if (route.request().method() !== 'POST') return route.fallback();
      posted += 1;
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: 'Fixture: a device with this address already exists.' }) });
    };
    const devicesUrl = url => url.pathname === '/api/devices/' || url.pathname === '/api/devices';
    await page.route(devicesUrl, refuse);
    try {
      await addDialog.getByLabel('Display name', { exact: true }).fill('QA-F9A');
      await addDialog.getByRole('button', { name: 'Add device', exact: true }).click();
      await addNotice.filter({ hasText: 'Failed to add device' }).waitFor();
      assert.equal(await addNotice.innerText(), 'Failed to add device: Fixture: a device with this address already exists.');
      assert.equal(posted, 1, 'one request, answered by the simulated refusal');
      assert.equal(await addDialog.getByLabel('Display name', { exact: true }).inputValue(), 'QA-F9A', 'the form is kept');
      assert.equal(await addDialog.getByRole('button', { name: 'Add device', exact: true }).isDisabled(), false);
    } finally {
      await page.unroute(devicesUrl, refuse);
    }
    await addDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await addDialog.waitFor({ state: 'detached' });
  });

  // ── Racks › + Equipment: a refused equipment save is shown in the dialog (the save is answered here) ─────────────
  await page.goto(`${origin}/?tab=racks&rack=Rack-01`);
  await page.getByRole('button', { name: 'All racks' }).waitFor();
  if (await page.locator('button.edit-toggle').getAttribute('aria-pressed') !== 'true') await page.locator('button.edit-toggle').click();
  const equipmentModal = page.locator('div.fixed.inset-0.z-50').filter({ hasText: 'Add Equipment — Rack-01' });
  const equipmentNotice = equipmentModal.locator('[data-notice-for="add-equipment"][role="alert"]');
  const refuseSave = async (detail, run) => {
    let refused = 0;
    const handler = route => {
      if (route.request().method() !== 'PUT') return route.fallback();
      refused += 1;
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail }) });
    };
    await page.route('**/api/rack-items', handler);
    try { await run(); } finally { await page.unroute('**/api/rack-items', handler); }
    return refused;
  };

  await t.check('Add Equipment: a taken barcode or serial is shown in the dialog (role=alert), not in a browser alert; the dialog stays', async () => {
    const from = lab.requests.length;
    await page.getByRole('button', { name: 'Equipment', exact: true }).click();
    await equipmentModal.waitFor();
    await equipmentModal.locator('input[placeholder="e.g. SW-Lab-01"]').fill('F9A switch');
    await equipmentModal.locator('input[aria-label="U slot"]').fill('4');
    const refused = await refuseSave('This barcode or serial number already belongs to another item.', async () => {
      await equipmentModal.getByRole('button', { name: 'Add', exact: true }).click();
      await equipmentNotice.waitFor();
    });
    assert.equal(refused, 1);
    assert.equal(await equipmentNotice.innerText(), 'This barcode or serial number already belongs to another item.');
    assert.equal(await equipmentModal.isVisible(), true, 'the dialog stays open with the typed name');
    assert.equal(await equipmentModal.locator('input[placeholder="e.g. SW-Lab-01"]').inputValue(), 'F9A switch');
    assert.deepEqual(writesSince(lab.requests, from), [], 'nothing was saved');
  });

  await t.check('Add Equipment: a save refused as stale reloads the list and says so in the dialog', async () => {
    const from = lab.requests.length;
    const reloads = lab.requests.length;
    const refused = await refuseSave('Equipment changed in another session. Refresh, review its location, and try again.', async () => {
      await equipmentModal.getByRole('button', { name: 'Add', exact: true }).click();
      await equipmentNotice.filter({ hasText: 'reloaded' }).waitFor();
    });
    assert.equal(refused, 1);
    assert.equal(await equipmentNotice.innerText(), 'Equipment changed in another session. The equipment list was reloaded; review it and try again.');
    assert.ok(lab.requests.slice(reloads).some(r => r.method === 'GET' && new URL(r.url).pathname === '/api/rack-items'), 'the list was read again');
    assert.deepEqual(writesSince(lab.requests, from), [], 'nothing was saved');
    await page.keyboard.press('Escape');
    await equipmentModal.waitFor({ state: 'detached' });
  });
}
