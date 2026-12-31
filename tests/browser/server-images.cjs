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
//   BURN-1 nothing can be burnt before an Admin names a server; BURN-2 the Admin does, and the other windows follow, and two
//     Admins do not undo each other's list; BURN-3 the dialog says what is on the server and what the installer starts with,
//     and starts nothing without an image, the server's name and the password, nor with a wrong one; BURN-4 it names who has
//     the server, and what was said to one name counts for no other; when another computer is read there meanwhile, its name
//     is asked again; BURN-5 a burn that does not come about says so, on the page, in the band and in the log. (The made-up
//     servers are silent to a burn: nothing is ever carried out here.) BURN-6 a server that is being burnt is not called
//     free, the question that switches it off says so, and one that may still start the installer is told for as long as it
//     may; BURN-7 a Viewer has no button and is refused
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
  const IMAGES = ['Fedora 41 for a rack Only the PXE server knows some of its values', 'RHEL 9.4 dev on 1 server', 'RHEL 9.4 bring-up on 1 server', 'RHEL 8.10 lab on 1 server', 'Rocky 9.5 lab', 'Rocky 9.5 by hand It has no kickstart file, so its installer would wait at the screen'];
  assert.deepEqual(await entries(), IMAGES, 'what stands in no group comes first');
  await menu.getByText(/^6 images, read at \d\d:\d\d$/).waitFor();
  await menu.getByText('Left out, because no repository and no kickstart file was found there: Ubuntu 24.04 autoinstall', { exact: true }).waitFor();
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

  // ── burning ──
  const BURN = 'Burn a PXE image on OPT11', burner = operator.page, burn = button(burner, BURN), none = 'No server may be burnt yet.';
  const told401 = async () => { await burner.getByRole('dialog').locator('[data-dialog-error]').waitFor(); return text(burner.locator('[data-dialog-error]')); };
  await burner.goto(origin + PAGE);
  await burner.getByText(`${none} An Admin chooses the servers it is allowed on.`).waitFor();
  assert.deepEqual([await burn.getAttribute('aria-disabled'), await burn.getAttribute('title')], ['true', 'An Admin has not allowed burning on this server']);
  await burn.click({ force: true });
  await burner.getByText('An Admin has not allowed burning on this server', { exact: true }).first().waitFor();
  assert.equal(await burner.getByRole('dialog').count(), 0, 'no dialog, the reason is said');
  const early = await burner.evaluate(async () => (await fetch('/api/server-images/opt11/burn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: 'x', name: 'OPT11', seen: '', although: [], password: 'test-password-123' }) })).status);
  assert.equal(early, 403, 'and the server refuses it as well');
  pass('BURN-1 nothing can be burnt before an Admin names a server');

  await page.getByText(`${none} Choose the servers it is allowed on.`).waitFor();
  await same(burner);
  await button(page, 'Choose servers').click();
  await dialog.getByRole('checkbox', { name: 'OPT11', exact: true }).check();
  // Another Admin allowed OPT13 while this form was open: it stays allowed.
  const allow = change => page.evaluate(async change => { const url = '/api/server-images/settings', now = await (await fetch(url)).json(), burn_servers = { ...now.burn_servers, opt13: now.addresses.opt13, ...change };
    return (await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ burn_servers }) })).status; }, change);
  assert.deepEqual([await allow({ opt13: '192.0.2.77' }), await allow({})], [409, 200], 'not at an address that it does not have');
  await button(dialog, 'Save').click();
  await dialog.waitFor({ state: 'detached' });
  await until(async () => await burn.getAttribute('aria-disabled') == null, 'the Operator can burn on it now', 15000);
  assert.deepEqual([await burner.getByText(none).count(), await button(burner, 'Burn a PXE image on OPT12').getAttribute('aria-disabled'), await stayed(burner)], [0, 'true', true], 'only on that one, and without a reload');
  assert.equal(await button(burner, 'Burn a PXE image on OPT13').getAttribute('aria-disabled'), null, 'and on the one that the other Admin named');
  pass('BURN-2 an Admin names a server, the other window follows, and what another Admin did stays');

  await burn.click();
  const ask = burner.getByRole('dialog', { name: 'Burn a PXE image on OPT11' }), start = button(ask, 'Burn'), pick = ask.getByLabel('Image'), typed = ask.getByLabel('Type OPT11 to confirm'), secret = ask.locator('input[type="password"]');
  await ask.waitFor();
  assert.match(await text(ask), /Its disk is erased and the image is installed on it\. That takes about 45 minutes\. On it now RHEL 9\.4 dev\. Installed on \d+ \w+ at \d\d:\d\d Computer opt11\.lab\.example, HP Z2/);
  assert.equal(await ask.locator('.dlg-note').count(), 0, 'nobody has it');
  assert.equal(await pick.evaluate(el => el === document.activeElement), true, 'the list of images has the focus');
  assert.deepEqual(await pick.locator('option:disabled').evaluateAll(list => list.map(o => o.textContent).filter(t => /not from here/.test(t))), ['Fedora 41 for a rack (not from here)', 'Rocky 9.5 by hand (not from here)'], 'what cannot be burnt from here');
  burner.writes.length = 0;
  await start.click();
  assert.equal(await told401(), 'Choose an image.');
  await pick.selectOption({ label: 'RHEL 9.4 dev' });
  await ask.getByText('The old address stays in POSTFILE: only the repository and the kickstart file get the new one.').waitFor();
  await pick.selectOption({ label: 'RHEL 8.10 lab' });
  assert.match(await text(ask.locator('.im-from')), /^From http:\/\/192\.168\.136\.101\/rhel\/8\.10\/BaseOS\/x86_64\/os, with http:\/\/192\.168\.136\.101\/ks\/rhel810\.ks Its installer starts with 3 arguments$/);
  await ask.getByText('Its installer starts with 3 arguments').click();
  assert.deepEqual(await ask.locator('.im-from li').allInnerTexts(), ['ip=dhcp', 'inst.repo=http://192.168.136.101/rhel/8.10/BaseOS/x86_64/os', 'inst.ks=http://192.168.136.101/ks/rhel810.ks']);
  await ask.getByText('Its files are images/rhel810/vmlinuz, images/rhel810/initrd.img of the PXE server, or those of the repository when the PXE server does not hand them out over HTTP.').waitFor();
  await start.click();
  assert.equal(await told401(), 'Type the name of the server: OPT11.');
  await typed.fill('opt12'); await start.click();
  assert.equal(await told401(), 'Type the name of the server: OPT11.');
  await typed.fill('opt11'); await start.click();
  assert.equal(await told401(), 'Type your password.');
  assert.deepEqual(burner.writes, [], 'nothing was sent');
  await secret.fill('not the password'); await start.click();
  await until(async () => /password/i.test(await told401()) && await told401() !== 'Type your password.', 'a wrong password is refused');
  assert.deepEqual([await secret.inputValue(), await pick.evaluate(el => el.selectedOptions[0].textContent), await typed.inputValue()], ['', 'RHEL 8.10 lab', 'opt11'], 'the password is gone, the rest stays');
  const burns = async () => (await (await operator.context.request.get(origin + '/api/server-images')).json()).burns;
  assert.deepEqual(await burns(), [], 'and nothing was started');
  pass('BURN-3 without an image, the name of the server or the password nothing starts');

  // Somebody gets the server while the dialog is open; then somebody else does.
  const give = (name, rev) => page.evaluate(async body => { const answer = await fetch('/api/assignments/opt11', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return (await answer.json()).opt11?.rev; }, { engineer_id: null, name, since: null, until: null, note: '', rev });
  const tick = ask.getByRole('checkbox', { name: 'Burn it all the same' });
  let rev = await give('Dana Levi', '');
  await ask.getByText(/^Assigned to Dana Levi/).waitFor({ timeout: 15000 });
  burner.writes.length = 0;
  await secret.fill(PASSWORD); await start.click();
  assert.equal(await told401(), 'Somebody has this server. Say that it may be erased all the same.');
  await tick.check();
  rev = await give('Noam Bar', rev);
  await ask.getByText(/^Assigned to Noam Bar/).waitFor({ timeout: 15000 });
  assert.equal(await tick.isChecked(), false, 'what was said to Dana counts for nobody else');
  assert.deepEqual(burner.writes, [], 'nothing was sent');
  // Another computer answers at its address now.
  const other = async route => { const answer = await route.fetch(), said = await answer.json(); said.servers.opt11.seen = '0123456789ab'; await route.fulfill({ response: answer, json: said }); };
  await burner.route('**/api/server-images', other);
  await page.evaluate(() => fetch('/api/server-images/opt12/read', { method: 'POST' }));
  await until(async () => await told401() === 'Another computer or another system was read there just now. Look at what is on it, then type its name again.', 'it is said, and at once', 15000);
  assert.equal(await typed.inputValue(), '', 'its name was typed for the other one');
  await burner.unroute('**/api/server-images', other);
  const again = burner.waitForResponse(answer => new URL(answer.url()).pathname === '/api/server-images', { timeout: 15000 });
  await page.evaluate(() => fetch('/api/server-images/opt12/read', { method: 'POST' }));
  await (await again).finished();
  await new Promise(done => setTimeout(done, 1500));
  await typed.fill('OPT11'); await tick.check();
  pass('BURN-4 who has the server is named, and another computer is not burnt for the one that was shown');

  await secret.fill(PASSWORD); await start.click();
  await ask.waitFor({ state: 'detached', timeout: 15000 });
  const listed = burner.locator('.ip-burns li').first();
  await until(async () => /^OPT11 RHEL 8\.10 lab Not burnt: it did not answer/.test(await text(listed)), 'the burn that did not come about says so', 30000);
  assert.equal(await cell(burner, 'opt11', 0), 'RHEL 9.4 dev', 'the server has what it had');
  const [last] = await burns();
  assert.deepEqual([last.state, last.busy, last.server, last.image], ['failed', false, 'opt11', 'RHEL 8.10 lab']);
  await until(async () => /RHEL 8\.10 lab/.test(await text(page.locator('.ip-burns li').first())), 'the other window has it too', 15000);
  await burner.goto(`${origin}/?tab=lab&srv=opt11`);
  await band.getByText(/^Not burnt: it did not answer/).waitFor();
  const log = JSON.stringify(await (await admin.context.request.get(origin + '/api/ssh/sessions')).json());
  for (const word of ['burn_servers_changed', 'burn_started', 'burn_failed']) assert.match(log, new RegExp(word), word);
  pass('BURN-5 a burn that does not come about says so, and the log has who started it');

  // As the server would tell of a burn that is under way: the pages say so wherever the server stands.
  const under = await open('operator', '/?tab=lab&srv=opt12', { routes: page => page.route('**/api/server-images', async route => {
    const answer = await route.fetch(), said = await answer.json(), ago = minutes => new Date(Date.now() - minutes * 60000).toISOString(), began = ago(11);
    const made = { image: 'Rocky 9.5 lab', detail: '', by: 'Dana Levi', can_cancel: false };
    said.burns.unshift({ ...made, id: 'made-up', server: 'opt12', name: 'OPT12', state: 'installing', reason: '', started_at: began, restart_at: began, ended_at: null, busy: true, left: 0 },
      { ...made, id: 'made-up-2', server: 'opt14', name: 'OPT14', state: 'unknown', reason: 'unreachable', started_at: ago(5000), restart_at: ago(4990), ended_at: ago(4810), busy: false, left: 2 });
    await route.fulfill({ response: answer, json: said });
  }) });
  await under.page.locator('.d-image').getByText(/^The installer runs since \d\d:\d\d, about 45 minutes in all, started by Dana Levi$/).waitFor();
  assert.equal(await under.page.locator('.d-image [data-action="burn"], .d-image [data-action="cancel-burn"]').count(), 0, 'it cannot be stopped any more');
  await button(under.page.locator('.dock'), 'Power').click();
  await under.page.getByRole('menuitem', { name: 'Power off', exact: true }).click();
  const question = under.page.locator('[data-dialog="power"]');
  await question.locator('[data-burning]').getByText(/^Rocky 9\.5 lab is being burnt on it\. The installer runs since \d\d:\d\d, about 45 minutes in all\. If that is interrupted now, the server may be left without a system\.$/).waitFor();
  await under.page.keyboard.press('Escape');
  await question.waitFor({ state: 'detached' });
  assert.deepEqual(under.page.writes, [], 'nothing was switched');
  await under.page.goto(`${origin}/?tab=lab&srv=opt14`);
  await under.page.locator('.d-image').getByText('How the burn ended is not known. Its next start may still be the installer', { exact: true }).waitFor();
  await under.page.goto(origin + PAGE);
  await under.page.locator('.ip-burns li', { hasText: 'OPT14' }).getByText(/^How the burn ended is not known: it did not answer\. Its next start may still be the installer, which erases it: to keep the system it had, choose that one in its boot menu\./).waitFor();
  await close(under);
  pass('BURN-6 the question that switches a server off says that an image is being burnt on it');

  await viewer.page.goto(origin + PAGE);
  await viewer.page.locator('.ip-burns li').first().waitFor();
  assert.equal(await viewer.page.locator('[data-action="burn"]').count(), 0, 'a Viewer has no Burn');
  assert.equal((await viewer.context.request.post(origin + '/api/server-images/opt11/burn')).status(), 403);
  pass('BURN-7 a Viewer sees how it stands and cannot burn');

  const stopped = await open('operator', PAGE, { routes: page => page.route('**/api/server-images', async route => { const answer = await route.fetch(); await route.fulfill({ response: answer, json: { ...await answer.json(), can_read: false, why_not: 'SSH is switched off for this site.' } }); }) });
  await stopped.page.getByText('No server can be read or burnt now: SSH is switched off for this site.').waitFor();
  assert.equal(await button(stopped.page, 'Read all servers').getAttribute('aria-disabled'), 'true');
  assert.equal(await cell(stopped.page, 'opt11', 0), 'RHEL 9.4 dev', 'what was read before stays');
  await close(stopped);
  pass('OFF-1 a VM without SSH says why no server can be read');

  assert.deepEqual(errors, []);
  await browser.close();
  console.log(`${checks.length} checks passed`);
})().catch(error => { console.error(error); process.exit(1); });
