import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import vm from 'node:vm';
import test from 'node:test';
import { appendRecord, dashboardHTML, projectState, readRecords, readState, resolvePaths, startServer } from './team-room.mjs';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('./team-room.mjs', import.meta.url));
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dcim-team-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'docs', 'ai-team'), { recursive: true });
  await writeFile(join(root, 'docs', 'ai-team', 'roster.json'), JSON.stringify({ agents: [{ id: 'lead', name: 'מנהל', role: 'Team lead' }, { id: 'dev', name: 'מפתח' }] }));
  return { root, dataDir: join(root, '.team') };
}
function event(id, timestamp, data) { return { id, timestamp: `2026-10-13T${timestamp}:00.000Z`, ...data }; }

test('parallel CLI writers retain every immutable event and clean temporary files', async t => {
  const paths = await fixture(t);
  const results = await Promise.all(Array.from({ length: 14 }, (_, i) => exec(process.execPath, [script, 'message', '--from', 'dev', '--to', 'lead', '--task', 'T1', '--text', `message ${i}`], { cwd: paths.root, env: { ...process.env, DCIM_TEAM_DIR: paths.dataDir } })));
  const ids = results.map(result => JSON.parse(result.stdout).id);
  assert.equal(new Set(ids).size, 14);
  const read = await readRecords(paths.dataDir);
  assert.equal(read.records.length, 14);
  assert.deepEqual(read.errors, []);
  assert.equal((await readdir(join(paths.dataDir, 'events'))).filter(name => name.endsWith('.tmp')).length, 0);
  assert.deepEqual(new Set(read.records.map(record => record.text)), new Set(Array.from({ length: 14 }, (_, i) => `message ${i}`)));
});

test('projection requires actual started events and tracks simultaneous tasks', () => {
  const roster = [{ id: 'dev' }, { id: 'lead' }];
  const queued = event('1', '10:00', { type: 'task', task: 'T1', owner: 'dev', title: 'Work', status: 'working', files: ['app.js'] });
  const records = [queued];
  assert.equal(projectState(roster, records).agents[0].status, 'configured');
  records.push(event('2', '10:01', { type: 'event', task: 'T1', from: 'dev', kind: 'started', text: '' }));
  records.push(event('3', '10:02', { type: 'event', task: 'T2', from: 'dev', kind: 'started', text: '' }));
  records.push(event('4', '10:03', { type: 'event', task: 'T1', from: 'dev', kind: 'finished', text: 'Done' }));
  let state = projectState(roster, records);
  assert.equal(state.agents[0].status, 'working');
  assert.deepEqual(state.agents[0].activeTasks, ['T2']);
  assert.equal(state.tasks[0].status, 'working');
  records.push(event('5', '10:04', { type: 'event', task: 'T2', from: 'dev', kind: 'blocked', text: 'Need input' }));
  assert.equal(projectState(roster, records).agents[0].status, 'blocked');
  records.push(event('6', '10:05', { type: 'event', task: 'T2', from: 'dev', kind: 'finished', text: '' }));
  assert.equal(projectState(roster, records).agents[0].status, 'done');
  records.push(event('7', '10:06', { type: 'event', task: 'T3', from: 'lead', kind: 'note', text: 'Planning' }));
  assert.equal(projectState(roster, records).agents[1].status, 'configured');
});

test('finishing work requires explicit task acceptance and nonowners cannot change task status', () => {
  const roster = [{ id: 'dev' }, { id: 'qa' }];
  for (const status of ['queued', 'working', 'review', 'blocked', 'done']) {
    const task = event('1', '10:00', { type: 'task', task: 'T', owner: 'dev', title: 'Pending acceptance', status, files: [] });
    const finished = event('2', '10:01', { type: 'event', task: 'T', from: 'dev', kind: 'finished', text: 'Handed off to QA' });
    const state = projectState(roster, [task, finished]);
    assert.equal(state.tasks[0].status, status, `finished must preserve explicit ${status} state`);
    assert.equal(state.agents[0].status, 'done');
    const accepted = event('3', '10:02', { ...task, status: 'done' });
    accepted.id = '3'; accepted.timestamp = '2026-10-13T10:02:00.000Z';
    assert.equal(projectState(roster, [task, finished, accepted]).tasks[0].status, 'done');
  }
  const task = event('1', '10:00', { type: 'task', task: 'T', owner: 'dev', title: 'Ready for review', status: 'review', files: [] });
  for (const kind of ['started', 'blocked', 'finished']) {
    const review = event('2', '10:01', { type: 'event', task: 'T', from: 'qa', kind, text: 'Reviewer activity' });
    const state = projectState(roster, [task, review]);
    assert.equal(state.tasks[0].status, 'review', `${kind} from a reviewer cannot change the developer task state`);
    assert.equal(state.tasks[0].updatedAt, task.timestamp);
    assert.equal(state.agents[1].status, { started: 'working', blocked: 'blocked', finished: 'done' }[kind]);
  }
});

