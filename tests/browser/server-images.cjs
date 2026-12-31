// "PXE images" (?tab=images) and the PXE image in a server's details, end to end in Microsoft Edge against
// tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 DCIM_TEST_SERVER_IMAGES=1 (temporary data; the servers and the
// PXE menu are made up by server_images_fixture.py and nobody is contacted):
//   READ-1 before anything was read the page says so, and a Viewer finds no word of it on the Lab page; READ-2 "Read all
//     servers" of an Operator: the result comes without a reload, in another window too, and an image that a server does not
//     tell of is not known; READ-3 a server that could not be read says why
//   PAGE-1 the columns sort, the newest first; PAGE-2 the search finds an image, a system and a switch, and stays in the
//     address; PAGE-3 the menu in its groups, with how many servers have each image; PAGE-4 a server's name opens the server
//   LAB-1 the band says the image and leads to the page, and the history is in More; LAB-2 "Read again" reads one server;
//     LAB-3 the window says how the image is known and what the server tells of itself
//   ROLE-1 a Viewer reads the images, without a button, an address, a MAC or a serial number; ROLE-2 an Operator has no
//     settings
//   SET-1 a text without an image is refused and stays; SET-2 a pasted menu is used at once, and taken away again
//   OFF-1 a VM without SSH says why no server can be read
//
//   DCIM_TEST_ACCOUNTS=1 DCIM_TEST_SERVER_IMAGES=1 DCIM_PREVIEW_DIST=<built frontend> python tests/browser/preview-server.py 8770
//   DCIM_PREVIEW_URL=http://127.0.0.1:8770 node tests/browser/server-images.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = process.env.DCIM_PREVIEW_URL || 'http://127.0.0.1:8770';
const MARKER = 'LOCAL PREVIEW - TEST DATA', PASSWORD = 'test-password-123', PAGE = '/?tab=images';

