import assert from 'node:assert/strict';
import { launchIsolated } from '../lib/browser.mjs';
import { buildFrontend } from '../lib/build.mjs';
import { waitFor } from '../lib/common.mjs';
import { PREVIEW_PASSWORD, startPreview } from '../lib/preview.mjs';

// Install over Playwright's clock before any application code. Track active registrations
// by identity so a mismatched cleanup cannot appear balanced.
function instrument() {
  let hidden = false;
  Object.defineProperties(document, {
    hidden: { get: () => hidden },
    visibilityState: { get: () => hidden ? 'hidden' : 'visible' },
  });
  window.setHidden = value => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const timers = new Map();
  const start = window.setInterval, stop = window.clearInterval;
  window.setInterval = (fn, ms, ...args) => {
    const id = start(fn, ms, ...args);
    timers.set(id, ms);
    return id;
  };
  window.clearInterval = id => { timers.delete(id); stop(id); };
  function watch(target, type) {
    const listeners = new Set();
    const add = target.addEventListener, remove = target.removeEventListener;
    target.addEventListener = function (name, fn, options) {
      if (name === type) listeners.add(fn);
      return add.call(this, name, fn, options);
    };
    target.removeEventListener = function (name, fn, options) {
      if (name === type) listeners.delete(fn);
      return remove.call(this, name, fn, options);
    };
    return listeners;
  }
  const visible = watch(document, 'visibilitychange'), focus = watch(window, 'focus');
  window.activePolls = () => ({
    intervals: [...timers.values()].filter(ms => ms === 5000 || ms === 15000).sort(),
    visibility: visible.size, focus: focus.size,
  });
}

const hide = page => page.evaluate(() => window.setHidden(true));
const show = page => page.evaluate(() => {
  window.setHidden(false);
  window.dispatchEvent(new Event('focus'));
});
const nav = (page, name) => page.getByRole('navigation', { name: 'Main navigation' })
  .getByRole('button', { name, exact: true }).click();
const row = (page, n) => page.getByRole('button', { name: `View history for Probe ${n}`, exact: true });
const active = page => page.evaluate(() => window.activePolls());
const fail = { status: 503, json: { detail: 'Fixture unavailable' } };

