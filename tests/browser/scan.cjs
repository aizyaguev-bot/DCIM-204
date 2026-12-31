// Scan & Track (?tab=scan): keyboard-wedge scans while requests run (saved whole, in order, the focus never leaves the
// scan field), failed scans (named, and never merged into the next one), what waits for Save and what a new place label
// does to it, a place tapped on the map or typed by its number, what a reload of the page keeps, Undo of a registration,
// the location labels (what is printed, and that a scan still lands in the scan field beside them), the names over the
// map when there are many racks, the lists on a narrow window, and what a Viewer can do.
// Runs only against the isolated fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1), started fresh.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8770';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const READ_ONLY = 'Your role can look up equipment and choose places. Saving a place, linking a barcode and registering a unit need the Operator or Admin role.';
// The only writes a scan may make: sign in, register (POST /api/inventory) and save a location.
const ALLOWED_WRITE = /^\/api\/(auth\/login|inventory|inventory\/[^/]+\/location)$/;
const isInventory = url => url.pathname === '/api/inventory' || url.pathname.startsWith('/api/inventory/');

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], unexpectedWrites = [];
  const runId = Date.now().toString(36).toUpperCase();

  async function login(username) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const s = { username, context, posts: [], lookups: [], undoing: false };
    // The note after an update stands over the page in a fresh profile; it is not under test here.
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) return route.abort();
      const url = new URL(request.url());
      // Undo of a registration takes the unit out of the list of units: allowed only while it is checked.
      const allowed = ALLOWED_WRITE.test(url.pathname) || (s.undoing && url.pathname === '/api/rack-items');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && !allowed) {
        unexpectedWrites.push(request.method() + ' ' + url.pathname); return route.abort();
      }
      // A delayed inventory read (backToBack) may still be waiting when its page route is removed: Playwright then
      // finishes it itself, and continuing it here as well is not an error of the page under test.
      return route.continue().catch(error => { if (!/already handled/i.test(error.message)) throw error; });
    });
    const version = await (await context.request.get(origin + '/api/version')).json();
    assert.equal(version.version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    const page = s.page = await context.newPage();
    page.on('pageerror', error => errors.push(username + ': ' + error.message));
    page.on('request', request => {
      const url = new URL(request.url());
      if (!isInventory(url)) return;
      if (request.method() === 'POST') s.posts.push({ path: url.pathname, body: request.postDataJSON() });
      else if (url.searchParams.has('code')) s.lookups.push(url.searchParams.get('code'));
    });
    await page.goto(origin + '/?tab=scan');
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill('test-password-123');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('heading', { name: 'Scan & Track' }).waitFor();
    return s;
  }

  const ready = async page => {
    await page.getByRole('heading', { name: 'Scan & Track' }).waitFor();
    await page.getByRole('button', { name: 'Find barcode' }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Scan barcode');
  };
  // A session that starts empty: the page keeps the place, the waiting units and its list in this tab (see keeps below).
  async function open(s) {
    await s.page.evaluate(() => { for (const key of Object.keys(sessionStorage)) if (key.startsWith('lab.scan.')) sessionStorage.removeItem(key); });
    await s.page.goto(origin + '/?tab=scan');
    await ready(s.page);
    s.posts.length = 0; s.lookups.length = 0;
  }
  // A keyboard-wedge scanner types into whatever has focus and ends with Enter.
  async function wedge(page, code) { await page.keyboard.type(code); await page.keyboard.press('Enter'); }
  const scanInput = page => page.getByRole('textbox', { name: 'Scan barcode' });
  // The last answer under the field: what was scanned, its place and what happened. It is an alert when it failed.
  const said = role => (page, ...texts) => texts.reduce((found, hasText) => found.filter({ hasText }), page.getByRole(role));
  const status = said('status'), alert = said('alert');
  const waiting = page => page.getByRole('region', { name: 'Waits to be saved' });
  const session = page => page.getByRole('region', { name: 'Scanned in this session' });
  const save = page => waiting(page).getByRole('button', { name: /^Save \d+ units?$/ });
  async function barcodes(s) {
    const response = await s.context.request.get(origin + '/api/inventory');
    assert.equal(response.status(), 200);
    return (await response.json()).items.map(item => item.barcode).filter(Boolean);
  }
  async function newBarcodes(s, before) { return (await barcodes(s)).filter(code => !before.includes(code)); }
  // While the page is busy (it says "Working", or how many scans wait), record which element has focus.
  async function startFocusSampler(page) {
    await page.evaluate(() => {
      window.__scanFocus = [];
      window.__scanFocusTimer = setInterval(() => {
        if (document.querySelector('.sc-queue')?.textContent.trim())
          window.__scanFocus.push(document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName || 'none');
      }, 5);
    });
  }
  const stopFocusSampler = page => page.evaluate(() => { clearInterval(window.__scanFocusTimer); return window.__scanFocus; });
  const registered = s => s.posts.filter(p => p.path === '/api/inventory').map(p => p.body);

  async function backToBack(s, rack, u, gap, latency) {
    const { page } = s;
    await open(s);
    const delay = async route => { await sleep(latency); await route.fallback(); };
    if (latency) await page.route(isInventory, delay);
    const before = await barcodes(s);
    const label = `${s.username.toUpperCase()}-${latency ? 'L' : 'G'}${gap}`;
    const codes = [`B03-${runId}-${label}-A`, `B03-${runId}-${label}-B`];
    await startFocusSampler(page);
    await wedge(page, `LOC:${rack}:${u}:`);
    for (const code of codes) { await sleep(gap); await wedge(page, code); }
    await status(page, codes[1], `${rack}, U ${u}`, 'New switch. Registered and saved here.').waitFor({ timeout: 20000 });
    const focus = await stopFocusSampler(page);
    if (latency) await page.unroute(isInventory, delay);
    const saved = registered(s);
    assert.deepEqual(saved.map(b => b.code), codes, `${label}: exactly the two scans are saved, in order`);
    for (const body of saved) assert.deepEqual([body.name, body.type, body.rack, body.u], [body.code, 'switch', rack, u], `${label}: saved at the scanned label, as a switch (a serial number alone is most likely one)`);
    const added = await newBarcodes(s, before);
    assert.deepEqual([...added].sort(), [...codes].sort(), `${label}: no extra, cut or merged item`);
    for (const code of added) for (const scanned of codes)
      assert.ok(code === scanned || !(scanned.startsWith(code) || scanned.endsWith(code) || code.startsWith(scanned) || code.endsWith(scanned)), `${label}: ${code} is part of ${scanned}`);
    assert.equal(await scanInput(page).inputValue(), '');
    assert.deepEqual(await session(page).locator('li .sc-name').allInnerTexts(), [...codes].reverse(), `${label}: the session's list names both, the last one first`);
    if (latency) assert.ok(focus.length > 0, `${label}: the page was busy during the scans`);
    assert.ok(focus.every(name => name === 'Scan barcode'), `${label}: focus left the scan input while busy: ${[...new Set(focus)]}`);
    checks.push(`${s.username}: LOC + 2 scans, gap ${gap} ms${latency ? `, ${latency} ms latency` : ''}: both saved whole and in order; focus stayed in the scan input`);
  }

  async function forcedConflict(s, rack, u) {
    const { page } = s;
    await open(s);
    const before = await barcodes(s);
    const codes = [`B03-${runId}-${s.username.toUpperCase()}-409A`, `B03-${runId}-${s.username.toUpperCase()}-409B`];
    let forced = false;
    const conflict = async route => {
      if (route.request().method() !== 'POST' || forced) return route.fallback();
      forced = true; await sleep(900);
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: 'Fixture: the inventory changed in another session.' }) });
    };
    const register = url => url.pathname === '/api/inventory';
    await page.route(register, conflict);
    await wedge(page, `LOC:${rack}:${u}:`);
    await wedge(page, codes[0]);
    await wedge(page, codes[1]);
    await page.getByText('1 scan waits. Keep scanning, they are read in order.').waitFor({ timeout: 800 });
    await alert(page, codes[0], `Not processed, scan again: ${codes[1]}.`).waitFor();
    assert.match(await page.getByRole('alert').innerText(), /changed in another session/);
    await page.unroute(register, conflict);
    assert.deepEqual(registered(s).map(b => b.code), [codes[0]], 'The second scan is not sent after the first failed');
    assert.deepEqual(await newBarcodes(s, before), []);
    assert.equal(await scanInput(page).inputValue(), '');
    await session(page).getByRole('listitem').filter({ hasText: codes[1] }).getByText('Not processed, scan it again').waitFor();
    await wedge(page, codes[1]);
    await status(page, codes[1], 'Registered and saved here.').waitFor();
    assert.deepEqual(await newBarcodes(s, before), [codes[1]]);
    checks.push(`${s.username}: a 409 on the first save names the waiting scan, also in the session's list; scanning it again registers it`);
  }

  async function abortedLookup(s, rack, u) {
    const { page } = s;
    await open(s);
    const before = await barcodes(s);
    const lost = `B03-${runId}-${s.username.toUpperCase()}-LOST`, next = `B03-${runId}-${s.username.toUpperCase()}-NEXT`;
    let aborted = false;
    const once = route => { if (aborted) return route.fallback(); aborted = true; return route.abort('failed'); };
    const matcher = url => url.pathname === '/api/inventory' && url.searchParams.get('code') === lost;
    await page.route(matcher, once);
    await wedge(page, `LOC:${rack}:${u}:`);
    await wedge(page, lost);
    await alert(page, lost, 'Could not reach the server. Check the connection, then scan again.').waitFor();
    assert.equal(await scanInput(page).inputValue(), '', 'The failed scan does not stay in the field');
    await wedge(page, next);
    await status(page, next, 'Registered and saved here.').waitFor();
    await page.unroute(matcher, once);
    assert.deepEqual(registered(s).map(b => [b.code, b.name]), [[next, next]], 'The next scan is registered alone');
    assert.deepEqual(await newBarcodes(s, before), [next]);
    checks.push(`${s.username}: an aborted lookup leaves the field empty and the next scan registers alone`);
  }

  async function failedLabelThenItem(s) {
    const { page } = s;
    await open(s);
    await wedge(page, 'LOC:Rack-01:1');
    await alert(page, 'Place label not read', 'This label is incomplete.').waitFor();
    assert.equal(await scanInput(page).inputValue(), '');
    await wedge(page, 'TEST-004');
    await status(page, 'Rack-04, floor 2', 'Found. Now scan the place where it lies, or confirm that it is still here.').waitFor();
    await page.getByRole('heading', { name: 'Switch 04', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Register equipment' }).count(), 0, 'it is not taken for a new barcode');
    assert.deepEqual(s.lookups, ['TEST-004'], 'The failed label text is not merged into the next scan');
    assert.equal(s.posts.length, 0);
    checks.push(`${s.username}: a failed LOC:Rack-01:1 scan is cleared; TEST-004 is found`);
  }

  async function tooLong(s) {
    const { page } = s;
    await open(s);
    const long = `B03-${runId}-`.padEnd(221, 'X');
    await wedge(page, long);
    await alert(page, 'This barcode is too long. A unit\'s barcode has at most 200 characters.').waitFor();
    assert.equal(await scanInput(page).inputValue(), '');
    assert.deepEqual(s.lookups, [], 'A code the server cannot store is not sent');
    await wedge(page, 'TEST-005');
    await status(page, 'Found.').waitFor();
    await page.getByRole('heading', { name: 'Switch 05', exact: true }).waitFor();
    checks.push(`${s.username}: 221 characters says "This barcode is too long", clears the field, and the next scan works`);
  }

  async function newLabelAfterSave(s, u) {
    const { page } = s;
    await open(s);
    await wedge(page, `LOC:Rack-02:${u}:`);
    await wedge(page, 'TEST-002');
    await status(page, 'Switch 02', `Rack-02, U ${u}`, 'Save to move it here from Rack-02, ').waitFor();
    assert.equal(s.posts.length, 0, 'a known unit moves only when it is saved');
    await save(page).click();
    await status(page, 'Switch 02', `Rack-02, U ${u}`, 'Saved. It was in Rack-02, ').waitFor();
    assert.deepEqual(s.posts.map(p => [p.path, p.body.rack, p.body.u]), [['/api/inventory/ci-2/location', 'Rack-02', u]]);
    await scanInput(page).focus();
    await wedge(page, `LOC:Rack-03:${u}:`);
    await status(page, `Rack-03, U ${u}`, 'Place chosen. Now scan the equipment that lies here.').waitFor();
    assert.equal(await waiting(page).count(), 0, 'The unit that was just saved does not wait for another move');
    assert.equal(await page.getByRole('button', { name: /^(Put it in|Confirm it is in)/ }).count(), 0, 'and none is offered for it');
    // A unit that still waits for Save keeps the place it was scanned for: the next label starts the next group.
    await wedge(page, 'TEST-003');
    await status(page, 'Switch 03', `Rack-03, U ${u}`, 'Save to move it here from Rack-03, floor 2.').waitFor();
    await wedge(page, `LOC:Rack-03:${u + 1}:`);
    await status(page, `Rack-03, U ${u + 1}`, 'Place chosen.').waitFor();
    assert.equal(await save(page).innerText(), 'Save 1 unit');
    const row = waiting(page).getByRole('listitem').filter({ hasText: 'Switch 03' });
    assert.equal((await row.locator('p').innerText()).trim(), `Rack-03, floor 2 to Rack-03, U ${u}`);
    // Scanned again after the new label, it waits there, still once.
    await wedge(page, 'TEST-003');
    await status(page, 'Switch 03', `Rack-03, U ${u + 1}`, 'Save to move it here').waitFor();
    assert.deepEqual(await waiting(page).locator('li p').allInnerTexts(), [`Rack-03, floor 2 to Rack-03, U ${u + 1}`]);
    assert.equal(s.posts.length, 1, 'nothing more was saved');
    checks.push(`${s.username}: a new label after Save asks for the next equipment instead of offering to move the saved unit; one that waits keeps its place until it is scanned again`);
  }

  // Instead of a label: a tap on the map. And what a reload of the page (a phone drops tabs) keeps.
  async function tapAndReload(s) {
    const { page } = s;
    await open(s);
    await page.getByRole('group', { name: 'Places in the lab' }).locator('[data-place="Rack-06.3"]').click();
    await status(page, 'Rack-06, floor 3', 'Place chosen.').waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Scan barcode');
    await wedge(page, 'TEST-006');
    await status(page, 'Switch 06', 'Rack-06, floor 3', 'Save to move it here from Rack-06, floor 2.').waitFor();
    await page.reload();
    await ready(page);
    await page.locator('#sc-step', { hasText: 'Scan what lies in Rack-06, floor 3' }).waitFor();
    assert.equal(await page.locator('[data-place="Rack-06.3"]').getAttribute('aria-pressed'), 'true', 'the place is still chosen on the map');
    assert.equal(await save(page).innerText(), 'Save 1 unit', 'the unit still waits');
    await waiting(page).getByRole('button', { name: 'Do not save Switch 06' }).click();
    await waiting(page).waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await page.locator('#sc-step', { hasText: 'Scan a place, then the equipment in it' }).waitFor();
    assert.deepEqual(s.posts, [], 'nothing was saved');
    checks.push(`${s.username}: a tap on the map chooses a place and gives the field back to the scanner; a reload keeps the place and the units that wait`);
  }

  // A place by its numbers: a floor that is refused says why, one above the floors is an old U number.
  async function placeByNumber(s) {
    const { page } = s;
    await open(s);
    await page.getByRole('button', { name: 'Another place or a position' }).click();
    const floor = page.getByLabel('Floor (0: all)', { exact: true }), use = page.getByRole('button', { name: 'Use this place' });
    const refused = page.getByRole('alert').filter({ hasText: 'Type a whole number from 0 to 42.' });
    await page.getByRole('combobox', { name: 'Rack or storage' }).selectOption('Rack-06');
    for (const wrong of ['43', '-1', '1.5']) {
      await floor.fill(wrong);
      await refused.waitFor();
      assert.equal(await use.isDisabled(), true, `${wrong} is not taken`);
    }
    await floor.fill('30');
    await refused.waitFor({ state: 'detached' });
    await page.getByText('Rack-06 has 4 floors. A higher number is kept as an old U number.').waitFor();
    await page.getByLabel('Position', { exact: true }).fill('left');
    await use.click();
    await status(page, 'Rack-06, U 30, left', 'Place chosen.').waitFor();
    assert.deepEqual(s.posts, [], 'nothing was saved');
    checks.push(`${s.username}: a place by its number: 43, -1 and 1.5 are refused with the reason, U 30 left is taken`);
  }

  // Nine racks: their names stand in two lines over the small map. None is cut or runs into the next one.
  async function nineRacks(s) {
    const { page } = s;
    const list = url => url.pathname === '/api/inventory' && !url.searchParams.has('code');
    const more = async route => {
      const response = await route.fetch(), body = await response.json();
      await route.fulfill({ response, json: { ...body, racks: [...new Set([...body.racks, 'Rack-08', 'Rack-09'])] } });
    };
    await page.route(list, more);
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(origin + '/?tab=scan');
      const names = page.getByRole('button', { name: /^Rack-\d+, whole rack$/ });
      await names.nth(8).waitFor();
      const drawn = await names.evaluateAll(all => all.map(el => {
        const range = document.createRange(); range.selectNodeContents(el);
        const text = range.getBoundingClientRect(), box = el.getBoundingClientRect();
        return { left: text.left, right: text.right, whole: text.top >= box.top && text.bottom <= box.bottom };
      }));
      assert.equal(drawn.length, 9);
      drawn.forEach((name, i) => {
        assert.ok(name.whole, `${width} px: the name of rack ${i + 1} is cut`);
        if (i) assert.ok(name.left - drawn[i - 1].right >= 4, `${width} px: the names of racks ${i} and ${i + 1} run together`);
      });
    }
    await page.unroute(list, more);
    await page.setViewportSize({ width: 1440, height: 1000 });
    checks.push(`${s.username}: the names of nine racks stand apart over the small map, on a desktop and on a phone`);
  }

  // A narrow window (a laptop at 125 %): both lists keep the names of the units; a long one is cut, with the whole of it in
  // its tooltip, instead of pushing the list under the map.
  async function narrowLists(s) {
    const { page } = s, long = 'MQM9790-NS2F Quantum-2 InfiniBand switch, 64 NDR ports, back to back';
    const lists = url => (url.pathname === '/api/inventory' && !url.searchParams.has('code')) || url.pathname === '/api/inventory/serials';
    const rename = async route => {
      const response = await route.fetch(), body = await response.json();
      await route.fulfill({ response, json: { ...body, items: body.items.map((item, i) => (i ? item : { ...item, name: long })) } });
    };
    await page.route(lists, rename);
    for (const [view, name] of [['units', 'Equipment'], ['serials', 'Units with serial numbers']]) {
      await page.goto(`${origin}/?tab=scan&view=${view}`);
      const list = page.getByRole('table', { name, exact: true });
      await list.getByTitle(long, { exact: true }).waitFor();
      for (const width of [1001, 1101, 1241, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const at = await list.evaluate(el => ({ names: [...el.querySelectorAll('thead th')].find(th => th.textContent === 'Unit').getBoundingClientRect().width, right: el.getBoundingClientRect().right, map: document.querySelector('main aside').getBoundingClientRect().left }));
        assert.ok(at.names >= 110, `${width} px, ${name}: the units' names have ${at.names} px`);
        assert.ok(at.right <= at.map, `${width} px, ${name}: the list ends at ${at.right}, under the map that starts at ${at.map}`);
      }
    }
    await page.unroute(lists, rename);
    await page.setViewportSize({ width: 1440, height: 1000 });
    checks.push(`${s.username}: on a narrow window both lists keep the names of the units, and a long name does not push them under the map`);
  }

  async function undoRegistration(s, rack, u) {
    const { page } = s;
    await open(s);
    const before = await barcodes(s), code = `B03-${runId}-${s.username.toUpperCase()}-UNDO`;
    await wedge(page, `LOC:${rack}:${u}:`);
    await wedge(page, code);
    await status(page, code, 'Registered and saved here.').waitFor();
    assert.deepEqual(await newBarcodes(s, before), [code]);
    s.undoing = true;
    await session(page).getByRole('button', { name: `Undo ${code}` }).click();
    await status(page, code, 'Undone. The new unit was removed again.').waitFor();
    s.undoing = false;
    assert.deepEqual(await newBarcodes(s, before), []);
    await session(page).getByText('New, removed again').waitFor();
    checks.push(`${s.username}: Undo takes back a registration`);
  }

  async function labels(s) {
    const { page } = s;
    await open(s);
    await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints += 1; }; });
    await page.getByRole('group', { name: 'Lists' }).getByRole('button', { name: 'Location labels' }).click();
    await page.getByRole('group', { name: 'Label for' }).waitFor();
    // The labels stand beside the desk, not over it: a scan still goes to the scan field.
    await wedge(page, 'TEST-001');
    await page.getByRole('heading', { name: 'Switch 01', exact: true }).waitFor();
    assert.deepEqual(s.lookups, ['TEST-001'], 'the scan is read whole');
    // Never while somebody types in a field of the labels.
    await page.getByRole('combobox', { name: 'Rack or storage' }).selectOption('Rack-02');
    await page.getByLabel('Position, if any', { exact: true }).click();
    await page.keyboard.type('left');
    assert.equal(await page.getByLabel('Position, if any', { exact: true }).inputValue(), 'left');
    assert.equal(await scanInput(page).inputValue(), '');
    const printed = () => page.evaluate(() => [...document.querySelectorAll('body > .scan-label-print .scan-label-card')].map(card => ({ name: card.querySelector('strong').textContent,
      codes: [...card.querySelectorAll('svg')].map(svg => svg.getAttribute('aria-label')) })));
    const card = (name, code) => ({ name, codes: [`QR code ${code}`, `Barcode ${code}`] });
    const print = name => page.getByRole('button', { name, exact: true });
    await print('Print 4 labels').waitFor();
    await page.getByLabel('Last floor', { exact: true }).fill('2');
    assert.deepEqual(await printed(), [card('Rack-02, floor 1, left', 'LOC:Rack-02:1:left'), card('Rack-02, floor 2, left', 'LOC:Rack-02:2:left')], 'a label per floor; both of its codes say the same');
    await print('Print 2 labels').click();
    assert.equal(await page.evaluate(() => window.__prints), 1);
    await page.emulateMedia({ media: 'print' });
    assert.deepEqual(await page.evaluate(() => [...document.body.children].filter(el => el.getClientRects().length).map(el => el.className)), ['scan-label-print'], 'only the labels are printed');
    await page.emulateMedia({ media: null });
    const kind = name => page.getByRole('group', { name: 'Label for' }).getByRole('button', { name, exact: true }).click();
    await kind('Whole rack');
    assert.deepEqual(await printed(), [card('Rack-02', 'RACK:Rack-02')]);
    await kind('Main storage');
    assert.deepEqual(await printed(), [card('Main storage', 'STORE:MAIN')], 'Main storage has one label for the whole unit');
    // What a label says is what the desk reads: here the new place of the unit that was scanned before it.
    await scanInput(page).focus();
    await wedge(page, 'LOC:Rack-02:1:left');
    await status(page, 'Switch 01', 'Rack-02, floor 1, left', 'Save to move it here from Rack-01, floor 2.').waitFor();
    await page.reload();
    await page.getByRole('group', { name: 'Label for' }).waitFor();
    assert.equal(s.posts.length, 0, 'nothing is saved before Save');
    checks.push(`${s.username}: location labels: a scan still lands in the scan field, only the chosen labels are printed, a printed code is read as the unit's new place, and the address keeps the view`);
  }

  async function viewer() {
    const s = await login('viewer');
    const { page } = s;
    await open(s);
    await page.getByRole('note').filter({ hasText: READ_ONLY }).waitFor();
    assert.equal(await page.getByRole('checkbox', { name: /^Register new barcodes automatically/ }).count(), 0, 'no automatic registration');
    // Nothing that saves is there, whatever is shown.
    const nothingToSave = async when => assert.deepEqual(await page.locator('main').evaluate(main => [...main.querySelectorAll('button, select, input')]
      .map(el => el.getAttribute('aria-label') || el.closest('label')?.textContent || el.textContent.trim())
      .filter(name => /^(Save|Put it in|Confirm it|Undo|Link|Register|Existing equipment|Equipment name|Open and edit)/.test(name))), [], when);
    await wedge(page, 'LOC:Rack-01:3:');
    await status(page, 'Rack-01, floor 3', 'Place chosen. Scan equipment to look it up.').waitFor();
    await wedge(page, 'TEST-001');
    await status(page, 'Switch 01', 'Rack-01, floor 2', 'Found. This is its saved place.').waitFor();
    await nothingToSave('beside a unit');
    assert.equal(await waiting(page).count(), 0, 'a Viewer\'s scan waits for nothing');
    const unknown = `B03-${runId}-VIEWER`;
    await wedge(page, unknown);
    await status(page, unknown, 'New barcode. No unit has it.').waitFor();
    await nothingToSave('beside a new barcode');
    assert.equal(s.posts.length, 0, 'Viewer scans never write');
    checks.push('viewer: read-only note, role-aware messages, and nothing that saves, links or registers');
    await s.context.close();
  }

  try {
    for (const [username, rack] of [['operator', 'Rack-04'], ['admin', 'Rack-05']]) {
      const s = await login(username);
      let u = 10;
      for (const gap of [0, 20, 60]) await backToBack(s, rack, u++, gap, 0);
      for (const gap of [1100, 1160, 1220]) await backToBack(s, rack, u++, gap, 600);
      await forcedConflict(s, rack, u++);
      await abortedLookup(s, rack, u++);
      await failedLabelThenItem(s);
      await tooLong(s);
      await newLabelAfterSave(s, username === 'operator' ? 20 : 30);
      await tapAndReload(s);
      await placeByNumber(s);
      await undoRegistration(s, rack, u++);
      await labels(s);
      if (username === 'operator') { await nineRacks(s); await narrowLists(s); }
      await s.context.close();
    }
    await viewer();
    assert.deepEqual(errors, [], 'No browser JavaScript errors');
    assert.deepEqual(unexpectedWrites, [], 'Scanning writes only inventory registrations and locations');
    console.log(JSON.stringify({ passed: checks, errors }, null, 2));
  } catch (error) { console.error('passed before the failure:', checks, 'errors:', errors, unexpectedWrites); throw error; }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