(async () => {
  assert.equal(new URL(origin).hostname, '127.0.0.1', 'Use the isolated local fixture only');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const errors = [], checks = [];
  const pass = line => { checks.push(line); console.log('ok ', line); };

  // routes: what a page is told instead of the fixture's own answer, set before it loads.
  async function open(username, path = PAGE, { routes } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    assert.equal((await context.request.post(origin + '/api/auth/login', { data: { username, password: PASSWORD } })).status(), 200, `${username} signs in`);
    const page = await context.newPage();
    page.writes = [];
    page.on('pageerror', error => errors.push(`${username}: ${error.message}`));
    page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) page.writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
    await page.addInitScript(v => { try { localStorage.setItem('dcim.seenVersion', v); } catch {} }, MARKER);
    if (routes) await routes(page);
    await page.goto(origin + path);
    return { context, page };
  }
  const close = async ({ context, page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); };
  const text = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const until = async (test, what, ms = 10000) => { for (const end = Date.now() + ms; ;) { if (await test().catch(() => false)) return; assert.ok(Date.now() < end, what); await new Promise(done => setTimeout(done, 100)); } };
  const row = (page, key) => page.locator(`.ip-t tr[data-key="${key}"]`);
  const cell = (page, key, n) => row(page, key).locator('td').nth(n).innerText();                    // 0 image, 1 installed, 2 system, 3 port
  const keys = page => page.locator('.ip-t tbody tr').evaluateAll(list => list.map(tr => tr.dataset.key));
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const same = page => page.evaluate(() => { window.__same = true; }), stayed = page => page.evaluate(() => window.__same === true);

  // ── reading ──
  const admin = await open('admin'), { page } = admin;
  assert.equal((await (await admin.context.request.get(origin + '/api/version')).json()).version, MARKER, 'Refuse any real lab environment');
  await page.locator('.ip-t').waitFor();
  assert.equal(await cell(page, 'opt11', 0), 'Not read yet');
  await page.getByText('It was not read yet', { exact: true }).waitFor();
  const looker = await open('viewer', '/?tab=lab&srv=opt11');
  await looker.page.locator('.dock').getByText('Recent activity').waitFor();
  assert.equal(await looker.page.getByText('PXE image', { exact: true }).count(), 0, 'nothing was read, so a Viewer has nothing of it');
  await close(looker);
  pass('READ-1 before anything was read');

  const operator = await open('operator'), viewer = await open('viewer');
  await viewer.page.locator('.ip-t').waitFor();
  await Promise.all([same(page), same(operator.page), same(viewer.page)]);
  await button(operator.page, 'Read all servers').click();
  await until(async () => await cell(operator.page, 'opt11', 0) === 'RHEL 9.4 dev', 'the image after the reading', 25000);
  assert.deepEqual([await cell(operator.page, 'opt12', 0), await cell(operator.page, 'opt13', 0), await cell(operator.page, 'opt14', 0)], ['RHEL 8.10 lab', 'One of Rocky 9.5 lab, Rocky 9.5 by hand', 'Not known']);
  assert.deepEqual([await cell(operator.page, 'opt11', 2), await cell(operator.page, 'opt11', 3), await cell(operator.page, 'opt14', 2)], ['Red Hat Enterprise Linux 9.4', 'sw-lab-1, port Eth1/3', 'Ubuntu 24.04.1 LTS']);
  for (const other of [page, viewer.page]) await until(async () => await cell(other, 'opt12', 0) === 'RHEL 8.10 lab', 'another window follows by itself', 15000);
  await until(async () => await button(operator.page, 'Read all servers').getAttribute('aria-disabled') == null, 'it can be pressed again');
  assert.ok(await stayed(page) && await stayed(operator.page) && await stayed(viewer.page), 'without a reload');
  assert.deepEqual(operator.page.writes, ['POST /api/server-images/read']);
  await operator.page.getByText(/^The image of 3 of \d+ servers is known, read at \d\d:\d\d$/).waitFor();
  pass('READ-2 “Read all servers”: the result without a reload, in the other windows too, and nothing guessed');

  assert.deepEqual([await cell(page, 'opt21', 0), await cell(page, 'opt22', 0), await cell(page, 'opt23', 0)], ["It did not accept Lab Manager's sign-in", 'It did not answer', 'Its SSH port is closed']);
  pass('READ-3 a server that could not be read says why');

  // ── the page ──
  await button(page, 'Installed').click();
  assert.deepEqual((await keys(page)).slice(0, 2), ['opt13', 'opt11'], 'three days ago, then twelve');
  assert.ok((await row(page, 'opt11').getByRole('link').boundingBox()).height >= 24, 'a name is easy to hit');
  assert.equal(await page.locator('.ip-t th[aria-sort]').getAttribute('aria-sort'), 'descending');
  const unknown = (await keys(page)).at(-1);
  await button(page, 'Installed').click();
  assert.equal((await keys(page)).at(-1), unknown, 'what is not known stays last');
  await button(page, 'Server').click();
  pass('PAGE-1 the columns sort, the newest first');

  const search = page.getByRole('searchbox').or(page.getByRole('combobox')).first();
  for (const [q, found] of [['8.10 lab', ['opt12']], ['ubuntu', ['opt14']], ['sw-lab-1', ['opt11', 'opt12']]]) { await search.fill(q); await until(async () => JSON.stringify(await keys(page)) === JSON.stringify(found), `${q} finds ${found}`); }
  assert.match(page.url(), /tab=images&q=sw-lab-1$/);
  await search.fill('no such thing');
  await page.getByText('No server matches no such thing').waitFor();
  await button(page.locator('.k-empty'), 'Clear the search').click();
  await row(page, 'opt11').waitFor();
  assert.doesNotMatch(page.url(), /q=/);
  pass('PAGE-2 the search finds an image, a system and a switch, and stays in the address');

  const menu = page.locator('.ip-menu'), entries = () => menu.locator('li').evaluateAll(list => list.map(li => li.innerText.replace(/\s+/g, ' ').trim()));
  assert.deepEqual(await menu.locator('h3').allInnerTexts(), ['RHEL', 'Rocky']);
  const IMAGES = ['Fedora 41 for a rack', 'RHEL 9.4 dev on 1 server', 'RHEL 9.4 bring-up on 1 server', 'RHEL 8.10 lab on 1 server', 'Rocky 9.5 lab', 'Rocky 9.5 by hand'];
  assert.deepEqual(await entries(), IMAGES, 'what stands in no group comes first');
  await menu.getByText(/^6 images, read at \d\d:\d\d$/).waitFor();
  await menu.getByText('Left out, because no repository and no kickstart file is named there: Ubuntu 24.04 autoinstall', { exact: true }).waitFor();
  pass('PAGE-3 the menu in its groups, with how many servers have each image, and what is left out');

  await row(page, 'opt11').getByRole('link', { name: 'OPT11' }).click();
  await page.waitForURL(/srv=opt11/i);
  await page.goBack();
  await row(page, 'opt11').waitFor();
  pass('PAGE-4 a server’s name opens the server, and Back returns');

  // ── the Lab page ──
  await operator.page.goto(`${origin}/?tab=lab&srv=opt11`);
  const band = operator.page.locator('.d-image'), dock = operator.page.locator('.dock');
  await band.getByText('RHEL 9.4 dev', { exact: true }).waitFor();
  assert.match(await text(band), /Installed \d+ \w+ \d\d:\d\d Read \d\d:\d\d Read again/);
  await dock.getByRole('button', { name: /^More/ }).first().click();
  await operator.page.getByRole('menuitem', { name: 'History' }).waitFor();
  await operator.page.keyboard.press('Escape');
  operator.page.writes.length = 0;
  await band.getByRole('button', { name: 'Read again' }).click();
  await until(async () => /Read \d\d:\d\d Read again/.test(await text(band)) && operator.page.writes.length === 1, 'it was read');
  assert.deepEqual(operator.page.writes, ['POST /api/server-images/opt11/read']);
  assert.equal(await operator.page.locator('.d-image [role="alert"]').count(), 0);
  pass('LAB-1 LAB-2 the band says the image, More has the history, and “Read again” reads that server');

  await operator.page.goto(`${origin}/?tab=lab&srv=opt24`);
  await band.getByText('RHEL 9.4 bring-up', { exact: true }).waitFor();
  await band.getByRole('button', { name: 'Read again' }).click();
  await band.getByText(/^Its host key changed, tried \d\d:\d\d$/).waitFor();
  await until(async () => /^RHEL 9\.4 bring-up\s+Its host key changed, this is from \d\d:\d\d$/.test(await cell(page, 'opt24', 0)), 'the page says that this is from before, in the other window too', 15000);
  await page.getByText(/^The image of 2 of \d+ servers is known, read at \d\d:\d\d\. 1 server could not be read again$/).waitFor();
  assert.equal((await entries()).includes('RHEL 9.4 bring-up'), true, 'it may be another system by now, so it counts for no image');
  pass('LAB-2 what is known from before says so, and why');

  await operator.page.goto(`${origin}/?tab=lab&srv=opt11&sec=full`);
  const block = operator.page.locator('[data-image-block]');
  await block.getByText('RHEL 9.4 dev', { exact: true }).waitFor();
  const told = await text(block);
  for (const said of [/Its installer wrote down that it was started from this image/, /Red Hat Enterprise Linux 9\.4 \(Plow\), kernel 5\.14/, /HP Z2 Tower G9 Workstation Desktop PC, S\/N CZC\w+, BIOS U50/, /eno1 02(:[0-9a-f]{2}){5}, 1 Gb\/s, on sw-lab-1, port Eth1\/3/]) assert.match(told, said);
  await operator.page.goto(`${origin}/?tab=lab&srv=opt11`);
  await band.getByText('RHEL 9.4 dev', { exact: true }).waitFor();
  await button(dock, 'All PXE images').click();
  await operator.page.waitForURL(/tab=images/);
  await operator.page.locator('.ip-t').waitFor();
  pass('LAB-3 the window says how it is known and what the server tells of itself, and the band leads to the page');

  // ── the roles ──
  assert.equal(await cell(viewer.page, 'opt11', 0), 'RHEL 9.4 dev');
  assert.deepEqual(await viewer.page.locator('.ip-t thead th').allInnerTexts(), ['Server', 'PXE image', 'Installed', 'System'], 'no empty column for the switch port a Viewer is not told');
  for (const name of ['Read all servers', 'Settings', 'Read again']) assert.equal(await button(viewer.page, name).count(), 0, `a Viewer has no ${name}`);
  const sent = JSON.stringify(await (await viewer.context.request.get(origin + '/api/server-images')).json());
  assert.match(sent, /RHEL 9\.4 dev/);
  assert.doesNotMatch(sent, /02(:[0-9a-f]{2}){5}|CZC|sw-lab|webrepo|192\.168|10\.7\.|kernel/, 'no MAC, serial number, switch, repository or address');
  await viewer.page.goto(`${origin}/?tab=lab&srv=opt11`);
  await viewer.page.locator('.d-image').getByText('RHEL 9.4 dev', { exact: true }).waitFor();
  assert.equal(await button(viewer.page.locator('.d-image'), 'Read again').count(), 0);
  assert.equal((await viewer.context.request.post(origin + '/api/server-images/read')).status(), 403);
  pass('ROLE-1 a Viewer reads the images and nothing more');
  assert.equal(await button(operator.page, 'Settings').count(), 0);
  assert.equal((await operator.context.request.get(origin + '/api/server-images/settings')).status(), 403);
  pass('ROLE-2 an Operator has no settings');

  // ── the settings ──
  await button(page, 'Settings').click();
  const dialog = page.getByRole('dialog', { name: 'PXE image settings' }), paste = dialog.getByLabel('Or paste its grub.cfg');
  await paste.fill('set timeout=5');
  await button(dialog, 'Save').click();
  await dialog.getByText('No image was found in this text. Paste the whole grub.cfg of the PXE server.').waitFor();
  assert.equal(await paste.inputValue(), 'set timeout=5', 'the text stays');
  await page.keyboard.press('Escape');
  await button(page.getByRole('alertdialog', { name: 'Close without saving?' }), 'Cancel').click();
  assert.equal(await paste.inputValue(), 'set timeout=5', 'Escape asks first, and Cancel goes back to it');
  pass('SET-1 a text without an image is refused and stays, and Escape does not lose it');
  await paste.fill("menuentry 'RHEL 9.4 pasted' { linuxefi /images/rhel94/vmlinuz inst.repo=http://webrepo/rhel/9.4/BaseOS/x86_64/os inst.ks=http://webrepo/ks/rhel94-dev.ks POSTFILE=http://webrepo/post/dev.sh\n  initrdefi /images/rhel94/initrd.img }");
  await button(dialog, 'Save').click();
  await dialog.waitFor({ state: 'detached' });
  await menu.getByText('1 image, pasted by an Admin', { exact: true }).waitFor();
  await until(async () => await cell(page, 'opt11', 0) === 'RHEL 9.4 pasted' && await cell(page, 'opt12', 0) === 'Not known', 'the servers are compared with it at once');
  assert.equal(await button(menu, 'Read again').count(), 0, 'a pasted menu is not read');
  await button(page, 'Settings').click();
  await dialog.getByLabel('Or paste its grub.cfg').fill('');
  await button(dialog, 'Save').click();
  await dialog.waitFor({ state: 'detached' });
  await until(async () => (await entries()).length === 6 && await cell(page, 'opt11', 0) === 'RHEL 9.4 dev', 'the PXE server is asked again');
  pass('SET-2 a pasted menu is used at once, and taken away again');

  const stopped = await open('operator', PAGE, { routes: page => page.route('**/api/server-images', async route => { const answer = await route.fetch(); await route.fulfill({ response: answer, json: { ...await answer.json(), can_read: false, why_not: 'SSH is switched off for this site.' } }); }) });
  await stopped.page.getByText('No server can be read now: SSH is switched off for this site.').waitFor();
  assert.equal(await button(stopped.page, 'Read all servers').getAttribute('aria-disabled'), 'true');
  assert.equal(await cell(stopped.page, 'opt11', 0), 'RHEL 9.4 dev', 'what was read before stays');
  await close(stopped);
  pass('OFF-1 a VM without SSH says why no server can be read');

  assert.deepEqual(errors, []);
  await browser.close();
  console.log(`${checks.length} checks passed`);
})().catch(error => { console.error(error); process.exit(1); });
