// Edge fixture: the production nginx templates (deploy/edge, rendered by scripts/edge-config.py) with loopback values,
// a pinned nginx (OpenResty win64 on Windows, nginx from PATH on Linux), a temporary test CA, and clients that connect
// only to 127.0.0.1 while validating the certificate for the fixture name. Nothing here skips certificate checks.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { MissingFixture, ROOT, sleep, waitFor } from '../lib/common.mjs';
import { portFree, pythonPath } from '../lib/preview.mjs';

export const EDGE_NAME = 'lab-manager.test';
const WIN = process.platform === 'win32';
const EDGE_DIR = path.join(ROOT, 'tests', 'upgrade', 'edge');
const require = createRequire(path.join(ROOT, 'tests', 'upgrade', 'package.json'));

/** DNS for the fixture name only: it is 127.0.0.1. Every other name fails. */
export function loopbackLookup(hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  if (hostname !== EDGE_NAME) {
    const error = Object.assign(new Error(`fixture lookup: ${hostname} is not ${EDGE_NAME}`), { code: 'ENOTFOUND' });
    return process.nextTick(() => callback(error));
  }
  if (options?.all) return process.nextTick(() => callback(null, [{ address: '127.0.0.1', family: 4 }]));
  return process.nextTick(() => callback(null, '127.0.0.1', 4));
}