export default async function visibility(t) {
  const { origin } = await startPreview(t, {
    port: 47817, accounts: true, dist: buildFrontend(t).dir, env: { DCIM_FIXTURE_ONE_PLACE: '1' },
  });
  const { context, newPage } = await launchIsolated(t, {
    engine: 'msedge', origin, allowWrites: [/^POST \/api\/auth\/login$/],
    expectConsole: [/^Failed to load resource: the server responded with a status of 503\b/],
  });
  const login = await context.request.post(`${origin}/api/auth/login`, {
    data: { username: 'operator', password: PREVIEW_PASSWORD },
  });
  assert.equal(login.status(), 200);
  async function fixture(path) {
    const response = await context.request.get(`${origin}/api/${path}`);
    assert.equal(response.status(), 200, path);
    return response.json();
  }
  const auth = await fixture('auth/status');
  const overview = await fixture('monitoring');
  const [incident] = await fixture('monitoring/incidents');
  const target = overview.targets.find(item => item.id === incident.target_id);
  assert.ok(target, 'fixture incident needs a matching monitor');
  const historyPath = `monitoring/targets/${encodeURIComponent(target.id)}/history`;
  const [sample] = await fixture(historyPath);
  assert.ok(sample, 'fixture monitor must have history');
  const devices = (await fixture('devices/')).filter(d => ['pdu1', 'pdu2', 'kvm1', 'storage-rack'].includes(d.id));
  assert.equal(devices.length, 4);
  const pdu1 = await fixture('pdus/pdu1/status');
  const pdu2 = await fixture('pdus/pdu2/status');
  const kvm = await fixture('kvms/kvm1/status');
  const maintenance = await fixture('pdus/maintenance');
  const items = await fixture('rack-items');
  const [spare] = items['Storage shelf'];
  assert.ok(spare, 'fixture storage shelf needs an item');
  await context.clock.install();
  await context.clock.pauseAt(new Date(Date.now() + 60000));

  async function scenario(title, tab, run) {
    await t.check(title, async () => {
      const page = await newPage();
      page.setDefaultTimeout(7000);
      await page.addInitScript(instrument);
      const state = { seconds: 5, posts: 0, failures: new Set(), hold: new Set() };
      const gate = Promise.withResolvers();
      const reads = { monitor: 0, incidents: 0 };
      const routes = new Map([
        ['/api/monitoring', ['monitor', n => ({ ...overview, service: 'scheduled',
          targets: [{ ...target, name: `Probe ${n}`, server_key: null }] })]],
        ['/api/monitoring/incidents', ['incidents', n => [{ ...incident, name: `Probe ${n}` }]]],
        [`/api/${historyPath}`, ['history', n => [{ ...sample, detail: `History ${n}` }]]],
      ]);
      if (tab === 'dashboard') {
        await page.route(`${origin}/api/devices/`, route => route.request().method() === 'GET'
          ? route.fulfill({ json: devices }) : route.fallback());
        routes.set('/api/pdus/pdu1/status', ['pdu1', n => ({ ...pdu1, total_watts: n * 1000, watts_complete: true })]);
        routes.set('/api/pdus/pdu2/status', ['pdu2', () => pdu2]);
        routes.set('/api/kvms/kvm1/status', ['kvm', n => ({ ...kvm,
          ports: kvm.ports.map(port => ({ ...port, label: `Port ${n}-${port.number}` })) })]);
        routes.set('/api/pdus/maintenance', ['maintenance', () => maintenance]);
        routes.set('/api/rack-items', ['storage', n => ({ ...items, 'Storage shelf': [{ ...spare, name: `Spare ${n}` }] })]);
      }
      await page.route(`${origin}/api/auth/status`, route => {
        if (route.request().method() !== 'GET') return route.fallback();
        const user = { ...auth.user, preferences: { ...auth.user.preferences, refresh_seconds: state.seconds } };
        return route.fulfill({ json: { ...auth, user } });
      });
      await page.route(url => url.origin === origin && routes.has(url.pathname), async route => {
        if (route.request().method() !== 'GET') return route.fallback();
        const [key, body] = routes.get(new URL(route.request().url()).pathname);
        const n = reads[key] = (reads[key] || 0) + 1;
        const reply = state.failures.has(key) ? fail : { json: body(n) };
        if (state.hold.has(key)) {
          state.held = route.request();
          await gate.promise;
        }
        return route.fulfill(reply);
      });
      await page.route(`${origin}/api/monitoring/check`, route => {
        if (route.request().method() !== 'POST') return route.fallback();
        state.posts++;
        return route.fulfill({ status: 202, json: { queued: true } });
      });
      const tick = () => page.clock.fastForward(state.seconds * 1000);
      const changeSeconds = async seconds => {
        state.seconds = seconds;
        await page.evaluate(() => window.dispatchEvent(new Event('dcim-session-check')));
        await page.locator('.app-footer').filter({ hasText: `every ${seconds}s` }).waitFor();
      };
      try {
        await page.goto(`${origin}/?tab=${tab}`);
        await page.waitForLoadState('networkidle');
        await run({ page, state, reads, tick, changeSeconds, release: gate.resolve });
      } finally {
        gate.resolve();
        await page.unrouteAll({ behavior: 'wait' });
        await page.close();
      }
    });
  }

  await scenario('Three hidden ticks skip both reads; one resume, visible failure and retry', 'monitoring',
    async ({ page, reads, state, tick }) => {
      await row(page, 1).waitFor();
      await hide(page);
      for (let i = 0; i < 3; i++) await tick();
      t.measure('hidden', { monitor: reads.monitor - 1, incidents: reads.incidents - 1 });
      assert.deepEqual(reads, { monitor: 1, incidents: 1 });
      await show(page);
      await row(page, 2).waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.clock.fastForward(4999);
      assert.deepEqual(reads, { monitor: 2, incidents: 2 });
      t.measure('resume', { monitor: reads.monitor - 1, incidents: reads.incidents - 1 });
      state.failures.add('incidents');
      await page.clock.fastForward(1);
      const alert = page.getByRole('main').getByRole('alert').filter({ hasText: 'Fixture unavailable' });
      await alert.waitFor();
      await row(page, 2).waitFor();
      state.failures.clear();
      await tick();
      await row(page, 4).waitFor();
      await alert.waitFor({ state: 'detached' });
      assert.deepEqual(reads, { monitor: 4, incidents: 4 });
      t.measure('afterRetry', reads);
    });

  await scenario('Check all now and live changes still refresh while hidden', 'monitoring',
    async ({ page, state, reads }) => {
      await hide(page);
      await page.getByRole('button', { name: 'Check all now', exact: true }).click();
      await row(page, 2).waitFor();
      assert.equal(state.posts, 1);
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('dcim-data-changed',
        { detail: { domains: ['monitoring'] } })));
      await row(page, 3).waitFor();
      assert.deepEqual(reads, { monitor: 3, incidents: 3 });
      t.measure('explicitWhileHidden', { posts: state.posts, ...reads });
    });

  await scenario('Busy polls never overlap; only the return to visible queues a follow-up', 'monitoring',
    async ({ page, state, reads, tick, release }) => {
      state.hold = new Set(['monitor', 'incidents']);
      await tick();
      await waitFor(() => reads.monitor === 2 && reads.incidents === 2, 5000, 'poll not held');
      await hide(page);
      await show(page);
      await tick();
      await tick();
      assert.deepEqual(reads, { monitor: 2, incidents: 2 });
      state.hold.clear();
      release();
      await row(page, 3).waitFor();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(reads, { monitor: 3, incidents: 3 });
      t.measure('coalesced', reads);
    });

  await scenario('Navigation and a live refresh preference replace timers and listeners', 'consoles',
    async ({ page, reads, changeSeconds, tick }) => {
      const base = await active(page);
      assert.deepEqual(base.intervals, [5000, 5000]); // device list + device statuses
      await nav(page, 'Ping Monitor');
      await row(page, 1).waitFor();
      const mounted = await active(page);
      assert.deepEqual(mounted, { intervals: [5000, 5000, 5000], visibility: base.visibility + 1, focus: base.focus + 1 });
      await changeSeconds(15);
      await row(page, 2).waitFor();
      assert.deepEqual(await active(page), { ...mounted, intervals: [15000, 15000, 15000] });
      await page.clock.fastForward(14999);
      assert.equal(reads.monitor, 2);
      await page.clock.fastForward(1);
      await row(page, 3).waitFor();
      await nav(page, 'Consoles');
      await page.getByRole('heading', { name: 'Remote consoles' }).waitFor();
      await changeSeconds(5);
      await tick();
      assert.deepEqual(await active(page), base);
      assert.deepEqual(reads, { monitor: 3, incidents: 3 });
      await nav(page, 'Ping Monitor');
      await row(page, 4).waitFor();
      assert.deepEqual(await active(page), mounted);
      t.measure('registrations', { base, mounted, remounted: await active(page) });
    });

  await scenario('Check history pauses, accepts hidden live changes, retries and cleans up on close', 'monitoring',
    async ({ page, reads, state, tick, changeSeconds, release }) => {
      const base = await active(page);
      const panel = page.locator('[data-monitor-details]');
      const history = n => panel.getByText(`History ${n}`, { exact: true }).waitFor();
      await row(page, 1).click();
      await history(1);
      const mounted = await active(page);
      assert.deepEqual(mounted, { intervals: [...base.intervals, 5000], visibility: base.visibility + 1, focus: base.focus + 1 });
      await hide(page);
      for (let i = 0; i < 3; i++) await tick();
      const hidden = reads.history - 1;
      assert.equal(hidden, 0);
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('dcim-data-changed',
        { detail: { domains: ['monitoring'] } })));
      await history(2);
      await show(page);
      await history(3);
      const resume = reads.history - 2;
      assert.equal(resume, 1);
      state.failures.add('history');
      await tick();
      await panel.getByRole('alert').filter({ hasText: 'History could not refresh' }).waitFor();
      state.failures.clear();
      await tick();
      await history(5);
      assert.equal(await panel.getByRole('alert').count(), 0);
      await changeSeconds(15);
      await history(6);
      assert.deepEqual(await active(page), { ...mounted, intervals: mounted.intervals.map(() => 15000) });
      state.hold.add('history');
      await tick();
      await waitFor(() => reads.history === 7, 5000, 'history request not held');
      await hide(page);
      await show(page);
      await page.getByRole('button', { name: 'Close server details' }).click();
      await panel.waitFor({ state: 'detached' });
      release();
      await tick();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(await active(page), { ...base, intervals: base.intervals.map(() => 15000) });
      assert.equal(reads.history, 7);
      t.measure('history', { hidden, resume, mounted, afterClose: await active(page), total: reads.history });
    });

  await scenario('All device statuses and maintenance pause, resume once and recover after a failed poll', 'dashboard',
    async ({ page, reads, state, tick, changeSeconds }) => {
      const base = await active(page);
      const counts = n => ({ pdu1: n, pdu2: n, kvm: n, maintenance: n });
      const statuses = () => Object.fromEntries(Object.keys(counts()).map(key => [key, reads[key]]));
      const power = n => page.getByText(`${n}.00 kW`, { exact: true }).waitFor();
      const consolePort = n => page.getByText(`Port ${n}-1`, { exact: true }).waitFor();
      await power(1);
      await consolePort(1);
      await hide(page);
      for (let i = 0; i < 3; i++) await tick();
      const delta = () => Object.fromEntries(Object.entries(statuses()).map(([key, count]) => [key, count - 1]));
      const hidden = delta();
      assert.deepEqual(hidden, counts(0));
      await show(page);
      await power(2);
      await consolePort(2);
      await page.clock.fastForward(4999);
      const resume = delta();
      assert.deepEqual(resume, counts(1));
      state.failures.add('pdu1');
      await page.clock.fastForward(1);
      await page.getByText('Status unavailable', { exact: true }).first().waitFor();
      await consolePort(3);
      state.failures.clear();
      await tick();
      await power(4);
      await consolePort(4);
      assert.deepEqual(statuses(), counts(4));
      await changeSeconds(15);
      await power(5);
      await consolePort(5);
      assert.deepEqual(await active(page), { ...base, intervals: [15000, 15000, 15000] });
      await tick();
      await consolePort(6);
      await power(6);
      assert.deepEqual(statuses(), counts(6));
      t.measure('deviceReads', { hidden, resume, total: statuses() });
    });

  await scenario('A slow PDU does not block others or overwrite a hidden live refresh', 'dashboard',
    async ({ page, reads, state, tick, release }) => {
      state.hold.add('pdu1');
      await tick();
      await page.getByText('Port 2-1', { exact: true }).waitFor();
      await tick();
      await page.getByText('Port 3-1', { exact: true }).waitFor();
      assert.equal(reads.pdu1, 2);
      assert.equal(reads.pdu2, 3);
      assert.equal(reads.maintenance, 3);
      await hide(page);
      state.hold.clear();
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('dcim-data-changed',
        { detail: { domains: ['power'] } })));
      await page.getByText('3.00 kW', { exact: true }).waitFor();
      release();
      assert.equal(await (await state.held.response()).finished(), null);
      await tick();
      assert.equal(await page.getByText('3.00 kW', { exact: true }).count(), 1);
      assert.equal(reads.pdu1, 3);
      t.measure('slowDevice', reads);
    });

  await scenario('Dashboard storage pauses, receives live changes and drops old reads on navigation', 'dashboard',
    async ({ page, state, reads, changeSeconds, tick, release }) => {
      const card = page.locator('[data-inventory-rack="Storage shelf"]');
      const item = n => card.getByText(`Spare ${n}`, { exact: true }).waitFor();
      await item(1);
      const mounted = await active(page);
      assert.deepEqual(mounted.intervals, [5000, 5000, 5000]);
      await hide(page);
      for (let i = 0; i < 3; i++) await tick();
      const hidden = reads.storage - 1;
      assert.equal(hidden, 0);
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('dcim-data-changed',
        { detail: { domains: ['inventory'] } })));
      await item(2);
      await show(page);
      await item(3);
      const resume = reads.storage - 2;
      assert.equal(resume, 1);
      state.failures.add('storage');
      await tick();
      await card.getByRole('alert').waitFor();
      state.failures.clear();
      await tick();
      await item(5);
      await changeSeconds(15);
      await item(6);
      assert.deepEqual(await active(page), { ...mounted, intervals: [15000, 15000, 15000] });
      state.hold.add('storage');
      await tick();
      await waitFor(() => reads.storage === 7, 5000, 'storage poll not held');
      await nav(page, 'Consoles');
      await card.waitFor({ state: 'detached' });
      await tick();
      const away = await active(page);
      assert.deepEqual(away, { intervals: [15000, 15000], visibility: mounted.visibility - 1, focus: mounted.focus - 1 });
      assert.equal(reads.storage, 7);
      state.hold.clear();
      await nav(page, 'Dashboard');
      await item(8);
      release();
      assert.equal(await (await state.held.response()).finished(), null);
      await page.clock.runFor(100);
      assert.equal(await card.getByText('Spare 8', { exact: true }).count(), 1);
      assert.deepEqual(await active(page), { ...mounted, intervals: [15000, 15000, 15000] });
      t.measure('storage', { hidden, resume, mounted, away, total: reads.storage });
    });

  await scenario('Visible wall display stays live across two 15-second cycles', 'display',
    async ({ page, reads }) => {
      for (let n = 1; n <= 3; n++) {
        if (n > 1) await page.clock.fastForward(15000);
        // The display schedules its next read only after every source in this cycle settles.
        await page.locator('.ld-changes').filter({ hasText: `Probe ${n}` }).waitFor();
        assert.equal(await page.locator('.ld-conn-state').innerText(), 'Live');
        assert.deepEqual(reads, { monitor: n, incidents: n });
      }
      t.measure('wallDisplay', reads);
    });
}
