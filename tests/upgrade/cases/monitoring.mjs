// The Ping monitor while its reads are slow, fail, come late or are left behind: it says so once, keeps what it shows,
// asks again by itself, and reads nothing once it is left.
import assert from 'node:assert/strict';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';
import { goTo, heading } from '../lib/site.mjs';

const unavailable = { status: 503, json: { detail: 'Service unavailable' } };
const loading = ['Reading the monitors', 'Reading the failures'];
const empty = ['No server is monitored yet. Servers named on a PDU outlet, a KVM port or in the computer inventory come into this list by themselves at the next check. You can also add one by hand.',
  'No failed ping check is recorded yet.'];
const nothing = 'Nothing to show yet.';
// The monitors; the list also has the servers of the lab that no monitor checks ("server:<name>").
const rows = page => page.locator('.pm-list [data-row]:not([data-row^="server:"])');
const names = page => rows(page).locator('[data-focus] b').allInnerTexts();
const checkNow = page => page.getByRole('button', { name: 'Check all now', exact: true }).click();
const alerts = page => page.getByRole('main').getByRole('alert');
const exact = (page, text) => page.getByRole('main').getByText(text, { exact: true });
const status = (page, text) => page.getByRole('main').getByRole('status').filter({ hasText: text });
const listed = page => page.locator('[data-filter="all"]').innerText();
const latest = page => page.getByRole('region', { name: 'Latest failures', exact: true });