function run(command, args, { timeout = 120_000, env, cwd = ROOT } = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout, windowsHide: true, env, cwd });
  if (result.error) throw new Error(`${path.basename(command)} ${args[0] ?? ''}: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', output: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
}

/**
 * The case's temporary folder in its long form: nginx for Windows refuses 8.3 short names (C:\Users\ABCDEF~1\...) on
 * purpose, and os.tmpdir() may return one.
 */
export function edgeTmp(t) {
  return realpathSync.native(t.tmp);
}

/** The pinned nginx, re-verified and extracted into this case's temporary folder (missing download = missing fixture). */
export function nginxBinary(t) {
  const dest = path.join(edgeTmp(t), 'nginx-bin');
  mkdirSync(dest, { recursive: true });
  const result = run(pythonPath(), [path.join(EDGE_DIR, 'provision.py'), 'extract', dest], { timeout: 300_000 });
  if (result.status === 3) throw new MissingFixture('pinned nginx: run python tests/upgrade/edge/provision.py');
  if (result.status !== 0) throw new Error(`nginx provisioning failed (${result.status}): ${result.output.slice(-1000)}`);
  const info = JSON.parse(result.stdout.trim().split('\n').pop());
  info.binary = run(info.nginx, ['-v']).output;     // its first start: on a busy machine the virus scanner takes a minute
  return info;
}

/** A test CA and a server certificate for EDGE_NAME in the case's temporary folder (the CA key is never written). */
export function makePki(t) {
  const result = run(pythonPath(), [path.join(EDGE_DIR, 'pki.py'), path.join(edgeTmp(t), 'pki'), EDGE_NAME]);
  if (result.status !== 0) throw new Error(`test PKI failed: ${result.output.slice(-1000)}`);
  const pki = JSON.parse(result.stdout.trim());
  return { ...pki, caPem: readFileSync(pki.ca, 'utf8') };
}

export function edgeConfig(args) {
  return run(pythonPath(), [path.join(ROOT, 'scripts', 'edge-config.py'), ...args]);
}

/** Renders the production templates with the given values into <t.tmp>/<label>. */
export function renderEdge(t, { label, serverName = EDGE_NAME, listen = ['127.0.0.1'], httpsPort, legacyPort, httpPort,
  upstreamPort, pki, workerProcesses = '1', assetsRoot = null, extra = [] }) {
  const prefix = path.join(edgeTmp(t), label);
  const args = ['render', '--prefix', prefix, '--server-name', serverName, ...listen.flatMap(address => ['--listen', address]),
    '--https-port', String(httpsPort), ...(legacyPort ? ['--legacy-port', String(legacyPort)] : ['--no-legacy-port']),
    ...(httpPort ? ['--http-port', String(httpPort)] : []), ...(assetsRoot ? ['--assets-root', assetsRoot] : []),
    '--upstream-port', String(upstreamPort), '--cert', pki.cert, '--key', pki.key, '--worker-processes', workerProcesses, ...extra];
  const result = edgeConfig(args);
  if (result.status !== 0) throw new Error(`edge-config.py render failed: ${result.output}`);
  const confDir = path.join(prefix, 'conf');
  return {
    label, prefix, confDir, conf: path.join(confDir, 'nginx.conf'), errorLog: path.join(prefix, 'logs', 'error.log'),
    accessLog: path.join(prefix, 'logs', 'access.log'), ports: [httpsPort, legacyPort, httpPort].filter(Boolean),
    manifest: JSON.parse(readFileSync(path.join(confDir, 'edge-config.json'), 'utf8')), rendered: result.output,
  };
}

/**
 * TEST-ONLY: adds a plain-HTTP loopback listener that includes the production locations (lab-manager-locations.conf:
 * the same proxy, asset and header snippets) in front of the same upstream, so Lighthouse or Microsoft Edge can measure
 * the after-state without trusting the test CA. It lives in fixture files next to the rendered configuration and is
 * never part of a production render. Writes through it are refused by the app as cross-origin (it still says https
 * upstream); sign in at the upstream and send the cookie, as tests/upgrade/lighthouse.mjs does.
 */
export function withMeasurementListener(edge, port) {
  writeFileSync(path.join(edge.confDir, 'fixture-measurement.conf'), [
    '# TEST-ONLY (tests/upgrade/edge/edge.mjs): plain HTTP on loopback with the production locations. Never in production.',
    'server {',
    `    listen 127.0.0.1:${port};`,
    '    server_name _;',
    '    client_max_body_size 0;',
    '    absolute_redirect off;',
    '    include lab-manager-locations.conf;',
    '}',
    '',
  ].join('\n'));
  const main = readFileSync(edge.conf, 'utf8');
  if (!main.includes('    include lab-manager.conf;\n')) throw new Error('the rendered nginx.conf has no http include to extend');
  const conf = path.join(edge.confDir, 'fixture-nginx.conf');
  writeFileSync(conf, '# TEST-ONLY: the rendered nginx.conf plus the measurement listener.\n' +
    main.replace('    include lab-manager.conf;\n', '    include lab-manager.conf;\n    include fixture-measurement.conf;\n'));
  return { ...edge, conf, ports: [...edge.ports, port], measurement: `http://127.0.0.1:${port}` };
}

export function edgeAssets(args) {
  return run(pythonPath(), [path.join(ROOT, 'scripts', 'edge-assets.py'), ...args]);
}

const nginxArgs = edge => ['-p', edge.prefix, '-c', edge.conf, '-e', edge.errorLog];

/** The validator: nginx -t with the same prefix and configuration the fixture starts. */
export function validate(nginx, edge) {
  return run(nginx.nginx, ['-t', ...nginxArgs(edge)], { timeout: 60_000 });
}

function powershell(script, timeout = 60_000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { timeout });
  if (result.status !== 0) throw new Error(`powershell failed: ${result.stderr.slice(-500)}`);
  return result.stdout.trim();
}

const normalized = value => value.replaceAll('\\', '/').toLowerCase();

/** nginx processes started from this edge's prefix (Windows: by command line; Linux: in the master's process group). */
function edgeProcesses(edge, pgid) {
  if (WIN) {
    const json = powershell("$p = @(Get-CimInstance Win32_Process -Filter \"Name='nginx.exe'\" | Select-Object ProcessId, CommandLine)\n" +
      'ConvertTo-Json -InputObject $p -Compress');
    const prefix = normalized(edge.prefix);
    return (JSON.parse(json || '[]') ?? []).filter(row => row && normalized(row.CommandLine ?? '').includes(prefix)).map(row => row.ProcessId);
  }
  if (!pgid) return [];
  const result = run('ps', ['-o', 'pid=', '-g', String(pgid)], { timeout: 30_000 });
  return result.stdout.split('\n').map(line => Number(line.trim())).filter(Boolean);
}

