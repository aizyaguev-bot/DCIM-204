// Where a server stands: swap, move, pin, take over, choose ports and clear, as an Operator, from the server's window and
// from the Lab page's details band. (Moving on the map itself: selection-move.cjs.) Every change is previewed first, now
// and after, and saved as one request; the outlet and the console port belong to the FLOOR; no PDU or KVM ever moves.
//  1 swap with a server found by name; the map of a Viewer follows; Undo
//  2 move to a free floor: the outlet that is named for it is chosen and said why, else the server keeps its own; the console
//    port is a choice; two feeds; in a full rack nothing is chosen, because a taken floor means a swap
//  3 pin a server whose floor was only counted    4 take over a place: who loses it, and that there is no Undo
//  5 choose ports: a second feed, Undo            6 clear the location in ONE request, Undo, and back with Choose ports
//  7 servers with only a console port, and without any port    8 a floor two servers share: a button for each, nothing to save
//  9 removed servers are offered nowhere    10 a Viewer changes nothing (403); the dialog fits a phone
// 11 a plan that changed elsewhere is refused, every choice stays    12 a chosen outlet, or the chosen floor, is taken
//    meanwhile: said, and chosen again; never replaced and never turned into a swap unseen
// 13 the window stands before the PDUs and KVMs were read: until then nothing is called missing and nothing can be saved
// Fixture: tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1, a fresh one per run; only
// fixture data is changed, and put back. No hardware.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9680';
const PASSWORD = 'test-password-123';
const LIVE_MS = Number(process.env.LIVE_MS || 5000);
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], passed = [];
  async function session(username, viewport = { width: 1440, height: 1000 }) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    // A request that was on its way while a route of the page was taken away has gone out already: continue() then refuses.
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue().catch(() => {}) : route.abort());
    const login = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(login.status(), 200, `${username} signs in (DCIM_TEST_ACCOUNTS=1)`);
    assert.equal((await (await context.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    return { context, csrf: (await login.json()).csrf_token, username };
  }
  async function page(s, url) {
    const p = await s.context.newPage();
    p.on('pageerror', e => errors.push(`${s.username} ${url}: ${e.message}`));
    p.on('dialog', d => { errors.push(`native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    await p.goto(origin + url);
    return p;
  }

  try {
    const admin = await session('admin'), operator = await session('operator'), viewer = await session('viewer');
    const H = s => ({ 'X-DCIM-CSRF': s.csrf });
    const get = async path => { const r = await admin.context.request.get(origin + path); assert.equal(r.status(), 200, path); return r.json(); };
    const devicesNow = () => get('/api/devices/');
    const labelsOf = async id => ((await devicesNow()).find(d => d.id === id) || {}).labels || {};
    const setLabels = async (id, map) => { const r = await admin.context.request.patch(origin + `/api/devices/${id}/labels`, { data: map, headers: H(admin) }); assert.equal(r.status(), 200, await r.text()); };
    const locations = () => get('/api/devices/locations');
    const rowOf = async key => (await locations()).servers.find(s => s.key === key) || null;
    const portsOf = row => row ? { pdu: row.pdu.map(p => `${p.device_id}:${p.port}`), kvm: row.kvm.map(p => `${p.device_id}:${p.port}`), drawn: row.drawn } : null;
    const devicePlaces = async () => (await devicesNow()).filter(d => d.kind === 'pdu' || d.kind === 'kvm').map(d => `${d.id}:${d.rack}:${d.notes || ''}`).sort();
    assert.ok((await devicesNow()).some(d => d.id === 'pdu8'), 'Start the fixture with DCIM_FIXTURE_ONE_PLACE=1 (PDU-Rack-08 is missing)');
    // KVM 01's own port names (OPT11..OPT14) are read once, as the Lab page does, so a move sees its KVM ports.
    assert.equal((await get('/api/kvms/kvm1/status')).reachable, true);
    const placesBefore = await devicePlaces();
    const original = { pdu: {}, kvm1: await labelsOf('kvm1'), kvm2: await labelsOf('kvm2') };
    for (const id of ['pdu1', 'pdu2', 'pdu4', 'pdu5', 'pdu6']) original.pdu[id] = await labelsOf(id);

    // ── the server in its window over the Power page, and in the band of the Lab page ──
    const win = p => p.locator('[data-window="server"]'), band = p => p.locator('section.dock[data-dock="server"]');
    async function open(p, tab, key, name = key.toUpperCase()) {
      await p.goto(origin + `/?tab=${tab}&srv=${key}`);
      const scope = tab === 'lab' ? band(p) : win(p);
      await scope.locator('h2').filter({ hasText: new RegExp(`^${name}$`) }).waitFor();
      return scope;
    }
    async function more(p, scope, label) {
      await scope.getByRole('button', { name: /^More for / }).click();
      await p.getByRole('menu').getByRole('menuitem', { name: label, exact: true }).click();
    }
    const placeSays = (p, text) => win(p).locator('[data-place-text]').filter({ hasText: text }).waitFor({ timeout: LIVE_MS });

    // ── the move dialog ──
    const dialog = p => p.locator('[data-dialog="server-move"]');
    const titled = async (p, title) => { await dialog(p).getByRole('heading', { name: title, exact: true }).waitFor(); return dialog(p); };
    const confirmBtn = dlg => dlg.locator('[data-action="confirm-move"]');
    const rackOf = dlg => dlg.getByRole('combobox', { name: 'Rack', exact: true });
    const floorBtn = (dlg, n) => dlg.locator(`[data-floor-choice] input[value="${n}"]`);
    const floorOf = async dlg => { const on = dlg.locator('[data-floor-choice] input:checked'); return await on.count() ? on.inputValue() : null; };
    const floors = dlg => dlg.locator('[data-floor-choice] label').evaluateAll(list => list.map(l => l.innerText.replace(/\s+/g, ' ').trim()));
    const feedSelects = dlg => dlg.locator('[data-floor-outlet] select');
    const consoleSelect = dlg => dlg.locator('[data-floor-kvm] select');
    const cancel = async dlg => { await dlg.getByRole('button', { name: 'Cancel', exact: true }).click(); await dlg.waitFor({ state: 'detached' }); };
    // The preview's table: { opt11: { place: ["Rack-01, floor 1", "Rack-01, floor 3"], … } }, once it can be saved.
    async function previewed(dlg) {
      await dlg.locator('[data-move-preview] [data-changes]:not([data-old])').waitFor({ timeout: 20000 });
      await dlg.locator('.dlg-foot button.go:not([disabled])').waitFor({ timeout: 20000 });
      return dlg.locator('[data-move-preview] tbody').evaluateAll(list => Object.fromEntries(list.map(t => [t.dataset.server,
        Object.fromEntries([...t.querySelectorAll('tr[data-what]')].map(r => [r.dataset.what, [...r.querySelectorAll('td')].map(c => c.innerText.trim())]))])));
    }
    const applied = p => p.waitForResponse(r => r.url().endsWith('/api/devices/move-server') && r.request().method() === 'POST'
      && !JSON.parse(r.request().postData() || '{}').dry_run, { timeout: 20000 });
    // Presses the dialog's main button; the dialog closes when it is saved.
    async function apply(p, dlg, status = 200) {
      const done = applied(p);
      await dlg.locator('.dlg-foot button.go').click();
      const answer = await done;
      assert.equal(answer.status(), status, await answer.text().catch(() => ''));
      if (status === 200) await dlg.waitFor({ state: 'detached' });
      return answer;
    }
    async function pick(dlg, text) {
      const box = dlg.getByRole('combobox');
      await box.fill(text);
      await dlg.getByRole('option').first().waitFor();
      await box.press('Enter');
    }
    async function within(label, since, check, ms = LIVE_MS) {
      for (;;) {
        if (await check().catch(() => false)) return Date.now() - since;
        if (Date.now() - since > ms) assert.fail(`${label}: not shown within ${ms} ms`);
        await sleep(100);
      }
    }
    async function undoFromToast(p, text) {
      const toast = p.locator('.lab-toast', { hasText: text }).last();
      await toast.waitFor();
      const done = applied(p);
      await toast.getByRole('button', { name: 'Undo', exact: true }).click();
      assert.equal((await done).status(), 200, 'the Undo move is applied');
      await p.locator('.lab-toast', { hasText: 'Undone:' }).last().waitFor();
    }

    const op = await page(operator, '/?tab=power');
    // A Viewer's map: who stands on the floors of Rack-01, and whose the outlets of PDU 01 are.
    const watcher = await page(viewer, '/?tab=lab');
    const rack01 = () => watcher.evaluate(() => [[1, 2, 3, 4].map(n => document.querySelector(`[data-floor="Rack-01.${n}"]`)?.dataset.key),
      [...document.querySelectorAll('[data-device="pdu1"] [data-o]')].slice(0, 4).map(o => o.dataset.key)]);
    const asBefore = [['opt11', 'opt12', 'opt13', 'opt14'], ['opt11', 'opt12', 'opt13', 'opt14']], swapped = [['opt13', 'opt12', 'opt11', 'opt14'], ['opt13', 'opt12', 'opt11', 'opt14']];
    await watcher.locator('[data-floor="Rack-01.1"][data-key="opt11"]').waitFor();
    assert.deepEqual(await rack01(), asBefore, 'start: Rack-01 and PDU 01 as the fixture has them');

    // ── 1. OPT11, Swap with a server, "OPT13", Enter: the preview, Swap, a Viewer's map follows, Undo ──
    {
      await more(op, await open(op, 'power', 'opt11'), 'Swap with a server');
      const dlg = await titled(op, 'Swap OPT11 with another server');
      assert.equal(await dlg.getAttribute('aria-modal'), 'true');
      assert.equal(await op.evaluate(() => document.activeElement?.getAttribute('role')), 'combobox', 'one types the name at once');
      await pick(dlg, 'OPT13');
      await titled(op, 'Swap OPT11 and OPT13');
      const plan = await previewed(dlg);
      assert.deepEqual(plan.opt11, { place: ['Rack-01, floor 1', 'Rack-01, floor 3'], outlet: ['PDU 01 outlet 1', 'PDU 01 outlet 3'], 'console port': ['KVM 01 port 1', 'KVM 01 port 3'], 'switch port': ['SW-01, port 1', 'None'] });
      assert.deepEqual(plan.opt13, { place: ['Rack-01, floor 3', 'Rack-01, floor 1'], outlet: ['PDU 01 outlet 3', 'PDU 01 outlet 1'], 'console port': ['KVM 01 port 3', 'KVM 01 port 1'], 'switch port': ['None', 'SW-01, port 1'] });
      await dlg.locator('[data-units-follow]').getByText(/^No unit goes along\./).waitFor();   // its floor has none
      const sent = op.waitForRequest(r => r.url().endsWith('/api/devices/move-server') && !JSON.parse(r.postData() || '{}').dry_run);
      assert.equal(await confirmBtn(dlg).innerText(), 'Swap');
      await apply(op, dlg);
      const t = Date.now();
      const body = (await sent).postDataJSON();
      assert.deepEqual({ ...body, plan_revision: !!body.plan_revision }, { server: 'OPT11', target_server: 'OPT13', swap: true, units_follow: true, dry_run: false, plan_revision: true });
      const last = win(op).locator('[data-last-change]', { hasText: 'OPT11 and OPT13 swapped places.' });
      await last.waitFor();
      assert.match(await last.innerText(), /PDU 01 outlet 1: OPT11 to OPT13/, 'the window keeps what was changed');
      const pdu1 = await labelsOf('pdu1');
      assert.deepEqual([pdu1['1'], pdu1['3']], ['OPT13', 'OPT11'], 'PDU 01 outlets 1 and 3 swapped names');
      const took = await within('the Viewer\'s map follows the swap', t, async () => JSON.stringify(await rack01()) === JSON.stringify(swapped));
      await placeSays(op, 'Rack-01, floor 3');
      await undoFromToast(op, 'OPT11 and OPT13 swapped places.');
      const back = await labelsOf('pdu1');
      assert.deepEqual([back['1'], back['3']], ['OPT11', 'OPT13'], 'Undo swapped them back');
      await within('the Viewer\'s map follows the Undo', Date.now(), async () => JSON.stringify(await rack01()) === JSON.stringify(asBefore));
      assert.deepEqual(await devicePlaces(), placesBefore, 'no PDU or KVM moved');
      passed.push(`1 OPT11, More, Swap with a server, "OPT13", Enter: for both the preview has the place, the outlet, the console port and the switch port, now and after; Swap is one move-server with units_follow and the plan revision; a Viewer's map and PDU 01 showed it after ${took} ms; Undo swapped back`);
    }

    // ── 13. GET /api/devices/ is held: Power, Choose ports, Move and Add server wait for it and say so ──
    // (Before step 2, whose move takes the name "Spare" off that outlet.)
    {
      const list = url => url.pathname === '/api/devices/';
      async function hold() {
        let go; const held = new Promise(done => { go = done; });
        await op.route(list, async route => { await held; await route.continue().catch(() => {}); });
        return async () => { go(); await op.unroute(list); };
      }
      let read = await hold();
      const scope = await open(op, 'power', 'opt11'), power = scope.locator('[data-action="power"]');
      assert.deepEqual([await power.isDisabled(), await power.getAttribute('title')], [true, 'Its outlets are being read now'], 'not: no outlet carries its name');
      await more(op, scope, 'Choose ports');
      const ports = op.locator('[data-dialog="ports-move"]');
      await ports.locator('[data-port-picker="pdu"]').getByText('Reading the free outlets', { exact: true }).waitFor();
      await ports.locator('[data-port-picker="kvm"]').getByText('Reading the free console ports', { exact: true }).waitFor();
      await ports.getByRole('button', { name: 'Cancel', exact: true }).click();
      await scope.locator('[data-action="move-to"]').click();
      const dlg = await titled(op, 'Move OPT11');
      await rackOf(dlg).selectOption('Rack-05');
      await dlg.getByText('Reading the outlets and the console ports', { exact: true }).waitFor();
      assert.equal(await floorOf(dlg), '4', 'the first floor with no server and no unit on it');
      await floorBtn(dlg, 2).check();
      assert.deepEqual([await floorOf(dlg), await feedSelects(dlg).count(), await confirmBtn(dlg).isDisabled()], ['2', 0, true], 'no outlet is kept or chosen yet, and nothing can be saved');
      assert.doesNotMatch(await dlg.innerText(), /no free/, 'and the rack is not said to have none');
      await read();
      await feedSelects(dlg).waitFor();
      assert.equal(await feedSelects(dlg).inputValue(), 'pdu5:2', 'read: the outlet that is named for this floor');
      assert.deepEqual((await previewed(dlg)).opt11.outlet, ['PDU 01 outlet 1', 'PDU 05 outlet 2']);
      await cancel(dlg);
      await scope.locator('[data-action="power"]:not([disabled])').waitFor();
      // Add server, opened by its address.
      read = await hold();
      const places = op.waitForResponse(r => new URL(r.url()).pathname === '/api/devices/locations');
      await op.goto(origin + '/?tab=power&add=server&rack=Rack-05');
      await (await places).finished();
      const add = op.locator('[data-dialog="add-server"]'), place = add.locator('[data-ask="place"]');
      await add.getByRole('heading', { name: 'Add a server to Rack-05', exact: true }).waitFor();
      await sleep(500);
      assert.equal(await place.innerText(), 'Reading the free places', 'the places came, the PDUs did not: Rack-05 is not said to have none');
      assert.equal(await add.getByRole('button', { name: 'Add server', exact: true }).isDisabled(), true);
      await read();
      await place.getByText('Rack-05, floor 2', { exact: true }).waitFor();
      await add.getByRole('button', { name: 'Cancel', exact: true }).click();
      await add.waitFor({ state: 'detached' });
      passed.push('13 the list of PDUs and KVMs held: Power is off with "Its outlets are being read now", Choose ports and Move say that they are reading, Move offers and saves no outlet, Add server says "Reading the free places"; once it is read, floor 2 of Rack-05 has its named outlet chosen');
    }

    // ── 2. Move to a free floor: the outlet named for it, an outlet nobody named, the console port, two feeds ──
    {
      await (await open(op, 'power', 'opt53')).getByRole('button', { name: 'Move', exact: true }).click();
      let dlg = await titled(op, 'Move OPT53');
      assert.equal(await rackOf(dlg).inputValue(), 'Rack-05');
      assert.deepEqual(await floors(dlg), ['1 OPT51', '2 Free, 1 unit', '3 Here now', '4 Free'], 'who stands on each floor, and what lies on a free one');
      assert.equal(await floorBtn(dlg, 3).isDisabled(), true);
      assert.equal(await floorOf(dlg), '4', 'a free floor with no unit on it comes before floor 2, where another unit lies');
      await floorBtn(dlg, 2).check();
      const feeds = feedSelects(dlg);
      await feeds.nth(1).waitFor();
      assert.equal(await feeds.count(), 2, 'the two-feed server has one choice per feed');
      assert.deepEqual([await feeds.nth(0).inputValue(), await feeds.nth(1).inputValue()], ['pdu5:2', 'keep'], 'floor 2: feed 1 takes the Spare outlet, feed 2 is kept');
      const follow = dlg.getByRole('checkbox', { name: /^Move the units on this floor with the server/ });
      await dlg.locator('[data-moves-with]').getByText('Tray 53 goes along to Rack-05, floor 2.', { exact: true }).waitFor();
      assert.equal(await follow.isChecked(), true, 'its unit goes along by default');
      await follow.uncheck();
      await dlg.locator('[data-units-stay]').getByText('Tray 53 stays there.', { exact: true }).waitFor();
      await follow.check();
      await floorBtn(dlg, 4).check();
      assert.deepEqual([await feeds.nth(0).inputValue(), await feeds.nth(1).inputValue()], ['keep', 'keep'], 'floor 4 (no outlet of its own): both feeds kept');
      assert.ok((await feeds.nth(1).locator('option').allInnerTexts()).includes('Drop this feed'), 'a feed can be dropped, never by default');
      // A taken floor is a swap, and says so.
      await floorBtn(dlg, 1).check();
      await titled(op, 'Swap OPT53 and OPT51');
      await dlg.locator('[data-floor-swap]').getByText('OPT51 is on floor 1, so the two swap places.', { exact: true }).waitFor();
      await cancel(dlg);

      // The place in the window opens the same dialog.
      await (await open(op, 'power', 'opt11')).locator('[data-action="move-to"]').click();
      dlg = await titled(op, 'Move OPT11');
      assert.equal(await floorOf(dlg), null, 'every floor of Rack-01 is taken, so none is chosen');
      await dlg.locator('[data-choose-floor]').getByText('Every floor of Rack-01 has a server. Choose the one to swap places with, or a free place:', { exact: true }).waitFor();
      assert.equal(await confirmBtn(dlg).isDisabled(), true);
      await rackOf(dlg).selectOption('Rack-05');
      assert.equal(await floorOf(dlg), '4');
      await floorBtn(dlg, 2).check();
      const feed = feedSelects(dlg), port = consoleSelect(dlg);
      await feed.waitFor();
      assert.equal(await feed.count(), 1);
      assert.equal(await feed.inputValue(), 'pdu5:2', 'the outlet named for this floor is chosen');
      await dlg.getByRole('combobox', { name: /^Outlet that feeds floor 2\b/ }).waitFor();
      assert.equal(await dlg.locator('[data-outlet-hint]').innerText(), 'It is named "Spare" and has the number of this floor. Choose another one if a different outlet feeds it.');
      // Something without a name draws power there; that is said as soon as the PDU was read.
      await feed.locator('option[value="pdu5:2"]').filter({ hasText: /^PDU 05 outlet 2, named "Spare", draws \d+ W now$/ }).waitFor({ state: 'attached', timeout: 15000 });
      assert.equal(await port.inputValue(), 'keep', 'the console port: keep by default');
      const consoles = await port.locator('option').allInnerTexts();
      assert.deepEqual([consoles[0], consoles.at(-1)], ['Keep KVM 01 port 1', 'No console port'], 'and a choice');
      await dlg.getByRole('combobox', { name: /^Console port of floor 2\b/ }).waitFor();
      await dlg.locator('[data-floor-kvm]').getByText('Rack-05 has no free console port.', { exact: true }).waitFor();
      await floorBtn(dlg, 4).check();
      assert.equal(await feed.inputValue(), 'keep', 'a floor without an outlet of its own: keep');
      assert.equal(await dlg.locator('[data-outlet-hint]').innerText(), 'Lab Manager does not know which outlet feeds this floor. Choose it, or keep the one it has.');
      await floorBtn(dlg, 2).check();
      const plan = await previewed(dlg);
      assert.deepEqual([plan.opt11.place, plan.opt11.outlet, plan.opt11['console port']], [['Rack-01, floor 1', 'Rack-05, floor 2'], ['PDU 01 outlet 1', 'PDU 05 outlet 2'], ['KVM 01 port 1', 'Stays']]);
      const undoable = d => d.getByText('You can undo it right after.', { exact: true });
      assert.equal(await undoable(dlg).count(), 0, 'the name "Spare" would not come back to the outlet, so no Undo is promised');
      const moved = { pdu: ['pdu5:2'], kvm: ['kvm1:1'], drawn: { rack: 'Rack-05', u: 2, auto: false } };
      await apply(op, dlg);
      assert.deepEqual(portsOf(await rowOf('opt11')), moved, 'OPT11 is on floor 2 with its outlet; its KVM port stayed');
      await placeSays(op, 'Rack-05, floor 2');
      const told = op.locator('.lab-toast', { hasText: 'OPT11 moved to Rack-05, floor 2.' }).last();
      await told.waitFor();
      assert.equal(await told.getByRole('button', { name: 'Undo' }).count(), 0, 'and none is offered');
      const back = await operator.context.request.post(origin + '/api/devices/move-server', { headers: H(operator), data: { server: 'OPT11', swap: false,
        target_ports: [{ device_id: 'pdu1', port: '1' }, { device_id: 'kvm1', port: '1' }], target_rack: 'Rack-01', target_slot: 1 } });
      assert.equal(back.status(), 200, await back.text());
      await placeSays(op, 'Rack-01, floor 1');
      // The same move once the outlet has no name of its own any more: everything can be as before, so it has an Undo.
      await win(op).locator('[data-action="move-to"]').click();
      dlg = await titled(op, 'Move OPT11');
      await rackOf(dlg).selectOption('Rack-05');
      await floorBtn(dlg, 2).check();
      await feedSelects(dlg).selectOption('pdu5:2');
      await previewed(dlg);
      await undoable(dlg).waitFor();
      await apply(op, dlg);
      assert.deepEqual(portsOf(await rowOf('opt11')), moved);
      await undoFromToast(op, 'OPT11 moved to Rack-05, floor 2.');
      assert.deepEqual(portsOf(await rowOf('opt11')), { pdu: ['pdu1:1'], kvm: ['kvm1:1'], drawn: { rack: 'Rack-01', u: 1, auto: false } }, 'Undo put it back on floor 1');
      assert.deepEqual(await devicePlaces(), placesBefore, 'no PDU or KVM moved');
      passed.push('2 Move: OPT53 has a choice for each feed (floor 2: the Spare outlet and keep; floor 4: keep both; Drop only by choice), a taken floor turns it into "Swap OPT53 and OPT51"; OPT11 starts without a floor, because Rack-01 is full; in Rack-05 floor 2 the outlet named "Spare" is chosen and said why (it draws power now), floor 4 keeps its own; the console port is a choice; Move has no Undo, because the name "Spare" would not come back; moved again without that name, Undo puts it back');
    }

    // ── 3. Pin, from the band ──
    {
      assert.deepEqual((await rowOf('opt41')).drawn, { rack: 'Rack-04', u: 1, auto: true }, 'start: the floor of OPT41 is only counted');
      const scope = await open(op, 'lab', 'opt41');
      await scope.getByText('Rack-04, floor 1 (automatic)', { exact: true }).waitFor();
      await more(op, scope, 'Pin to floor 1');
      const dlg = await titled(op, 'Pin OPT41 to Rack-04, floor 1');
      await dlg.getByText('OPT42, OPT43 and OPT44 are pinned to the floors they show now as well.', { exact: true }).waitFor();
      assert.equal(await confirmBtn(dlg).innerText(), 'Pin');
      await dlg.locator('[data-action="confirm-move"]:not([disabled])').waitFor();
      await apply(op, dlg);
      assert.equal((await get('/api/rack-slots'))['Rack-04']?.opt41, 1, 'GET /api/rack-slots holds its floor');
      assert.deepEqual((await locations()).servers.filter(s => s.drawn?.rack === 'Rack-04').map(s => `${s.key}:${s.drawn.u}:${s.drawn.auto}`),
        ['opt41:1:false', 'opt42:2:false', 'opt43:3:false', 'opt44:4:false'], 'its neighbours keep their floors, pinned as the dialog said');
      await scope.getByText('Rack-04, floor 1', { exact: true }).waitFor({ timeout: LIVE_MS });
      await scope.getByRole('button', { name: /^More for / }).click();
      await op.getByRole('menuitem', { name: 'Clear location', exact: true }).waitFor();
      assert.equal(await op.getByRole('menuitem', { name: /^Pin to/ }).count(), 0, 'no Pin for a pinned server');
      await op.keyboard.press('Escape');
      passed.push('3 the band of OPT41 says "Rack-04, floor 1 (automatic)"; More, Pin to floor 1 says that OPT42, OPT43 and OPT44 are pinned as well; /api/rack-slots Rack-04.opt41 = 1, no floor changed, and Pin is gone from More');
    }

    // ── 8. A floor with two servers: a "Swap with" button for each and no save ──
    {
      await more(op, await open(op, 'lab', 'opt63'), 'Move to a place from a list');
      const dlg = await titled(op, 'Move OPT63');
      await floorBtn(dlg, 1).check();
      const crowded = dlg.locator('[data-crowded]');
      await crowded.getByText('OPT61 and OPT62 share this floor. Swap with one of them, or choose another floor.', { exact: true }).waitFor();
      assert.deepEqual(await crowded.getByRole('button').allInnerTexts(), ['Swap with OPT61', 'Swap with OPT62']);
      assert.equal(await confirmBtn(dlg).isDisabled(), true, 'nothing to save');
      await crowded.getByRole('button', { name: 'Swap with OPT62', exact: true }).click();
      await titled(op, 'Swap OPT63 and OPT62');
      await previewed(dlg);
      await cancel(dlg);
      passed.push('8 Rack-06 floor 1 (OPT61 and OPT62): two "Swap with" buttons, Move cannot be pressed; "Swap with OPT62" becomes the preview of that swap');
    }

    // ── 9. A removed server is offered nowhere (Admins see removed servers elsewhere) ──
    {
      const ad = await page(admin, '/?tab=power'), nobody = dlg => dlg.getByText('No server has this name.', { exact: true }).waitFor();
      const scope = await open(ad, 'power', 'opt71');
      await more(ad, scope, 'Swap with a server');
      let dlg = dialog(ad);
      await dlg.getByRole('combobox').fill('OPT7');
      await dlg.getByRole('option').first().waitFor();
      assert.deepEqual(await dlg.getByRole('option').evaluateAll(els => els.map(e => e.dataset.server)), ['OPT72', 'OPT73'], 'OPT74 (removed) is not offered');
      await dlg.getByRole('combobox').fill('OPT98');
      await nobody(dlg);
      await cancel(dlg);
      await scope.getByRole('button', { name: 'Move', exact: true }).click();
      dlg = await titled(ad, 'Move OPT71');
      const there = (await floors(dlg)).join(' | ');
      assert.match(there, /OPT72/);
      assert.doesNotMatch(there, /OPT74/, there);
      await cancel(dlg);
      await more(ad, scope, 'Take over a place');
      dlg = await titled(ad, 'Take over a place for OPT71');
      await dlg.getByRole('combobox').fill('OPT74');
      await nobody(dlg);
      await cancel(dlg);
      await ad.close();
      passed.push('9 as Admin: Swap "OPT7" offers OPT72 and OPT73 only, "OPT98" has no hit; the floors of Rack-07 and Take over never name the removed OPT74');
    }

    // ── 10. Viewer: nothing to press, and the API answers 403; the dialog on a phone ──
    {
      for (const tab of ['power', 'lab']) {
        const scope = await open(watcher, tab, 'opt11');
        await scope.getByText(/^Read only/).waitFor();
        assert.equal(await scope.locator('button:is([data-action="move"], [data-action="move-to"], [data-action="pin"], [data-action="choose-ports"])').count(), 0, 'nothing to move with');
        await scope.getByRole('button', { name: /^More for / }).click();
        const items = (await watcher.getByRole('menuitem').allInnerTexts()).join('; ');
        assert.doesNotMatch(items, /move|swap|pin|take over|ports|clear/i, items);
        await watcher.keyboard.press('Escape');
      }
      const r = await viewer.context.request.post(origin + '/api/devices/move-server', { data: { server: 'OPT11', target_server: 'OPT13', swap: true, dry_run: true }, headers: H(viewer) });
      assert.equal(r.status(), 403, 'a Viewer may not even preview a move');
      const c = await viewer.context.request.post(origin + '/api/devices/clear-server', { data: { server: 'OPT11', dry_run: true }, headers: H(viewer) });
      assert.equal(c.status(), 403, 'nor a clear');
      passed.push('10 Viewer: no Move, and nothing in More of the window or the band that changes a place; POST move-server and clear-server answer 403');

      const phone = await operator.context.newPage();
      phone.on('pageerror', e => errors.push(`operator phone: ${e.message}`));
      await phone.setViewportSize({ width: 375, height: 812 });
      for (const tab of ['power', 'lab']) {
        const scope = await open(phone, tab, 'opt53');
        if (tab === 'power') await scope.getByRole('button', { name: 'Move', exact: true }).click();
        else await more(phone, scope, 'Move to a place from a list');
        const dlg = await titled(phone, 'Move OPT53');
        await floorBtn(dlg, 4).check();
        await previewed(dlg);
        const size = await phone.evaluate(() => { const d = document.querySelector('[data-dialog="server-move"]'), foot = d.querySelector('.dlg-foot').getBoundingClientRect();
          return { doc: document.documentElement.scrollWidth, view: innerWidth, dialog: d.scrollWidth - d.clientWidth, right: d.getBoundingClientRect().right, foot: foot.bottom, high: innerHeight }; });
        assert.ok(size.doc <= size.view && size.dialog <= 0 && size.right <= size.view && size.foot <= size.high, `the dialog fits at 375 px, its buttons in sight ${JSON.stringify(size)}`);
        await cancel(dlg);
      }
      await phone.close();
      passed.push('phone 375 px: Move with two feeds, the console port and the preview fits without sideways scroll, its buttons stay in sight; from the window and from the Lab page');
    }

    // ── 11. A name changed elsewhere between the preview and Move: 409, then a new preview with every choice kept ──
    {
      await (await open(op, 'power', 'opt14')).getByRole('button', { name: 'Move', exact: true }).click();
      const dlg = await titled(op, 'Move OPT14');
      await rackOf(dlg).selectOption('Rack-05');
      await floorBtn(dlg, 4).check();
      await consoleSelect(dlg).selectOption('none');
      // This tab hears of the other change only through the refused save: its change feed and device list are held.
      await op.route('**/api/changes', r => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }).catch(() => {}));
      assert.deepEqual((await previewed(dlg)).opt14['console port'], ['KVM 01 port 4', 'None'], 'the preview drops its console port');
      let release; const gate = new Promise(r => { release = r; }); const deviceList = u => u.pathname === '/api/devices/';
      await op.route(deviceList, async r => { await gate; await r.continue().catch(() => {}); });
      await setLabels('kvm1', { ...original.kvm1, 4: 'Port 4' });   // OPT14 loses its KVM port elsewhere
      const before = await labelsOf('pdu1');
      await apply(op, dlg, 409);                                    // the server refuses a plan that changed since the preview
      release(); await op.unroute(deviceList);
      await dlg.locator('[data-dialog-error]').getByText('Something changed in another session meanwhile, so nothing was saved. Check the new preview and confirm again.', { exact: true }).waitFor();
      assert.deepEqual(await labelsOf('pdu1'), before, 'nothing was written');
      assert.deepEqual([await rackOf(dlg).inputValue(), await floorOf(dlg), await consoleSelect(dlg).inputValue()], ['Rack-05', '4', 'none'], 'the rack, the floor and the console port stay as chosen');
      await op.unroute('**/api/changes');
      await within('the dialog previews the latest', Date.now(), async () => {
        const now = await previewed(dlg);
        return now.opt14.place.join() === 'Rack-01, floor 4,Rack-05, floor 4' && !now.opt14['console port'];
      }, 10000);
      await cancel(dlg);
      await setLabels('kvm1', original.kvm1);
      passed.push('11 OPT14 to Rack-05, floor 4 without a console port; KVM 01 port 4 renamed elsewhere before Move: 409, "Something changed in another session meanwhile, so nothing was saved", nothing written, rack, floor and console choice kept, and the dialog previews the latest');
    }

    // ── 12. What was chosen is taken elsewhere meanwhile: said, and chosen again ──
    {
      await (await open(op, 'power', 'opt11')).getByRole('button', { name: 'Move', exact: true }).click();
      const dlg = await titled(op, 'Move OPT11');
      await rackOf(dlg).selectOption('Rack-05');
      await floorBtn(dlg, 4).check();
      const feed = feedSelects(dlg);
      await feed.selectOption('pdu5:2');
      assert.deepEqual((await previewed(dlg)).opt11.outlet, ['PDU 01 outlet 1', 'PDU 05 outlet 2'], 'the chosen outlet is previewed');
      const pdu5 = await labelsOf('pdu5');
      await setLabels('pdu5', { ...pdu5, 2: 'OPT55' });   // a server lands on PDU 05 outlet 2 in another session
      await dlg.locator('[data-lost="outlet"]').getByText('Outlet 2 was taken by OPT55 meanwhile. Choose another one.', { exact: true }).waitFor({ timeout: LIVE_MS });
      assert.equal(await feed.inputValue(), '', 'nothing is chosen in its place');
      assert.equal(await confirmBtn(dlg).isDisabled(), true, 'nothing is sent that nobody chose');
      await feed.selectOption('keep');
      assert.deepEqual((await previewed(dlg)).opt11.outlet, ['PDU 01 outlet 1', 'Stays']);
      await setLabels('pdu5', pdu5);
      // A server lands on the chosen floor: the move does not become a swap by itself.
      const slots = await admin.context.request.get(origin + '/api/rack-slots'), was = await slots.json();
      const putSlots = async doc => { const g = await admin.context.request.get(origin + '/api/rack-slots'); const r = await admin.context.request.put(origin + '/api/rack-slots', { data: doc, headers: { ...H(admin), 'If-Match': g.headers().etag } }); assert.equal(r.status(), 200, await r.text()); };
      await putSlots({ ...was, 'Rack-05': { ...was['Rack-05'], opt51: 4 } });
      await dlg.locator('[data-floor-changed]').getByText('OPT51 is on floor 4 now. The floor was free when you chose it.', { exact: true }).waitFor({ timeout: LIVE_MS });
      assert.equal(await confirmBtn(dlg).isDisabled(), true, 'no swap that nobody chose');
      await dlg.getByRole('heading', { name: 'Move OPT11', exact: true }).waitFor();
      await dlg.locator('[data-floor-changed]').getByRole('button', { name: 'Swap with OPT51', exact: true }).click();
      await titled(op, 'Swap OPT11 and OPT51');
      await previewed(dlg);
      await cancel(dlg);
      await putSlots(was);
      passed.push('12 PDU 05 outlet 2 chosen for OPT11 and taken elsewhere meanwhile: "Outlet 2 was taken by OPT55 meanwhile. Choose another one.", nothing is chosen in its place and Move waits; OPT51 lands on the chosen floor: that is said and Move waits, "Swap with OPT51" is a button to press');
    }

    // ── 5. Choose ports: a second feed, its Undo, and dropping it by hand ──
    {
      await more(op, await open(op, 'power', 'opt51'), 'Choose ports');
      const dlg = op.locator('[data-dialog="ports-move"]'), outlets = dlg.locator('[data-port-picker="pdu"]');
      const saveBtn = dlg.getByRole('button', { name: 'Save ports', exact: true }), second = outlets.getByRole('button', { name: /^PDU 05 outlet 2\b/ });
      await dlg.getByText('Nothing changes yet.', { exact: true }).waitFor();
      assert.equal(await saveBtn.isDisabled(), true);
      await second.click();
      await outlets.getByText('Added', { exact: true }).waitFor();
      assert.deepEqual((await previewed(dlg)).opt51.outlets, ['PDU 05 outlet 1', 'PDU 05 outlet 1\nPDU 05 outlet 2']);
      await apply(op, dlg);
      assert.deepEqual(portsOf(await rowOf('opt51')).pdu, ['pdu5:1', 'pdu5:2'], 'OPT51 has a second feed');
      await win(op).locator('[data-feed="pdu5:2"]').waitFor({ timeout: LIVE_MS });
      await undoFromToast(op, 'OPT51: ports changed.');
      assert.deepEqual(portsOf(await rowOf('opt51')).pdu, ['pdu5:1'], 'Undo takes it off again');
      await win(op).locator('[data-feed="pdu5:2"]').waitFor({ state: 'detached', timeout: LIVE_MS });
      await more(op, win(op), 'Choose ports');
      await second.click();
      await previewed(dlg);
      await apply(op, dlg);
      await win(op).locator('[data-feed="pdu5:2"]').waitFor({ timeout: LIVE_MS });
      // The console port's pencil in the window opens the same dialog.
      await win(op).locator('[data-section="network"] [data-action="choose-ports"]').click();
      await outlets.getByRole('button', { name: 'Take off PDU 05 outlet 2', exact: true }).click();
      assert.deepEqual((await previewed(dlg)).opt51.outlets, ['PDU 05 outlet 1\nPDU 05 outlet 2', 'PDU 05 outlet 1']);
      await apply(op, dlg);
      assert.deepEqual(portsOf(await rowOf('opt51')).pdu, ['pdu5:1'], 'and it is dropped by hand');
      passed.push('5 More, Choose ports on OPT51: PDU 05 outlet 2 is added by its number, the preview follows by itself, Save ports gives it a second feed, Undo takes it off; added again and taken off with its x');
    }

    // ── 6. Clear location, from the band: ONE clear-server request; Undo; and back with Choose ports ──
    {
      const scope = await open(op, 'lab', 'opt12');
      const writes = [];
      const onRequest = r => { if (!['GET', 'HEAD'].includes(r.method()) && r.url().includes('/api/')) writes.push({ path: new URL(r.url()).pathname, body: r.postDataJSON?.() }); };
      const dlg = op.locator('[data-dialog="clear-location"]');
      async function clear() {
        await more(op, scope, 'Clear location');
        await dlg.getByRole('heading', { name: 'Clear the location of OPT12', exact: true }).waitFor();
        await dlg.locator('[data-clear-preview] tbody[data-server="opt12"]').waitFor();
        const plan = (await dlg.locator('[data-clear-preview] tbody[data-server="opt12"] tr[data-what="outlet"] td').allInnerTexts()).map(t => t.trim());
        assert.deepEqual(plan, ['PDU 01 outlet 2', 'None']);
        const done = op.waitForResponse(r => r.url().endsWith('/api/devices/clear-server') && !JSON.parse(r.request().postData() || '{}').dry_run);
        await dlg.getByRole('button', { name: 'Clear location', exact: true }).click();
        const answer = await done;
        assert.equal(answer.status(), 200);
        await dlg.waitFor({ state: 'detached' });
        return (await answer.json()).changes;
      }
      await more(op, scope, 'Clear location');
      await dlg.locator('[data-clear-preview] table').waitFor();
      assert.match(await dlg.innerText(), /It is no longer drawn on the map; its saved rack place is kept for a later move\./);
      await dlg.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dlg.waitFor({ state: 'detached' });
      op.on('request', onRequest);
      const cleared = await clear();
      op.off('request', onRequest);
      assert.deepEqual(writes.filter(w => !w.body?.dry_run).map(w => w.path), ['/api/devices/clear-server'], 'one request applies the clear, no per-port writes');
      assert.equal((await labelsOf('pdu1'))['2'], 'Outlet 2');
      await scope.getByText('No PDU outlet carries its name', { exact: true }).waitFor({ timeout: LIVE_MS });
      const ports = async () => { const row = portsOf(await rowOf('opt12')); return [...row.pdu, ...row.kvm].sort(); }, freed = cleared.map(c => `${c.device_id}:${c.port}`).sort();
      await undoFromToast(op, 'OPT12: location cleared.');
      assert.deepEqual(await ports(), freed, 'Undo gives it its ports back');
      // Cleared again, and put back with Choose ports: the very ports the clear freed.
      await scope.getByText(/^Outlet 2, on/).waitFor({ timeout: LIVE_MS });
      await clear();
      await scope.getByText('No PDU outlet carries its name', { exact: true }).waitFor({ timeout: LIVE_MS });
      await scope.locator('[data-action="network"]').click();
      await op.getByRole('menuitem', { name: 'Console port and outlet', exact: true }).click();
      const choose = op.locator('[data-dialog="ports-move"]');
      for (const c of cleared) {
        const side = choose.locator(`[data-port-picker="${c.kind}"]`);
        await side.getByRole('combobox', { name: 'Free on', exact: true }).selectOption(c.device_id);
        await side.getByRole('group').getByRole('button', { name: new RegExp(` ${c.port}(,|$)`) }).click();
      }
      await previewed(choose);
      await apply(op, choose);
      assert.deepEqual(await ports(), freed, 'OPT12 is back on its ports');
      assert.equal(portsOf(await rowOf('opt12')).drawn?.rack, 'Rack-01', 'and drawn on Rack-01 again');
      passed.push(`6 More, Clear location on OPT12 in the band: the preview has its ${cleared.length} port(s) and says that its rack place is kept; ONE clear-server request; Undo gives the ports back; cleared again, Choose ports puts it back on the same ones`);
    }

    // ── 7. A server with only a console port, and one without any port ──
    {
      // OPT90 is on KVM 02 port 2 only: swap with OPT22, then Undo.
      const scope = await open(op, 'power', 'opt90');
      await more(op, scope, 'Swap with a server');
      let dlg = dialog(op);
      await pick(dlg, 'OPT22');
      let plan = await previewed(dlg);
      assert.deepEqual([plan.opt90.outlet, plan.opt22.outlet], [['None', 'PDU 02 outlet 2'], ['PDU 02 outlet 2', 'None']]);
      assert.equal(plan.opt22['console port'].at(-1), 'KVM 02 port 2');
      await apply(op, dlg);
      assert.deepEqual(portsOf(await rowOf('opt90')).pdu, ['pdu2:2'], 'OPT90 took OPT22\'s outlet');
      await undoFromToast(op, 'OPT90 and OPT22 swapped places.');
      assert.deepEqual(portsOf(await rowOf('opt90')).pdu, [], 'Undo: only its console port again');
      await scope.getByText('No PDU outlet carries its name, so it cannot be switched from here.', { exact: true }).waitFor({ timeout: LIVE_MS });
      // OPT90 moves onto a free floor: without an outlet it would not be drawn, so it takes one.
      await scope.getByRole('button', { name: 'Move', exact: true }).click();
      dlg = await titled(op, 'Move OPT90');
      await rackOf(dlg).selectOption('Rack-05');
      await floorBtn(dlg, 2).check();
      const feed = feedSelects(dlg);
      await feed.selectOption('none');
      await dlg.locator('[data-no-pdu]').getByText('Without an outlet OPT90 is not drawn on the map.', { exact: true }).waitFor();
      await feed.selectOption('pdu5:2');
      await previewed(dlg);
      await apply(op, dlg);
      assert.deepEqual(portsOf(await rowOf('opt90')), { pdu: ['pdu5:2'], kvm: ['kvm2:2'], drawn: { rack: 'Rack-05', u: 2, auto: false } });
      await undoFromToast(op, 'OPT90 moved to Rack-05, floor 2.');
      assert.deepEqual(portsOf(await rowOf('opt90')).pdu, [], 'Undo: only its console port again');
      // opt96 (nothing carries its name, so it goes by its layout id) has no port at all: it needs one, then moves; nothing
      // to undo to, so Clear location puts it back.
      const bare = await open(op, 'power', 'opt96', 'opt96');
      await bare.getByRole('button', { name: 'Move', exact: true }).click();
      dlg = await titled(op, 'Move opt96');
      await rackOf(dlg).selectOption('Rack-05');
      await floorBtn(dlg, 2).check();
      await feedSelects(dlg).selectOption('none');
      await consoleSelect(dlg).selectOption('none');
      await dlg.locator('[data-floor-kvm]').getByRole('alert').getByText(/: a server needs at least one\.$/).waitFor();
      assert.equal(await confirmBtn(dlg).isDisabled(), true);
      await feedSelects(dlg).selectOption('pdu5:2');
      await previewed(dlg);
      await apply(op, dlg);
      assert.deepEqual(portsOf(await rowOf('opt96')), { pdu: ['pdu5:2'], kvm: [], drawn: { rack: 'Rack-05', u: 2, auto: false } }, 'the unplaced server is drawn now');
      const toast = op.locator('.lab-toast', { hasText: 'opt96 moved to Rack-05, floor 2.' });
      await toast.waitFor();
      assert.equal(await toast.getByRole('button', { name: 'Undo' }).count(), 0, 'no Undo: it had no port before');
      await placeSays(op, 'Rack-05, floor 2');
      await more(op, bare, 'Clear location');
      const clear = op.locator('[data-dialog="clear-location"]');
      await clear.locator('[data-clear-preview] table').waitFor();
      const cleared = op.waitForResponse(r => r.url().endsWith('/api/devices/clear-server') && !JSON.parse(r.request().postData() || '{}').dry_run);
      await clear.getByRole('button', { name: 'Clear location', exact: true }).click();
      assert.equal((await cleared).status(), 200);
      await clear.waitFor({ state: 'detached' });
      assert.deepEqual(portsOf(await rowOf('opt96')).pdu, [], 'cleared again');
      // Swap the unplaced server with OPT64, then Undo.
      await more(op, bare, 'Swap with a server');
      dlg = dialog(op);
      await pick(dlg, 'OPT64');
      plan = await previewed(dlg);
      assert.deepEqual([plan.opt96.outlet, plan.opt64.outlet], [['None', 'PDU 06 outlet 4'], ['PDU 06 outlet 4', 'None']]);
      await apply(op, dlg);
      assert.deepEqual(portsOf(await rowOf('opt96')).pdu, ['pdu6:4']);
      await undoFromToast(op, 'opt96 and OPT64 swapped places.');
      assert.equal((await labelsOf('pdu6'))['4'], 'OPT64', 'Undo: OPT64 is back on PDU 06 outlet 4');
      assert.deepEqual(await devicePlaces(), placesBefore, 'no PDU or KVM moved');
      passed.push('7 OPT90 (only a console port) swaps with OPT22 and back, and moves to Rack-05, floor 2 taking PDU 05 outlet 2 ("Without an outlet OPT90 is not drawn on the map." until it does) and back; OPT96 (no port) needs one, moves (no Undo offered), is cleared, swaps with OPT64 and back');
    }

    // ── 4. Take over, from the band: who loses the place stands beside the button; there is no Undo ──
    {
      await more(op, await open(op, 'lab', 'opt96', 'opt96'), 'Take over a place');
      let dlg = dialog(op);
      await pick(dlg, 'OPT63');
      await titled(op, 'opt96 takes over the place of OPT63');
      const plan = await previewed(dlg);
      assert.deepEqual([plan.opt96.outlet, plan.opt63.outlet], [['None', 'PDU 06 outlet 3'], ['PDU 06 outlet 3', 'None']]);
      assert.equal(await dlg.locator('[data-move-preview] tbody[data-server="opt63"]').getAttribute('data-unplaced'), 'true', 'OPT63 becomes unplaced');
      assert.equal(await dlg.locator('.dlg-foot > p').innerText(), 'OPT63 loses its outlet and place. There is no Undo: to put it back, open it and use Move or Choose ports.', 'it has no console port, so none is named');
      assert.equal(await confirmBtn(dlg).innerText(), 'Take over');
      await apply(op, dlg);
      assert.equal((await labelsOf('pdu6'))['3'].toLowerCase(), 'opt96', 'opt96 took PDU 06 outlet 3');
      const toast = op.locator('.lab-toast', { hasText: 'took over the place of OPT63' });
      await toast.waitFor();
      assert.equal(await toast.getByRole('button', { name: 'Undo' }).count(), 0);
      // OPT63 takes its place back the same way.
      await more(op, await open(op, 'power', 'opt63'), 'Take over a place');
      dlg = dialog(op);
      await pick(dlg, 'OPT96');
      await previewed(dlg);
      await apply(op, dlg);
      const row = portsOf(await rowOf('opt63'));
      assert.deepEqual({ pdu: row.pdu, drawn: row.drawn }, { pdu: ['pdu6:3'], drawn: { rack: 'Rack-06', u: 2, auto: false } }, 'OPT63 is back on floor 2');
      passed.push('4 More, Take over a place: OPT96 takes the place of OPT63; beside the button stands what OPT63 loses and that there is no Undo; OPT63 takes its place back in the same way');
    }

    // ── the fixture: no PDU or KVM moved; the server labels are as they were (cleared spares keep their default name) ──
    {
      assert.deepEqual(await devicePlaces(), placesBefore, 'no PDU or KVM moved');
      const named = map => Object.fromEntries(Object.entries(map).filter(([, v]) => /^OPT/i.test(String(v))));
      for (const id of ['pdu1', 'pdu2', 'pdu4', 'pdu6']) assert.deepEqual(named(await labelsOf(id)), named(original.pdu[id]), `${id} names its servers as before`);
      assert.deepEqual(named(await labelsOf('pdu5')), named(original.pdu.pdu5), 'pdu5 names its servers as before');
      assert.deepEqual(named(await labelsOf('kvm2')), named(original.kvm2), 'kvm2 as before');
      passed.push('fixture: every PDU / KVM in place, every server label back');
    }
    assert.equal(errors.length, 0, errors.join('\n'));
  } finally {
    console.log(JSON.stringify({ passed }, null, 1));
    await Promise.race([browser.close(), sleep(15000)]);
  }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => process.exit());