test('file reading sorts timestamps then IDs and reports damaged records', async t => {
  const paths = await fixture(t);
  await mkdir(join(paths.dataDir, 'events'), { recursive: true });
  const message = { type: 'message', from: 'dev', to: 'lead', task: 'T', text: 'Hi' };
  for (const [name, record] of [['z', event('b', '10:00', message)], ['a', event('z', '09:00', message)], ['y', event('a', '10:00', message)]]) await writeFile(join(paths.dataDir, 'events', `${name}.json`), JSON.stringify(record));
  await writeFile(join(paths.dataDir, 'events', 'damaged.json'), '{');
  await writeFile(join(paths.dataDir, 'events', 'wrong-type.json'), JSON.stringify({ ...event('bad', '10:00', message), timestamp: 0 }));
  await writeFile(join(paths.dataDir, 'events', 'pending.tmp'), '{');
  const { records, errors } = await readRecords(paths.dataDir);
  assert.deepEqual(records.map(record => record.id), ['z', 'a', 'b']);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /damaged.json/);
  assert.match(errors[1], /Invalid event timestamp/);
});

test('dashboard renders untrusted values only through textContent', () => {
  const payload = '</script><img src=x onerror="globalThis.pwned=true">';
  const elements = new Map();
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.textContent = ''; }
    append(...items) { this.children.push(...items); }
    replaceChildren() { this.children = []; }
    set innerHTML(_) { throw new Error('Unsafe HTML assignment'); }
  }
  const context = { document: { createElement: tag => new Element(tag), getElementById: id => { if (!elements.has(id)) elements.set(id, new Element('div')); return elements.get(id); } }, fetch: () => new Promise(() => {}), setInterval: () => {}, Date, Map };
  vm.createContext(context);
  const scriptCode = dashboardHTML.match(/<script>([\s\S]*)<\/script>/)[1];
  vm.runInContext(scriptCode, context);
  context.state = { agents: [{ id: payload, name: payload, role: payload, provider: payload, scope: [payload], status: 'configured', activeTasks: [] }], tasks: [{ id: 'T', title: payload, owner: payload, status: 'queued', files: [payload] }], messages: [{ from: payload, to: payload, task: 'T', text: payload }], events: [{ type: 'event', from: payload, task: 'T', kind: 'note', text: payload }], errors: [payload], legacy: { goal: payload, board: payload, log: payload } };
  vm.runInContext('render(state)', context);
  assert.equal(context.pwned, undefined);
  const text = element => [element.textContent, ...element.children.flatMap(child => text(child))];
  assert.ok([...elements.values()].flatMap(text).includes(payload));
  assert.equal(dashboardHTML.includes(payload), false);
  assert.match(dashboardHTML, /dir="rtl"/);
});

test('HTTP serves local dashboard and state, rejects other routes and methods, reports read errors', async t => {
  const paths = await fixture(t);
  const server = await startServer(paths, 0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal(server.address().address, '127.0.0.1');
  const base = `http://127.0.0.1:${server.address().port}`;
  const home = await fetch(base);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.equal(await home.text(), dashboardHTML);
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.agents[0].status, 'configured');
  assert.deepEqual(state.messages, []);
  assert.equal((await fetch(`${base}/unknown`)).status, 404);
  assert.equal((await fetch(`${base}/api/state`, { method: 'POST', body: 'command' })).status, 404);
  await assert.rejects(startServer(paths, server.address().port), { code: 'EADDRINUSE' });
  await assert.rejects(startServer(paths, -1), /Port/);
  await mkdir(paths.dataDir, { recursive: true });
  await writeFile(join(paths.dataDir, 'events'), 'Not a directory');
  const broken = await fetch(`${base}/api/state`);
  assert.equal(broken.status, 500);
  assert.match((await broken.json()).error, /Cannot read team state/);
});