/** nginx processes whose command line names a folder under `root` (any edge of this case), for the final sweep. */
export function nginxUnder(root) {
  const needle = normalized(root);
  if (WIN) {
    const json = powershell("$p = @(Get-CimInstance Win32_Process -Filter \"Name='nginx.exe'\" | Select-Object ProcessId, CommandLine)\n" +
      'ConvertTo-Json -InputObject $p -Compress');
    return (JSON.parse(json || '[]') ?? []).filter(row => row && normalized(row.CommandLine ?? '').includes(needle)).map(row => row.ProcessId);
  }
  const result = run('ps', ['-eo', 'pid=,args='], { timeout: 30_000 });
  return result.stdout.split('\n').filter(line => /nginx/.test(line) && normalized(line).includes(needle)).map(line => Number(line.trim().split(/\s+/)[0]));
}

function forceKill(pid) {
  if (WIN) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 30_000 });
  else {
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

// Edges still running when this process exits, even through a crash: their nginx trees are killed synchronously.
const running = new Map();
process.on('exit', () => {
  for (const [pid, edge] of running) {
    forceKill(pid);
    try {
      for (const left of edgeProcesses(edge, pid)) forceKill(left);
    } catch { /* best effort while exiting */ }
  }
});

function connects(port) {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = ok => { socket.destroy(); resolve(ok); };
    socket.setTimeout(2000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * Validates and starts the rendered edge in the foreground. Cleanup: nginx -s stop, then the whole process tree, then
 * any nginx still running from this prefix; it throws (a failed cleanup fails the case) if a process or a listener on
 * the edge's ports is left.
 */
export async function startEdge(t, nginx, edge) {
  for (const port of edge.ports) if (!(await portFree(port))) throw new Error(`edge port ${port} is in use; fixture ports are fixed`);
  const check = validate(nginx, edge);
  if (check.status !== 0) throw new Error(`nginx -t failed for ${edge.label}: ${check.output}`);
  const logFile = t.artifact(`${edge.label}-nginx-stdout.log`);
  const out = openSync(logFile, 'a');
  const child = spawn(nginx.nginx, [...nginxArgs(edge), '-g', 'daemon off;'], {
    cwd: edge.prefix, stdio: ['ignore', out, out], windowsHide: true, detached: !WIN,
  });
  let exited = null;
  running.set(child.pid, edge);
  child.on('exit', code => { exited = code ?? 'signal'; });
  child.on('error', error => { exited = `spawn error: ${error.message}`; });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    running.delete(child.pid);
    try {
      if (exited === null) {
        run(nginx.nginx, ['-s', 'stop', ...nginxArgs(edge)], { timeout: 30_000 });
        await waitFor(() => exited !== null, 15_000, 'nginx master did not exit after -s stop').catch(() => {});
      }
      if (exited === null) forceKill(child.pid);
      else if (!WIN) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* group already gone */ }
      }
      let left = edgeProcesses(edge, child.pid);
      for (const pid of left) forceKill(pid);
      if (left.length) {
        await waitFor(() => edgeProcesses(edge, child.pid).length === 0, 15_000, 'nginx processes survived taskkill').catch(() => {});
        left = edgeProcesses(edge, child.pid);
      }
      const busy = [];
      for (const port of edge.ports) {
        if (!(await waitFor(() => portFree(port), 15_000, '').then(() => true, () => false))) busy.push(port);
      }
      if (left.length || busy.length) {
        throw new Error(`edge ${edge.label} cleanup left nginx process(es) [${left.join(', ')}] or listener(s) [${busy.join(', ')}]`);
      }
    } finally {
      closeSync(out);
    }
  };
  t.defer(stop);
  await waitFor(async () => {
    if (exited !== null) {
      let log = '';
      try { log = readFileSync(edge.errorLog, 'utf8').slice(-1500); } catch { /* no log yet */ }
      throw Object.assign(new Error(`nginx ${edge.label} exited (${exited}): ${log}`), { fatal: true });
    }
    for (const port of edge.ports) if (!(await connects(port))) return false;
    return true;
  }, 60_000, `nginx ${edge.label} did not listen on ${edge.ports.join(', ')}`);
  const reload = () => run(nginx.nginx, ['-s', 'reload', ...nginxArgs(edge)], { timeout: 60_000 });
  return { ...edge, pid: child.pid, stop, reload, running: () => exited === null };
}

