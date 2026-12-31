import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { killTree, waitFor } from '../lib/common.mjs';
import { egressEvents, portFree, pythonPath, scrubbedEnv } from '../lib/preview.mjs';

async function fixture(t, mode) {
  const cwd = path.join(t.tmp, mode);
  await mkdir(cwd);
  const log = path.join(t.tmp, `${mode}-egress.jsonl`);
  const args = ['-I', '-B', t.fixture('tests/upgrade/fixture/health_app.py'), mode];
  const env = scrubbedEnv({ VERIFY_EGRESS_LOG: log, PYTEST_ADDOPTS: '', PYTEST_PLUGINS: '' });
  t.defer(() => egressEvents(t, mode, log));
  return { args, options: { cwd, env, windowsHide: true } };
}

async function get(origin, route, headers = {}) {
  return fetch(origin + route, {
    redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { connection: 'close', ...headers },
  });
}

async function startApp(t, mode, port) {
  assert.ok(await portFree(port), `health fixture port ${port} in use`);
  const { args, options } = await fixture(t, mode);
  const child = spawn(pythonPath(), args, { ...options, detached: process.platform !== 'win32', stdio: 'ignore' });
  let failed;
  child.on('error', error => { failed = error; });
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  const stop = async () => {
    if (!child.pid || exited()) return;
    killTree(child);
    await waitFor(exited, 15_000, `${mode} process did not stop`);
  };
  t.defer(stop);
  const origin = `http://127.0.0.1:${port}`;
  await waitFor(async () => {
    if (failed || exited()) throw Object.assign(failed ?? new Error(`${mode} fixture exited early`), { fatal: true });
    const response = await get(origin, '/api/version');
    return response.ok && (await response.json()).version === `health-fixture-${mode}`;
  }, 60_000, `${mode} fixture did not become ready`);
  return { origin, stop, counters: path.join(options.cwd, 'calls.json') };
}

async function verifyMode(t, mode, port) {
  const { origin, stop, counters } = await startApp(t, mode, port);
  await t.check(`${mode}: anonymous GET /api/health returns only uncached liveness JSON`, async () => {
    const response = await get(origin, '/api/health');
    const body = await response.text();
    const headers = {
      'content-type': response.headers.get('content-type'),
      'cache-control': response.headers.get('cache-control'),
      hasSetCookie: response.headers.has('set-cookie'),
    };
    assert.equal(response.status, 200);
    assert.equal(body, '{"status":"ok"}');
    assert.deepEqual(headers, { 'content-type': 'application/json', 'cache-control': 'no-store', hasSetCookie: false });
    t.measure(mode, { status: response.status, headers, body: JSON.parse(body) });
  });
  await t.check(`${mode}: preserve CORS policy and access to the device list`, async () => {
    const probe = await get(origin, '/api/health?x', { Origin: 'http://127.0.0.1:47959' });
    assert.equal(probe.status, 200);
    assert.equal(probe.headers.get('access-control-allow-origin'), mode === 'accounts' ? null : '*');
    assert.equal(await probe.text(), '{"status":"ok"}');
    const devices = await get(origin, '/api/devices/');
    assert.equal(devices.status, mode === 'open' ? 200 : 401);
    if (mode === 'open') assert.deepEqual(await devices.json(), []);
    if (mode === 'shared') assert.equal(devices.headers.get('www-authenticate'), 'Basic realm="Lab Manager"');
    if (mode === 'accounts') assert.deepEqual(await devices.json(), { detail: 'Sign in to continue' });
  });
  await t.check(`${mode}: no lab calls or schedulers`, async () => {
    const calls = JSON.parse(await readFile(counters, 'utf8'));
    assert.ok(Object.keys(calls).length > 0);
    for (const [name, count] of Object.entries(calls)) assert.equal(count, 0, name);
  });
  await stop();
  await t.check(`${mode}: stopped upstream refuses the direct probe`, async () => {
    await assert.rejects(get(origin, '/api/health'), error => error.cause?.code === 'ECONNREFUSED');
  });
}

export default async function health(t) {
  await t.check('Isolated health and accounts pytest suites pass without skips', async () => {
    const { args, options } = await fixture(t, 'pytest');
    const result = spawnSync(pythonPath(), args, { ...options, encoding: 'utf8', timeout: 900_000 });   // a minute and a half on a quiet machine
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stdout || result.stderr);
    assert.doesNotMatch(result.stdout, /\d+ (?:skipped|deselected|xfailed|xpassed)/);
    const passed = Number(result.stdout.match(/(\d+) passed/)?.[1]);
    assert.ok(passed > 0, 'no passing tests reported');
    t.measure('pytestPassed', passed);
  });
  await verifyMode(t, 'open', 47950);
  await verifyMode(t, 'shared', 47951);
  await verifyMode(t, 'accounts', 47952);
}