test('CLI validates input without writing and supports task/event/status lifecycle', async t => {
  const paths = await fixture(t);
  const options = { cwd: paths.root, env: { ...process.env, DCIM_TEAM_DIR: paths.dataDir } };
  await assert.rejects(exec(process.execPath, [script, 'task', '--id', 'T', '--owner', 'dev', '--title', 'Work', '--status', 'invalid'], options), error => { assert.match(error.stderr, /Invalid task status/); return true; });
  await assert.rejects(exec(process.execPath, [script, 'serve', '--port', 'wrong'], options), error => { assert.match(error.stderr, /Invalid --port/); return true; });
  assert.deepEqual((await readRecords(paths.dataDir)).records, []);
  await exec(process.execPath, [script, 'task', '--id', 'T', '--owner', 'dev', '--title', 'Work', '--status', 'queued', '--files', 'app.js, api.js'], options);
  await exec(process.execPath, [script, 'event', '--from', 'dev', '--kind', 'started', '--task', 'T'], options);
  const state = JSON.parse((await exec(process.execPath, [script, 'status'], options)).stdout);
  assert.equal(state.tasks[0].status, 'working');
  assert.deepEqual(state.tasks[0].files, ['app.js', 'api.js']);
  assert.equal(state.agents.find(agent => agent.id === 'dev').status, 'working');
  await exec(process.execPath, [script, 'event', '--from', 'dev', '--kind', 'finished', '--task', 'T'], options);
  const handoff = JSON.parse((await exec(process.execPath, [script, 'status'], options)).stdout);
  assert.equal(handoff.tasks[0].status, 'working');
  assert.equal(handoff.agents.find(agent => agent.id === 'dev').status, 'done');
  await exec(process.execPath, [script, 'task', '--id', 'T', '--owner', 'dev', '--title', 'Work', '--status', 'done', '--files', 'app.js, api.js'], options);
  const accepted = JSON.parse((await exec(process.execPath, [script, 'status'], options)).stdout);
  assert.equal(accepted.tasks[0].status, 'done');
});

test('path resolution shares Git data between worktrees, honors override, and supports plain folders', async t => {
  const paths = await fixture(t);
  assert.equal(resolvePaths(paths.root, {}).dataDir, join(paths.root, '.team'));
  assert.equal(resolvePaths(paths.root, { DCIM_TEAM_DIR: 'custom' }).dataDir, join(paths.root, 'custom'));
  execFileSync('git', ['init', '--quiet'], { cwd: paths.root });
  const actual = resolvePaths(paths.root, {});
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: paths.root, encoding: 'utf8' }).trim();
  assert.equal(actual.dataDir, join(dirname(common), '.team'));
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'Test'], { cwd: paths.root });
  const worktree = join(paths.root, 'second');
  execFileSync('git', ['worktree', 'add', '--quiet', '--detach', worktree], { cwd: paths.root });
  assert.equal(resolvePaths(worktree, {}).dataDir, actual.dataDir);
});

test('invalid roster is surfaced without losing valid events', async t => {
  const paths = await fixture(t);
  await writeFile(join(paths.root, 'docs', 'ai-team', 'roster.json'), '{}');
  await appendRecord(paths.dataDir, { type: 'event', from: 'dev', task: 'T', kind: 'started', text: '' });
  const state = await readState(paths);
  assert.equal(state.agents[0].status, 'working');
  assert.match(state.errors[0], /Roster/);
});

test('legacy files are read only, capped, and cannot turn an agent active', async t => {
  const paths = await fixture(t);
  await mkdir(join(paths.root, '.agents'));
  const goal = 'מטרה קיימת';
  const board = 'working: dev\n'.repeat(4000);
  const log = Array.from({ length: 150 }, (_, i) => `original log ${i}`).join('\n');
  await writeFile(join(paths.root, '.agents', 'GOAL.md'), goal);
  await writeFile(join(paths.root, '.agents', 'board.md'), board);
  await writeFile(join(paths.root, '.agents', 'log.md'), log);
  const state = await readState(paths);
  assert.equal(state.legacy.goal, goal);
  assert.ok(Buffer.byteLength(state.legacy.board) <= 32768);
  assert.equal(state.legacy.log.split('\n').length, 80);
  assert.match(state.legacy.log, /^original log 70\n/);
  assert.match(state.legacy.log, /original log 149$/);
  assert.ok(state.agents.every(agent => agent.status === 'configured'));
  const { readFile } = await import('node:fs/promises');
  assert.equal(await readFile(join(paths.root, '.agents', 'board.md'), 'utf8'), board);
  assert.equal(await readFile(join(paths.root, '.agents', 'log.md'), 'utf8'), log);
});
