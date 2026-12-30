// The pages of the site and their addresses (frontend/src/shell/nav.js, App.jsx, map/), on the isolated fixture
// (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_FIXTURE_ONE_PLACE=1):
// PG-1 the bar and its menus per role, and which entry is the current one; PG-2 a bare ?tab=admin, or a section the
// account cannot see, opens the first one it can; PG-3 what is selected on the Lab page is in the address: Back closes
// it, Forward opens it again, closing survives a reload, a shared link opens it, a name that is gone says so; PG-4 how
// the Lab page is looked at (map or table, connections, a filter, a search) is in the address too, survives a reload and
// is back after Back, all of it also when the page was asked for again meanwhile; PG-5 every address of a page that is gone (Dashboard, Racks, Manage, the old Admin pages) opens
// what replaced it; PG-6 the search finds from another page. Nothing here writes. Only fixture data; no hardware.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:9742';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], writes = [], checks = [];
  try {
    async function signIn(username) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript(() => { try { localStorage.setItem('dcim.seenVersion', 'LOCAL PREVIEW - TEST DATA'); } catch { /* ignore */ } });
      await context.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
      const login = await context.request.post(origin + '/api/auth/login', { data: { username, password: 'test-password-123' } });
      assert.equal(login.status(), 200, `${username} signs in`);
      assert.equal((await (await context.request.get(origin + '/api/version')).json()).version, 'LOCAL PREVIEW - TEST DATA', 'Refuse any real lab environment');
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(`${username}: ${e.message}`));
      page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
      return { page, context };
    }
    const at = page => Object.fromEntries(new URL(page.url()).searchParams);
    const bar = page => page.getByRole('navigation', { name: 'Main' });
    const current = page => bar(page).locator('[aria-current="page"]').allInnerTexts();
    async function menu(page, name) {
      await bar(page).getByRole('button', { name }).click();
      const items = page.locator('.k-pop [role="menuitem"]');
      await items.first().waitFor();
      const names = (await items.locator('span').allInnerTexts()).map(t => t.trim());
      await page.keyboard.press('Escape');
      await page.locator('.k-pop').waitFor({ state: 'detached' });
      return names;
    }
    const titled = (page, name) => page.waitForFunction(want => document.title === `${want} · Lab Manager`, name, { timeout: 20000 });
    const { page, context } = await signIn('admin');
    const band = page.locator('.dock');
    const lab = async () => { await page.locator('.lab[data-view] [data-floor], .lab[data-view="table"] [data-row]').first().waitFor({ timeout: 30000 }); };
    const shows = async (kind, name = '') => { await page.locator(`.dock[data-dock="${kind}"]`).waitFor(); if (name) await band.locator('h2', { hasText: name }).waitFor(); };

    // ── PG-1, PG-2: the bar, its menus and the Admin page, per role ──
    const install = await context.request.get(origin + '/api/pxe/config').then(r => (r.ok() ? r.json() : null)).catch(() => null);
    const LISTS = ['Servers', 'Units', 'PDUs', 'KVMs', 'Racks', 'Cooling units', 'Consoles', 'Scan & Track', 'Ping monitor', 'PXE images'];
    const ROLES = {
      admin: { equipment: [...LISTS, ...(install?.enabled ? ['Remote install'] : []), 'Deleted items'], admin: ['Users', 'Engineers', 'SSH', 'AI assistant', 'Help & About', 'What’s new'] },
      operator: { equipment: [...LISTS, ...(install?.enabled ? ['Remote install'] : []), 'Deleted items'], admin: ['SSH', 'Help & About', 'What’s new'] },
      viewer: { equipment: LISTS, admin: ['Help & About', 'What’s new'] },
    };
    for (const [role, want] of Object.entries(ROLES)) {
      const { page: p, context: c } = role === 'admin' ? { page, context } : await signIn(role);
      await p.goto(origin + '/');
      await p.locator('.lab[data-view] [data-floor]').first().waitFor({ timeout: 30000 });
      assert.deepEqual((await bar(p).locator('.sh-nav').allInnerTexts()).map(t => t.trim()), ['Lab', 'Equipment', 'Power', 'Admin'], `${role}: the bar`);
      assert.deepEqual(await current(p), ['Lab'], `${role}: an address without a page is the Lab page`);
      assert.deepEqual(await menu(p, 'Equipment'), want.equipment, `${role}: the Equipment menu`);
      assert.deepEqual(await menu(p, 'Admin'), want.admin, `${role}: the Admin menu`);
      for (const search of ['?tab=admin', '?tab=admin&section=users', '?tab=admin&section=nothing']) {
        await p.goto(origin + '/' + search);
        await titled(p, want.admin[0]);
        assert.deepEqual(await current(p), ['Admin'], `${role}: ${search}`);
        const people = p.getByRole('button', { name: /^Role for viewer/ });
        if (role === 'admin') await people.waitFor(); else assert.equal(await people.count(), 0, `${role}: only an Admin sees the user table`);
      }
      if (role !== 'admin') await c.close();
    }
    for (const [tab, title, entry] of [['power', 'Power', 'Power'], ['inventory', 'Equipment', 'Equipment'], ['consoles', 'Consoles', 'Equipment'], ['scan', 'Scan & Track', 'Equipment'], ['monitoring', 'Ping monitor', 'Equipment'], ['changelog', 'What’s new', 'Admin']]) {
      await page.goto(`${origin}/?tab=${tab}`);
      await titled(page, title);
      assert.deepEqual(await current(page), [entry], `${title} is under ${entry}`);
      await page.locator('h1').first().waitFor();
      assert.equal(await page.locator('h1').count(), 1, `${title} has one main heading`);
    }
    checks.push('PG-1 the bar and its menus per role, and its current entry', 'PG-2 ?tab=admin opens the first page the account can see');

    // ── PG-3: the selection is in the address ──
    await page.goto(origin + '/?tab=lab'); await lab(); await shows('list');
    const rack = name => page.locator('.map-rack h2 button', { hasText: name });
    await rack('Rack-02').click(); await shows('rack', 'Rack-02');
    assert.equal(at(page).open, 'rack:Rack-02', 'the address names the rack');
    await page.goBack(); await shows('list'); assert.equal(at(page).open, undefined);
    await page.goForward(); await shows('rack', 'Rack-02'); assert.equal(at(page).open, 'rack:Rack-02');
    await band.getByRole('button', { name: 'Close the details' }).click(); await shows('list'); assert.equal(at(page).open, undefined);
    await page.reload(); await lab(); await shows('list');
    await rack('Rack-03').click(); await shows('rack', 'Rack-03');
    await bar(page).getByRole('link', { name: 'Lab', exact: true }).click(); await shows('list'); assert.equal(at(page).open, undefined, 'Lab in the bar clears the selection');
    for (const [search, kind, name] of [['open=rack:Rack-02', 'rack', 'Rack-02'], ['srv=opt11', 'server', 'OPT11'], ['open=dev:pdu1', 'pdu', 'PDU 01'], ['open=dev:kvm1', 'kvm', 'KVM 01'], ['open=floor:Rack-05.4', 'free', 'Rack-05, floor 4'],
      ['open=rack:Nope', 'missing', 'Nope'], ['srv=opt999', 'missing', 'opt999'], ['open=dev:nope', 'missing', 'nope'], ['open=floor:Rack-01.9', 'missing', 'Rack-01, floor 9']]) {
      await page.goto(`${origin}/?tab=lab&${search}`); await lab(); await shows(kind, name);
    }
    checks.push('PG-3 what is selected is in the address: Back, Forward, Close, a shared link, a name that is gone');

    // ── PG-4: how the page is looked at ──
    await page.goto(origin + '/?tab=lab'); await lab();
    const seg = (group, name) => page.getByRole('group', { name: group }).getByRole('button', { name, exact: true });
    await seg('Under each server show', 'Connections').click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get('under') === 'connections');
    await seg('Show the lab as', 'Table').click();
    await page.locator('.lab[data-view="table"] [data-row]').first().waitFor();
    assert.equal(at(page).view, 'table');
    const every = await page.locator('.lab [data-row]').count();
    const filter = page.locator('.lab-filters [data-filter]:not([disabled])').first();
    const key = await filter.getAttribute('data-filter');
    await filter.click();
    await page.waitForFunction(k => new URLSearchParams(location.search).get('show') === k, key);
    await page.reload(); await lab();
    assert.deepEqual([at(page).view, at(page).under, at(page).show], ['table', 'connections', key], 'a reload keeps the view, what is under the servers and the filter');
    assert.equal(await page.locator(`[data-filter="${key}"]`).getAttribute('aria-pressed'), 'true');
    await page.goto(origin + '/?tab=lab&view=table&q=opt11'); await lab();
    assert.equal(await page.getByRole('combobox', { name: 'Search the lab' }).inputValue(), 'opt11', 'a shared search fills the box');
    const found = await page.locator('.lab [data-row]').count();
    assert.ok(found > 0 && found < every, `the table shows what the search found (${found} of ${every})`);
    await page.goto(origin + `/?tab=lab&show=${key}`); await lab();
    await page.locator('.map-rack [data-focus]').first().click();
    await page.waitForFunction(() => /[?&](srv|open)=/.test(location.search));
    await page.goBack(); await shows('list');
    assert.equal(at(page).show, key, 'Back from a selection returns to the filter');
    // The page asked for again shows everything; Back brings the list and the view of the address with its text.
    for (const [search, entry] of [['?tab=monitoring&view=failures&q=opt', 'Ping monitor'], ['?tab=scan&view=serials&q=mt', 'Scan & Track'], ['?tab=lab&view=table&q=opt11', 'Lab']]) {
      await page.goto(`${origin}/${search}`);
      await titled(page, entry);
      await page.waitForFunction(q => document.querySelector('[role="combobox"]')?.value === q, at(page).q);
      const before = at(page);
      if (entry !== 'Lab') await bar(page).getByRole('button', { name: 'Equipment' }).click();
      await (entry === 'Lab' ? bar(page).locator('.sh-nav', { hasText: 'Lab' }) : page.locator('.k-pop [role="menuitem"]', { hasText: entry })).click();
      await page.waitForFunction(() => !new URLSearchParams(location.search).has('q'));
      assert.deepEqual(at(page), { tab: before.tab }, `${entry} again: nothing of it is left`);
      await page.goBack();
      await page.waitForFunction(q => document.querySelector('[role="combobox"]')?.value === q, before.q);
      await page.waitForTimeout(250);
      assert.deepEqual(at(page), before, `${entry}: Back brings all of the address`);
    }
    // And over another page, which writes nothing of its own into the address Back brings.
    for (const [search, entry, other] of [['?tab=lab&view=table&q=opt11', 'Lab', 'Ping monitor'], ['?tab=inventory&show=deleted&q=opt', 'Deleted items', 'Lab'], ['?tab=monitoring&view=failures&q=opt', 'Ping monitor', 'Lab']]) {
      await page.goto(`${origin}/${search}`);
      await titled(page, entry);
      await page.waitForFunction(q => document.querySelector('[role="combobox"]')?.value === q, at(page).q);
      const before = at(page);
      if (other !== 'Lab') await bar(page).getByRole('button', { name: 'Equipment' }).click();
      await (other === 'Lab' ? bar(page).locator('.sh-nav', { hasText: 'Lab' }) : page.locator('.k-pop [role="menuitem"]', { hasText: other })).click();
      await titled(page, other);
      await page.goBack();
      await titled(page, entry);
      await page.waitForTimeout(250);
      assert.deepEqual(at(page), before, `${entry} over ${other}: Back brings all of the address`);
    }
    checks.push('PG-4 the view, what is under the servers, a filter and a search are in the address');

    // ── PG-5: the addresses of pages that are gone ──
    const OLD = [
      ['?tab=dashboard', { tab: 'lab' }], ['?tab=racks', { tab: 'lab' }], ['?tab=dcim', { tab: 'lab' }], ['?tab=twin&select=rack%3ARack-03', { tab: 'lab' }],
      ['?tab=racks&rack=Rack-05', { tab: 'lab', open: 'rack:Rack-05' }], ['?tab=racks&item=u-tray53', { tab: 'lab', open: 'unit:u-tray53' }], ['?tab=dashboard&srv=opt11', { tab: 'lab', srv: 'opt11' }], ['?tab=dashboard&open=dev:pdu1', { tab: 'lab', open: 'dev:pdu1' }],
      ['?tab=manage&type=unit', { tab: 'manage', type: 'unit' }, 'Equipment'],
      ...['?tab=admin&section=devices', '?tab=admin&section=mapping', '?tab=sync'].map(old => [old, { tab: 'inventory', type: 'pdu,kvm' }, 'Equipment']),
      ...['?tab=admin&section=removed', '?tab=admin&show=removed'].map(old => [old, { tab: 'inventory', show: 'deleted' }, 'Equipment']),
      ...['?tab=admin&section=locations', '?tab=locations'].map(old => [old, { tab: 'inventory', type: 'server', show: 'no-location' }, 'Equipment']),
      ...['?tab=admin&section=connections', '?tab=connections'].map(old => [old, { tab: 'inventory', type: 'server' }, 'Equipment']),
      ['?tab=connections&srv=opt11', { tab: 'inventory', type: 'server', srv: 'opt11' }, 'Equipment'], ['?tab=assistant', { tab: 'assistant' }, 'AI assistant'],
    ];
    for (const [old, want, title = 'Lab'] of OLD) {
      await page.goto(`${origin}/${old}`); await titled(page, title);
      if (title === 'Lab') await lab();
      assert.deepEqual(at(page), want, old);
    }
    await page.goto(origin + '/?tab=racks&item=u-tray53'); await page.locator('[data-window="unit"] h2', { hasText: 'Tray 53' }).waitFor();
    await page.goto(origin + '/?tab=connections&srv=opt11'); await page.locator('[data-window="server"] h2', { hasText: 'OPT11' }).waitFor();
    await page.keyboard.press('Escape'); await page.locator('[data-window]').waitFor({ state: 'detached' });
    assert.equal(at(page).srv, undefined, 'Escape closes the window and clears its address');
    checks.push(`PG-5 ${OLD.length} old addresses open what replaced them`);

    // ── PG-6: from another page to a server, and back ──
    // Help has no list of its own for the search box to filter (Power, Equipment and others use it for theirs).
    await page.goto(origin + '/?tab=admin&section=help'); await titled(page, 'Help & About');
    await page.locator('body').press('/');
    await page.keyboard.type('opt21');
    const option = page.getByRole('option').filter({ hasText: 'OPT21' }).first();
    await option.waitFor(); await option.click();
    await lab(); await shows('server', 'OPT21');
    assert.deepEqual([at(page).tab, at(page).srv], ['lab', 'opt21'], 'a result opens on the Lab page');
    await page.goBack(); await titled(page, 'Help & About'); assert.equal(at(page).section, 'help', 'Back returns to the page the search was made on');
    checks.push('PG-6 the search on another page opens the server on the Lab page; Back returns');

    assert.deepEqual(writes, [], 'going around the site writes nothing');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: e.message, checks, errors, writes }, null, 2));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
