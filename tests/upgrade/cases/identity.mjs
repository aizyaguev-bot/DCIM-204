import assert from 'node:assert/strict';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { PREVIEW_PASSWORD, PREVIEW_VERSION, startPreview } from '../lib/preview.mjs';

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

  await page.locator('input[name="username"]').fill('viewer');
  await page.locator('input[name="password"]').fill(PREVIEW_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const about = page.locator('main p').filter({ hasText: 'Version:' });
  const footer = page.locator('footer.app-footer > span').filter({ hasText: 'Auto-refreshes' });
  const date = 'UI build date: (\\d{4}-\\d{2}-\\d{2})';
  for (const width of [390, 1440]) {
    await t.check(`Help and footer show server version and UTC UI build date at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 844 });
      await about.getByText(PREVIEW_VERSION, { exact: true }).waitFor();
      await visibleText(about, new RegExp(`Version: ${PREVIEW_VERSION} · ${date}$`));
      await visibleText(footer, new RegExp(`^Auto-refreshes every \\d+s · ${PREVIEW_VERSION} · ${date}$`));
      const day = (await about.innerText()).match(new RegExp(date))[1];
      assert.ok(day === before || day === after);
      assert.ok((await footer.innerText()).endsWith(day));
      assert.equal(requests.filter(r => r.method === 'GET' && r.url === `${origin}/api/version`).length, 1);
      t.measure('uiBuildDate', day);
    });
  }

  await t.check('Changelog tab renders the preview release history', async () => {
    await page.getByRole('button', { name: 'Changelog', exact: true }).click();
    await page.getByRole('heading', { name: 'Changelog', level: 1 }).waitFor();
    await page.getByRole('heading', { name: /^v\d+\.\d+/, level: 3 }).first().waitFor();
  });

  const versionUrl = `${origin}/api/version`;
  await t.check('An empty version response keeps Unknown in Help and omits the footer version', async () => {
    // A 204 makes response.json() fail without suppressing any browser console errors.
    await page.route(versionUrl, route => route.fulfill({ status: 204 }), { times: 1 });
    const response = page.waitForResponse(versionUrl);
    await page.goto(help);
    assert.equal((await response).status(), 204);
    await visibleText(about, new RegExp(`Version: Unknown · ${date}$`));
    await visibleText(footer, new RegExp(`^Auto-refreshes every \\d+s · ${date}$`));
  });

  await t.check('Literal unknown remains unchanged and does not open release notes', async () => {
    await page.route(versionUrl, route => route.fulfill({ json: { version: 'unknown' } }), { times: 1 });
    await page.goto(help);
    await about.getByText('unknown', { exact: true }).waitFor();
    await visibleText(footer, new RegExp(` · unknown · ${date}$`));
    assert.equal(await page.locator('#whats-new-heading').count(), 0);
  });

  await t.check("What's new matches and remembers only the server version", async () => {
    await page.route(versionUrl, route => route.fulfill({ json: { version: 'v2.47.1' } }), { times: 1 });
    await page.route(`${origin}/api/changelog`, route => route.fulfill({
      json: { changelog: '## Unreleased\nPending\n## v2.47.1\nCurrent note\n## v2.47.0\nEarlier note' },
    }), { times: 1 });
    await page.goto(help);
    const dialog = page.getByRole('dialog', { name: "What's new in v2.47.1", exact: true });
    await dialog.getByText('Current note', { exact: true }).waitFor();
    assert.doesNotMatch(await dialog.innerText(), /Earlier note/);
    await dialog.getByRole('button', { name: 'Got it' }).click();
    assert.equal(await page.evaluate(() => localStorage.getItem('dcim.seenVersion')), 'v2.47.1');
  });
}
