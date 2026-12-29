// Server moves where Lab Manager cannot see every port (QA 2026-11-10). The outlet and the console port belong to the
// floor, and a move never claims more than it checked. From the server's window and from the Lab page's details band.
//  1 KVM 01 does not answer and only the name of its port 1 is saved. OPT12, Swap with a server, "OPT14" asks the KVM once
//    and saves nothing until then; it says which ports were not checked and where to correct a name afterwards, and
//    neither the sentence nor the table promises a console port. Swap exchanges PDU 01 outlets 2 and 4 and leaves KVM 01
//    alone. The dialog that the map opens says the same.
//  2 An empty floor whose number has no outlet named free: Move asks which outlet feeds it ("Spare" on outlet 1 is not
//    taken as floor 4's, but can be chosen) and keeps the server's own outlet by default.
//  3 OPT22, Swap with "OPT24": the preview names the unit that goes along and Swap moves it in the same step
//    (units_follow); the PDU outlets swap and no PDU or KVM moves.
// Fixture: tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_KVM_DOWN=1 (KVM 01 does not answer), a
// fresh one per run; only fixture data is changed. No hardware.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8930';
const PASSWORD = 'test-password-123';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], passed = [];
  try {
    const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await c.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    // A request that was on its way while a route of the page was taken away has gone out already: continue() then refuses.
    await c.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue().catch(() => {}) : r.abort());
    assert.equal((await (await c.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    const login = await c.request.post(origin + '/api/auth/login', { data: { username: 'admin', password: PASSWORD } });
    assert.equal(login.status(), 200, 'admin signs in (DCIM_TEST_ACCOUNTS=1)');
    const csrf = (await login.json()).csrf_token;
    const get = async path => { const r = await c.request.get(origin + path); assert.equal(r.status(), 200, path); return r.json(); };
    assert.equal((await get('/api/kvms/kvm1/status')).reachable, false, 'KVM 01 does not answer (start the fixture with DCIM_FIXTURE_KVM_DOWN=1)');
    const devicesNow = () => get('/api/devices/');
    const labelsOf = async id => ((await devicesNow()).find(d => d.id === id) || {}).labels || {};
    const places = async () => (await devicesNow()).filter(d => d.kind === 'pdu' || d.kind === 'kvm').map(d => `${d.id}:${d.rack}:${d.notes || ''}`).sort();
    const devicePlaces = await places(), kvmBefore = await labelsOf('kvm1');
    const findItem = (doc, id) => { for (const [rack, list] of Object.entries(doc)) for (const item of list || []) if (item.id === id) return { rack, item }; return null; };

    const p = await c.newPage();
    p.on('pageerror', e => errors.push(e.message));
    p.on('dialog', d => { errors.push(`native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const dialog = p.locator('[data-dialog="server-move"]'), confirm = dialog.locator('[data-action="confirm-move"]');
    // The server in its window over the Power page, or in the band of the Lab page.
    async function open(tab, key) {
      await p.goto(origin + `/?tab=${tab}&srv=${key}`);
      const scope = tab === 'lab' ? p.locator('section.dock[data-dock="server"]') : p.locator('[data-window="server"]');
      await scope.locator('h2').filter({ hasText: new RegExp(`^${key.toUpperCase()}$`) }).waitFor();
      return scope;
    }
    async function more(scope, label) {
      await scope.getByRole('button', { name: /^More for / }).click();
      await p.getByRole('menu').getByRole('menuitem', { name: label, exact: true }).click();
      await dialog.waitFor();
    }
    async function pick(name) {
      const box = dialog.getByRole('combobox');
      await box.fill(name);
      await dialog.getByRole('option').first().waitFor();
      await box.press('Enter');
    }
    const says = text => dialog.getByText(text, { exact: true }).waitFor();
    // What the preview's table says, once it can be saved: { opt12: { place: [now, after], … } }.
    async function previewed() {
      await dialog.locator('[data-changes]:not([data-old])').waitFor({ timeout: 20000 });
      await dialog.locator('[data-action="confirm-move"]:not([disabled])').waitFor({ timeout: 20000 });
      return dialog.locator('[data-move-preview] tbody').evaluateAll(list => Object.fromEntries(list.map(t => [t.dataset.server,
        Object.fromEntries([...t.querySelectorAll('tr[data-what]')].map(r => [r.dataset.what, [...r.querySelectorAll('td')].map(d => d.innerText.trim())]))])));
    }
    async function apply() {
      const done = p.waitForResponse(r => r.url().endsWith('/api/devices/move-server') && !JSON.parse(r.request().postData() || '{}').dry_run);
      await confirm.click();
      const answer = await done;
      assert.equal(answer.status(), 200);
      await dialog.waitFor({ state: 'detached' });
      return answer.request().postDataJSON();
    }
    const cancel = async () => { await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await dialog.waitFor({ state: 'detached' }); };

    // ── 1. a swap while KVM 01 does not answer ──
    {
      const NOT_CHECKED = 'Not checked: KVM 01 ports 2, 3 and 4. It does not answer now, so its own port names are unknown and stay as they are. If one of them names a server that moves, correct that name afterwards in the window of the PDU or KVM.';
      const TAKES = 'Each takes over the place and the outlet of the other.';
      const window12 = await open('power', 'opt12');
      let reads = 0;   // the KVM answers late, so the wait for it is seen
      await p.route('**/api/kvms/kvm1/status', async r => { reads++; await sleep(1200); await r.continue().catch(() => {}); });
      await more(window12, 'Swap with a server');
      await pick('OPT14');
      await dialog.locator('[data-unchecked="reading"]').getByText('Reading the port names of KVM 01', { exact: true }).waitFor({ timeout: 20000 });
      assert.equal(await confirm.isDisabled(), true, 'nothing can be saved before the KVM was asked');
      const warning = dialog.locator('[data-unchecked=""]');
      await warning.waitFor({ timeout: 20000 });
      assert.ok(reads > 0, 'the dialog read KVM 01\'s status before it warned');
      assert.equal(await warning.innerText(), NOT_CHECKED, 'which ports, and where a name is corrected');
      assert.equal(await warning.getAttribute('role'), 'alert');
      await p.unroute('**/api/kvms/kvm1/status');
      const plan = await previewed();
      await says(TAKES);   // never the console port it could not check
      assert.deepEqual(plan, { opt12: { place: ['Rack-01, floor 2', 'Rack-01, floor 4'], outlet: ['PDU 01 outlet 2', 'PDU 01 outlet 4'] },
        opt14: { place: ['Rack-01, floor 4', 'Rack-01, floor 2'], outlet: ['PDU 01 outlet 4', 'PDU 01 outlet 2'] } }, 'no console port in the table either');
      assert.equal(await dialog.locator('[data-other]').count(), 0);
      await apply();
      const pdu1 = await labelsOf('pdu1');
      assert.deepEqual([pdu1['2'], pdu1['4']], ['OPT14', 'OPT12'], 'PDU 01 outlets 2 and 4 swapped');
      assert.deepEqual(await labelsOf('kvm1'), kvmBefore, 'KVM 01 names untouched (its ports were not checked)');
      assert.deepEqual(await places(), devicePlaces, 'no PDU or KVM moved');
      const last = await window12.locator('[data-last-change]').innerText();
      assert.match(last, /PDU 01 outlet 2: OPT12 to OPT14/);
      assert.doesNotMatch(last, /KVM/, 'what was done names no KVM port');
      // The same two on the map: Move, then the floor of OPT14.
      await (await open('lab', 'opt12')).locator('[data-action="move"]').click();
      await p.locator('section.dock[data-dock="ask"]').waitFor();
      await p.locator('[data-floor="Rack-01.2"][data-key="opt14"] .map-srv').click();
      await dialog.getByRole('heading', { name: 'Swap OPT12 and OPT14', exact: true }).waitFor();
      await previewed();
      assert.equal(await warning.innerText(), NOT_CHECKED);
      await says(TAKES);
      await cancel();
      passed.push('1 KVM 01 down: OPT12, Swap with a server, "OPT14" asks KVM 01 first and saves nothing meanwhile, then warns "Not checked: KVM 01 ports 2, 3 and 4" (role=alert, where to correct a name); the sentence and the table name the place and the outlet only; Swap exchanges PDU 01 outlets 2 and 4, KVM 01\'s names and every PDU and KVM stay; the dialog from the map says the same');
    }

    // ── 2. an empty floor whose number has no outlet named free: the dialog asks ──
    {
      const r = await c.request.patch(origin + '/api/devices/pdu5/labels', { data: { 1: 'Spare', 2: 'OPT52', 3: 'OPT53', 4: 'OPT54' }, headers: { 'X-DCIM-CSRF': csrf } });
      assert.equal(r.status(), 200, await r.text());   // OPT51 leaves Rack-05: its servers fill floors 1 to 3, floor 4 is free
      for (const tab of ['power', 'lab']) {
        const scope = await open(tab, 'opt33');
        if (tab === 'lab') await more(scope, 'Move to a place from a list');
        else await scope.getByRole('button', { name: 'Move', exact: true }).click();
        await dialog.getByRole('combobox', { name: 'Rack', exact: true }).selectOption('Rack-05');
        assert.equal(await dialog.locator('[data-floor-choice] input:checked').inputValue(), '4', 'the first free floor');
        const select = dialog.getByRole('combobox', { name: /^Outlet that feeds floor 4\b/ });
        assert.equal(await select.inputValue(), 'keep', '"Spare" on outlet 1 is not taken as floor 4\'s outlet: the server keeps its own');
        assert.equal(await dialog.locator('[data-outlet-hint]').innerText(), 'Lab Manager does not know which outlet feeds this floor. Choose it, or keep the one it has.');
        assert.ok((await select.locator('option').allInnerTexts()).some(t => /^PDU 05 outlet 1, named "Spare"/.test(t)), 'the spare outlet can still be chosen');
        assert.deepEqual((await previewed()).opt33.outlet, ['PDU 03 outlet 3', 'Stays']);
        await cancel();
      }
      passed.push('2 an empty floor 4 with "Spare" only on outlet 1: Move OPT33 to Rack-05 asks for the "Outlet that feeds floor 4", keeps the server\'s own by default and still offers PDU 05 outlet 1; from the window and from the band');
    }

    // ── 3. a swap from the band: the units move with their servers (units_follow) ──
    {
      const band22 = await open('lab', 'opt22');
      const sent = p.waitForRequest(r => r.url().endsWith('/api/devices/move-server') && r.method() === 'POST');
      await more(band22, 'Swap with a server from a list');
      await pick('OPT24');
      assert.equal((await sent).postDataJSON().units_follow, true, 'the preview asks for the units as well');
      await previewed();
      assert.equal(await dialog.getByLabel('Move the units on this floor with the server').isChecked(), true);
      assert.deepEqual(await dialog.locator('[data-moves-with]').allInnerTexts(), ['Switch 02 goes along to Rack-02, floor 4.']);
      assert.equal((await apply()).units_follow, true);
      const where = findItem(await get('/api/rack-items'), 'ci-2');
      assert.deepEqual([where.rack, where.item.u], ['Rack-02', 4], 'Switch 02 went to floor 4 with OPT22');
      assert.equal(where.item.tracking_history?.at(-1)?.note, 'Moved with its server in DCIM or 3D Twin');
      const pdu2 = await labelsOf('pdu2');
      assert.deepEqual([pdu2['2'], pdu2['4']], ['OPT24', 'OPT22'], 'PDU 02 outlets 2 and 4 swapped');
      assert.deepEqual(await places(), devicePlaces, 'no PDU or KVM moved');
      await band22.getByText('Rack-02, floor 4', { exact: true }).waitFor();
      await band22.locator('.d-units').getByText('Switch 02', { exact: true }).waitFor();
      passed.push('3 OPT22, Swap with "OPT24" from the band sends units_follow and says "Switch 02 goes along to Rack-02, floor 4."; Swap moves it with its history entry, the band shows it on the new floor, PDU 02 outlets 2 and 4 swap, no PDU or KVM moved');
    }
    assert.equal(errors.length, 0, errors.join('\n'));
  } finally {
    console.log(JSON.stringify({ passed }, null, 1));
    await Promise.race([browser.close(), sleep(15000)]);
  }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => process.exit());
