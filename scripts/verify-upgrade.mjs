#!/usr/bin/env node
// Isolated upgrade verification.
//   node scripts/verify-upgrade.mjs <case...|all> [--report-dir <dir>] [--keep-tmp] [--list]
// Cases live in tests/upgrade/cases/<name>.mjs and run only against loopback fixtures with temporary data.
// A case fails on a failed check, no checks, a skip, a missing fixture or case file, unexpected network traffic,
// console errors or a failed cleanup. The concise report is written to .verify-upgrade/<time>/report.{md,json}.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MissingFixture, ROOT } from '../tests/upgrade/lib/common.mjs';
import { installEgressGuard } from '../tests/upgrade/lib/egress-guard.mjs';

export const CASES = ['transport', 'assets', 'headers', 'persistence', 'monitoring', 'health', 'dialogs', 'chunks',
  'identity', 'accessibility', 'visibility', 'styles'];
const CASE_DIR = path.join(ROOT, 'tests', 'upgrade', 'cases');
const CASE_TIMEOUT_MS = Number(process.env.VERIFY_CASE_TIMEOUT_MS || 30 * 60 * 1000);

function describe(error) {
  if (!(error instanceof Error)) return String(error);
  return (error.stack || error.message).split('\n').slice(0, 6).join('\n');
}

class CaseContext {
  constructor(name, dir, tmp, shared) {
    Object.assign(this, { name, dir, tmp, shared, root: ROOT });
    this.checks = [];
    this.events = [];
    this.measurements = {};
    this.notes = [];
    this.cleanups = [];
  }

  async check(title, fn) {
    const started = Date.now();
    try {
      await fn();
      this.checks.push({ title, ok: true, ms: Date.now() - started });
    } catch (error) {
      this.checks.push({ title, ok: false, ms: Date.now() - started, error: describe(error) });
    }
  }

  fixture(relative) {
    const target = path.resolve(ROOT, relative);
    if (!existsSync(target)) throw new MissingFixture(relative);
    return target;
  }

  measure(key, value) { this.measurements[key] = value; }
  note(text) { this.notes.push(String(text)); }
  unexpected(kind, detail) { this.events.push({ kind, detail: String(detail).slice(0, 500) }); }
  skip(reason) { throw new Error(`skipping is not allowed (${reason})`); }
  defer(fn) { this.cleanups.push(fn); }
  artifact(name) { return path.join(this.dir, name.replace(/[^\w.-]+/g, '_')); }
}

let activeCase = null;
const strayEgress = [];

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

