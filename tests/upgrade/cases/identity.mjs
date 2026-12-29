// Which Lab Manager this is: the tab's icon, the version and the build date in Help & About, the version in the menu,
// the list of versions (What's new) and the one line that says an update happened.
import assert from 'node:assert/strict';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { PREVIEW_VERSION, startPreview } from '../lib/preview.mjs';
import { bar, goTo, heading, PAGES, shown, signIn } from '../lib/site.mjs';

async function visibleText(locator, expected) {
  await locator.waitFor({ state: 'visible' });
  await locator.scrollIntoViewIfNeeded();
  assert.match(await locator.innerText(), expected);
  assert.ok(await locator.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
  }), `outside viewport: ${expected}`);
}

export default async function identity(t) {
  const utcDay = () => new Date().toISOString().slice(0, 10);
  const before = utcDay();
  const build = buildFrontend(t, { label: 'identity' });
  const after = utcDay();
  const { origin } = await startPreview(t, { port: 47815, dist: build.dir });
  const { newPage, requests } = await launchIsolated(t, {
    engine: 'msedge', origin, allowWrites: [/^POST \/api\/auth\/login$/],
  });
  const page = await newPage();
  page.setDefaultTimeout(10_000);
  // A browser with the wrong date must still show the build machine's UTC day.
  await page.clock.setFixedTime(new Date('2020-01-02T12:00:00Z'));
  const help = `${origin}/?tab=admin&section=help`;
  await page.goto(help);
  await page.locator('input[name="username"]').waitFor();

  await t.check('Both icon URLs serve the same decodable image before sign-in', async () => {
    const href = await page.locator('link[rel="icon"]').evaluate(link => link.href);
    assert.equal(new URL(href).origin, origin);
    assert.match(new URL(href).pathname, /^\/assets\/nvidia-mark-[\w-]+\.svg$/);
    // Playwright aborts routed URLs ending in /favicon.ico. Keep routing enabled,
    // decode the same path with a query, then compare the bare URL via guarded Node.
    const icons = await page.evaluate(async urls => Promise.all(urls.map(async url => {
      const response = await fetch(url);
      const blob = await response.blob();
      const image = new Image();
      image.src = URL.createObjectURL(blob);
      try {
        await image.decode();
        return { status: response.status, type: blob.type, width: image.naturalWidth,
          height: image.naturalHeight, body: await blob.text() };
      } finally { URL.revokeObjectURL(image.src); }
    })), [href, '/favicon.ico?identity']);
    const [icon, fallback] = icons;
    assert.deepEqual(fallback, icon);
    assert.equal(icon.status, 200);
    assert.match(icon.type, /^image\//);
    assert.ok(icon.width > 0 && icon.height > 0);
    const bare = await fetch(`${origin}/favicon.ico`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    assert.equal(bare.status, 200);
    assert.equal(bare.headers.get('content-type'), icon.type);
    assert.equal(await bare.text(), icon.body);
    t.measure('icon', { href, type: icon.type, width: icon.width, height: icon.height });
  });

  await signIn(page, 'viewer');
  const about = page.locator('main[data-page="help"] section').filter({ has: page.getByRole('heading', { name: 'About', exact: true }) }).locator('p');
  const built = 'built on (\\d{4}-\\d{2}-\\d{2})\\.';
  // The version stands beside What's new in the menu, on every page.
  const menuEntry = async () => {
    const narrow = page.viewportSize().width <= 1000;
    await (narrow ? page.getByRole('button', { name: 'Menu', exact: true }) : bar(page).getByRole('button', { name: 'Admin', exact: true })).click();
    const text = await page.locator('.k-pop [data-item="changelog"]').innerText();
    await page.keyboard.press('Escape');
    return text.split('\n').map(part => part.trim()).filter(Boolean);
  };
  for (const width of [390, 1440]) {
    await t.check(`Help shows the server's version and the UTC day of the build, and the menu the same version, at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 844 });
      await about.filter({ hasText: PREVIEW_VERSION }).waitFor();
      await visibleText(about, new RegExp(`^Lab Manager ${PREVIEW_VERSION}, ${built}`));
      const day = (await about.innerText()).match(new RegExp(built))[1];
      assert.ok(day === before || day === after);
      assert.deepEqual(await menuEntry(), ['What’s new', PREVIEW_VERSION]);
      // How often the devices are read stood in the footer of every page; now in Help.
      await visibleText(page.locator('main[data-page="help"] dd').filter({ hasText: 'while a page is open' }), /^Read every \d+ seconds while a page is open\./);
      assert.equal(requests.filter(r => r.method === 'GET' && r.url === `${origin}/api/version`).length, 1);
      t.measure('uiBuildDate', day);
    });
  }

  await t.check("What's new lists the versions of the preview's changelog", async () => {
    await page.locator('main[data-page="help"]').getByRole('button', { name: 'What’s new', exact: true }).click();
    await shown(page, 'changelog');
    await page.getByRole('heading', { name: /^v\d+\.\d+/, level: 2 }).nth(1).waitFor();
    await visibleText(page.locator('main[data-page="changelog"] header p'), new RegExp(`^This site runs ${PREVIEW_VERSION}\\.$`));
  });

  const versionUrl = `${origin}/api/version`;
  await t.check('A version that could not be read is said in Help and left out of the menu', async () => {
    // A 204 makes response.json() fail without suppressing any browser console errors.
    await page.route(versionUrl, route => route.fulfill({ status: 204 }), { times: 1 });
    const response = page.waitForResponse(versionUrl);
    await page.goto(help);
    assert.equal((await response).status(), 204);
    await visibleText(about, new RegExp(`^Lab Manager \\(the version could not be read\\), ${built}`));
    assert.deepEqual(await menuEntry(), ['What’s new']);
  });

  const news = page.getByRole('complementary', { name: 'Update', exact: true });
  await t.check('Literal unknown is shown as it is and is no update', async () => {
    const asked = [];
    const note = request => { if (request.url() === `${origin}/api/changelog`) asked.push(request.url()); };
    page.on('request', note);
    await page.route(versionUrl, route => route.fulfill({ json: { version: 'unknown' } }), { times: 1 });
    await page.goto(help);
    await visibleText(about, new RegExp(`^Lab Manager unknown, ${built}`));
    assert.deepEqual(await menuEntry(), ['What’s new', 'unknown']);
    assert.equal(await news.count(), 0);
    assert.deepEqual(asked, []);
    page.off('request', note);
  });

  const changelog = '## Unreleased\nPending\n## v2.47.1 — 2026-12-20 — Current title\nCurrent note\n## v2.47.0 — 2026-12-10 — Earlier title\nEarlier note';
  const updated = async () => {
    await page.route(versionUrl, route => route.fulfill({ json: { version: 'v2.47.1' } }), { times: 1 });
    await page.goto(help);
    await visibleText(about, new RegExp(`^Lab Manager v2\\.47\\.1, ${built}`));
  };
  const seen = () => page.evaluate(() => localStorage.getItem('dcim.seenVersion'));
  await page.route(`${origin}/api/changelog`, route => route.fulfill({ json: { changelog } }));
  for (const width of [390, 1440]) {
    await t.check(`After an update one line names the server's version and covers nothing, at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 844 });
      await updated();
      await visibleText(news, /^Updated to v2\.47\.1\s+Current title\s+See what’s new\s+Got it$/);
      assert.equal(await seen(), PREVIEW_VERSION, 'not seen before it is read');
      assert.equal(await page.evaluate(() => document.activeElement === document.body), true, 'the line takes no focus');
      // The end of the page can be scrolled above the line.
      const free = await page.evaluate(() => {
        scrollTo(0, document.documentElement.scrollHeight);
        const last = [...document.querySelectorAll('main p, main dd')].pop().getBoundingClientRect();
        return document.querySelector('aside[aria-label="Update"]').getBoundingClientRect().top - last.bottom;
      });
      assert.ok(free >= 0, `the line covers ${-free}px of the page's last text`);
    });
  }

  await t.check("Got it remembers the server's version, and the line stays away", async () => {
    await news.getByRole('button', { name: 'Got it', exact: true }).click();
    await news.waitFor({ state: 'detached' });
    assert.equal(await seen(), 'v2.47.1');
  });

  await t.check("See what's new opens the running version and leaves the earlier one folded", async () => {
    // Every load of this browser starts as one that last saw the preview's version (lib/browser.mjs).
    await updated();
    await news.getByRole('button', { name: 'See what’s new', exact: true }).click();
    await shown(page, 'changelog');
    assert.equal(new URL(page.url()).search, PAGES.changelog.search);
    await news.waitFor({ state: 'detached' });
    const line = name => page.locator('main[data-page="changelog"]').getByRole('button', { name });
    assert.equal(await line(/^v2\.47\.1 Current title/).getAttribute('aria-expanded'), 'true');
    assert.equal(await line(/^v2\.47\.0 Earlier title/).getAttribute('aria-expanded'), 'false');
    await page.getByText('Current note', { exact: true }).waitFor();
    assert.equal(await page.getByText('Earlier note', { exact: true }).count(), 0);
    assert.equal(await seen(), 'v2.47.1');
    await goTo(page, 'help');
    await heading(page, 'help').waitFor();
    assert.equal(await news.count(), 0);
  });
}
