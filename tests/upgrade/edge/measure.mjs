#!/usr/bin/env node
// TEST-ONLY: the edge's plain-HTTP measurement listener for tests/upgrade/lighthouse.mjs.
//   node tests/upgrade/edge/measure.mjs --upstream-port <preview port> [--port 47939] [--minutes 30] [-- <command...>]
// Renders deploy/edge with loopback values (lab-manager.test, a temporary test CA, TLS listeners on 47930-47932) plus
// the fixture-only listener http://127.0.0.1:<port> in front of http://127.0.0.1:<upstream-port>, and runs nginx until
// Ctrl+C or --minutes (at most 240). With a command after --, it runs that command once the edge listens (its exit
// code becomes this one) and stops the edge when it ends; at --minutes the command's process tree is killed (exit 1).
// Then nginx -s stop, the process tree, and a check that nothing is left. Lighthouse (it starts the preview itself):
//   node tests/upgrade/edge/measure.mjs --upstream-port 47830 -- node tests/upgrade/lighthouse.mjs run --port 47830 \
//     --target-origin http://127.0.0.1:47939 --label after --dist <built frontend> ...
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { killTree } from '../lib/common.mjs';
import { installEgressGuard } from '../lib/egress-guard.mjs';
import { makePki, nginxBinary, renderEdge, startEdge, withMeasurementListener } from './edge.mjs';

const separator = process.argv.indexOf('--');
const command = separator === -1 ? [] : process.argv.slice(separator + 1);
const { values } = parseArgs({ args: process.argv.slice(2, separator === -1 ? undefined : separator),
  options: { 'upstream-port': { type: 'string' }, port: { type: 'string' }, minutes: { type: 'string' } } });
const upstream = Number(values['upstream-port']);
const port = Number(values.port ?? 47939);
const minutes = Math.min(Number(values.minutes ?? 30), 240);
if (!Number.isInteger(upstream) || upstream < 1024 || !Number.isInteger(port) || port < 1024 || !(minutes > 0) || (separator !== -1 && !command.length)) {
  console.error('usage: node tests/upgrade/edge/measure.mjs --upstream-port <port> [--port 47939] [--minutes 30] [-- <command...>]');
  process.exit(2);
}
installEgressGuard(host => console.error(`blocked egress to ${host}`));

const tmp = mkdtempSync(path.join(os.tmpdir(), 'verify-measure-'));
const cleanups = [];
const t = { tmp, defer: fn => cleanups.push(fn), artifact: name => path.join(tmp, name.replace(/[^\w.-]+/g, '_')) };
let finished = false;
async function finish(code) {
  if (finished) return;
  finished = true;
  for (const cleanup of cleanups.reverse()) {
    try { await cleanup(); } catch (error) { console.error(`cleanup: ${error.message}`); code = 1; }
  }
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  process.exit(code);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(signal, () => finish(command.length ? 1 : 0));

try {
  const nginx = nginxBinary(t);
  const pki = makePki(t);
  const edge = withMeasurementListener(renderEdge(t, { label: 'edge-measure', httpsPort: 47930, legacyPort: 47931, httpPort: 47932,
    upstreamPort: upstream, pki }), port);
  await startEdge(t, nginx, edge);
  console.log(`MEASURE_ORIGIN=${edge.measurement} (upstream http://127.0.0.1:${upstream}; stops in ${minutes} min${command.length ? ' or when the command ends' : ' or on Ctrl+C'})`);
  setTimeout(() => {
    console.error(`measure: ${minutes} min elapsed; stopping`);
    finish(command.length ? 1 : 0);
  }, minutes * 60_000);
  if (command.length) {
    const [program, ...args] = command;
    const child = spawn(program === 'node' ? process.execPath : program, args, {
      stdio: 'inherit', windowsHide: true, detached: process.platform !== 'win32', env: { ...process.env, MEASURE_ORIGIN: edge.measurement },
    });
    cleanups.push(() => killTree(child));
    child.on('error', error => { console.error(`measure: ${program}: ${error.message}`); finish(1); });
    child.on('exit', code => finish(code ?? 1));
  }
} catch (error) {
  console.error(error.message);
  await finish(1);
}