async function runCase(name, runDir, shared, keepTmp) {
  const dir = path.join(runDir, name);
  await mkdir(dir, { recursive: true });
  const tmp = await mkdtemp(path.join(os.tmpdir(), `verify-${name}-`));
  const t = new CaseContext(name, dir, tmp, shared);
  const started = Date.now();
  let failure = null;
  activeCase = t;
  try {
    const file = path.join(CASE_DIR, `${name}.mjs`);
    if (!existsSync(file)) throw new MissingFixture(`tests/upgrade/cases/${name}.mjs`);
    const module = await import(pathToFileURL(file).href);
    if (typeof module.default !== 'function') throw new Error(`tests/upgrade/cases/${name}.mjs has no default export`);
    await withTimeout(Promise.resolve(module.default(t)), CASE_TIMEOUT_MS, `${name} exceeded ${CASE_TIMEOUT_MS} ms`);
  } catch (error) {
    failure = describe(error);
  }
  for (const cleanup of t.cleanups.reverse()) {
    try {
      await cleanup();
    } catch (error) {
      t.unexpected('cleanup', describe(error));
    }
  }
  activeCase = null;
  if (!keepTmp) await rm(tmp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  const failed = t.checks.filter(check => !check.ok);
  const reasons = [];
  if (failure) reasons.push(failure);
  if (!t.checks.length) reasons.push('no checks ran');
  if (failed.length) reasons.push(`${failed.length} check(s) failed`);
  if (t.events.length) reasons.push(`${t.events.length} unexpected event(s)`);
  return {
    name, ok: reasons.length === 0, ms: Date.now() - started, reasons,
    checks: t.checks, events: t.events, measurements: t.measurements, notes: t.notes,
  };
}

function git(...args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function markdown(report) {
  const lines = [
    '# verify-upgrade report', '',
    `- HEAD: ${report.head ?? 'unknown'}${report.dirty ? ` (uncommitted: ${report.dirty} path(s))` : ''}`,
    `- Started: ${report.started}`, `- Requested: ${report.requested.join(' ')}`,
    `- Result: ${report.ok ? 'PASS' : 'FAIL'}`, '',
    '| Case | Result | Checks | Time |', '| --- | --- | --- | --- |',
  ];
  for (const result of report.cases) {
    const passed = result.checks.filter(check => check.ok).length;
    lines.push(`| ${result.name} | ${result.ok ? 'PASS' : 'FAIL'} | ${passed}/${result.checks.length} | ${(result.ms / 1000).toFixed(1)} s |`);
  }
  for (const result of report.cases) {
    lines.push('', `## ${result.name}: ${result.ok ? 'PASS' : 'FAIL'}`);
    for (const reason of result.reasons) lines.push(`- ${reason.split('\n')[0]}`);
    for (const check of result.checks) {
      lines.push(`- [${check.ok ? 'x' : ' '}] ${check.title}${check.ok ? '' : `: ${check.error.split('\n')[0]}`}`);
    }
    for (const event of result.events.slice(0, 20)) lines.push(`- unexpected ${event.kind}: ${event.detail}`);
    for (const [key, value] of Object.entries(result.measurements)) lines.push(`- ${key}: ${JSON.stringify(value)}`);
    for (const note of result.notes) lines.push(`- note: ${note}`);
  }
  if (report.strayEgress.length) lines.push('', '## Blocked egress outside a case', ...report.strayEgress.map(host => `- ${host}`));
  return lines.join('\n') + '\n';
}

async function main(argv) {
  const options = { keepTmp: false, reportDir: null, names: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--keep-tmp') options.keepTmp = true;
    else if (arg === '--report-dir') options.reportDir = argv[++index];
    else if (arg === '--list') { console.log(CASES.join('\n')); return 0; }
    else options.names.push(arg);
  }
  if (!options.names.length) {
    console.error(`usage: node scripts/verify-upgrade.mjs <${CASES.join('|')}|all>...`);
    return 2;
  }
  const names = options.names.includes('all') ? CASES : options.names;
  const unknown = names.filter(name => !CASES.includes(name));
  if (unknown.length) {
    console.error(`unknown case(s): ${unknown.join(', ')}`);
    return 2;
  }
  installEgressGuard(host => (activeCase ? activeCase.unexpected('egress', host) : strayEgress.push(host)));

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const runDir = path.resolve(options.reportDir ?? path.join(ROOT, '.verify-upgrade', stamp));
  await mkdir(runDir, { recursive: true });
  const report = {
    started: new Date().toISOString(), head: git('rev-parse', 'HEAD'),
    dirty: (git('status', '--porcelain') ?? '').split('\n').filter(Boolean).length,
    requested: names, cases: [], strayEgress,
  };
  const shared = {};
  for (const name of [...new Set(names)]) {
    let result;
    if (existsSync(path.join(ROOT, '.env'))) {
      result = { name, ok: false, ms: 0, reasons: ['a .env file is present: run in a disposable checkout without live settings'],
        checks: [], events: [], measurements: {}, notes: [] };
    } else {
      result = await runCase(name, runDir, shared, options.keepTmp);
    }
    report.cases.push(result);
    console.log(`${result.ok ? 'PASS' : 'FAIL'} ${name} (${result.checks.filter(c => c.ok).length}/${result.checks.length} checks, ${(result.ms / 1000).toFixed(1)} s)`);
    if (!result.ok) for (const reason of result.reasons) console.log(`  - ${reason.split('\n')[0]}`);
  }
  report.finished = new Date().toISOString();
  report.ok = report.cases.every(result => result.ok) && strayEgress.length === 0;
  await writeFile(path.join(runDir, 'report.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(runDir, 'report.md'), markdown(report));
  console.log(`report: ${path.relative(ROOT, path.join(runDir, 'report.md'))}`);
  return report.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    console.error(describe(error));
    process.exitCode = 1;
  });
}
