import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir, symlink, realpath, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installedCommand, runWorker } from './codex-worker.mjs';
import { readRecords } from './team-room.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dcim-codex-worker-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'repo');
  await mkdir(root);
  await writeFile(join(root, 'brief.md'), 'Review only tools/team-room.mjs. Do not edit files.');
  const fake = join(directory, 'fake-child.mjs');
  await writeFile(fake, `
import { writeFile } from 'node:fs/promises';
const [mode, ...args] = process.argv.slice(2);
const report = args[args.indexOf('--output-last-message') + 1];
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
await writeFile(report + '.invocation.json', JSON.stringify({ args, prompt }));
console.log(JSON.stringify({ type: 'turn.started' }));
console.error('private stderr output');
console.log(JSON.stringify({ type: 'item.completed', item: { status: 'completed', command: 'do-not-publish-this-command', aggregated_output: 'private-command-output' } }));
if (mode === 'hang') { setInterval(() => {}, 1000); }
else {
  if (mode !== 'missing') await writeFile(report, mode === 'empty' ? '  ' : 'סקירה אמיתית מתוך התהליך המדומה בבדיקה.');
  if (mode === 'error') console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'private-error-detail' } }));
  else if (mode === 'malformed') console.log('not JSON');
  else console.log(JSON.stringify({ type: 'turn.completed' }));
  if (mode === 'exit') process.exitCode = 3;
}
`);
  const paths = { root, dataDir: join(directory, 'runtime') };
  return { directory, paths, launch: mode => ({ command: process.execPath, args: [fake, mode] }) };
}

test('runs a real fake child read-only, records actual handoff/report, saves raw logs locally', async t => {
  const f = await fixture(t);
  const result = await runWorker({ task: 'REVIEW-1', brief: 'brief.md', paths: f.paths, launch: f.launch('success'), output() {} });
  assert.equal(result.ok, true);
  const invocation = JSON.parse(await readFile(result.reportPath + '.invocation.json', 'utf8'));
  assert.deepEqual(invocation.args, ['-a', 'never', 'exec', '--cd', await realpath(f.paths.root), '--sandbox', 'read-only', '--json', '--output-last-message', result.reportPath, '-']);
  assert.match(invocation.prompt, /ONLY assigned task/);
  assert.match(invocation.prompt, /Review only tools\/team-room.mjs/);
  assert.equal(await readFile(join(result.runDir, 'stderr.log'), 'utf8'), 'private stderr output\n');
  assert.match(await readFile(join(result.runDir, 'events.jsonl'), 'utf8'), /private-command-output/);
  const { records, errors } = await readRecords(f.paths.dataDir);
  assert.deepEqual(errors, []);
  assert.deepEqual(records.filter(r => r.type === 'task').map(r => r.status), ['queued', 'working', 'review']);
  assert.equal(records.filter(r => r.type === 'event' && r.kind === 'started').length, 1);
  assert.equal(records.filter(r => r.type === 'event' && r.kind === 'finished').length, 1);
  assert.match(records.find(r => r.type === 'message' && r.from === 'codex-reviewer').text, /סקירה אמיתית/);
  assert.doesNotMatch(JSON.stringify(records), /private-command-output|do-not-publish-this-command|private stderr/);
});

test('exit failure, error events, malformed JSON and missing/empty report block success', async t => {
  const f = await fixture(t);
  for (const mode of ['exit', 'error', 'malformed', 'missing', 'empty']) {
    const result = await runWorker({ task: `FAILED-${mode}`, brief: 'brief.md', paths: f.paths, launch: f.launch(mode), output() {} });
    assert.equal(result.ok, false, mode);
    const { records } = await readRecords(f.paths.dataDir);
    const current = records.filter(r => r.task === result.task);
    assert.equal(current.filter(r => r.type === 'task').at(-1).status, 'blocked');
    assert.equal(current.some(r => r.type === 'event' && r.kind === 'finished'), false);
    assert.equal(current.some(r => r.type === 'message' && r.from === 'codex-reviewer'), false);
  }
});

test('rejects unsafe task IDs and invalid briefs before starting or writing records', async t => {
  const f = await fixture(t);
  for (const task of ['', '../escape', 'bad space', 'x'.repeat(81)]) {
    await assert.rejects(runWorker({ task, brief: 'brief.md', paths: f.paths, launch: f.launch('success'), output() {} }), /Task ID/);
  }
  for (const brief of ['../outside.md', f.paths.root, 'C:\\outside.md', '\\server\\file.md', 'missing.md']) {
    await assert.rejects(runWorker({ task: 'SAFE-ID', brief, paths: f.paths, launch: f.launch('success'), output() {} }));
  }
  const { records } = await readRecords(f.paths.dataDir);
  assert.equal(records.length, 0);
});

test('rejects symlink escaping the repository', async t => {
  const f = await fixture(t);
  const outside = join(f.directory, 'outside.md');
  await writeFile(outside, 'outside');
  try { await symlink(outside, join(f.paths.root, 'linked.md'), 'file'); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('Symlink permission unavailable'); return; } throw error; }
  await assert.rejects(runWorker({ task: 'LINK', brief: 'linked.md', paths: f.paths, launch: f.launch('success'), output() {} }), /through a link/);
});

