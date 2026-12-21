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
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';

const PORT = 47813;
const WRITES = [
  /^POST \/api\/auth\/login$/,
];

const confirmDialog = page => page.locator('[data-dialog="confirm"]');

async function signIn(page, origin, username) {
  await page.goto(`${origin}/?tab=dashboard`);
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PREVIEW_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
}

export default async function (t) {
  const build = buildFrontend(t);
  const preview = await startPreview(t, { port: PORT, dist: build.dir, env: { DCIM_FIXTURE_ONE_PLACE: '1', FIXTURE_PXE_HOLD: '1' } });
  const lab = await launchIsolated(t, { origin: preview.origin, allowWrites: WRITES });
  const page = await lab.newPage();
  const version = await (await page.request.get(`${preview.origin}/api/version`)).json();
  assert.equal(version.version, 'LOCAL PREVIEW - TEST DATA', 'the isolated preview only');
  await signIn(page, preview.origin, 'admin');

  await t.check('the confirmation lives in the always-loaded entry and stays closed until something asks', async () => {
    const entry = build.files.find(file => file.path === build.entry);
    assert.ok(entry, 'the build has an entry script');
    const source = readFileSync(path.join(build.dir, build.entry), 'utf8');
    assert.match(source, /"data-dialog":"confirm"/, 'ConfirmDialog is part of the entry chunk');
    assert.equal(await confirmDialog(page).count(), 0);
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    t.measure('entry', { path: build.entry, bytes: entry.bytes, gzip9: entry.gzip9 });
  });
}
