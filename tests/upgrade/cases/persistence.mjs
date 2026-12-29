// "Keep me signed in" and the end of a session. The box starts unticked everywhere (the page, the lab display, a new
// account, after a session has ended), says what it does and is sent as it stands. A session that ends, in this tab or in
// another one, puts a fresh sign-in over the page. Microsoft Edge on 47811; the forms get answers made up in the page.
import assert from 'node:assert/strict';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';
import { account, signOut } from '../lib/site.mjs';

const remember = scope => scope.getByRole('checkbox', { name: 'Keep me signed in', exact: true });
const viewerHeading = "Lab display signed out — sign in with the lab's Viewer account";
const signInAgain = page => page.getByRole('dialog', { name: 'Sign in to Lab Manager again', exact: true });
const read = response => route => route.request().method() === 'GET' ? route.fulfill(response()) : route.fallback();

export default async function persistence(t) {
  const { origin } = await startPreview(t, { port: 47811, accounts: true, dist: buildFrontend(t).dir });
  const { context, newPage } = await launchIsolated(t, {
    engine: 'msedge', origin,
    allowWrites: [/^POST \/api\/auth\/(login|register|logout)$/],
    expectConsole: [/^Failed to load resource: the server responded with a status of 401\b/],
  });

  // Use a disposable Viewer session for background reads. The forms below post only to in-memory routes.
  const login = await context.request.post(`${origin}/api/auth/login`, {
    data: { username: 'viewer', password: PREVIEW_PASSWORD },
  });
  assert.equal(login.status(), 200);
  const identity = await login.json();
  const status = { mode: 'accounts', registration_enabled: true, setup_required: false };
  const signedOut = { ...status, user: null, csrf_token: null };
  const signedIn = { ...status, ...identity };

  for (const width of [390, 1440]) {
    for (const display of [false, true]) {
      const label = `${display ? 'display' : 'standard'} ${width}px`;
      await t.check(`${label}: unchecked by default, explicit login booleans and conditional help`, async () => {
        const page = await newPage();
        const sent = [], help = [];
        try {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
          await page.route(`${origin}/api/auth/status`, read(() => ({ json: signedOut })));
          await page.route(`${origin}/api/auth/login`, route => {
            const req = route.request();
            sent.push({ method: req.method(), remember: req.postDataJSON().remember });
            return route.fulfill({ json: identity });
          });
          for (const optIn of [false, true]) {
            await page.goto(origin + (display ? '/?tab=display' : '/'));
            const box = remember(page);
            await box.waitFor();
            assert.equal(await box.isChecked(), false);
            if (display) await page.getByRole('heading', { name: viewerHeading, exact: true }).waitFor();
            if (optIn) await box.check();
            const text = await box.evaluate(el => el.ariaDescribedByElements[0].innerText);
            assert.match(text, optIn ? /renews while .*in use.*administrator can end it/i
              : display ? /tick this box to keep the wall display signed in/i : /unticked on a shared computer/i);
            assert.doesNotMatch(text, /until you sign out|lasts a year/i);
            help.push(text);
            await page.getByLabel('Username', { exact: true }).fill('viewer');
            await page.getByLabel('Password', { exact: true }).fill(PREVIEW_PASSWORD);
            await page.getByRole('button', { name: 'Sign in', exact: true }).click();
            await box.waitFor({ state: 'detached' });
          }
          assert.deepEqual(sent, [{ method: 'POST', remember: false }, { method: 'POST', remember: true }]);
          t.measure(label, { sent, help, viewerHeading: display });
        } finally { await page.close(); }
      });
    }
  }

  await t.check('Registration starts unchecked even after an opt-in on the other tab', async () => {
    const page = await newPage();
    try {
      const sent = [];
      await page.route(`${origin}/api/auth/status`, read(() => ({ json: signedOut })));
      await page.route(`${origin}/api/auth/register`, route => {
        const req = route.request();
        sent.push({ method: req.method(), remember: req.postDataJSON().remember });
        return route.fulfill({ status: 201, json: identity });
      });
      await page.goto(origin);
      await remember(page).check();
      await page.getByRole('tab', { name: 'Create account' }).click();
      assert.equal(await remember(page).isChecked(), false);
      await page.getByLabel('Full name').fill('Viewer');
      await page.getByLabel('Username').fill('viewer');
      await page.getByLabel('Password', { exact: true }).fill(PREVIEW_PASSWORD);
      await page.getByLabel('Confirm password').fill(PREVIEW_PASSWORD);
      await page.getByRole('button', { name: 'Create account' }).click();
      await remember(page).waitFor({ state: 'detached' });
      assert.deepEqual(sent, [{ method: 'POST', remember: false }]);
      t.measure('registration', sent);
    } finally { await page.close(); }
  });

  await context.clock.install();
  await context.clock.pauseAt(new Date(Date.now() + 60_000));
  await t.check('A polled API 401 opens a fresh unchecked dialog with username and password focus', async () => {
    const page = await newPage();
    try {
      const devices = `${origin}/api/devices/`;
      const ready = page.waitForResponse(devices);
      await page.goto(origin);
      assert.equal((await ready).status(), 200);
      await page.route(devices, read(() => ({ status: 401, json: { detail: 'Session ended' } })));
      const rejected = page.waitForResponse(devices);
      await context.clock.fastForward(identity.user.preferences.refresh_seconds * 1000);
      const code = (await rejected).status();
      assert.equal(code, 401);
      const dialog = signInAgain(page);
      await dialog.getByRole('alert').filter({ hasText: 'Your session ended:' }).waitFor();
      assert.equal(await dialog.getByLabel('Username').inputValue(), 'viewer');
      assert.equal(await dialog.getByLabel('Password', { exact: true }).evaluate(el => el === document.activeElement), true);
      const checked = await remember(dialog).isChecked();
      assert.equal(checked, false);
      t.measure('expiry', { code, checked, passwordFocused: true });
    } finally { await page.close(); }
  });

  await t.check('Signing out in one tab covers the other with the cross-tab notice', async () => {
    const first = await newPage(), second = await newPage();
    let current = signedIn;
    try {
      for (const page of [first, second]) {
        await page.route(`${origin}/api/auth/status`, read(() => ({ json: current })));
        await page.goto(origin);
        await account(page).waitFor();
      }
      await second.route(`${origin}/api/auth/logout`, route => {
        if (route.request().method() !== 'POST') return route.fallback();
        current = signedOut;
        return route.fulfill({ json: { ok: true } });
      });
      await signOut(second);
      await remember(second).waitFor();
      assert.equal(current.user, null);
      assert.equal(await second.getByRole('dialog').count(), 0);
      const dialog = signInAgain(first);
      const alert = dialog.getByRole('alert');
      await alert.waitFor();
      const message = await alert.innerText();
      assert.match(message, /^You signed out in another tab\. Sign in again to continue\./);
      assert.equal(await remember(dialog).isChecked(), false);
      t.measure('otherTab', message);
    } finally { await first.close(); await second.close(); }
  });
}
