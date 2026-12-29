// What an address with ?srv= or ?open= shows, how it is left again, and what a Viewer gets.
//  - Every page but the Lab page opens a window over itself ([data-window]): named and modal, the page behind it out of
//    reach, the top bar not.
//  - The Lab page shows a server, PDU, KVM, rack or floor in its details band ([data-dock]) and the map stays in use;
//    &sec=full, units and activity open the whole window there too. The old addresses of the Dashboard and of Racks land
//    on the Lab page with the same server.
//  - Back, Forward and a reload; Escape and Close go back over the window's own history step; another page drops it.
//  - A name nobody has, removed servers, a Viewer, who may ask for a window by message, and no sideways scroll.
// Fixture: DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1. Read-only: a write fails the suite.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9600';
const PASSWORD = 'test-password-123';
// The 3D twin is switched off (frontend/src/twinLinks.js); its step runs once it is on again.
const TWIN = /export const TWIN_ENABLED = true;/.test(readFileSync(path.join(__dirname, '../../frontend/src/twinLinks.js'), 'utf8'));

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [], writes = [];
  async function login(username, viewport = { width: 1440, height: 1000 }) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch {} });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const answer = await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } });
    assert.equal(answer.status(), 200, `${username} signs in`);
    assert.equal((await (await context.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
    page.on('request', r => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && !/\/api\/auth\//.test(r.url())) writes.push(`${username} ${r.method()} ${new URL(r.url()).pathname}`); });
    return { context, page };
  }
  const win = (page, kind) => page.locator(kind ? `[data-window="${kind}"]` : '[data-window]');
  const band = (page, kind) => page.locator(kind ? `section.dock[data-dock="${kind}"]` : 'section.dock');
  const param = (page, name) => new URL(page.url()).searchParams.get(name);
  const steps = page => page.evaluate(() => history.length);
  const words = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  // The owner, the power and the address are read a moment after the name.
  async function until(check, what, ms = 15000) {
    const end = Date.now() + ms;
    while (!await check()) { if (Date.now() > end) assert.fail(what); await new Promise(ok => setTimeout(ok, 100)); }
  }
  const heading = (page, name) => page.getByRole('heading', { name, exact: true, level: 1 });
  const named = (page, kind, name) => win(page, kind).locator('h2').filter({ hasText: new RegExp(`^${name}$`) });
  const shown = (page, kind, name) => band(page, kind).locator('h2').filter({ hasText: name });
  const outOfReach = page => page.locator('[data-window-backdrop][inert][aria-hidden="true"]').count();
  const mapReady = page => page.locator('.lab[data-view] [data-floor="Rack-01.1"][data-key="opt11"]').waitFor();
  // What More offers now; the menu is closed again.
  async function more(page, scope) {
    await scope.getByRole('button', { name: /^More/ }).click();
    const menu = page.getByRole('menu');
    await menu.waitFor();
    const items = (await menu.getByRole('menuitem').allInnerTexts()).map(t => t.trim());
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    return items;
  }
  async function noSideScroll(page, label) {
    const size = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, view: window.innerWidth,
      inside: [...document.querySelectorAll('[data-window], .lab-window-body, section.dock')].map(e => e.scrollWidth - e.clientWidth) }));
    assert.ok(size.doc <= size.view && size.inside.every(n => n <= 0), `${label}: no horizontal scroll ${JSON.stringify(size)}`);
  }

  try {
    const admin = await login('admin');
    const devices = await (await admin.context.request.get(origin + '/api/devices/')).json();
    assert.ok(devices.some(d => d.id === 'pdu8'), 'Start the fixture with DCIM_FIXTURE_ONE_PLACE=1 (PDU-Rack-08 is missing)');
    const page = admin.page;

    // 1. ?srv= over the Power page: the window with its name and its facts; the page behind it is out of reach, the bar
    //    is not. Back closes it and stays on Power; Forward and a reload open it again.
    await page.goto(origin + '/?tab=power');
    await heading(page, 'Power').waitFor();
    await page.goto(origin + '/?tab=power&srv=opt11');
    const server = win(page, 'server');
    await server.waitFor();
    assert.equal(await server.getAttribute('role'), 'dialog');
    assert.equal(await server.getAttribute('aria-modal'), 'true');
    await named(page, 'server', 'OPT11').waitFor();            // as its label says, once the servers are read
    assert.equal(await page.getByRole('dialog', { name: 'OPT11', exact: true }).count(), 1, 'the window is named by its server');
    await server.locator('[data-facts]').getByText(/^(Answered ping|Last ping check) at \d\d:\d\d/).waitFor();   // one sentence about how it is
    assert.equal(await words(server.locator('[data-place-text]')), 'Rack-01, floor 1');
    await until(async () => /^PDU 01 outlet 1 On, 100 W/.test(await words(server.locator('[data-feed="pdu1:1"]'))), 'the window has the power of its outlet');
    assert.match(await words(server.locator('[data-place-kvm]')), /^KVM 01 port 1/);
    await server.locator('[data-owner-value]').filter({ hasText: /^Fixture owner$/ }).waitFor();
    assert.equal(await heading(page, 'Power').count(), 0, 'the page behind is hidden from assistive technology');
    assert.equal(await outOfReach(page), 1, 'and inert');
    assert.equal(await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Lab', exact: true }).count(), 1, 'the top bar stays in reach');
    await page.goBack();
    await heading(page, 'Power').waitFor();
    assert.equal(await win(page).count(), 0, 'Back closes the window');
    assert.equal(param(page, 'tab'), 'power');
    assert.equal(await outOfReach(page), 0, 'the page can be used again');
    await page.goForward();
    await named(page, 'server', 'OPT11').waitFor();
    await page.reload();
    await named(page, 'server', 'OPT11').waitFor();
    checks.push('?tab=power&srv=opt11 opens the window "OPT11" (Rack-01, floor 1; PDU 01 outlet 1; KVM 01 port 1; its owner) over the page, which is inert; Back, Forward and a reload follow the address');

    // 2. Escape and Close leave it. A window this page opened goes back over its own history step.
    await page.keyboard.press('Escape');
    await win(page).waitFor({ state: 'detached' });
    assert.equal(param(page, 'srv'), null, 'Escape drops srv from the address');
    assert.equal(param(page, 'tab'), 'power');
    await page.goto(origin + '/?tab=inventory&type=pdu');
    await page.locator('[data-uid="dev:pdu1"] [data-focus]').click();
    await named(page, 'pdu', 'PDU 01').waitFor();
    assert.equal(param(page, 'open'), 'dev:pdu1');
    const length = await steps(page);
    await win(page, 'pdu').getByRole('button', { name: 'Close', exact: true }).click();
    await win(page).waitFor({ state: 'detached' });
    assert.equal(param(page, 'open'), null);
    assert.equal(param(page, 'type'), 'pdu', 'the list is as it was');
    assert.equal(await steps(page), length, 'no new history step for closing');
    await page.goForward();
    await named(page, 'pdu', 'PDU 01').waitFor();
    await page.goBack();
    await win(page).waitFor({ state: 'detached' });
    checks.push('Escape and Close leave the window; a PDU opened from Equipment is open=dev:pdu1 over the same list, and Close goes back over its step');

    // 3. The Lab page: the same address shows the server in the band, and the map beside it stays in use. The old pages'
    //    addresses land here. The first choice is one history step, the next ones take its place, Back clears the choice.
    for (const old of ['dashboard', 'racks', 'lab']) {
      await page.goto(`${origin}/?tab=${old}&srv=opt11`);
      await shown(page, 'server', 'OPT11').waitFor();
      assert.equal(param(page, 'tab'), 'lab', `?tab=${old} opens the Lab page`);
      assert.equal(param(page, 'srv'), 'opt11');
    }
    for (const fact of ['Rack-01, floor 1', 'Fixture owner', 'PDU 01', 'Outlet 1, on, 100 W', 'KVM 01 port 1', 'opt11']) await until(async () => (await words(band(page, 'server'))).includes(fact), `the band says "${fact}"`);
    assert.equal(await win(page).count(), 0, 'no window over the map');
    assert.equal(await outOfReach(page), 0, 'the map can be used');
    const tile = place => page.locator(`[data-floor="${place}"] .map-srv`);
    assert.equal(await tile('Rack-01.1').getAttribute('aria-pressed'), 'true', 'its floor is marked on the map');
    await page.goto(origin + '/?tab=lab');
    await mapReady(page);
    const before = await steps(page);
    await tile('Rack-01.1').click();
    await shown(page, 'server', 'OPT11').waitFor();
    assert.equal(await steps(page), before + 1, 'the first choice is a history step');
    await tile('Rack-01.2').click();
    await shown(page, 'server', 'OPT12').waitFor();
    assert.equal(param(page, 'srv'), 'opt12');
    assert.equal(await steps(page), before + 1, 'the next one takes its place');
    await page.goBack();
    await band(page, 'list').waitFor();
    assert.equal(param(page, 'srv'), null, 'Back clears the choice and stays on the Lab page');
    await page.goForward();
    await shown(page, 'server', 'OPT12').waitFor();
    await page.reload();
    await shown(page, 'server', 'OPT12').waitFor();
    checks.push('on the Lab page ?srv= (also of the old Dashboard and Racks addresses) shows the server in the band, the map stays in use; Back clears the choice, Forward and a reload keep it');

    // 4. The whole window over the Lab page: All details, and sec=units / sec=activity on their own part. Escape goes
    //    back to the band with the same server.
    await band(page, 'server').getByRole('button', { name: 'More for OPT12' }).click();
    const whole = await steps(page);
    await page.getByRole('menuitem', { name: 'All details', exact: true }).click();
    await named(page, 'server', 'OPT12').waitFor();
    assert.equal(param(page, 'sec'), 'full');
    assert.equal(await outOfReach(page), 1, 'the Lab page is behind it');
    await page.keyboard.press('Escape');
    await win(page).waitFor({ state: 'detached' });
    await shown(page, 'server', 'OPT12').waitFor();
    assert.deepEqual([param(page, 'srv'), param(page, 'sec')], ['opt12', null]);
    assert.ok(await steps(page) <= whole + 1, 'closing adds no step');
    for (const sec of ['units', 'activity']) {
      await page.goto(`${origin}/?tab=lab&srv=opt11&sec=${sec}`);
      await named(page, 'server', 'OPT11').waitFor();
      const part = win(page, 'server').locator(`[data-section="${sec}"]`);
      await part.waitFor();
      await page.waitForFunction(s => { const at = document.querySelector(`[data-window="server"] [data-section="${s}"]`)?.getBoundingClientRect(); return at && at.top >= 0 && at.top < innerHeight; }, sec);
    }
    checks.push('All details, sec=units and sec=activity open the whole window over the Lab page; Escape goes back to the band with the same server');

    // 5. A name nobody has says so and offers a search, in the window and in the band; an unknown kind opens nothing.
    await page.goto(origin + '/?tab=power&srv=kvm%20power');
    await win(page, 'server').getByText('No server is named kvm power.', { exact: true }).waitFor();
    assert.equal(await words(win(page, 'server').locator('[data-facts]')), 'Not found');
    assert.equal(await win(page, 'server').getByRole('group', { name: 'Actions' }).getByRole('button').count(), 0, 'nothing can be done with it');
    await win(page, 'server').getByLabel('Find a server').fill('opt1');
    await win(page, 'server').getByRole('button', { name: 'OPT12', exact: true }).click();
    await named(page, 'server', 'OPT12').waitFor();
    assert.equal(param(page, 'srv'), 'opt12', 'the search opens the server it found in place');
    await page.goto(origin + '/?tab=lab&srv=kvm%20power');
    await band(page, 'missing').getByText('No server has this name now', { exact: true }).waitFor();
    await band(page, 'missing').getByRole('button', { name: 'Search for it' }).click();
    assert.equal(await page.getByRole('combobox', { name: 'Search the lab' }).inputValue(), 'kvm power', 'the search has the name');
    for (const tab of ['power', 'lab']) {
      await page.goto(`${origin}/?tab=${tab}&open=bogus:1`);
      if (tab === 'power') await heading(page, 'Power').waitFor(); else { await mapReady(page); await band(page, 'list').waitFor(); }
      assert.equal(await win(page).count(), 0, `open=bogus:1 opens nothing on ${tab}`);
    }
    checks.push('srv=kvm%20power says that no server has this name; the window\'s search opens OPT12 in its place, the band fills the search; open=bogus:1 opens nothing');

    // 6. Windows of the other kinds: a PDU (Back closes it), a unit, a record that only the 3D has. On the Lab page a PDU
    //    is in the band, a unit is a window.
    await page.goto(origin + '/?tab=power');
    await heading(page, 'Power').waitFor();
    await page.goto(origin + '/?tab=power&open=dev:pdu8');
    await named(page, 'pdu', 'PDU-Rack-08').waitFor();
    await page.goBack();
    await heading(page, 'Power').waitFor();
    assert.equal(await win(page).count(), 0, 'Back closes the PDU window');
    await page.goto(origin + '/?tab=power&open=unit:u-pc300');
    await named(page, 'unit', 'OPT300').waitFor();
    await page.goto(origin + '/?tab=power&open=twin:ITEM-0044');
    await win(page, 'twin').locator('h2', { hasText: 'Blue mobile stand' }).waitFor();
    await win(page, 'twin').getByText('Only in the 3D', { exact: true }).waitFor();
    await page.goto(origin + '/?tab=lab&open=dev:pdu8');
    await shown(page, 'pdu', 'PDU-Rack-08').waitFor();
    assert.equal(await win(page).count(), 0);
    await page.goto(origin + '/?tab=lab&open=unit:u-pc300');
    await named(page, 'unit', 'OPT300').waitFor();
    checks.push('open=dev:pdu8 opens the PDU (its window on Power, the band on the Lab page), open=unit:u-pc300 the unit, open=twin:ITEM-0044 the 3D record');

    // 7. Another page drops the window, and what was chosen on the Lab page.
    await page.goto(origin + '/?tab=power&srv=opt11');
    await named(page, 'server', 'OPT11').waitFor();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Lab', exact: true }).click();
    await win(page).waitFor({ state: 'detached' });
    await band(page, 'list').waitFor();
    assert.deepEqual([param(page, 'tab'), param(page, 'srv')], ['lab', null], 'the Lab page opens without the server');
    await tile('Rack-01.1').click();
    await shown(page, 'server', 'OPT11').waitFor();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Power', exact: true }).click();
    await heading(page, 'Power').waitFor();
    assert.deepEqual([param(page, 'tab'), param(page, 'srv')], ['power', null]);
    assert.equal(await win(page).count(), 0, 'no window opens over the next page');
    checks.push('a click on another page in the bar closes the window and drops srv; the Lab page\'s choice does not follow to the next page');

    // 8. Only the twin's frame may ask for a window: a message of the page itself or of any other frame does nothing.
    const ask = target => { for (const to of [parent, window]) { to.postMessage({ type: 'twin:open-server', key: 'opt12' }, location.origin); to.postMessage({ type: 'twin:open', target }, location.origin); } };
    await page.evaluate(ask, { kind: 'server', id: 'opt12' });
    await page.evaluate(() => new Promise(ok => { const f = document.createElement('iframe'); f.name = 'stranger'; f.src = '/api/version'; f.onload = ok; document.body.append(f); }));
    await page.frame({ name: 'stranger' }).evaluate(ask, { kind: 'server', id: 'opt12' });
    await page.waitForTimeout(500);
    assert.equal(await win(page).count(), 0, 'a message from another window is ignored');
    assert.equal(param(page, 'srv'), null);
    if (TWIN) {
      await page.goto(origin + '/?tab=twin');
      await page.frameLocator('iframe[title="3D Digital Twin"]').locator('body').waitFor();
      const twinFrame = page.frames().find(f => f.url().includes('/twin/'));
      assert.ok(twinFrame, 'the twin frame loaded');
      await twinFrame.evaluate(() => parent.postMessage({ type: 'twin:open', target: { kind: 'server', id: 'opt12' } }, location.origin));
      await named(page, 'server', 'OPT12').waitFor();
      assert.deepEqual([param(page, 'tab'), param(page, 'srv')], ['twin', 'opt12'], 'the window opens over the Twin tab');
      await page.keyboard.press('Escape');
      await win(page).waitFor({ state: 'detached' });
    } else {
      await page.goto(origin + '/?tab=twin&srv=opt12');
      await shown(page, 'server', 'OPT12').waitFor();
      assert.equal(param(page, 'tab'), 'lab', 'while the 3D is off its address is the Lab page\'s');
      assert.equal(await page.locator('iframe').count(), 0);
    }
    checks.push(TWIN ? 'a message from the page or from another frame is ignored; the twin frame\'s twin:open opens OPT12 over the Twin tab'
      : 'a message from the page or from another frame opens nothing; the 3D is off, and ?tab=twin&srv=opt12 shows OPT12 on the Lab page');

    // 9. A Viewer reads everything and changes nothing; a removed server is read only for everybody, and the band says so.
    const viewer = await login('viewer'), changes = '[data-tool], [data-power], [data-edit], [data-action="power"], [data-action="move"], [data-action="move-to"], [data-action="owner"], [data-action="scan-unit"], [data-action="add-unit"], [data-action="pin"], [data-action="network"]';
    await viewer.page.goto(origin + '/?tab=power&srv=opt53');
    await named(viewer.page, 'server', 'OPT53').waitFor();
    const read = win(viewer.page, 'server');
    await read.getByText('Read only. Changes need the Operator role.', { exact: true }).waitFor();
    await read.locator('[data-owner-disagree]').waitFor();
    assert.equal(await words(read.locator('[data-owner-disagree]')), 'Its feeds disagree: OPT53 (PSU1): Alice Feed, OPT53 (PSU2): Bob Feed.');
    assert.equal(await read.locator(changes).filter({ visible: true }).and(viewer.page.locator('button, a')).count(), 0, 'nothing to change in the window');
    assert.deepEqual(await more(viewer.page, read), ['Show on the map', 'Copy link']);
    await viewer.page.goto(origin + '/?tab=lab&srv=opt53');
    await shown(viewer.page, 'server', 'OPT53').waitFor();
    await band(viewer.page, 'server').getByText('Read only', { exact: true }).waitFor();
    assert.equal(await band(viewer.page, 'server').locator(changes).count(), 0, 'nothing to change in the band');
    assert.deepEqual(await more(viewer.page, band(viewer.page, 'server')), ['All details', 'Print its shelf label', 'Copy link']);
    await viewer.context.close();
    const operator = await login('operator'), away = win(operator.page, 'server');
    // OPT74 still has its label on a PDU, OPT98 has no port left.
    for (const [key, name] of [['opt74', 'OPT74'], ['opt98', 'OPT98']]) {
      await operator.page.goto(`${origin}/?tab=power&srv=${key}`);
      await named(operator.page, 'server', name).waitFor();
      await away.getByText('It cannot be changed until it is restored.', { exact: true }).waitFor();
      await away.locator('[data-removed-banner="removed"]').waitFor();
      assert.match(await words(away.locator('[data-removed-banner]')), /^Removed from the lab on .+\. Read only\.$/);
      assert.equal(await away.locator(changes).and(operator.page.locator('button, a')).count(), 0, `nothing to change on ${name}`);
      assert.deepEqual(await more(operator.page, away), ['Copy link'], 'it is not on the map');
      assert.equal(await away.getByRole('button', { name: 'Show on the map' }).count(), 0);
      await operator.page.goto(`${origin}/?tab=lab&srv=${key}`);
      await shown(operator.page, 'missing', name).waitFor();
      await band(operator.page, 'missing').getByText('This server was removed from the lab', { exact: true }).waitFor();
      await band(operator.page, 'missing').getByRole('button', { name: 'Open its record' }).click();
      await away.locator('[data-removed-banner="removed"]').waitFor();
      assert.deepEqual([param(operator.page, 'srv'), param(operator.page, 'sec')], [key, 'full']);
    }
    await operator.context.close();
    checks.push('a Viewer reads both (the owners of the two feeds too) and gets no button that changes anything; a removed server, also one with no port left, is read only, and the band leads to its record');

    // 10. No sideways scroll at 1440, 1280, 1024, 390 and 375 px, with the window over a page and with the band. The window
    //     stands at the right under the bar from 1280 px; on a phone it is the whole screen.
    for (const width of [1440, 1280, 1024, 390, 375]) {
      await page.setViewportSize({ width, height: width < 600 ? 812 : 900 });
      await page.goto(origin + '/?tab=power&srv=opt53');
      await named(page, 'server', 'OPT53').waitFor();
      await win(page, 'server').locator('[data-unit-id="u-tray53"]').waitFor();
      await page.waitForTimeout(250);
      await noSideScroll(page, `the window at ${width} px`);
      const box = await win(page, 'server').boundingBox();
      if (width >= 1280) {
        const bar = await page.locator('.sh-bar').boundingBox();
        assert.ok(Math.abs(box.width - 620) <= 2 && box.x + box.width >= width - 2, `${width} px: a 620 px sheet at the right ${JSON.stringify(box)}`);
        assert.ok(box.y >= bar.y + bar.height - 1, `${width} px: it leaves the bar free`);
      } else if (width <= 640) assert.ok(box.width >= width - 1 && box.height >= 811, `${width} px: the whole screen ${JSON.stringify(box)}`);
      await page.goto(origin + '/?tab=lab&srv=opt53');
      await shown(page, 'server', 'OPT53').waitFor();
      await page.waitForTimeout(250);
      await noSideScroll(page, `the band at ${width} px`);
    }
    checks.push('no sideways scroll at 1440 / 1280 / 1024 / 390 / 375 px with the window or the band; a 620 px sheet under the bar from 1280 px, the whole screen on phones');

    assert.deepEqual(errors, [], 'No browser JavaScript errors');
    assert.deepEqual(writes, [], 'Opening windows writes nothing');
    console.log(JSON.stringify({ passed: checks }, null, 2));
    await admin.context.close();
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