export default async function monitoring(t) {
  const { origin } = await startPreview(t, {
    port: 47812, accounts: true, dist: buildFrontend(t).dir, env: { DCIM_FIXTURE_ONE_PLACE: '1' },
  });
  const { context, newPage } = await launchIsolated(t, {
    engine: 'msedge', origin,
    allowWrites: [/^POST \/api\/auth\/login$/],
    expectConsole: [/^Failed to load resource: the server responded with a status of 503\b/],
  });
  const login = await context.request.post(`${origin}/api/auth/login`, {
    data: { username: 'operator', password: PREVIEW_PASSWORD },
  });
  assert.equal(login.status(), 200);
  const getFixture = async path => {
    const response = await context.request.get(`${origin}/api/${path}`);
    assert.equal(response.status(), 200);
    return response.json();
  };
  // Reuse the guarded fixture's actual overview, target and incident schemas. No scheduler is started.
  const auth = await getFixture('auth/status');
  const overview = await getFixture('monitoring');
  const [incident] = await getFixture('monitoring/incidents');
  assert.ok(incident, 'the one-place fixture must supply a recorded incident');
  const sample = overview.targets.find(target => target.id === incident.target_id);
  assert.ok(sample, 'the recorded incident needs a matching target');
  function snapshot(prefix, count = 1) {
    const targets = Array.from({ length: count }, (_, i) => {
      const name = `${prefix}-${i + 1}`;
      return { ...sample, id: name, name, inventory_name: name, host: name, server_key: name, pdu: [], kvm: [] };
    });
    const first = targets[0];
    return {
      overview: { json: { ...overview, service: 'scheduled', targets } },
      incidents: { json: first ? [{ ...incident, target_id: first.id, name: first.name, host: first.host }] : [] },
    };
  }

  await context.clock.install();
  await context.clock.pauseAt(new Date(Date.now() + 60_000));
  const endpoints = { overview: `${origin}/api/monitoring`, incidents: `${origin}/api/monitoring/incidents` };
  const locations = await getFixture('devices/locations');
  async function scenario(title, initial, run, seconds = 15) {
    await t.check(title, async () => {
      const page = await newPage();
      const state = { reply: initial, overview: [], incidents: [], posts: 0 };
      const reads = () => ({ overview: state.overview.length, incidents: state.incidents.length });
      const gate = Promise.withResolvers();
      const hold = reply => ({ ...reply, wait: gate.promise });
      const tick = () => context.clock.fastForward(seconds * 1000);
      try {
        const user = { ...auth.user, preferences: { ...auth.user.preferences, refresh_seconds: seconds } };
        await page.route(`${origin}/api/auth/status`, route => route.request().method() === 'GET'
          ? route.fulfill({ json: { ...auth, user } }) : route.fallback());
        for (const [key, url] of Object.entries(endpoints)) {
          await page.route(url, async route => {
            if (route.request().method() !== 'GET') return route.fallback();
            const reply = state.reply;
            state[key].push(route.request());
            if (reply.wait) await reply.wait;
            await route.fulfill(reply[key]);
          });
        }
        await page.route(`${origin}/api/monitoring/check`, route => {
          if (route.request().method() !== 'POST') return route.fallback();
          state.posts++;
          return route.fulfill({ status: 202, json: { queued: true } });
        });
        const open = () => page.goto(`${origin}/?tab=monitoring`);
        // What was read when the page is at rest: the page's own pair, and once more the monitors for the places and
        // the owners beside them. From here on every refresh is one pair.
        const settled = async () => { await rows(page).first().waitFor(); await page.waitForLoadState('networkidle'); return reads(); };
        const pairs = (from, n) => ({ overview: from.overview + n, incidents: from.incidents + n });
        await run({ page, state, open, tick, hold, reads, settled, pairs, release: gate.resolve });
      } finally {
        gate.resolve();
        await page.unrouteAll({ behavior: 'wait' });
        await page.close();
      }
    });
  }

  await scenario('Initial 503 ends both pending messages and shows one alert, then retries', snapshot('initial'),
    async ({ page, state, open, hold, release, tick }) => {
      state.reply = hold({ ...state.reply, overview: unavailable });
      await open();
      for (const text of loading) await status(page, text).waitFor();
      assert.equal(await listed(page), '– servers', 'no count before the first answer');
      assert.equal(await alerts(page).count(), 0);
      release();
      await alerts(page).waitFor();
      const messages = await alerts(page).locator('p').allInnerTexts();
      assert.deepEqual(messages, ['The monitors could not be read: Service unavailable. The page keeps trying by itself.']);
      for (const text of [...loading, ...empty]) assert.equal(await exact(page, text).count(), 0, text);
      assert.equal(await exact(page, nothing).count(), 2, 'the list and the failures say that there is nothing yet');
      assert.equal(await listed(page), '– servers');
      state.reply = snapshot('retry');
      await tick();
      await rows(page).filter({ hasText: 'retry-1' }).waitFor();
      assert.equal(await alerts(page).count(), 0);
      assert.equal(await exact(page, nothing).count(), 0);
      t.measure('initial503', { pendingBefore: loading, pendingAfter: 0, messages, recovered: true });
    });

  await scenario('Try again after a failed first read asks at once', { overview: unavailable, incidents: unavailable },
    async ({ page, state, open }) => {
      await open();
      await alerts(page).waitFor();
      state.reply = snapshot('asked');
      await alerts(page).getByRole('button', { name: 'Try again', exact: true }).click();
      await rows(page).filter({ hasText: 'asked-1' }).waitFor();
      assert.equal(await alerts(page).count(), 0);
    });

  await scenario('An empty lab shows both empty states without a warning', snapshot('empty', 0), async ({ page, open }) => {
    await page.route(`${origin}/api/devices/`, route => route.fulfill({ json: [] }));
    await page.route(`${origin}/api/devices/locations`, route => route.fulfill({ json: { ...locations, servers: {}, racks: [], empty_ports: [] } }));
    await open();
    for (const text of empty) await exact(page, text).waitFor();
    assert.equal(await listed(page), '0 servers');
    assert.match(await page.locator('main header p').innerText(), /^No server is monitored yet\./);
    for (const text of [...loading, nothing]) assert.equal(await exact(page, text).count(), 0, text);
    assert.equal(await alerts(page).count(), 0);
    t.measure('empty', empty);
  });

  await scenario('Failed incident refresh retains all 100 rows and the failures; success clears the warning', snapshot('saved', 100),
    async ({ page, state, open, tick }) => {
      await open();
      await rows(page).nth(99).waitFor();
      const before = await rows(page).allInnerTexts();
      assert.equal(before.length, 100);
      state.reply = { ...snapshot('partial'), incidents: unavailable };
      await tick();
      await alerts(page).waitFor();
      const stale = await rows(page).allInnerTexts();
      assert.deepEqual(stale, before);
      assert.equal(await latest(page).getByRole('button', { name: /saved-1/ }).count(), 1);
      const warning = await alerts(page).locator('p').innerText();
      assert.equal(warning, 'The monitors could not be read again: Service unavailable. What is shown may be out of date.');
      state.reply = snapshot('fresh', 100);
      await tick();
      await rows(page).filter({ hasText: 'fresh-100' }).waitFor();
      assert.equal(await alerts(page).count(), 0);
      assert.equal(await rows(page).count(), 100);
      t.measure('refresh', { before: before.length, stale: stale.length, warning, recovered: await rows(page).count() });
    });

  for (const seconds of [5, 15, 30, 60]) {
    await scenario(`Queued check and actual page refresh use ${seconds} seconds`, snapshot('start'),
      async ({ page, state, open, reads, settled, pairs }) => {
        await open();
        const first = await settled();
        assert.equal(first.incidents, 1, 'one read of the failures when the page opens');
        assert.ok(first.overview <= 2, `the monitors were read ${first.overview} times when the page opened`);
        await checkNow(page);
        const notice = page.getByRole('status').filter({ hasText: 'Check queued.' }).locator('span');
        await notice.waitFor();
        const message = await notice.innerText();
        assert.equal(message, `Check queued. The list is read again every ${seconds} seconds.`);
        assert.equal(state.posts, 1);
        assert.deepEqual(reads(), pairs(first, 1), 'one pair of reads after the check');
        state.reply = snapshot('polled');
        await context.clock.fastForward(seconds * 1000 - 1);
        assert.deepEqual(reads(), pairs(first, 1), 'no early poll');
        await context.clock.fastForward(1);
        await rows(page).filter({ hasText: 'polled-1' }).waitFor();
        assert.deepEqual(reads(), pairs(first, 2), 'one pair of reads on the interval');
        t.measure(`refresh_${seconds}s`, { message, posts: state.posts, reads: reads() });
      }, seconds);
  }

  await scenario('A delayed poll cannot replace a newer post-check result', snapshot('first'),
    async ({ page, state, open, hold, release, tick, reads, settled, pairs }) => {
      await open();
      const first = await settled();
      state.reply = hold(snapshot('older'));
      await tick();
      await waitFor(() => reads().overview === pairs(first, 1).overview && reads().incidents === pairs(first, 1).incidents, 5000, 'older request pair not pending');
      const older = [state.overview.at(-1), state.incidents.at(-1)];
      state.reply = snapshot('newer');
      await checkNow(page);
      await rows(page).filter({ hasText: 'newer-1' }).waitFor();
      release();
      for (const request of older) {
        const response = await request.response();
        assert.equal(response.status(), 200);
        assert.equal(await response.finished(), null);
      }
      await context.clock.runFor(100);
      assert.deepEqual(await names(page), ['newer-1']);
      assert.equal(await latest(page).getByRole('button', { name: /newer-1/ }).count(), 1);
      assert.equal(await latest(page).getByRole('button', { name: /older-1/ }).count(), 0);
      t.measure('afterLateResponses', await names(page));
    });

  await scenario('Leaving the Ping monitor aborts both in-flight reads and stops polling', snapshot('first'),
    async ({ page, state, open, hold, release, tick, reads, settled, pairs }) => {
      await open();
      const first = await settled();
      state.reply = hold(snapshot('late'));
      await tick();
      await waitFor(() => reads().overview === pairs(first, 1).overview && reads().incidents === pairs(first, 1).incidents, 5000, 'in-flight poll not started');
      const pending = [state.overview.at(-1), state.incidents.at(-1)];
      const afterLeaving = [];
      // Help reads nothing of the lab, so any read of the monitors from here on is one that was left running.
      page.on('request', request => {
        if (request.url().startsWith(endpoints.overview)) afterLeaving.push(`${request.method()} ${request.url()}`);
      });
      await goTo(page, 'help');
      await heading(page, 'help').waitFor();
      release();
      await waitFor(() => pending.every(req => req.failure()), 5000, 'monitoring reads not aborted on unmount');
      for (const req of pending) assert.match(req.failure().errorText, /ERR_ABORTED/);
      await tick();
      await tick();
      assert.deepEqual(afterLeaving, []);
      assert.deepEqual(reads(), pairs(first, 1), 'no monitoring reads after navigation');
      assert.equal(await rows(page).count(), 0);
      assert.equal(await page.getByText('late-1', { exact: true }).count(), 0);
      t.measure('unmount', { aborted: pending.length, extraRequests: afterLeaving.length, intervals: 2 });
    });
}
