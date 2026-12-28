// The Power page (?tab=power), on the isolated fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1):
// PW-1 every outlet of every PDU, and the total says "At least" when a PDU does not answer; PW-2 what is chosen is in the
// address, the arrows walk, Back and Escape close it and the focus returns to the outlet; PW-3 the filters and the bar's
// search; PW-4 naming: Enter saves, Undo takes it back, a name saved elsewhere while somebody types is shown first and
// the typed text stays, a second outlet of a server is said first, a cleared name comes back with Undo; PW-5 Off, Cycle
// and On ask first and name the server, the PDU and the outlet, and the page follows; PW-6 a Viewer sees everything and
// is told why nothing can be changed; PW-7 a phone: no sideways scroll, the sheet, its Close button. Names and outlets
// are put back. Only fixture data; no hardware.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8770';
const PASSWORD = 'test-password-123', MARKER = 'LOCAL PREVIEW - TEST DATA';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const checks = [], errors = [], cleanups = [];
  async function session(username, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    await context.addInitScript(marker => { try { localStorage.setItem('dcim.seenVersion', marker); } catch {} }, MARKER);
    await context.route('**/*', route => (route.request().url().startsWith(origin + '/') ? route.continue() : route.abort()));
    const login = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(login.status(), 200, `${username} login`);
    assert.equal((await (await context.request.get(origin + '/api/version')).json()).version, MARKER, 'Refuse any real lab environment');
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('dialog', d => { errors.push('unexpected browser dialog: ' + d.message()); d.dismiss().catch(() => {}); });
    return { context, page, csrf: (await login.json()).csrf_token };
  }
  const at = page => Object.fromEntries(new URL(page.url()).searchParams);
  const show = async (page, query = '') => { await page.goto(`${origin}/?tab=power${query}`); await page.locator('.pw-pdus').waitFor(); };
  const outlet = (page, pdu, n) => page.locator(`[data-o="${pdu}:${n}"]`);
  const band = (page, kind) => page.locator(`.pw-dock[data-dock="${kind}"]`);
  const focused = page => page.evaluate(() => document.activeElement?.dataset?.o || document.activeElement?.id || '');
  try {
    const admin = await session('admin'), { page } = admin, api = admin.context.request, headers = { 'X-DCIM-CSRF': admin.csrf };
    const setName = async (n, label) => { const r = await api.patch(origin + '/api/devices/direct-label', { headers, data: { device_id: 'pdu1', port: String(n), label } }); assert.equal(r.status(), 200, await r.text()); };
    // A cleared name may be saved as the default one, "Outlet 4".
    const nameOf = async n => ((await (await api.get(origin + '/api/devices/')).json()).find(d => d.id === 'pdu1').labels[n] || '').replace(/^Outlet \d+$/, '');
    const stateOf = async n => (await (await api.get(origin + '/api/pdus/pdu1/status')).json()).outlets.find(o => o.number === n).state;

    // ── PW-1 ──
    await show(page);
    assert.equal(await page.locator('.pw-pdu').count(), 7);
    assert.equal(await page.locator('.pw-o').count(), 28);
    const total = page.locator('.k-page-head > p');
    await total.filter({ hasText: /^At least .+ from 6 of 7 PDUs, 24 of 28 outlets on$/ }).waitFor();
    await page.locator('.pw-pdu').filter({ hasText: 'PDU 07' }).getByText('Not reachable', { exact: true }).waitFor();
    assert.equal(await outlet(page, 'pdu7', 1).getAttribute('data-kind'), 'unknown', 'an outlet that was not read is not called free or off');
    checks.push('PW-1 every outlet, the total says what it misses');

    // ── PW-2 ──
    await outlet(page, 'pdu1', 2).click();
    await band(page, 'outlet').getByRole('heading', { name: 'PDU 01, outlet 2' }).waitFor();
    assert.equal(at(page).focus, 'pdu1:2');
    await page.keyboard.press('ArrowRight');
    await band(page, 'outlet').getByRole('heading', { name: 'PDU 01, outlet 3' }).waitFor();
    await page.keyboard.press('ArrowDown');
    await band(page, 'outlet').getByRole('heading', { name: 'PDU 02, outlet 3' }).waitFor();
    assert.equal(at(page).focus, 'pdu2:3');
    await page.goBack();
    await band(page, 'overview').waitFor();
    assert.equal(at(page).focus, undefined, 'one Back closes it, however many outlets were looked at');
    await outlet(page, 'pdu1', 1).click();
    await page.keyboard.press('Escape');
    await band(page, 'overview').waitFor();
    assert.equal(await focused(page), 'pdu1:1', 'the focus returns to the outlet');
    await show(page, '&focus=pdu3:4');
    await band(page, 'outlet').getByRole('heading', { name: 'PDU 03, outlet 4' }).waitFor();
    checks.push('PW-2 a choice is in the address; the arrows, Back and Escape');

    // ── PW-3 ──
    await show(page);
    await page.locator('[data-filter="noreading"]').click();
    await band(page, 'found').getByRole('heading', { name: '4 outlets gave no reading' }).waitFor();
    assert.equal(at(page).show, 'noreading');
    await page.keyboard.press('/');
    await page.keyboard.type('opt12');
    await band(page, 'found').getByRole('heading', { name: '1 outlet for “opt12”' }).waitFor();
    assert.deepEqual([at(page).q, at(page).show], ['opt12', undefined], 'the search takes the place of the filter');
    await page.keyboard.press('Enter');
    await band(page, 'outlet').getByRole('heading', { name: 'PDU 01, outlet 2' }).waitFor();
    checks.push('PW-3 filters and the search');

    // ── PW-4 ──
    cleanups.push(() => setName(4, 'OPT14'));
    await setName(4, '');
    await show(page, '&focus=pdu1:4');
    const field = page.locator('#pw-name');
    await field.waitFor();
    await field.fill('Lamp');
    await field.press('Enter');
    const toast = page.locator('.lab-toasts > *').filter({ hasText: 'PDU 01 outlet 4 is named Lamp.' });
    await toast.waitFor();
    assert.equal(await nameOf(4), 'Lamp');
    await toast.getByRole('button', { name: 'Undo' }).click();
    await page.locator('.lab-toasts > *').filter({ hasText: 'has no name again' }).waitFor();
    assert.equal(await nameOf(4), '');
    await field.fill('My lamp');
    await setName(4, 'Their switch');
    await band(page, 'outlet').getByRole('alert').filter({ hasText: 'It was named Their switch meanwhile.' }).waitFor();
    assert.equal(await field.inputValue(), 'My lamp', 'the typed text stays');
    await field.press('Escape');
    await field.waitFor({ state: 'detached' });
    assert.equal(await nameOf(4), 'Their switch', 'nothing was overwritten');
    // A second outlet of a server is said before it is saved, and Enter only goes to the button that says it.
    await page.locator('[data-action="rename"]').click();
    await field.fill('OPT11');
    await band(page, 'outlet').getByRole('status').filter({ hasText: 'Saving makes this the second outlet of OPT11. Power off then switches both.' }).waitFor();
    await field.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.innerText), 'Save as its second outlet');
    await page.waitForTimeout(400);
    assert.equal(await nameOf(4), 'Their switch', 'nothing is saved yet');
    await page.locator('.pw-name').getByRole('button', { name: 'Cancel' }).click();
    // Clearing a name and taking that back: the server saves "Outlet 4" for no name, and expects that.
    await page.locator('[data-action="rename"]').click();
    await field.fill('');
    await field.press('Enter');
    const cleared = page.locator('.lab-toasts > *').filter({ hasText: 'The name of PDU 01 outlet 4 is cleared.' });
    await cleared.waitFor();
    assert.equal(await nameOf(4), '');
    await cleared.getByRole('button', { name: 'Undo' }).click();
    await page.locator('.lab-toasts > *').filter({ hasText: /has its old name again|Not undone/ }).waitFor();
    assert.equal(await nameOf(4), 'Their switch', 'Undo brings a cleared name back: ' + await page.locator('.lab-toasts').innerText());
    checks.push('PW-4 naming, Undo, and a name saved elsewhere meanwhile');

    // ── PW-5 ──
    cleanups.push(async () => { if (await stateOf(1) !== 'on') await api.post(origin + '/api/pdus/pdu1/outlets/1/power', { headers, data: { action: 'on' } }); });
    await show(page, '&focus=pdu1:1');
    const ask = async action => {
      await page.locator(`[data-power="${action}"]`).click();
      const dialog = page.locator('[data-dialog="confirm"]');
      await dialog.waitFor();
      const said = await dialog.innerText();
      for (const word of ['OPT11', 'PDU 01', 'outlet 1']) assert.ok(said.includes(word), `the question names ${word}: ${said}`);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'cancel', 'Cancel has the focus');
      return dialog;
    };
    let dialog = await ask('off');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await stateOf(1), 'on', 'nothing was switched');
    for (const [action, after] of [['off', 'off'], ['on', 'on'], ['cycle', 'on']]) {
      dialog = await ask(action);
      await page.waitForTimeout(500);
      await dialog.locator('[data-action="confirm"]').click();
      await page.locator('.lab-toasts > *').filter({ hasText: `is ${action === 'cycle' ? 'cycled' : action}.` }).waitFor();
      await page.waitForFunction(off => document.querySelector('[data-o="pdu1:1"]').hasAttribute('data-off') === off, after === 'off');
      assert.equal(await stateOf(1), after);
    }
    checks.push('PW-5 Off, On and Cycle ask first, and the page follows');

    // ── PW-6 ──
    const viewer = await session('viewer');
    await show(viewer.page, '&focus=pdu1:1');
    for (const action of ['off', 'cycle']) {
      const button = viewer.page.locator(`[data-power="${action}"]`);
      assert.deepEqual([await button.getAttribute('aria-disabled'), await button.getAttribute('title')], ['true', 'Needs the Operator role']);
      await button.click({ force: true });
    }
    assert.equal(await viewer.page.locator('[data-dialog]').count(), 0);
    assert.equal(await viewer.page.locator('#pw-name, [data-action="rename"]').count(), 0, 'no name field for a Viewer');
    checks.push('PW-6 a Viewer is told why');

    // ── PW-7 ──
    const phone = await session('operator', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await show(phone.page);
    const wide = () => phone.page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(await wide() <= 390, `no sideways scroll (${await wide()})`);
    await outlet(phone.page, 'pdu2', 2).tap();
    await band(phone.page, 'outlet').getByRole('heading', { name: 'PDU 02, outlet 2' }).waitFor();
    assert.ok(await wide() <= 390);
    const [cell, sheet, close] = [await outlet(phone.page, 'pdu2', 2).boundingBox(), await band(phone.page, 'outlet').boundingBox(), await phone.page.getByRole('button', { name: 'Close the details' }).boundingBox()];
    assert.ok(cell.y + cell.height <= sheet.y, 'the chosen outlet stays visible above the sheet');
    assert.ok(cell.height >= 44 && close.height >= 44 && close.width >= 44, 'large enough to touch');
    await phone.page.getByRole('button', { name: 'Close the details' }).tap();
    await band(phone.page, 'overview').waitFor();
    checks.push('PW-7 the phone');

    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: e.message, checks, errors }, null, 2));
    process.exitCode = 1;
  } finally {
    for (const undo of cleanups.reverse()) await undo().catch(e => { console.error('not put back: ' + e.message); process.exitCode = 1; });
    await browser.close();
  }
})();
