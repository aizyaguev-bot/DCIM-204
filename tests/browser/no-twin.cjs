// The 3D twin is switched off (twinLinks.js TWIN_ENABLED false; the backend serves /twin only with TWIN_ENABLED=1):
// no "3D twin" page in the bar or its menus, no "Show in 3D" on the Lab page, ?tab=twin opens the Lab page, and /twin/
// answers with it.
// Isolated local fixture only (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1, without TWIN_ENABLED).
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9741';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  try {
    const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await c.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch { /* ignore */ } });
    await c.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
    const login = await c.request.post(origin + '/api/auth/login', { data: { username: 'admin', password: 'test-password-123' } });
    assert.equal(login.status(), 200);
    assert.equal((await (await c.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    const page = await c.newPage();
    page.on('pageerror', e => errors.push(e.message));
    const lab = page.locator('.lab[data-view] [data-floor]').first();
    const words = () => page.locator('body').innerText();

    // the bar, its menus, and the More menu of a server and of a rack
    await page.goto(origin + '/?tab=lab&srv=opt11');
    await lab.waitFor({ timeout: 30000 });
    await page.locator('.dock[data-dock="server"]').waitFor();
    for (const open of [
      () => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Equipment' }),
      () => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Admin' }),
      () => page.locator('.dock .d-more'),
      () => page.locator('.map-rack h2 button').first(),
      () => page.locator('.dock[data-dock="rack"] .d-more'),
    ]) {
      await open().click();
      assert.doesNotMatch(await words(), /\b3D\b/i, 'nothing on the page or in its menus leads to the 3D twin');
      if (await page.locator('.k-pop').count()) await page.keyboard.press('Escape');
    }
    checks.push('no 3D twin in the bar, its menus, and the menus of a server and a rack');

    await page.goto(origin + '/?tab=twin&select=rack%3ARack-03');
    await lab.waitFor({ timeout: 30000 });
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'lab');
    assert.equal(await page.locator('iframe[title="3D Digital Twin"]').count(), 0, 'the twin frame never loads');
    checks.push('?tab=twin opens the Lab page, no 3D frame');

    const r = await c.request.get(origin + '/twin/index.html', { maxRedirects: 0 });
    assert.equal(r.status(), 307, `/twin/ redirects (got ${r.status()})`);
    assert.equal(r.headers()['location'], '/?tab=lab');
    checks.push('/twin/ redirects to the Lab page');

    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: e.message, checks, errors }, null, 2));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
