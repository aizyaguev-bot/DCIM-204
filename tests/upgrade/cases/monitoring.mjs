import assert from 'node:assert/strict';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';

const unavailable = { status: 503, json: { detail: 'Service unavailable' } };
const loading = ['Loading monitor…', 'Loading incidents…'];
const empty = ['Servers are imported from PDU/KVM labels and computer inventory during a check. You can also add a server here.',
  'No failed ICMP checks recorded yet.'];
const rows = page => page.getByRole('button', { name: /^View history for / });
const checkNow = page => page.getByRole('button', { name: 'Check all now', exact: true }).click();
const alerts = page => page.getByRole('main').getByRole('alert');
const exact = (page, text) => page.getByText(text, { exact: true });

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
  async function scenario(title, initial, run, seconds = 15) {
    await t.check(title, async () => {
      const page = await newPage();
      const state = { reply: initial, requests: [], posts: 0 };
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
            state.requests.push(route.request());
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
        await run({ page, state, open, tick, hold, release: gate.resolve });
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
      for (const text of loading) await exact(page, text).waitFor();
      assert.equal(await alerts(page).count(), 0);
      release();
      await alerts(page).waitFor();
      const messages = await alerts(page).allInnerTexts();
      assert.deepEqual(messages, ['Could not load monitoring data. Retrying automatically. Details: Service unavailable']);
      for (const text of [...loading, ...empty]) assert.equal(await exact(page, text).count(), 0);
      await page.getByRole('heading', { name: 'Servers —', exact: true }).waitFor();
      state.reply = snapshot('retry');
      await tick();
      await rows(page).filter({ hasText: 'retry-1' }).waitFor();
      assert.equal(await alerts(page).count(), 0);
      t.measure('initial503', { pendingBefore: loading, pendingAfter: 0, messages, recovered: true });
    });

  await scenario('Empty success shows both empty states without a warning', snapshot('empty', 0), async ({ page, open }) => {
    await open();
    for (const text of empty) await exact(page, text).waitFor();
    await page.getByRole('heading', { name: 'Servers 0', exact: true }).waitFor();
    for (const text of loading) assert.equal(await exact(page, text).count(), 0);
    assert.equal(await alerts(page).count(), 0);
    t.measure('empty', empty);
  });

  await scenario('Failed incident refresh retains all 100 rows and the log; success clears the warning', snapshot('saved', 100),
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
      assert.equal(await page.getByRole('button', { name: 'saved-1', exact: true }).count(), 1);
      const warning = await alerts(page).innerText();
      assert.equal(warning, 'Monitoring could not refresh: Service unavailable. Previously displayed results may be out of date.');
      state.reply = snapshot('fresh', 100);
      await tick();
      await rows(page).filter({ hasText: 'fresh-100' }).waitFor();
      assert.equal(await alerts(page).count(), 0);
      assert.equal(await rows(page).count(), 100);
      t.measure('refresh', { before: before.length, stale: stale.length, warning, recovered: await rows(page).count() });
    });

  for (const seconds of [5, 15, 30, 60]) {
    await scenario(`Queued check and actual page refresh use ${seconds} seconds`, snapshot('start'),
      async ({ page, state, open }) => {
        await open();
        await rows(page).waitFor();
        await checkNow(page);
        const notice = page.getByRole('status').filter({ hasText: 'Check queued.' });
        await notice.waitFor();
        const message = await notice.innerText();
        assert.equal(message, `Check queued. This page refreshes results every ${seconds} seconds.`);
        assert.equal(state.posts, 1);
        assert.equal(state.requests.length, 4, 'initial and post-check reads');
        state.reply = snapshot('polled');
        await context.clock.fastForward(seconds * 1000 - 1);
        assert.equal(state.requests.length, 4, 'no early poll');
        await context.clock.fastForward(1);
        await rows(page).filter({ hasText: 'polled-1' }).waitFor();
        assert.equal(state.requests.length, 6, 'one pair of reads on the interval');
        t.measure(`refresh_${seconds}s`, { message, posts: state.posts, reads: state.requests.length });
      }, seconds);
  }

  await scenario('A delayed poll cannot replace a newer post-check result', snapshot('first'),
    async ({ page, state, open, hold, release, tick }) => {
      await open();
      await rows(page).waitFor();
      state.reply = hold(snapshot('older'));
      await tick();
      await waitFor(() => state.requests.length === 4, 5000, 'older request pair not pending');
      const older = state.requests.slice(2);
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
      assert.deepEqual(await rows(page).allInnerTexts(), ['newer-1']);
      assert.equal(await page.getByRole('button', { name: 'newer-1', exact: true }).count(), 1);
      t.measure('afterLateResponses', await rows(page).allInnerTexts());
    });

  await scenario('Leaving Ping Monitor aborts both in-flight reads and stops polling', snapshot('first'),
    async ({ page, state, open, hold, release, tick }) => {
      await open();
      await rows(page).waitFor();
      state.reply = hold(snapshot('late'));
      await tick();
      await waitFor(() => state.requests.length === 4, 5000, 'in-flight poll not started');
      const pending = state.requests.slice(2);
      const afterLeaving = [];
      await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Dashboard', exact: true }).click();
      await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
      page.on('request', request => {
        if (request.url().startsWith(endpoints.overview)) afterLeaving.push(request.method());
      });
      release();
      await waitFor(() => pending.every(req => req.failure()), 5000, 'monitoring reads not aborted on unmount');
      for (const req of pending) assert.match(req.failure().errorText, /ERR_ABORTED/);
      await tick();
      await tick();
      assert.deepEqual(afterLeaving, []);
      assert.equal(state.requests.length, 4, 'no monitoring reads after navigation');
      assert.equal(await rows(page).count(), 0);
      assert.equal(await page.getByText('late-1', { exact: true }).count(), 0);
      t.measure('unmount', { aborted: pending.length, extraRequests: afterLeaving.length, intervals: 2 });
    });
}