/** One HTTP(S) request to the loopback fixture; HTTPS validates against `ca` for the URL's name (or `servername`). */
export function request(url, { method = 'GET', headers = {}, body = null, ca, servername, timeout = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const secure = target.protocol === 'https:';
    const options = { method, headers, lookup: loopbackLookup, agent: false, timeout };
    if (secure) {
      options.ca = ca;
      if (servername !== undefined) options.servername = servername;
    }
    const started = Date.now();
    const req = (secure ? https : http).request(target, options, response => {
      const chunks = [];
      const arrivals = [];
      response.on('data', chunk => { chunks.push(chunk); arrivals.push(Date.now() - started); });
      response.on('error', reject);
      response.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({ status: response.statusCode, headers: response.headers, body: buffer, text: buffer.toString('utf8'), arrivals,
          ms: Date.now() - started, tls: secure ? { protocol: response.socket.getProtocol?.(), authorized: response.socket.authorized } : null });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`request timed out after ${timeout} ms: ${method} ${url}`)));
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

/** TLS handshake only, with full validation for `servername` against `ca`. */
export function handshake(port, { ca, servername = EDGE_NAME, minVersion, maxVersion, timeout = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: '127.0.0.1', port, ca, servername, minVersion, maxVersion });
    const timer = setTimeout(() => socket.destroy(new Error(`TLS handshake timed out on ${port}`)), timeout);
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      const peer = socket.getPeerCertificate();
      resolve({ authorized: socket.authorized, protocol: socket.getProtocol(), cipher: socket.getCipher()?.name,
        subject: peer.subject?.CN, issuer: peer.issuer?.CN, san: peer.subjectaltname });
      socket.end();
    });
    socket.once('error', error => { clearTimeout(timer); reject(error); });
  });
}

/** A WebSocket through the edge (pinned ws); resolves with the socket and the stub's first message. */
export function openWebSocket(url, { ca, origin, headers = {}, timeout = 15_000 } = {}) {
  const { WebSocket } = require('ws');
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { ca, origin, headers, lookup: loopbackLookup, handshakeTimeout: timeout, perMessageDeflate: false });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error(`WebSocket ${url} gave no first message in ${timeout} ms`)); }, timeout);
    ws.once('message', data => { clearTimeout(timer); resolve({ ws, hello: JSON.parse(String(data)) }); });
    ws.once('error', error => { clearTimeout(timer); reject(error); });
  });
}

