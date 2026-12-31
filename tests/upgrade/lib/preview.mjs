// The repository's isolated preview (tests/browser/preview-server.py: real FastAPI routes, temporary SQLite/JSON
// data, fake or forbidden drivers, no production lifespan schedulers) behind the loopback-only egress guard.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { MissingFixture, ROOT, killTree, waitFor } from './common.mjs';

export const PREVIEW_VERSION = 'LOCAL PREVIEW - TEST DATA';
export const PREVIEW_PASSWORD = 'test-password-123';

export function pythonPath() {
  const candidates = [
    process.env.VERIFY_PYTHON,
    path.join(ROOT, '.venv', 'Scripts', 'python.exe'),
    path.join(ROOT, '.venv', 'bin', 'python'),
  ].filter(Boolean);
  const found = candidates.find(candidate => existsSync(candidate));
  if (!found) throw new MissingFixture('a .venv with backend/requirements.txt and requirements-test.txt (or VERIFY_PYTHON)');
  return found;
}

// Nothing from a developer shell may point the fixture at real devices, accounts, mail or the assistant.
const SCRUB = /^(ACCOUNTS_|LAB_MANAGER_|PDU_|KVM_|SMTP_|EMAIL_|PING_MONITOR_|ASSISTANT_|SSH_|PXE_|DCIM_|FIXTURE_|WEBPE|DATABASE_URL$|DEVICE_NAME_SYNC$|POWER_PROTECTED_OUTLETS$|TWIN_ENABLED$)/i;

export function scrubbedEnv(extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) if (!SCRUB.test(key)) env[key] = value;
  return { ...env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1', ...extra };
}

export function portFree(port, host = '127.0.0.1') {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

export function egressEvents(t, label, file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) t.unexpected('egress', `${label}: ${line}`);
}

/**
 * Starts the isolated preview on a fixed loopback port; it is stopped (and its blocked egress reported) on cleanup.
 * root: the tree whose backend and tests/browser/preview-server.py run (this checkout, or a release from lib/release.mjs).
 * database: the file a stopped preview left (lib/database.mjs databaseOf); this one starts on a copy of it, without test data.
 */
export async function startPreview(t, { port, accounts = true, dist = null, database = null, env = {}, label = `preview-${port}`, root = ROOT } = {}) {
  if (!port) throw new Error('startPreview needs a fixed port');
  if (!(await portFree(port))) throw new Error(`fixture port ${port} is in use; the fixture origin is fixed`);
  const egressLog = path.join(t.tmp, `${label}-egress.jsonl`);
  const logFile = t.artifact(`${label}.log`);
  const out = openSync(logFile, 'a');
  const child = spawn(pythonPath(), [path.join(root, 'tests', 'upgrade', 'fixture', 'isolated_preview.py'), String(port)], {
    cwd: root, stdio: ['ignore', out, out], windowsHide: true, detached: process.platform !== 'win32',
    env: scrubbedEnv({
      VERIFY_EGRESS_LOG: egressLog,
      ...(accounts ? { DCIM_TEST_ACCOUNTS: '1' } : {}),
      ...(dist ? { DCIM_PREVIEW_DIST: dist } : {}),
      ...(database ? { DCIM_PREVIEW_DATABASE: database } : {}),
      ...env,
    }),
  });
  let exited = null;
  child.on('exit', code => { exited = code ?? 'signal'; });
  const origin = `http://127.0.0.1:${port}`;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    killTree(child);
    await waitFor(() => exited !== null, 15_000, `${label} did not stop`).catch(() => {});
    closeSync(out);
    egressEvents(t, label, egressLog);
  };
  t.defer(stop);
  await waitFor(async () => {
    if (exited !== null) throw Object.assign(new Error(`${label} exited (${exited}); see ${logFile}`), { fatal: true });
    const response = await fetch(`${origin}/api/version`);
    return response.ok && (await response.json()).version === PREVIEW_VERSION;
  }, 90_000, `${label} did not become ready`);
  return { origin, port, stop, logFile };
}
