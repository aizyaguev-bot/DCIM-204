// Step 1.4 (F9a): risky decisions go through the in-app ConfirmDialog (components/ConfirmDialog.jsx), results and
// errors through inline notices, and no native confirm()/alert() is left in the build.
// Microsoft Edge against the guarded preview on 47813 (temporary build, temporary data, FakePdu, simulated KVM and PXE;
// DCIM_FIXTURE_ONE_PLACE=1 and FIXTURE_PXE_HOLD=1 for a unit on a server's floor and a remote install that never moves).
// Every write the app may send is listed in WRITES; any other write is aborted and fails the case, and so does any
// native dialog. Failures and changed states are simulated with page.route (nothing reaches the fixture then).
import assert from 'node:assert/strict';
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
];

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

// The page's own fetch (it carries the session's CSRF header): another session's IN USE mark, or its release.
const kvmMark = (page, port, action, lease) => page.evaluate(async ([port, action, lease]) => {
  const response = await fetch(`/api/kvms/kvm1/ports/${port}/${action}`, lease
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lease }) } : { method: 'POST' });
  return { status: response.status, body: await response.json().catch(() => null) };
}, [port, action, lease]);

export default async function (t) {
  const build = buildFrontend(t);
  const preview = await startPreview(t, { port: PORT, dist: build.dir, env: { DCIM_FIXTURE_ONE_PLACE: '1', FIXTURE_PXE_HOLD: '1' } });
  const origin = preview.origin;
  const lab = await launchIsolated(t, { origin, allowWrites: WRITES });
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
}