export function echo(ws, payload, timeout = 15_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no echo within ${timeout} ms`)), timeout);
    ws.once('message', (data, isBinary) => { clearTimeout(timer); resolve(isBinary ? Buffer.from(data) : String(data)); });
    ws.once('close', code => { clearTimeout(timer); reject(new Error(`WebSocket closed (${code}) before the echo`)); });
    ws.send(payload);
  });
}

// curl: no .curlrc (-q), no proxy from the environment, loopback only through --resolve, never --insecure.
const CURL_ENV_DROP = /^(https?_proxy|all_proxy|no_proxy|curl_.*|ssl_cert_.*|sslkeylogfile)$/i;

export function findCurl() {
  const candidates = [process.env.VERIFY_CURL, WIN ? 'curl.exe' : 'curl'].filter(Boolean);
  let fallback = null;
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
    if (result.status !== 0) continue;
    const version = result.stdout.split('\n')[0].trim();
    const tool = { path: candidate, version, backend: /OpenSSL/i.test(version) ? 'OpenSSL' : /Schannel/i.test(version) ? 'Schannel' : 'other' };
    if (tool.backend === 'OpenSSL') return tool;
    fallback ??= tool;
  }
  if (!fallback) throw new MissingFixture('curl (curl.exe on Windows)');
  return fallback;
}

export function curl(tool, args, { resolve = [] } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !CURL_ENV_DROP.test(key)));
  const full = ['-q', '--noproxy', '*', '--max-time', '20', ...resolve.flatMap(port => ['--resolve', `${EDGE_NAME}:${port}:127.0.0.1`]), ...args];
  const result = run(tool.path, full, { timeout: 60_000, env });
  return { ...result, argv: [path.basename(tool.path), ...full] };
}

export const NULL_DEVICE = WIN ? 'NUL' : '/dev/null';

/** Listening TCP sockets on the fixture ports: Get-NetTCPConnection on Windows, ss -ltnp on Linux. */
export function listeners(low, high) {
  if (WIN) {
    const json = powershell([
      `$rows = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -ge ${low} -and $_.LocalPort -le ${high} } | ForEach-Object {`,
      '  $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue',
      "  [pscustomobject]@{ address = [string]$_.LocalAddress; port = [int]$_.LocalPort; pid = [int]$_.OwningProcess; process = $(if ($proc) { $proc.ProcessName } else { '' }) }",
      '})',
      'ConvertTo-Json -InputObject $rows -Compress',
    ].join('\n'));
    return { tool: 'Get-NetTCPConnection -State Listen', rows: JSON.parse(json || '[]') ?? [] };
  }
  const result = run('ss', ['-ltnpH'], { timeout: 30_000 });
  const rows = [];
  for (const line of result.stdout.split('\n')) {
    const match = line.match(/^\S+\s+\d+\s+\d+\s+(\S+):(\d+)\s+\S+\s*(.*)$/);
    if (!match || Number(match[2]) < low || Number(match[2]) > high) continue;
    const user = match[3].match(/\("([^"]+)",pid=(\d+)/);
    rows.push({ address: match[1].replace(/^\[|\]$/g, ''), port: Number(match[2]), pid: user ? Number(user[2]) : null, process: user ? user[1] : '' });
  }
  return { tool: 'ss -ltnp', rows };
}

/** Registers (call it first) a cleanup that runs last: no nginx of this case and no listener on its ports may be left. */
export function deferFinalSweep(t, low = 47900, high = 47949) {
  t.defer(async () => {
    const leftovers = nginxUnder(edgeTmp(t));
    const busy = listeners(low, high).rows;
    if (leftovers.length || busy.length) {
      throw new Error(`after cleanup: nginx [${leftovers.join(', ')}], listeners [${busy.map(row => `${row.address}:${row.port} ${row.process}`).join(', ')}]`);
    }
  });
}

/** How the edge answered the last request for `uri` (its access log): '-/-' = never proxied, else upstream/status. */
export async function servedBy(edge, uri, before) {
  const lines = () => readFileSync(edge.accessLog, 'utf8').split(/\r?\n/).filter(line => line.includes(` "GET ${uri}" `));
  const found = await waitFor(() => (lines().length > before ? lines() : null), 5000, `no access log line for ${uri}`);
  return found.at(-1).match(/upstream=(\S+)$/)[1];
}

export function logCount(edge, uri) {
  return readFileSync(edge.accessLog, 'utf8').split(/\r?\n/).filter(line => line.includes(` "GET ${uri}" `)).length;
}

export function writeArtifact(t, name, text) {
  writeFileSync(t.artifact(name), text);
}

export { sleep };
