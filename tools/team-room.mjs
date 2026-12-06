#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, open, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const taskStatuses = new Set(['queued', 'working', 'review', 'blocked', 'done']);
const eventKinds = new Set(['started', 'finished', 'blocked', 'note']);

export function resolvePaths(cwd = process.cwd(), env = process.env) {
  let root = cwd;
  let dataDir = join(cwd, '.team');
  try {
    root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const commonDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    dataDir = join(dirname(commonDir), '.team');
  } catch { /* A plain folder works too. */ }
  return { root, dataDir: env.DCIM_TEAM_DIR ? resolve(cwd, env.DCIM_TEAM_DIR) : dataDir };
}

function required(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing --${name}`);
  if (value.length > 20000) throw new Error(`--${name} exceeds 20000 characters`);
  return value.trim();
}

function validateRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Event must be an object');
  required(record.id, 'id');
  if (typeof record.timestamp !== 'string' || !Number.isFinite(Date.parse(record.timestamp))) throw new Error('Invalid event timestamp');
  if (record.type === 'task') {
    required(record.task, 'task'); required(record.owner, 'owner'); required(record.title, 'title');
    if (!taskStatuses.has(record.status)) throw new Error('Invalid task status');
    if (!Array.isArray(record.files) || record.files.some(file => typeof file !== 'string')) throw new Error('Invalid files');
  } else if (record.type === 'message') {
    required(record.from, 'from'); required(record.to, 'to'); required(record.task, 'task'); required(record.text, 'text');
  } else if (record.type === 'event') {
    required(record.from, 'from'); required(record.task, 'task');
    if (!eventKinds.has(record.kind)) throw new Error('Invalid event kind');
    if (typeof record.text !== 'string') throw new Error('Invalid event text');
  } else throw new Error('Invalid record type');
}

export async function appendRecord(dataDir, input) {
  const record = { ...input, id: randomUUID(), timestamp: new Date().toISOString() };
  validateRecord(record);
  const eventsDir = join(dataDir, 'events');
  await mkdir(eventsDir, { recursive: true });
  const basename = `${record.timestamp.replaceAll(':', '-')}-${record.id}`;
  const temporary = join(eventsDir, `${basename}.tmp`);
  await writeFile(temporary, `${JSON.stringify(record)}\n`, { flag: 'wx', mode: 0o600 });
  await rename(temporary, join(eventsDir, `${basename}.json`));
  return record;
}

export async function readRecords(dataDir) {
  const records = [];
  const errors = [];
  let files;
  try { files = await readdir(join(dataDir, 'events')); }
  catch (error) { if (error.code === 'ENOENT') return { records, errors }; throw error; }
  for (const name of files.filter(name => name.endsWith('.json')).sort()) {
    try {
      const record = JSON.parse(await readFile(join(dataDir, 'events', name), 'utf8'));
      validateRecord(record);
      records.push(record);
    } catch (error) { errors.push(`${name}: ${error.message}`); }
  }
  records.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.id.localeCompare(b.id));
  return { records, errors };
}

export function projectState(roster, records, errors = []) {
  const tasks = new Map();
  const agents = new Map(roster.map(agent => [agent.id, { ...agent, status: 'configured', activeTasks: [] }]));
  const activity = new Map();
  const messages = [];
  for (const record of records) {
    if (record.type === 'task') {
      tasks.set(record.task, { id: record.task, owner: record.owner, title: record.title, status: record.status, files: record.files, updatedAt: record.timestamp });
    } else if (record.type === 'message') messages.push(record);
    else if (record.type === 'event' && record.kind !== 'note') {
      if (!agents.has(record.from)) agents.set(record.from, { id: record.from, name: record.from, role: 'סוכן שדיווח ביומן', provider: '', scope: '', status: 'configured', activeTasks: [] });
      if (!activity.has(record.from)) activity.set(record.from, new Map());
      activity.get(record.from).set(record.task, record);
      const task = tasks.get(record.task);
      if (task && record.from === task.owner && record.kind !== 'finished') {
        task.status = { started: 'working', blocked: 'blocked' }[record.kind];
        task.updatedAt = record.timestamp;
      }
    }
  }
  for (const [id, taskActivity] of activity) {
    const latest = [...taskActivity.values()];
    const agent = agents.get(id);
    agent.activeTasks = latest.filter(record => record.kind === 'started').map(record => record.task);
    agent.status = agent.activeTasks.length ? 'working' : latest.some(record => record.kind === 'blocked') ? 'blocked' : 'done';
    agent.updatedAt = latest.map(record => record.timestamp).sort().at(-1);
  }
  return { agents: [...agents.values()], tasks: [...tasks.values()], messages, events: records, errors };
}

export async function readState(paths) {
  const { records, errors } = await readRecords(paths.dataDir);
  let agents = [];
  try {
    const roster = JSON.parse(await readFile(join(paths.root, 'docs', 'ai-team', 'roster.json'), 'utf8'));
    if (!Array.isArray(roster.agents) || roster.agents.some(agent => !agent || typeof agent.id !== 'string' || !agent.id.trim())) throw new Error('roster.agents must contain agents with IDs');
    if (new Set(roster.agents.map(agent => agent.id)).size !== roster.agents.length) throw new Error('Duplicate roster agent ID');
    agents = roster.agents;
  } catch (error) { errors.push(`Roster: ${error.message}`); }
  const legacy = { goal: '', board: '', log: '' };
  for (const [key, filename] of [['goal', 'GOAL.md'], ['board', 'board.md'], ['log', 'log.md']]) {
    let file;
    try {
      file = await open(join(paths.root, '.agents', filename), 'r');
      const { size } = await file.stat();
      const length = Math.min(size, 32768);
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await file.read(buffer, 0, length, key === 'log' ? Math.max(0, size - length) : 0);
      let content = buffer.subarray(0, bytesRead).toString('utf8');
      if (key === 'log') {
        if (size > length) content = content.slice(content.indexOf('\n') + 1);
        content = content.split(/\r?\n/).slice(-80).join('\n');
      }
      legacy[key] = content;
    } catch (error) { if (error.code !== 'ENOENT') errors.push(`Legacy ${filename}: ${error.message}`); }
    finally { if (file) await file.close(); }
  }
  return { ...projectState(agents, records, errors), legacy };
}

export const dashboardHTML = `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DCIM · חדר צוות</title>
<style>:root{color-scheme:dark;font-family:Arial,sans-serif;background:#0c1322;color:#e6ecf7}body{max-width:1250px;margin:auto;padding:28px}h1{font-size:32px;margin:0 0 10px}h2{font-size:21px}.hint{color:#aabbd5;line-height:1.7}header{border-bottom:1px solid #2a3752;padding-bottom:20px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}.card,.row{border:1px solid #2a3752;background:#141f33;border-radius:12px;padding:18px}.card h3{margin:0 0 12px}.badge{display:inline-block;border:1px solid #53627e;padding:4px 10px;border-radius:20px;font-size:13px}.working{background:#164a3d}.blocked{background:#642e38}.done{background:#253f71}.muted{color:#aabbd5;font-size:14px;line-height:1.6}.row{margin:10px 0;line-height:1.7;overflow-wrap:anywhere}.row p{white-space:pre-wrap;margin:8px 0 0}.empty{color:#aabbd5;padding:18px 0}.error{background:#542532;border-radius:8px;padding:12px;white-space:pre-wrap}footer{margin-top:30px;color:#aabbd5;font-size:13px}section{margin-top:30px}</style>
</head><body><header><h1>DCIM · חדר צוות</h1><div class="hint">שיתוף פעולה שנרשם ביומן הפרויקט: סוכנים, משימות והודעות אמיתיות בלבד.</div><div class="hint">חלונות ושיחות הסוכנים ב־Cursor וב־Codex נפתחים בכלים עצמם. המסך הזה אינו מציג מחשבות פנימיות או שיחות שלא נרשמו ביומן.</div><div id="connection" class="muted">טוען נתונים…</div></header>
<div id="errors"></div><section><h2>הצוות</h2><div id="agents" class="grid"></div></section><section><h2>משימות</h2><div id="tasks"></div></section><section><h2>שיח מתועד בין הסוכנים</h2><div id="messages"></div></section><section><h2>אירועי עבודה</h2><div id="events"></div></section><section><h2>תיעוד הצוות שכבר קיים בפרויקט</h2><p class="hint">קריאה בלבד מקובצי ‎.agents הקיימים. התיעוד עשוי לכלול סטטוסים ישנים ואינו קובע אם סוכן עובד כעת. מוצגות עד 32KB מכל קובץ ועד 80 השורות האחרונות מהיומן.</p><div id="legacy"></div></section><footer>עדכון אוטומטי כל שתי שניות · סוכן מוצג כעובד רק לאחר דיווח started.</footer>
<script>
const labels={configured:'מוגדר · ממתין להפעלה',queued:'בתור',working:'בעבודה',review:'בבדיקה',blocked:'חסום',done:'הושלם',started:'התחיל',finished:'סיים',note:'הערה'};
function node(tag,text,className){const el=document.createElement(tag);if(text!==undefined)el.textContent=String(text);if(className)el.className=className;return el;}
function badge(status){return node('span',labels[status]||status,'badge '+(['working','blocked','done'].includes(status)?status:''));}
function reset(id,items,empty){const el=document.getElementById(id);el.replaceChildren();if(!items.length)el.append(node('div',empty,'empty'));return el;}
function time(value){return value?new Date(value).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem'}):'';}
function render(state){
 const names=new Map(state.agents.map(a=>[a.id,a.name||a.id]));const name=id=>names.get(id)||id;
 const agents=reset('agents',state.agents,'לא הוגדרו סוכנים.');for(const a of state.agents){const el=node('article',undefined,'card');el.append(node('h3',a.name||a.id),badge(a.status),node('p',a.role||'','muted'),node('p',a.provider||'','muted'),node('p',Array.isArray(a.scope)?a.scope.join(', '):(a.scope||''),'muted'));if(a.activeTasks.length)el.append(node('p','משימות פעילות: '+a.activeTasks.join(', '),'muted'));agents.append(el);}
 const tasks=reset('tasks',state.tasks,'עדיין לא נרשמו משימות.');for(const t of state.tasks){const el=node('article',undefined,'row');el.append(node('strong',t.id+' · '+t.title),node('p','אחראי: '+name(t.owner),'muted'),badge(t.status));if(t.files.length)el.append(node('p','קבצים: '+t.files.join(', '),'muted'));tasks.append(el);}
 const messages=reset('messages',state.messages,'עדיין לא נרשמו הודעות בין סוכנים.');for(const m of state.messages.slice().reverse()){const el=node('article',undefined,'row');el.append(node('strong','מאת: '+name(m.from)+' · אל: '+name(m.to)),node('div',m.task+' · '+time(m.timestamp),'muted'),node('p',m.text));messages.append(el);}
 const events=reset('events',state.events.filter(e=>e.type==='event'),'עדיין לא נרשמו אירועי עבודה.');for(const e of state.events.filter(e=>e.type==='event').reverse()){const el=node('article',undefined,'row');el.append(node('strong',name(e.from)+' · '+(labels[e.kind]||e.kind)),node('div',e.task+' · '+time(e.timestamp),'muted'),node('p',e.text));events.append(el);}
 const errors=document.getElementById('errors');errors.replaceChildren();for(const error of state.errors)errors.append(node('p',error,'error'));
 const legacy=document.getElementById('legacy');legacy.replaceChildren();let legacyCount=0;for(const [key,label] of [['goal','המטרה הקיימת · GOAL.md'],['board','לוח הצוות הקיים · board.md'],['log','יומן השיח הקיים · log.md']]){const value=state.legacy?.[key];if(!value)continue;legacyCount++;const details=node('details',undefined,'row');details.append(node('summary',label),node('p',value));legacy.append(details);}if(!legacyCount)legacy.append(node('div','אין קובצי תיעוד צוות קודמים בתיקייה הזו.','empty'));
}
let refreshing=false;async function refresh(){if(refreshing)return;refreshing=true;try{const response=await fetch('/api/state',{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);render(await response.json());document.getElementById('connection').textContent='עודכן: '+new Date().toLocaleTimeString('he-IL',{timeZone:'Asia/Jerusalem'});}catch(error){document.getElementById('connection').textContent='החיבור נכשל: '+error.message;}finally{refreshing=false;}}
refresh();setInterval(refresh,2000);
</script></body></html>`;

export async function startServer(paths, port = 4317) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be an integer between 0 and 65535');
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const path = new URL(request.url, 'http://127.0.0.1').pathname;
      if (request.method !== 'GET' || !['/', '/api/state'].includes(path)) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Not found'); return;
      }
      if (path === '/') { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); response.end(dashboardHTML); }
      else { const state = await readState(paths); response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(state)); }
    } catch {
      response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify({ error: 'Cannot read team state. Check the data directory permissions.' }));
    }
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolvePromise(); });
  });
  return server;
}

export async function main(args = process.argv.slice(2), paths = resolvePaths()) {
  const [command, ...flags] = args;
  const allowed = { serve: ['port'], status: [], task: ['id', 'owner', 'title', 'status', 'files'], message: ['from', 'to', 'task', 'text'], event: ['from', 'kind', 'task', 'text'] };
  if (!Object.hasOwn(allowed, command)) throw new Error('Usage: node tools/team-room.mjs serve [--port 4317] | status | task --id ID --owner AGENT --title TITLE --status queued|working|review|blocked|done [--files a,b] | message --from AGENT --to AGENT --task ID --text TEXT | event --from AGENT --kind started|finished|blocked|note --task ID [--text TEXT]');
  const options = {};
  for (let i = 0; i < flags.length; i += 2) {
    const key = flags[i].startsWith('--') ? flags[i].slice(2) : '';
    if (!allowed[command].includes(key) || options[key] !== undefined || flags[i + 1] === undefined) throw new Error(`Invalid or missing option: ${flags[i]}`);
    options[key] = flags[i + 1];
  }
  if (command === 'serve') {
    if (options.port !== undefined && !/^\d+$/.test(options.port)) throw new Error('Invalid --port');
    const server = await startServer(paths, options.port === undefined ? 4317 : Number(options.port));
    console.log(`Team room: http://127.0.0.1:${server.address().port}\nData: ${paths.dataDir}`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
    return server;
  }
  if (command === 'status') { console.log(JSON.stringify(await readState(paths), null, 2)); return; }
  let record;
  if (command === 'task') record = { type: 'task', task: required(options.id, 'id'), owner: required(options.owner, 'owner'), title: required(options.title, 'title'), status: required(options.status, 'status'), files: (options.files || '').split(',').map(file => file.trim()).filter(Boolean) };
  if (command === 'message') record = { type: 'message', from: required(options.from, 'from'), to: required(options.to, 'to'), task: required(options.task, 'task'), text: required(options.text, 'text') };
  if (command === 'event') record = { type: 'event', from: required(options.from, 'from'), kind: required(options.kind, 'kind'), task: required(options.task, 'task'), text: options.text || '' };
  console.log(JSON.stringify(await appendRecord(paths.dataDir, record)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`Team room: ${error.message}`); process.exitCode = 1; });
}