test('concurrent runs have isolated outputs and atomic records; duplicate task ID is refused', async t => {
  const f = await fixture(t);
  const results = await Promise.all(['ONE', 'TWO', 'THREE'].map(task => runWorker({ task, brief: 'brief.md', paths: f.paths, launch: f.launch('success'), output() {} })));
  assert.equal(results.every(r => r.ok), true);
  assert.equal(new Set(results.map(r => r.runDir)).size, 3);
  assert.equal((await readdir(join(f.paths.dataDir, 'runs'))).length, 3);
  const { records, errors } = await readRecords(f.paths.dataDir);
  assert.deepEqual(errors, []);
  assert.equal(new Set(records.map(r => r.id)).size, records.length);
  await assert.rejects(runWorker({ task: 'ONE', brief: 'brief.md', paths: f.paths, launch: f.launch('success'), output() {} }), /already used/);
});

test('cancellation terminates child and records blocked rather than leaving a running agent', async t => {
  const f = await fixture(t);
  const controller = new AbortController();
  const result = await runWorker({ task: 'CANCELLED', brief: 'brief.md', paths: f.paths, launch: f.launch('hang'), signal: controller.signal, output(line) { if (line.includes('turn.started')) controller.abort(); } });
  assert.equal(result.ok, false);
  assert.equal(result.interrupted, true);
  const { records } = await readRecords(f.paths.dataDir);
  assert.equal(records.filter(r => r.type === 'task').at(-1).status, 'blocked');
  assert.equal(records.filter(r => r.type === 'event' && r.kind === 'blocked').length, 1);
});

test('spawn failure records blocked without pretending the worker started', async t => {
  const f = await fixture(t);
  const result = await runWorker({ task: 'NO-EXE', brief: 'brief.md', paths: f.paths, launch: { command: join(f.directory, 'does-not-exist.exe') }, output() {} });
  assert.equal(result.ok, false);
  const { records } = await readRecords(f.paths.dataDir);
  assert.equal(records.some(r => r.type === 'event' && r.kind === 'started'), false);
  assert.equal(records.filter(r => r.type === 'task').at(-1).status, 'blocked');
});

async function executable(file) {
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, 'resolver test fixture');
  return file;
}

test('executable discovery prefers a valid PATH executable without mutating the environment', async t => {
  const f = await fixture(t);
  const pathExe = await executable(join(f.directory, 'path', 'codex.exe'));
  await executable(join(f.directory, 'local', 'OpenAI', 'Codex', 'bin', 'version', 'codex.exe'));
  const env = { LOCALAPPDATA: join(f.directory, 'local') };
  const original = { ...env };
  const result = installedCommand({ platform: 'win32', home: f.directory, env, pathLookup: () => [join(f.directory, 'missing', 'codex.exe'), pathExe] });
  assert.deepEqual(result, { command: pathExe, args: [] });
  assert.deepEqual(env, original);
});

test('without Codex on PATH, discovers the newest complete app installation and skips incomplete updates', async t => {
  const f = await fixture(t);
  const appBin = join(f.directory, 'local', 'OpenAI', 'Codex', 'bin');
  const older = await executable(join(appBin, 'old-version', 'codex.exe'));
  const newer = await executable(join(appBin, 'new-version', 'codex.exe'));
  const incomplete = join(appBin, 'incomplete-version');
  await mkdir(incomplete);
  await utimes(join(older, '..'), 100, 100);
  await utimes(join(newer, '..'), 200, 200);
  await utimes(incomplete, 300, 300);
  const env = { LOCALAPPDATA: join(f.directory, 'local') };
  assert.deepEqual(installedCommand({ platform: 'win32', home: f.directory, env, pathLookup: () => [] }), { command: newer, args: [] });
});

test('without app or PATH, discovers the installed Cursor extension without pinning its version', async t => {
  const f = await fixture(t);
  const bundled = await executable(join(f.directory, '.cursor', 'extensions', 'openai.chatgpt-test-version', 'bin', 'windows-x86_64', 'codex.exe'));
  await executable(join(f.directory, '.cursor', 'extensions', 'unrelated-plugin', 'bin', 'windows-x86_64', 'codex.exe'));
  const env = { LOCALAPPDATA: join(f.directory, 'local') };
  assert.deepEqual(installedCommand({ platform: 'win32', home: f.directory, env, pathLookup: () => [] }), { command: bundled, args: [] });
});

test('explicit executable override is validated and absent installations fail clearly', async t => {
  const f = await fixture(t);
  const custom = await executable(join(f.directory, 'custom', 'codex.exe'));
  const common = { platform: 'win32', home: join(f.directory, 'no-home'), pathLookup: () => [] };
  assert.deepEqual(installedCommand({ ...common, env: { DCIM_CODEX_EXE: custom } }), { command: custom, args: [] });
  assert.throws(() => installedCommand({ ...common, env: { DCIM_CODEX_EXE: join(f.directory, 'missing.exe') } }), /DCIM_CODEX_EXE/);
  assert.throws(() => installedCommand({ ...common, env: { LOCALAPPDATA: join(f.directory, 'no-local') } }), /not found in PATH/);
  assert.deepEqual(installedCommand({ platform: 'linux' }), { command: 'codex', args: [] });
});
