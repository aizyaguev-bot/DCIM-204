// Assign: a server that was given to an engineer. End to end in Microsoft Edge against tests/browser/preview-server.py with
// DCIM_TEST_ACCOUNTS=1 DCIM_TEST_SERVER_USE=1 (temporary data, nobody is contacted; the SSH use shows that a server that was
// given away is not counted as free).
//   NONE-1 while nobody has a server nothing of it shows: no filter, no column, no line of the legend
//   GIVE-1 the menu beside Move takes an engineer: the mark, the map, the filter and the legend, on every open page without a
//     reload; the button gives way to the mark; UNDO-1 the message's Undo takes it back
//   FORM-1 somebody who is no engineer, the days and a note; what is wrong is said in the form; the keyboard
//   HALF-1 a day without its year is said, not dropped; a click on who has the server already opens the form and wipes
//     nothing; the note of an engineer who left the list is changed, and Returned is undone, with the same name
//   LATE-1 the day it was due back has passed
//   FIND-1 the filter with its address, the search by the person and by the note
//   TABLE-1 the column, its order, "late" is never cut, no sideways scrolling at 1280 and 1440; FILE-1 the CSV file
//   WINDOW-1 the server's window says the same and changes it
//   ROLE-1 a Viewer reads who has it and can change nothing
//   BOTH-1 two people at once: the second is told and nothing is replaced
//   BACK-1 Returned: all of it leaves every open page
//
//   DCIM_TEST_ACCOUNTS=1 DCIM_TEST_SERVER_USE=1 DCIM_PREVIEW_DIST=<built frontend> python tests/browser/preview-server.py 8770
//   DCIM_PREVIEW_URL=http://127.0.0.1:8770 node tests/browser/assign.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8770';
const MARKER = 'LOCAL PREVIEW - TEST DATA', PASSWORD = 'test-password-123', LIVE_MS = 5000;
const dayOf = days => { const at = new Date(Date.now() + days * 86400000), two = n => String(n).padStart(2, '0'); return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`; };
const said = day => { const at = new Date(`${day}T12:00:00`); return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(at.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }); };

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  const pass = line => { checks.push(line); console.log('ok ', line); };
  const until = async (test, what, ms = 8000) => { for (const end = Date.now() + ms; ;) { if (await test()) return; assert.ok(Date.now() < end, typeof what === 'function' ? what() : what); await new Promise(done => setTimeout(done, 60)); } };
  const text = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  async function says(locator, wanted, what = '', ms = 8000) {
    let now = '';
    await until(async () => { now = await locator.count() ? await text(locator.first()) : ''; return wanted instanceof RegExp ? wanted.test(now) : now === wanted; }, () => `${what} says "${now}" and not ${wanted}`, ms);
  }
  async function open(username, path) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    assert.equal((await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } })).status(), 200, `${username} signs in`);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(`${username}: ${error.message}`));
    await page.addInitScript(v => { try { localStorage.setItem('dcim.seenVersion', v); } catch {} }, MARKER);
    await go(page, path);
    return page;
  }
  async function go(page, path) {
    await page.goto(origin + path);
    await page.locator('.lab [data-floor], .lab [data-row]').first().waitFor({ timeout: 25000 });
    await page.evaluate(() => { window.__same = true; });
  }
  const call = (page, method, path, body) => page.evaluate(async ([method, path, body]) => {
    const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  }, [method, path, body]);
  const band = page => page.locator('.dock'), tile = (page, place) => page.locator(`[data-map] [data-floor="${place}"]`);
  const chip = (page, key) => page.locator(`.lab-filters [data-filter="${key}"]`);
  const button = page => band(page).locator('.d-who [data-action="assign"]'), mark = page => band(page).locator('.use-given');
  const toast = (page, words) => page.locator('.lab-toast', { hasText: words }).last();
  const item = (page, name) => page.getByRole('menu').getByRole('menuitem', { name, exact: true });
  const form = page => page.locator('[data-dialog="assign"]');
  const focused = locator => locator.evaluate(el => el === document.activeElement);
  const select = async (page, place, name) => { await tile(page, place).locator('.map-srv').click(); await band(page).getByRole('heading', { name }).waitFor(); };
  const heads = page => page.locator('.lab-table thead th[data-c]').evaluateAll(list => list.map(th => th.textContent));
  const traces = page => page.evaluate(() => [...document.querySelectorAll('.use-given, [data-given], [data-filter="assigned"], th[data-c="assigned"], .map-given')].map(el => el.className || el.tagName));

  const one = await open('operator', '/?tab=lab&srv=opt13');
  assert.equal((await call(one, 'GET', '/api/version')).body.version, MARKER, 'Refuse any real lab environment');
  const admin = await open('admin', '/?tab=lab&srv=opt13'), viewer = await open('viewer', '/?tab=lab&srv=opt13'), grid = await open('operator', '/?tab=lab&view=table&srv=opt13');
  const pages = { Operator: one, Admin: admin, Viewer: viewer, table: grid };
  assert.equal((await call(admin, 'PUT', '/api/ssh/use', { enabled: true })).status, 200);
  await says(chip(one, 'free'), /^20 free/, 'the free servers', 20000);

  // ── nobody has a server ──
  for (const [who, page] of Object.entries(pages)) assert.deepEqual(await traces(page), [], who);
  assert.equal(await button(viewer).count(), 0, 'a Viewer gives nothing away');
  assert.ok(!(await heads(grid)).includes('Assigned to'));
  pass('NONE-1 nothing of it shows while nobody has a server');

  // ── given to an engineer ──
  await button(one).click();
  const names = (await one.getByRole('menu').getByRole('menuitem').allInnerTexts()).map(t => t.trim());
  assert.ok(names.includes('Eden Levi') && names.at(-1) === 'Somebody else, a day or a note', names.join(', '));
  await item(one, 'Eden Levi').click();
  await toast(one, 'OPT13 is assigned to Eden Levi.').waitFor();
  await says(mark(one), 'Assigned to Eden Levi', 'the band');
  await until(() => focused(button(one)), 'the mark has the focus: it took the place of the button');
  for (const [who, page] of Object.entries(pages)) await says(mark(page), 'Assigned to Eden Levi', who, LIVE_MS);
  for (const [who, page] of Object.entries({ Operator: one, Admin: admin, Viewer: viewer })) {
    await says(tile(page, 'Rack-01.3').locator('.map-ln.is-given'), /^Eden Levi/, `${who}: the map`);
    await says(chip(page, 'assigned'), '1 assigned', who);
    await says(chip(page, 'free'), /^19 free/, `${who}: it is not free`);
    assert.match(await text(page.locator('.map-key')), /Assigned/, `${who}: the legend`);
    assert.ok(await page.evaluate(() => window.__same === true), `${who}: without a reload`);
  }
  assert.match(await tile(one, 'Rack-01.3').locator('.map-srv').getAttribute('aria-label'), new RegExp(`^OPT13 .*Eden Levi.*, Rack-01, floor 3, Assigned to Eden Levi since ${said(dayOf(0))}`));
  pass('GIVE-1 one click on an engineer, and every open page shows it');
  await toast(one, 'OPT13 is assigned to Eden Levi.').getByRole('button', { name: 'Undo' }).click();
  await toast(one, 'OPT13 is not assigned.').waitFor();
  for (const [who, page] of Object.entries(pages)) await until(async () => !(await traces(page)).length, `${who}: the Undo leaves nothing`, LIVE_MS);
  pass('UNDO-1 the Undo takes it back everywhere');

  // ── somebody else, the days and a note, with the keyboard ──
  await select(one, 'Rack-01.1', 'OPT11');
  await button(one).focus(); await one.keyboard.press('Enter');
  await item(one, 'Somebody else, a day or a note').waitFor();
  await one.keyboard.press('End'); await one.keyboard.press('Enter');
  await form(one).waitFor();
  const field = label => form(one).getByLabel(label, { exact: true });
  await until(() => focused(field('Assigned to')), 'the name is typed first');
  assert.equal(await field('Since').inputValue(), dayOf(0));
  await one.keyboard.press('Enter');
  await says(form(one).getByRole('alert'), 'Type who gets the server.', 'the form');
  await one.keyboard.type('Noa from Verification');
  await field('Until (if known)').fill(dayOf(-3));
  await field('Note').fill('bring-up of a new card');
  await one.keyboard.press('Enter');
  await says(form(one).getByRole('alert'), 'The day it comes back is before the day it was given.', 'the form');
  await field('Until (if known)').fill(dayOf(6));
  await field('Note').press('Enter');
  await form(one).waitFor({ state: 'detached' });
  await says(mark(one), `Assigned to Noa from Verification until ${said(dayOf(6))}`, 'the band');
  await says(band(one).locator('.use-note'), 'bring-up of a new card', 'the note');
  assert.match(await mark(one).getAttribute('title'), /bring-up of a new card\nMarked by Operator/);
  await button(one).click(); await item(one, 'Change the days or the note').click();
  await until(() => focused(field('Assigned to')), 'the form is open');
  await one.keyboard.press('Escape');
  await form(one).waitFor({ state: 'detached' });
  assert.ok(await focused(button(one)), 'Escape gives the focus back');
  pass('FORM-1 a name that is no engineer, the days and a note, by the keyboard alone');

  // ── a day without its year; who has it already; who left the list ──
  const people = (await call(admin, 'GET', '/api/engineers')).body, engineer = name => people.find(p => p.name.startsWith(name)), roy = engineer('Roy'), ido = engineer('Idan');
  const saved = async key => (await call(admin, 'GET', '/api/assignments')).body[key];
  await select(one, 'Rack-01.2', 'OPT12');
  await button(one).click(); await item(one, 'Somebody else, a day or a note').click();
  await until(() => focused(field('Assigned to')), 'the form is open');
  await one.keyboard.type(ido.name);
  await field('Until (if known)').focus(); await one.keyboard.type('05');
  assert.ok(await field('Until (if known)').evaluate(el => el.validity.badInput), 'the day has no year yet');
  await form(one).locator('[data-action="save-assign"]').click();
  await says(form(one).getByRole('alert'), 'Finish the day, or clear it.', 'the form');
  assert.ok(await focused(field('Until (if known)')), 'the day has the focus');
  await field('Until (if known)').fill(dayOf(9)); await field('Note').fill('keep the card in');
  await one.keyboard.press('Enter');
  await form(one).waitFor({ state: 'detached' });
  const kept = await saved('opt12');
  assert.deepEqual([kept.engineer_id, kept.until, kept.note], [ido.id, dayOf(9), 'keep the card in'], 'a name of the list is that engineer');
  await button(one).click(); await item(one, ido.name).click();
  await until(() => focused(field('Assigned to')), 'who has it already: the form');
  assert.deepEqual([await field('Until (if known)').inputValue(), await field('Note').inputValue()], [dayOf(9), 'keep the card in']);
  await one.keyboard.press('Escape'); await form(one).waitFor({ state: 'detached' });
  assert.deepEqual(await saved('opt12'), kept, 'nothing was wiped');
  assert.equal((await call(admin, 'PUT', `/api/engineers/${ido.id}`, { name: ido.name, active: false })).status, 200);
  await until(async () => { await button(one).click(); const gone = !(await item(one, ido.name).count()); if (!gone) await one.keyboard.press('Escape'); return gone; }, `${ido.name} leaves the menu`);
  await item(one, 'Change the days or the note').click();
  await until(() => focused(field('Assigned to')), 'the form is open');
  await field('Note').fill('two cards'); await one.keyboard.press('Enter');
  await form(one).waitFor({ state: 'detached' });
  assert.deepEqual([(await saved('opt12')).engineer_id, (await saved('opt12')).note], [ido.id, 'two cards'], 'still the same engineer');
  await button(one).click(); await item(one, 'Returned').click();
  await toast(one, `OPT12 is back from ${ido.name}.`).getByRole('button', { name: 'Undo' }).click();
  await toast(one, `OPT12 is assigned to ${ido.name} again.`).waitFor();
  assert.deepEqual([(await saved('opt12')).name, (await saved('opt12')).until, (await saved('opt12')).note], [ido.name, dayOf(9), 'two cards']);
  assert.equal((await call(admin, 'DELETE', `/api/assignments/opt12?rev=${(await saved('opt12')).rev}`)).status, 200);
  await says(chip(one, 'assigned'), '1 assigned', 'OPT12 is back', LIVE_MS);
  pass('HALF-1 a day without its year is said, a click on who has it wipes nothing, and who left the list keeps it');

  // ── late ──
  const all = (await call(admin, 'GET', '/api/assignments')).body;
  assert.equal((await call(admin, 'PUT', '/api/assignments/opt22', { engineer_id: roy.id, since: dayOf(-9), until: dayOf(-1), note: '', rev: '' })).status, 200);
  await says(tile(one, 'Rack-02.2').locator('.map-ln.is-given'), new RegExp(`^${roy.name} late`), 'the map', LIVE_MS);
  await select(one, 'Rack-02.2', 'OPT22');
  await says(mark(one), `Assigned to ${roy.name}, due back ${said(dayOf(-1))}`, 'the band');
  pass('LATE-1 a server that is not back in time says so');

  // ── the filter and the search ──
  await chip(one, 'assigned').click();
  await says(band(one).getByRole('status').first(), /^2 (assigned servers|servers, assigned)$/, 'the list');
  assert.match(one.url(), /show=assigned/);
  assert.deepEqual(await one.locator('[data-map] .map-floor.is-hit').evaluateAll(list => list.map(el => el.dataset.floor)), ['Rack-01.1', 'Rack-02.2']);
  await chip(one, 'assigned').click();
  const box = one.getByRole('combobox', { name: 'Search the lab' });
  for (const q of ['noa from', 'bring-up']) {
    await box.fill(q);
    await until(async () => (await band(one).locator('.d-row .d-nm').allInnerTexts()).join() === 'OPT11', `“${q}” finds OPT11`);
  }
  await box.fill('');
  pass('FIND-1 the filter, its address, and the search by the person or the note');

  // ── the table and its file ──
  assert.deepEqual((await heads(grid)).slice(3, 5), ['Owner', 'Assigned to']);
  const at = await grid.locator('.lab-table thead th').evaluateAll(list => list.findIndex(th => th.dataset.c === 'assigned')), cell = key => grid.locator(`.lab-table [data-row="${key}"] > *`).nth(at);
  assert.deepEqual([await text(cell('opt11')), await text(cell('opt22')), await text(cell('opt13'))], ['Noa from Verification', `${roy.name} late`, '–']);
  for (const [width, height] of [[1280, 720], [1440, 900]]) {
    await grid.setViewportSize({ width, height });
    await until(() => grid.locator('.lab-table').evaluate(el => el.scrollWidth === el.clientWidth), `no sideways scrolling at ${width}`);
    assert.ok(await cell('opt22').evaluate(td => { const word = td.querySelector('.map-late').getBoundingClientRect(), own = td.getBoundingClientRect(); return word.width > 20 && word.right <= own.right; }), `“late” is whole at ${width}`);
    assert.ok(await grid.locator('.lab-table thead th[data-c="assigned"]').evaluate(th => th.firstElementChild.getBoundingClientRect().right <= th.getBoundingClientRect().right), `the heading fits at ${width}`);
  }
  await grid.getByRole('columnheader', { name: 'Assigned to' }).getByRole('button').click();
  assert.deepEqual((await grid.locator('.lab-table [data-row]').evaluateAll(list => list.map(tr => tr.dataset.row))).slice(0, 2), ['opt11', 'opt22'], 'whoever has one comes first');
  pass('TABLE-1 the column beside the owner, its order, and it fits');
  await grid.getByRole('button', { name: 'Shelf labels, cooling units and more' }).click();
  const [file] = await Promise.all([grid.waitForEvent('download'), grid.getByRole('menuitem', { name: 'Save the list as a CSV file' }).click()]);
  const lines = readFileSync(await file.path(), 'utf8').replace(/^\ufeff/, '').trim().split(/\r?\n/);
  assert.match(lines[0], /"?Owner"?,"?Assigned to"?/);
  assert.match(lines.find(l => /OPT11/.test(l)), new RegExp(`"Noa from Verification, since ${said(dayOf(0))}, until ${said(dayOf(6))}, bring-up of a new card"`));
  pass('FILE-1 the file has the person, the days and the note');

  // ── the window ──
  await select(one, 'Rack-01.1', 'OPT11');
  await band(one).getByRole('button', { name: 'More for OPT11' }).click();
  await one.getByRole('menuitem', { name: 'All details' }).click();
  const win = one.locator('[data-window="server"]');
  await says(win.locator('.use-given'), /^Assigned to Noa from Verification/, 'the window');
  await win.locator('.use-given').click(); await item(one, 'Eden Levi').click();
  await says(win.locator('.use-given'), /^Assigned to Eden Levi/, 'the window');
  await says(tile(admin, 'Rack-01.1').locator('.map-ln.is-given'), /^Eden Levi/, 'the map of somebody else', LIVE_MS);
  await one.keyboard.press('Escape');
  await win.waitFor({ state: 'detached' });
  pass('WINDOW-1 the window says who has it, and hands it on');

  // ── a Viewer ──
  await select(viewer, 'Rack-01.1', 'OPT11');
  await says(mark(viewer), /^Assigned to Eden Levi/, 'the Viewer');
  assert.deepEqual([await mark(viewer).evaluate(el => el.tagName), await button(viewer).count()], ['SPAN', 0]);
  for (const [method, path, body] of [['PUT', '/api/assignments/opt12', { name: 'Me', rev: '' }], ['DELETE', '/api/assignments/opt11?rev=x']]) assert.equal((await call(viewer, method, path, body)).status, 403, method);
  pass('ROLE-1 a Viewer reads it and changes nothing');

  // ── two at once ──
  await select(admin, 'Rack-01.1', 'OPT11');
  await button(admin).click(); await item(admin, 'Change the days or the note').click();
  const theirs = form(admin);
  await theirs.getByLabel('Note', { exact: true }).fill('for the whole week');
  assert.equal((await call(one, 'PUT', '/api/assignments/opt11', { name: 'Tal', rev: (await call(one, 'GET', '/api/assignments')).body.opt11.rev })).status, 200);
  await theirs.getByRole('button', { name: 'Save' }).click();
  await says(theirs.getByRole('alert'), /Somebody changed this meanwhile: the server is assigned to Tal now/, 'the form');
  assert.equal(await theirs.getByLabel('Note', { exact: true }).inputValue(), 'for the whole week', 'what was typed stays');
  await admin.keyboard.press('Escape');
  assert.equal((await call(one, 'GET', '/api/assignments')).body.opt11.name, 'Tal');
  assert.ok(all.opt11.rev, 'every entry has a revision');
  pass('BOTH-1 the second of two is told, and nothing is replaced');

  // ── back ──
  for (const [place, name, who] of [['Rack-01.1', 'OPT11', 'Tal'], ['Rack-02.2', 'OPT22', roy.name]]) {
    await select(one, place, name);
    await button(one).click(); await item(one, 'Returned').click();
    await toast(one, `${name} is back from ${who}.`).waitFor();
    await until(async () => (await text(button(one))) === 'Assign' && focused(button(one)), 'the button is back and has the focus');
  }
  for (const [who, page] of Object.entries(pages)) await until(async () => !(await traces(page)).length, `${who}: nothing is left of it`, LIVE_MS);
  await says(chip(one, 'free'), /^20 free/, 'the free servers');
  assert.deepEqual((await call(one, 'GET', '/api/assignments')).body, {});
  pass('BACK-1 returned: all of it leaves every open page, and the server counts as free again');

  assert.deepEqual(errors, []);
  await browser.close();
  console.log(`\n${checks.length} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
