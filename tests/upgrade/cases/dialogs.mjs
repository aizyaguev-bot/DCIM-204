// Risky decisions go through the site's own question (components/ConfirmDialog.jsx), results and errors are said on the
// page, and no native confirm()/alert() is left in the build (step 1.4, F9a). A question names what it is about, starts on
// Cancel, keeps the focus, answers once, and looks again before it lets anything go: consoles in use, outlets (Power page,
// Lab page, PDU window), users, remote installs, text that is not saved, an SSH session, a link from a terminal.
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
import { choose, PAGES, shown, signIn } from '../lib/site.mjs';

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
  // The buttons of a message (its Undo, its Dismiss) come after the last one of the dialog.
  return { action: el?.dataset?.action || null, text: el?.textContent, inDialog: !!el?.closest('[role="alertdialog"], .lab-toasts') };
});

// Cancel has the focus first; Tab and Shift+Tab never leave the dialog; Escape cancels; the opener gets the focus back.
async function keyboardCancels(page, opener, dialog = confirmDialog(page)) {
  assert.equal((await focused(page)).text, 'Cancel', 'Cancel has the focus first');
  for (const key of [...Array(5).fill('Tab'), ...Array(5).fill('Shift+Tab')]) {
    await page.keyboard.press(key);
    assert.equal((await focused(page)).inDialog, true, `${key} keeps the focus inside the dialog`);
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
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

// Tab to the answer, then Enter twice at once.
async function enterTwice(page) {
  await page.keyboard.press('Tab');
  assert.equal((await focused(page)).action, 'confirm');
  await sleep(ARMED_MS);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
}

// The answer comes too late: the question says why, offers no second try and closes.
async function refused(page, why) {
  await accept(page);
  const refusal = confirmDialog(page).getByRole('alert');
  await refusal.waitFor();
  assert.match(await refusal.innerText(), why);
  assert.equal(await confirmButton(page).count(), 0, 'a refused decision cannot be confirmed again');
  await confirmDialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  await confirmDialog(page).waitFor({ state: 'detached' });
}

// A message at the edge of the page, read out by a screen reader (role=status).
async function said(page, text) {
  const message = page.getByRole('status').locator('.lab-toast').filter({ hasText: text });
  await message.waitFor();
  return message;
}

// Escape over something typed: the question says what would be lost, Cancel keeps it, the answer closes the dialog.
async function discards(page, dialog, impact, typed, value) {
  await page.keyboard.press('Escape');
  const ask = page.getByRole('alertdialog', { name: 'Close without saving?' });
  await ask.waitFor();
  assert.ok((await accessible(ask)).description.includes(impact), impact);
  await cancelWith(page, 'button');
  assert.equal(await typed(), value, 'what was typed is kept');
  await page.keyboard.press('Escape');
  await accept(page);
  await dialog.waitFor({ state: 'detached' });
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
  await page.goto(`${origin}/${PAGES.help.search}`);
  await signIn(page, 'admin');
  await shown(page, 'help');
  await page.reload();   // the sign-in answer carries the saved preferences; the status read after a reload has 5 s
  await page.getByText('Read every 5 seconds while a page is open.').waitFor();

  await t.check('the confirmation lives in the always-loaded entry and stays closed until something asks', async () => {
    const entry = build.files.find(file => file.path === build.entry);
    assert.ok(entry, 'the build has an entry script');
    const source = readFileSync(path.join(build.dir, build.entry), 'utf8');
    assert.match(source, /"data-dialog":"confirm"/, 'ConfirmDialog is part of the entry chunk');
    assert.equal(await confirmDialog(page).count(), 0);
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    t.measure('entry', { path: build.entry, bytes: entry.bytes, gzip9: entry.gzip9 });
  });

  // ── Consoles: a console on a port marked IN USE, and Mark all free ───────────────────────────────────────────────
  await page.goto(`${origin}/${PAGES.consoles.search}`);
  const kvm = page.locator('section[data-kvm="kvm1"]');
  const port = n => kvm.locator(`[data-row="kvm1:${n}"]`);
  const openConsole = port(1).locator('[data-action="open-console"]');
  const inPage = page.getByRole('dialog', { name: 'Console of OPT11', exact: true });
  const inUse = kvm.getByText('In use', { exact: true });
  await port(1).filter({ hasText: 'OPT11' }).waitFor();
  const otherMark = await kvmMark(page, 1, 'mark-in-use');   // another session works on OPT11
  assert.equal(otherMark.status, 200);
  await inUse.first().waitFor({ timeout: 20_000 });
  assert.equal(await openConsole.getAttribute('aria-label'), 'Open the console of OPT11, in use now');
  const popups = [];
  lab.context.on('page', popup => popups.push(popup));
  const consoleOpened = async from => {
    await waitFor(() => writesSince(lab.requests, from, /mark-in-use$/).length > 0, 10_000, 'no mark-in-use');
    await sleep(1500);
  };
  const closeConsoles = async () => {
    for (const popup of popups.splice(0)) await popup.close().catch(() => {});
    if (await inPage.count()) await inPage.locator('[data-action="close-console"]').click();
    await inPage.waitFor({ state: 'detached' });
  };
  const freed = from => waitFor(() => writesSince(lab.requests, from, /ports\/1\/mark-free$/).length === 1, 15_000, 'the console did not free its port');

  await t.check('KVM IN USE: an accessible alertdialog that names the port; Cancel focused, Tab stays inside, Escape cancels', async () => {
    const from = lab.requests.length;
    await openConsole.click();
    const dialog = page.getByRole('alertdialog', { name: 'Open the console of OPT11 on KVM 01?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.deepEqual([a11y.role, a11y.modal, a11y.name], ['alertdialog', 'true', 'Open the console of OPT11 on KVM 01?']);
    assert.match(a11y.description, /OPT11 \(P1\) on KVM 01/);
    assert.match(a11y.description, /is marked IN USE\. Someone else may be working on it now\./);
    await keyboardCancels(page, openConsole);
    assert.deepEqual(writesSince(lab.requests, from), [], 'nothing marked');
    assert.equal(popups.length + await inPage.count(), 0, 'nothing opened');
  });

  await t.check('KVM IN USE: Cancel, Enter on Cancel and the backdrop open and mark nothing, from the button, the line and a new tab', async () => {
    const from = lab.requests.length;
    for (const how of ['button', 'enter', 'backdrop']) {
      await openConsole.click();
      await cancelWith(page, how);
    }
    await port(1).getByText('OPT11', { exact: true }).click();
    await cancelWith(page, 'button');
    await choose(page, 'More for OPT11', 'tab');
    await cancelWith(page, 'escape');
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal(popups.length + await inPage.count(), 0);
  });

  await t.check('KVM IN USE: a port relabelled while the question is open is refused; nothing opens or marks', async () => {
    await openConsole.click();
    await confirmDialog(page).waitFor();
    const changed = await rewriteJson(page, '**/api/kvms/kvm1/status', json => ({
      ...json, ports: (json.ports || []).map(p => (p.number === 1 ? { ...p, label: 'OPT99' } : p)) }));
    const from = lab.requests.length;
    try {
      await waitFor(() => changed.served() > 0, 20_000, 'the page did not read the KVM again');
      await sleep(500);
      await refused(page, /Port 1 on KVM 01 is OPT99 now, not OPT11\. Nothing was opened/);
    } finally {
      await changed.undo();
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal(popups.length + await inPage.count(), 0);
    await port(1).filter({ hasText: 'OPT11' }).waitFor({ timeout: 20_000 });
  });

  await t.check('KVM IN USE: Open anyway opens one console in the page and marks the port once, even when clicked twice at once', async () => {
    const from = lab.requests.length;
    await openConsole.click();
    await confirmDialog(page).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await consoleOpened(from);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/ports/1/mark-in-use']);
    assert.deepEqual([popups.length, await inPage.count()], [0, 1], 'one console, in the page');
    await closeConsoles();
    await freed(from);
  });

  await t.check('KVM IN USE: Enter twice on Open anyway opens one console', async () => {
    const from = lab.requests.length;
    await openConsole.click();
    await confirmDialog(page).waitFor();
    await enterTwice(page);
    await consoleOpened(from);
    if (await confirmDialog(page).count()) await cancelWith(page, 'escape');
    assert.deepEqual([popups.length, await inPage.count()], [0, 1]);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/ports/1/mark-in-use']);
    await closeConsoles();
    await freed(from);
  });

  await t.check('KVM IN USE: "Open in a new tab" opens one tab inside the answer; a tab the browser refuses opens in the page', async () => {
    let from = lab.requests.length;
    await choose(page, 'More for OPT11', 'tab');
    await confirmDialog(page).waitFor();
    await enterTwice(page);
    await consoleOpened(from);
    assert.deepEqual([popups.length, await inPage.count()], [1, 0], 'a real key press: the tab opens inside the answer');
    assert.equal(new URL(popups[0].url()).pathname, '/api/kvms/kvm1/autologin');
    if (await confirmDialog(page).count()) await cancelWith(page, 'escape');
    if (await page.getByRole('menu').count()) await page.keyboard.press('Escape');   // the second Enter is back on the menu's button
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/ports/1/mark-in-use']);
    await closeConsoles();
    await freed(from);
    // Script clicks carry no user activation: a refused tab must still open the console.
    from = lab.requests.length;
    await choose(page, 'More for OPT11', 'tab');
    await confirmDialog(page).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await consoleOpened(from);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/ports/1/mark-in-use']);
    assert.equal(popups.length + await inPage.count(), 1, 'exactly one console');
    t.note(`a script double click on Open anyway opened ${popups.length ? 'a tab' : 'the console in the page (tab refused without user activation)'}`);
    await closeConsoles();
    await freed(from);
  });

  await t.check('Mark all free: names the ports in use; Cancel keeps them; a changed set clears nothing; the answer clears once', async () => {
    const more = kvm.getByRole('button', { name: 'More for KVM 01', exact: true });
    const markFree = () => choose(page, more, 'free');
    let from = lab.requests.length;
    await markFree();
    const dialog = page.getByRole('alertdialog', { name: 'Mark all ports of KVM 01 free?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, /Port 1, OPT11/);
    assert.match(a11y.description, /1 port in use/);
    await keyboardCancels(page, more);
    await markFree();
    await cancelWith(page, 'button');
    assert.deepEqual(writesSince(lab.requests, from), []);

    await markFree();
    await confirmDialog(page).waitFor();
    const third = await kvmMark(page, 3, 'mark-in-use');   // another session starts on OPT13 meanwhile
    assert.equal(third.status, 200);
    from = lab.requests.length;
    await refused(page, /The ports in use on KVM 01 changed\. Now: Port 1, OPT11; Port 3, OPT13\. Nothing was marked free/);
    assert.deepEqual(writesSince(lab.requests, from), [], 'a stale set clears nothing');

    await markFree();
    await confirmDialog(page).waitFor();
    assert.match((await accessible(confirmDialog(page))).description, /Port 1, OPT11[\s\S]*Port 3, OPT13[\s\S]*2 ports in use/);
    from = lab.requests.length;
    await accept(page);
    await confirmDialog(page).waitFor({ state: 'detached' });
    await said(page, 'KVM 01: every port shows as free now');
    await inUse.first().waitFor({ state: 'detached', timeout: 20_000 });
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/kvms/kvm1/mark-free']);
  });

  // ── Outlets: the Power page, the band of the Lab page, a server's Power, the PDU window and Turn on all outlets ──
  await page.goto(`${origin}/${PAGES.power.search}`);
  const outlet = n => page.locator(`[data-o="pdu1:${n}"]`);
  const outletIs = (n, state) => page.locator(`[data-o="pdu1:${n}"][aria-label*=", ${state}"]`).waitFor({ timeout: 20_000 });
  const band = page.locator('[data-dock="outlet"]');
  const power = action => band.locator(`[data-power="${action}"]`);
  await outlet(3).click();
  await band.getByRole('heading', { name: 'PDU 01, outlet 3' }).waitFor();
  assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on');

  await t.check('Power page: Off asks with the outlet, its state and the impact; keyboard and Cancel send nothing', async () => {
    const from = lab.requests.length;
    await power('off').click();
    const dialog = page.getByRole('alertdialog', { name: 'Power off OPT13 (PDU 01 outlet 3)?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.deepEqual([a11y.role, a11y.modal], ['alertdialog', 'true']);
    assert.match(a11y.description, /OPT13 \(PDU 01 outlet 3\), on now, \d+ W/);
    assert.match(a11y.description, /loses power immediately; unsaved work on it is lost/);
    assert.equal(await confirmButton(page).innerText(), 'Power off');
    await keyboardCancels(page, power('off'));
    for (const how of ['button', 'enter', 'backdrop']) {
      await power('off').click();
      await cancelWith(page, how);
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on', 'FakePdu unchanged');
  });

  await t.check('Power page: an outlet switched elsewhere while the question is open is refused; nothing is sent', async () => {
    await power('off').click();
    await confirmDialog(page).waitFor();
    const changed = await rewriteJson(page, '**/api/pdus/pdu1/status', json => ({
      ...json, outlets: json.outlets.map(o => (o.number === 3 ? { ...o, state: 'off' } : o)) }));
    const from = lab.requests.length;
    try {
      await refused(page, /^OPT13 \(PDU 01 outlet 3\) is off now\. Nothing was switched/);
      assert.ok(changed.served() > 0, 'the outlet was read again');
    } finally {
      await changed.undo();
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on', 'FakePdu unchanged');
    await outletIs(3, 'on');
  });

  // Until v2.48.0 "Power on" went without a question here, and an account could turn the others off. Now every switch asks.
  await t.check('Power page: Power off is sent once for a double activation; Power on and Cycle ask too', async () => {
    let from = lab.requests.length;
    await power('off').click();
    await confirmDialog(page).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await confirmDialog(page).waitFor({ state: 'detached' });
    await waitFor(async () => (await outletStates(page, origin, 'pdu1'))[3] === 'off', 10_000, 'outlet 3 did not switch off');
    await said(page, 'PDU 01 outlet 3 (OPT13) is off.');
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu1/outlets/3/power']);
    await outletIs(3, 'off');
    from = lab.requests.length;
    await power('on').click();
    await page.getByRole('alertdialog', { name: 'Power on OPT13 (PDU 01 outlet 3)?' }).waitFor();
    await cancelWith(page, 'button');
    assert.deepEqual(writesSince(lab.requests, from), [], 'Power on waits for the answer');
    await power('on').click();
    await accept(page);
    await waitFor(async () => (await outletStates(page, origin, 'pdu1'))[3] === 'on', 10_000, 'outlet 3 did not switch on');
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu1/outlets/3/power']);
    await outletIs(3, 'on');
    from = lab.requests.length;
    await power('cycle').click();
    const cycle = page.getByRole('alertdialog', { name: 'Power cycle OPT13 (PDU 01 outlet 3)?' });
    await cycle.waitFor();
    assert.match((await accessible(cycle)).description, /switched off and on again; unsaved work on it is lost/);
    await cancelWith(page, 'escape');
    assert.deepEqual(writesSince(lab.requests, from), []);
  });

  await t.check('Power page: a failed switch says its reason on the page, not in a browser alert', async () => {
    let failed = 0;
    const handler = route => { failed += 1; return route.fulfill(FIXTURE_FAILURE); };
    await page.route('**/api/pdus/pdu1/outlets/3/power', handler);
    try {
      await power('off').click();
      await accept(page);
      // FINDING: the reason was an alert beside the outlet that stayed until Dismiss. Now it is one of the messages at the
      // edge: read out politely (role=status) and gone after 15 seconds, so somebody who looks away never sees that the
      // switch failed (window/LabWindowProvider.jsx toast).
      const message = await said(page, 'Action failed: Fixture: the PDU did not answer');
      assert.equal(await message.getAttribute('data-tone'), 'error');
      assert.equal(failed, 1, 'one request, answered by the simulated failure');
      await message.getByRole('button', { name: 'Dismiss' }).click();
      await message.waitFor({ state: 'detached' });
    } finally {
      await page.unroute('**/api/pdus/pdu1/outlets/3/power', handler);
    }
    assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on', 'FakePdu unchanged');
  });

  await t.check('Lab page: an outlet in the band and a server’s Power ask the same way; keyboard and Cancel send nothing', async () => {
    const from = lab.requests.length;
    await page.goto(`${origin}/?tab=lab&open=dev:pdu1&port=3`);
    const off = page.locator('.dock[data-dock="pdu"] [data-power="off"]');
    await off.click();
    await page.getByRole('alertdialog', { name: 'Power off OPT13 (PDU 01 outlet 3)?' }).waitFor();
    await keyboardCancels(page, off);
    await page.goto(`${origin}/?tab=lab&srv=opt13`);
    const server = page.locator('.dock[data-dock="server"] [data-action="power"]');
    await server.click();
    await page.getByRole('menu').getByRole('menuitem', { name: 'Power off', exact: true }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Power off OPT13?' });
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /PDU 01 outlet 3[\s\S]*On, goes off[\s\S]*OPT13 loses power at once\. Unsaved work on it is lost\./);
    await keyboardCancels(page, server, dialog);
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    assert.equal((await outletStates(page, origin, 'pdu1'))[3], 'on', 'FakePdu unchanged');
  });

  await page.goto(`${origin}/?tab=power&open=dev:pdu3`);
  const pduWindow = page.locator('[data-window="pdu"]');
  const state = n => pduWindow.locator(`li[data-n="${n}"] .dv-state`);
  const more = pduWindow.getByRole('button', { name: 'More for PDU 03', exact: true });
  const turnOnAll = () => choose(page, more, 'turn-on-all');
  await state(2).filter({ hasText: 'On' }).waitFor();

  await t.check('PDU window: every switch asks (Power on too); Cancel sends nothing; a confirmed switch is sent once', async () => {
    let from = lab.requests.length;
    await choose(page, state(2), 'off');
    await page.getByRole('alertdialog', { name: 'Power off OPT32 (PDU 03 outlet 2)?' }).waitFor();
    await keyboardCancels(page, state(2));
    assert.deepEqual(writesSince(lab.requests, from), []);
    for (const number of [2, 4]) {
      await choose(page, state(number), 'off');
      await accept(page);
      await waitFor(async () => (await outletStates(page, origin, 'pdu3'))[number] === 'off', 10_000, `outlet ${number} did not switch`);
      await state(number).filter({ hasText: 'Off' }).waitFor({ timeout: 20_000 });
    }
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu3/outlets/2/power', 'POST /api/pdus/pdu3/outlets/4/power']);
    from = lab.requests.length;
    await choose(page, state(4), 'on');
    await page.getByRole('alertdialog', { name: 'Power on OPT34 (PDU 03 outlet 4)?' }).waitFor();
    await cancelWith(page, 'button');
    assert.deepEqual(writesSince(lab.requests, from), [], 'Power on asks in the PDU window, and Cancel sends nothing');
  });

  await t.check('Turn on all outlets: lists the outlets and needs "PDU 03" typed; missing or wrong text sends nothing', async () => {
    const from = lab.requests.length;
    await turnOnAll();
    const dialog = page.getByRole('alertdialog', { name: 'Turn on outlets 2, 4 of PDU 03?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, /Outlet 2, OPT32, off now[\s\S]*Outlet 4, OPT34, off now[\s\S]*2 outlets/);
    await keyboardCancels(page, more);
    await turnOnAll();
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
    await turnOnAll();
    await confirmDialog(page).waitFor();
    const changed = await rewriteJson(page, '**/api/pdus/pdu3/status', json => ({
      ...json, outlets: json.outlets.map(o => (o.number === 1 ? { ...o, state: 'off' } : o)) }));
    const from = lab.requests.length;
    try {
      await confirmDialog(page).locator('[data-confirm="phrase"]').fill('PDU 03');
      await refused(page, /^The outlets to turn on changed: now 1, 2, 4, not 2, 4\. Nothing was switched/);
    } finally {
      await changed.undo();
    }
    await sleep(500);
    assert.deepEqual(writesSince(lab.requests, from), []);
    const states = await outletStates(page, origin, 'pdu3');
    assert.deepEqual([states[1], states[2], states[4]], ['on', 'off', 'off'], 'FakePdu unchanged');
    await state(1).filter({ hasText: 'On' }).waitFor({ timeout: 20_000 });
  });

  await t.check('Turn on all outlets: one outlet failing (502) does not stop the other; the window says what happened to each', async () => {
    let failed = 0;
    const handler = route => { failed += 1; return route.fulfill(FIXTURE_FAILURE); };
    await page.route('**/api/pdus/pdu3/outlets/2/power', handler);
    const from = lab.requests.length;
    try {
      await turnOnAll();
      await page.getByRole('alertdialog', { name: 'Turn on outlets 2, 4 of PDU 03?' }).waitFor();
      await confirmDialog(page).locator('[data-confirm="phrase"]').fill('PDU 03');
      await accept(page);
      const notice = pduWindow.locator('[data-notice-for="turn-on-all"][role="alert"]');
      await notice.waitFor({ timeout: 15_000 });
      const text = await notice.innerText();
      assert.match(text, /Turn on all outlets: 1 of 2 outlets failed \(2\)\. Fixture: the PDU did not answer/);
      assert.match(text, /Outlet 2, OPT32: failed: Fixture: the PDU did not answer/);
      assert.match(text, /Outlet 4, OPT34: switched on/);
    } finally {
      await page.unroute('**/api/pdus/pdu3/outlets/2/power', handler);
    }
    assert.equal(failed, 1);
    assert.deepEqual(writesSince(lab.requests, from), ['POST /api/pdus/pdu3/outlets/4/power'], 'the other outlet was still switched');
    const states = await outletStates(page, origin, 'pdu3');
    assert.deepEqual([states[2], states[4]], ['off', 'on']);
  });

  await t.check('Turn on all outlets: a double click sends each outlet once; the result is announced (role=status); nothing left is a no-op', async () => {
    await state(4).filter({ hasText: 'On' }).waitFor({ timeout: 20_000 });
    let from = lab.requests.length;
    await turnOnAll();
    await page.getByRole('alertdialog', { name: 'Turn on outlet 2 of PDU 03?' }).waitFor();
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
    await state(2).filter({ hasText: 'On' }).waitFor({ timeout: 20_000 });
    from = lab.requests.length;
    await more.click();
    const entry = page.locator('.k-pop [data-item="turn-on-all"]');
    assert.equal(await entry.getAttribute('aria-disabled'), 'true');
    assert.match(await entry.innerText(), /Every outlet is on already/);
    await entry.click({ force: true });
    await sleep(500);
    assert.equal(await confirmDialog(page).count(), 0, 'nothing to turn on: no question');
    assert.deepEqual(writesSince(lab.requests, from), []);
    await page.keyboard.press('Escape');
  });

  // ── Users: every change of an account asks and names the user (a fake user made for this case) ───────────────────
  const created = await pageFetch(page, 'POST', '/api/users', { name: 'QA Dialogs', username: 'qadialogs', role: 'Viewer', password: 'qa-dialogs-only-1' });
  assert.equal(created.status, 201, 'the fixture user for the account checks');
  const userId = created.body.id;
  await page.goto(`${origin}/${PAGES.users.search}`);
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'qadialogs', exact: true }) });
  const role = row.getByRole('button', { name: /^Role for qadialogs: / });
  const roleIs = name => row.getByRole('button', { name: `Role for qadialogs: ${name}`, exact: true }).waitFor({ timeout: 10_000 });
  const statusIs = name => row.getByRole('cell', { name: new RegExp(`^${name}\\b`) }).waitFor();   // "Active temporary password"
  const actions = row.getByRole('button', { name: 'Actions for qadialogs', exact: true });
  const doTo = item => choose(page, actions, item);
  await roleIs('Viewer');
  const userWrites = from => writesSince(lab.requests, from, /\/api\/users\//);

  await t.check('Users: another role asks with the user and the impact; the keyboard and Cancel keep the saved role and send nothing', async () => {
    const from = lab.requests.length;
    await role.focus();
    await page.keyboard.press('ArrowUp');       // a stray arrow key changes nothing, also not in the open menu
    await page.keyboard.press('ArrowDown');
    await page.getByRole('menu', { name: 'Role for qadialogs' }).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    assert.equal(await confirmDialog(page).count(), 0);
    await choose(page, role, 'Operator');
    const dialog = page.getByRole('alertdialog', { name: 'Change qadialogs from Viewer to Operator?' });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, /QA Dialogs \(qadialogs\), Viewer, Active[\s\S]*Their sessions will end\./);
    await roleIs('Viewer');                     // the list shows the saved role while it asks
    await keyboardCancels(page, role);
    await choose(page, role, 'Admin');
    await cancelWith(page, 'button');
    await sleep(500);
    await roleIs('Viewer');
    assert.deepEqual(userWrites(from), []);
  });

  await t.check('Users: a user another admin changed while the question is open is refused; the list shows the change', async () => {
    await doTo('enabled');
    await page.getByRole('alertdialog', { name: 'Disable qadialogs?' }).waitFor();
    assert.equal((await pageFetch(page, 'PATCH', `/api/users/${userId}`, { role: 'Operator' })).status, 200, 'another admin changes the role');
    const from = lab.requests.length;
    await refused(page, /^qadialogs was changed by someone else meanwhile \(now Operator, active\)\. Nothing was changed/);
    assert.deepEqual(userWrites(from), [], 'Disable was not sent');
    await roleIs('Operator');                   // the list was read again
    await statusIs('Active');
  });

  await t.check('Users: a confirmed role change and Disable / Enable are sent once each', async () => {
    const from = lab.requests.length;
    await choose(page, role, 'Viewer');
    await page.getByRole('alertdialog', { name: 'Change qadialogs from Operator to Viewer?' }).waitFor();
    await accept(page);
    await said(page, 'qadialogs is now Viewer.');
    await roleIs('Viewer');
    await doTo('enabled');
    await accept(page);
    await statusIs('Disabled');
    await doTo('enabled');
    await page.getByRole('alertdialog', { name: 'Enable qadialogs?' }).waitFor();
    await accept(page);
    await statusIs('Active');
    assert.deepEqual(userWrites(from), [`PATCH /api/users/${userId}`, `PATCH /api/users/${userId}`, `PATCH /api/users/${userId}`]);
  });

  await t.check('Users: End sessions is sent once for a double activation and reports its result (role=status)', async () => {
    const from = lab.requests.length;
    await doTo('sessions');
    await page.getByRole('alertdialog', { name: 'End every session of qadialogs?' }).waitFor();
    await sleep(ARMED_MS);
    await confirmButton(page).evaluate(button => { button.click(); button.click(); });
    await said(page, 'qadialogs: 0 sessions ended.');
    await sleep(500);
    assert.deepEqual(userWrites(from), [`POST /api/users/${userId}/end-sessions`]);
  });

  await t.check('Users: Reset password asks, then shows the one-time password; Remove asks, Cancel keeps the user, OK removes it once', async () => {
    let from = lab.requests.length;
    await row.getByRole('button', { name: 'Reset password of qadialogs', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Reset the password for qadialogs?' }).waitFor();
    await cancelWith(page, 'backdrop');
    assert.deepEqual(userWrites(from), []);
    await doTo('password');
    await accept(page);
    const temporary = page.getByRole('dialog', { name: 'Temporary password for qadialogs', exact: true });
    await temporary.waitFor();
    assert.match(await temporary.locator('code').innerText(), /^\S{16,}$/);
    await temporary.getByRole('button', { name: 'Done', exact: true }).click();
    await temporary.waitFor({ state: 'detached' });
    assert.deepEqual(userWrites(from), [`POST /api/users/${userId}/reset-password`]);
    from = lab.requests.length;
    await doTo('remove');
    const dialog = page.getByRole('alertdialog', { name: 'Remove qadialogs?' });
    await dialog.waitFor();
    assert.match((await accessible(dialog)).description, /The account is deleted and its sessions end; they can no longer sign in\./);
    await cancelWith(page, 'enter');
    assert.equal(await row.count(), 1);
    await doTo('remove');
    await accept(page);
    await row.waitFor({ state: 'detached' });
    assert.deepEqual(userWrites(from), [`DELETE /api/users/${userId}`]);
  });

  // ── Remote install (simulated jobs made through the API): manual takeover, Acknowledge (Admin), Cancel job ────────
  const pxeWrites = from => writesSince(lab.requests, from, /\/api\/pxe\//);
  const jobOf = async id => (await page.request.get(`${origin}/api/pxe/jobs/${id}`)).json();
  const jobState = async id => (await jobOf(id)).state;
  const computerKey = async name => {
    const list = await (await page.request.get(`${origin}/api/pxe/computers`)).json();
    return (Array.isArray(list) ? list : list.computers || []).find(c => c.name === name)?.key;
  };
  // A simulated job, started like the start dialog does (the fixture user's own password).
  const startedJob = async (name, scenario, ready, what) => {
    const made = await pageFetch(page, 'POST', '/api/pxe/jobs', { computer_key: await computerKey(name), reboot_method: 'kvm_cad', sim_scenario: scenario });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const started = await pageFetch(page, 'POST', `/api/pxe/jobs/${made.body.id}/start`, { password: PREVIEW_PASSWORD, reason: 'F9a dialogs check (simulated)' });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    await waitFor(async () => ready(await jobOf(made.body.id)), 90_000, `the ${name} job did not reach ${what}`);
    return made.body.id;
  };
  // An open job is a page of its own, with an address.
  const jobPage = async (name, id) => {
    await page.goto(`${origin}/${PAGES.pxe.search}&show=${id}`);
    await page.getByRole('heading', { level: 1, name: `Install on ${name}`, exact: true }).waitFor();
    return page.getByRole('main');
  };
  const running = await startedJob('OPT13', 'happy', job => job.can?.takeover && job.can?.choose_boot, 'its boot menu');
  const runningJob = await jobPage('OPT13', running);
  const takeoverButton = runningJob.getByRole('button', { name: 'Manual takeover (simulation)', exact: true });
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
      await refused(page, /^The job for OPT13 is .+ now; this is no longer possible\. Nothing was sent/);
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
    await enterTwice(page);
    await waitFor(async () => (await jobState(running)) === 'manual_takeover', 15_000, 'the job was not taken over');
    await sleep(1000);
    if (await confirmDialog(page).count()) await cancelWith(page, 'escape');   // the second Enter reached the button again
    assert.deepEqual(pxeWrites(from), [`POST /api/pxe/jobs/${running}/takeover`]);
    await runningJob.getByText('Taken over by hand', { exact: true }).waitFor({ timeout: 15_000 });
  });

  await t.check('Remote install: Acknowledge (Admin) of a failed job asks and names it; the backdrop cancels; a double activation sends it once', async () => {
    // kvm_disconnect waits for the boot entry (chosen on its page, as remote-install.cjs does), then fails in GRUB.
    const failed = await startedJob('OPT12', 'kvm_disconnect', job => job.can?.choose_boot, 'its boot menu');
    const job = await jobPage('OPT12', failed);
    const entry = job.getByRole('list', { name: 'Options on screen' }).getByRole('button', { name: /IPv4 Intel/ });
    await entry.waitFor({ timeout: 60_000 });
    await sleep(ARMED_MS);
    await entry.click();
    const acknowledgeButton = job.getByRole('button', { name: 'Acknowledge (Admin)', exact: true });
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
    const cancelJob = (await jobPage('OPT14', id)).getByRole('button', { name: 'Cancel job', exact: true });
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

  // ── Unit window: leaving it with text that is not saved (Tray 53 is on OPT53's floor in the one-place fixture) ────
  await page.goto(`${origin}/${PAGES.inventory.search}&open=unit:u-tray53`);
  const unitWindow = page.locator('[data-window="unit"]');
  await unitWindow.locator('h2', { hasText: 'Tray 53' }).waitFor();
  const openOwner = unitWindow.locator('[data-action="open-owner-server"]');
  await openOwner.waitFor();
  const ownerServer = (await openOwner.innerText()).trim();
  const serverWindow = page.locator('[data-window="server"]');
  const notes = unitWindow.locator('[data-detail="notes"]');
  const writeNote = async text => {
    await unitWindow.locator('[data-edit="notes"]').click();
    await notes.fill(text);
  };

  await t.check('Unit window: without unsaved edits the server of its floor opens at once; closing it returns to the unit', async () => {
    const from = lab.requests.length;
    await openOwner.click();
    await serverWindow.locator('h2', { hasText: ownerServer }).waitFor();
    assert.equal(await confirmDialog(page).count(), 0, 'nothing to lose: no question');
    await page.keyboard.press('Escape');
    await unitWindow.locator('h2', { hasText: 'Tray 53' }).waitFor();
    assert.deepEqual(writesSince(lab.requests, from), []);
  });

  await t.check('Unit window: with unsaved edits the server, the map and Close ask and name the unit; keyboard and Cancel keep the window and the edit', async () => {
    const from = lab.requests.length;
    await writeNote('F9a unsaved note');
    await openOwner.click();
    const dialog = page.getByRole('alertdialog', { name: `Discard your unsaved changes to Tray 53 and open ${ownerServer}?` });
    await dialog.waitFor();
    const a11y = await accessible(dialog);
    assert.match(a11y.description, new RegExp(`Tray 53: unsaved changes[\\s\\S]*Opens ${ownerServer}[\\s\\S]*Your unsaved changes to Tray 53 are lost\\.`));
    await keyboardCancels(page, openOwner);
    await openOwner.click();
    await cancelWith(page, 'button');
    await unitWindow.locator('[data-action="show-on-map"]').click();
    await page.getByRole('alertdialog', { name: 'Discard your unsaved changes to Tray 53?' }).waitFor();
    await cancelWith(page, 'escape');
    await unitWindow.getByRole('button', { name: 'Close', exact: true }).click();
    const close = page.getByRole('alertdialog', { name: 'Close without saving?' });
    await close.waitFor();
    assert.match((await accessible(close)).description, /You changed the notes of Tray 53 and did not save it\./);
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
    assert.doesNotMatch(await unitWindow.locator('[data-field="notes"]').innerText(), /F9a unsaved note/);
    assert.deepEqual(writesSince(lab.requests, from), [], 'opening the server saves nothing');
  });

  // ── SSH terminal (lazy chunk): a link in the terminal output, and leaving a session, ask first ───────────────────
  // No SSH session exists: the page is told OPT11 is reachable (GET /api/ssh/status answered here) and its terminal
  // socket is answered by this case (page.routeWebSocket, never connected to the fixture), which prints one OSC 8 link.
  const linkUrl = `${origin}/${PAGES.changelog.search}`;
  const socket = { auth: 0, messages: 0, closed: 0 };
  await page.route('**/api/ssh/status*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    enabled: true, installed: true, available: true, key_source: 'system', system_ssh: { available: true }, key_exists: false,
    servers: [{ key: 'opt11', name: 'OPT11', host: 'opt11.test', approved_host: 'opt11.test', user: 'qa', allowed: true }] }) }));
  await page.routeWebSocket(/\/api\/ssh\/opt11\/terminal$/, ws => {
    ws.onClose(() => { socket.closed += 1; });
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

  await t.check('SSH terminal: leaving an open session asks; Cancel keeps the session, the answer ends it once', async () => {
    const back = page.getByRole('link', { name: 'Back to the server', exact: true });
    await back.click();
    const dialog = page.getByRole('alertdialog', { name: 'Leave the terminal of OPT11?' });
    await dialog.waitFor();
    assert.match((await accessible(dialog)).description, /The SSH session ends, and a program that still runs in it may stop\./);
    await keyboardCancels(page, back);
    assert.equal(socket.closed, 0, 'the session goes on');
    assert.equal(await page.locator('[data-page="ssh-terminal"] [data-phase="connected"]').count(), 1);
    await back.click();
    await accept(page);
    await page.locator('.dock[data-dock="server"]').getByRole('heading', { name: 'OPT11' }).waitFor();
    await waitFor(() => socket.closed === 1, 10_000, 'the session did not end');
  });

  // ── Equipment, Add: what stops an add is said in the dialog; nothing is added by this case ───────────────────────
  await page.goto(`${origin}/${PAGES.inventory.search}`);
  await shown(page, 'inventory');
  const add = page.locator('[data-action="add"]');
  const addPdu = page.getByRole('dialog', { name: 'Add a PDU', exact: true });
  const pduField = name => addPdu.locator(`[name="${name}"]`);
  const addButton = addPdu.getByRole('button', { name: 'Add PDU', exact: true });

  await t.check('Add a PDU: a missing name or address is said at its field (role=alert), which gets the focus; nothing is sent', async () => {
    const from = lab.requests.length;
    await choose(page, add, 'pdu');
    await addPdu.waitFor();
    for (const [name, value, text] of [['name', '   ', 'Type a name for the PDU.'], ['ip', '', 'Type the address of the PDU.']]) {
      await pduField(name).fill(value);
      await addButton.click();
      await addPdu.getByRole('alert').filter({ hasText: text }).waitFor();
      assert.equal(await addPdu.getByRole('alert').count(), 1);
      assert.equal(await pduField(name).evaluate(el => el === document.activeElement), true, `the focus is on ${name}`);
      assert.equal(await pduField(name).getAttribute('aria-invalid'), 'true');
      if (name === 'name') await pduField('name').fill('QA-F9A');
    }
    assert.equal(await addPdu.isVisible(), true, 'the dialog stays open');
    assert.deepEqual(writesSince(lab.requests, from), []);
  });

  await t.check('Add a PDU: a refused add says the reason in the dialog and keeps the form; Escape asks before it is lost', async () => {
    let posted = 0;
    const refuse = route => {
      if (route.request().method() !== 'POST') return route.fallback();
      posted += 1;
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: 'Fixture: a device with this address already exists.' }) });
    };
    const devicesUrl = url => url.pathname === '/api/devices/' || url.pathname === '/api/devices';
    await pduField('ip').fill('192.0.2.170');
    await page.route(devicesUrl, refuse);
    try {
      await addButton.click();
      const notice = addPdu.locator('[data-notice-for="add-device"][role="alert"]');
      await notice.waitFor();
      assert.equal(await notice.innerText(), 'The PDU was not added: Fixture: a device with this address already exists.');
      assert.equal(posted, 1, 'one request, answered by the simulated refusal');
      assert.deepEqual([await pduField('name').inputValue(), await pduField('ip').inputValue()], ['QA-F9A', '192.0.2.170'], 'the form is kept');
      assert.equal(await addButton.isDisabled(), false);
    } finally {
      await page.unroute(devicesUrl, refuse);
    }
    await discards(page, addPdu, 'The new PDU is not added yet.', () => pduField('name').inputValue(), 'QA-F9A');
  });

  const addUnit = page.getByRole('dialog', { name: 'Add a unit', exact: true });
  const unitField = name => addUnit.locator(`[data-field="${name}"]`);
  const confirmUnit = addUnit.locator('[data-action="confirm-add-unit"]');
  const refuseSave = async (detail, run) => {
    let saves = 0;
    const handler = route => {
      if (route.request().method() !== 'PUT') return route.fallback();
      saves += 1;
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail }) });
    };
    await page.route('**/api/rack-items', handler);
    try { await run(); } finally { await page.unroute('**/api/rack-items', handler); }
    return saves;
  };

  await t.check('Add a unit: a taken serial number is said at its field (role=alert) with the unit that has it; the dialog stays', async () => {
    const from = lab.requests.length;
    await choose(page, add, 'unit');
    await addUnit.waitFor();
    await unitField('name').fill('F9A switch');
    await addUnit.locator('[data-place="Rack-05.4"]').click();
    for (const [serial, text] of [['F9A-SERIAL', 'This barcode or serial number already belongs to another item.'], ['TEST-001', 'Switch 01 in Rack-01, floor 2 has this serial number.']]) {
      await unitField('serial_number').fill(serial);
      const saves = await refuseSave('This barcode or serial number already belongs to another item.', async () => {
        await confirmUnit.click();
        await addUnit.getByRole('alert').filter({ hasText: text }).waitFor();
      });
      assert.equal(saves, 1);
      assert.equal(await unitField('serial_number').getAttribute('aria-invalid'), 'true');
    }
    assert.equal(await unitField('name').inputValue(), 'F9A switch', 'the dialog stays open with the typed name');
    assert.deepEqual(writesSince(lab.requests, from), [], 'nothing was saved');
  });

  await t.check('Add a unit: a save refused as stale is said in the dialog; the list is read again for every try', async () => {
    await unitField('serial_number').fill('F9A-SERIAL-2');
    const from = lab.requests.length;
    const saves = await refuseSave('Equipment changed in another session. Refresh, review its location, and try again.', async () => {
      await confirmUnit.click();
      const notice = addUnit.getByRole('alert').filter({ hasText: 'The unit was not added' });
      await notice.waitFor();
      // FINDING: "Refresh, review its location, and try again" are the server's words. A refresh loses what was typed, and
      // pressing Add again is enough, because the list is read again for every try. v2.48.0 said so (units/AddUnitDialog.jsx).
      assert.match(await notice.innerText(), /^The unit was not added: Equipment changed in another session\./);
    });
    assert.equal(saves, 1);
    assert.ok(lab.requests.slice(from).some(r => r.method === 'GET' && new URL(r.url).pathname === '/api/rack-items'), 'the list was read again');
    assert.deepEqual(writesSince(lab.requests, from), [], 'nothing was saved');
    await discards(page, addUnit, 'The new unit is not added yet.', () => unitField('name').inputValue(), 'F9A switch');
  });
}
