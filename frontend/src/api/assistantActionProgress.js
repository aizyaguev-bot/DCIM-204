// Assistant actions (v2.40.0): what a running action does, what came of it, the list of past ones, and the one shared
// progress poller. Pure module: no DOM, no React, no fetch of its own, so node --test can import it. The poller receives
// its fetch function by injection (useAssistantActions.js configures it with getProposal of assistantActions.js).
// Every proposal is the server's public JSON (backend/app/assistant/actions/contracts.py). The raw server objects
// are kept as they are; these helpers only read them, defensively, for display.
import { isFinal, joined, KINDS, outletsText, pdusText, plural, STATUS_LINES, statusLabel, STATUSES } from "./assistantActions.js";

// ---------------------------------------------------------------------------------------------------------------
// Safe readers (the UI never trusts the shape)
// ---------------------------------------------------------------------------------------------------------------
const str = v => (typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : null);
const objList = v => (Array.isArray(v) ? v.filter(x => obj(x)) : []);
const count = v => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const intList = v => (Array.isArray(v) ? v.filter(n => Number.isInteger(n) && n >= 0) : []);
const hasHebrew = text => typeof text === "string" && /[֐-׿]/.test(text);
const timeOf = iso => { const ms = Date.parse(typeof iso === "string" ? iso : ""); return Number.isFinite(ms) ? ms : 0; };

export function proposalId(p) {
  return str(obj(p)?.id);
}

export function proposalStatus(p) {
  const s = obj(p)?.status;
  return STATUSES.includes(s) ? s : "unknown";
}

export function proposalTitle(p) {
  const o = obj(p) || {};
  return str(o.title_he) || str(o.title) || "פעולה מהעוזר";
}

// What a kind does to the power: off | on | cycle | maintenance_off | maintenance_on | none.
export function kindSwitch(kind) {
  const sw = KINDS[kind]?.sw || "none";
  return sw === "data" ? "none" : sw;
}

// A PDU, a rack, the lab and a restore run PDU after PDU and their progress counts PDUs; the other kinds count outlets.
const isPduKind = kind => ["maintenance_off", "maintenance_on"].includes(kindSwitch(kind));

function impactOf(p) {
  const i = obj(obj(p)?.impact) || {};
  return { targets: objList(i.targets), excluded: objList(i.excluded), pdus: Array.isArray(i.pdus) ? i.pdus.map(str).filter(Boolean) : [],
    servers: Array.isArray(i.servers) ? i.servers.map(str).filter(Boolean) : [] };
}

function resultOf(p) {
  const r = obj(obj(p)?.result);
  if (!r) return null;
  return { raw: r, targets: objList(r.targets), pdus: objList(r.pdus), consoles: objList(r.consoles), summary: str(r.summary_he) };
}

// {name, rack} for a PDU id from everything the proposal says about it.
function pduInfo(p, pduId) {
  const impact = impactOf(p);
  const result = resultOf(p);
  const hit = [...impact.targets, ...impact.excluded, ...(result?.pdus || [])].find(x => str(x.pdu_id) === pduId && str(x.pdu_name));
  const rack = [...impact.targets, ...impact.excluded].find(x => str(x.pdu_id) === pduId && str(x.rack));
  return { name: hit ? str(hit.pdu_name) : pduId, rack: rack ? str(rack.rack) : "" };
}

function serverName(p) {
  const impact = impactOf(p);
  if (impact.servers.length === 1) return impact.servers[0];
  const req = str(obj(obj(p)?.request)?.server);
  return impact.servers.length === 0 ? req : "";
}

// ---------------------------------------------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------------------------------------------
// text: "4 מתוך 9 PDU"; "" for a single one, where "0 מתוך 1" says nothing.
export function progressInfo(p) {
  const pr = obj(obj(p)?.progress) || {};
  const total = count(pr.total), done = Math.min(count(pr.done), total);
  return { done, total, percent: total ? Math.round((done * 100) / total) : 0,
    text: total > 1 ? `${done} מתוך ${total} ${isPduKind(obj(p)?.kind) ? "PDU" : "שקעים"}` : "" };
}

const VERB_RUNNING = { maintenance_off: "מכבה חשמל", maintenance_on: "מחזיר חשמל", off: "מכבה חשמל", on: "מדליק חשמל", cycle: "מבצע ריסט" };

// "מכבה חשמל: 4 מתוך 9 PDU" while executing.
export function executingLine(p) {
  const { text } = progressInfo(p);
  const verb = VERB_RUNNING[kindSwitch(obj(p)?.kind)] || "מבצע את הפעולה";
  return text ? `${verb}: ${text}` : verb;
}

export function executingNote(p) {
  const kind = obj(p)?.kind;
  if (kind === "rack_shutdown" || kind === "lab_shutdown") return "אי אפשר לעצור באמצע. בסיום אפשר להחזיר חשמל.";
  if (kindSwitch(kind) === "cycle") return "אי אפשר לעצור באמצע. החשמל יוחזר אוטומטית בסוף הריסט.";
  return "אי אפשר לעצור באמצע.";
}

// The PDU being processed now (they run one by one in impact.pdus order); null otherwise.
export function currentPdu(p) {
  if (proposalStatus(p) !== "executing" || !isPduKind(obj(p)?.kind)) return null;
  const ids = impactOf(p).pdus;
  const { done, total } = progressInfo(p);
  if (!total || total !== ids.length || done >= ids.length) return null;
  return { id: ids[done], ...pduInfo(p, ids[done]) };
}

// ---------------------------------------------------------------------------------------------------------------
// What came of it: one row per PDU (the kinds that run PDU after PDU) or per outlet. The sentence, the table under it
// and the list of past actions are all made from these rows.
//   {key, type: "pdu"|"target", pduId, pduName, rack, outlet, who, state, tone, text, notes: [str], detail,
//    done, left, unknown, off, extra: [outlet number]}
// done: switched, and read back that way. left: not switched. unknown: nobody knows. off: a restart that did not give the
// power back. extra: was on without being in the proposal, so it stays on (D3). detail: the PDU's or the server's own words.
// ---------------------------------------------------------------------------------------------------------------
// state -> [its place in the table: what was not switched comes first, the tone]
const STATES = { off: [0, "error"], failed: [0, "error"], unknown: [1, "warn"], skipped: [2, "warn"], extra: [3, "warn"], ok: [4], current: [4], pending: [4] };
const PAST = { off: ["כובה", "כובו"], on: ["הודלק", "הודלקו"], cycle: ["אותחל", "אותחלו"] };
const pastOf = p => PAST[kindSwitch(obj(p)?.kind).replace("maintenance_", "")];
const pick = (words, n) => words[n === 1 ? 0 : 1];

// Answers of the server that mean that nothing was sent to that PDU or outlet (actions/power.py and runner.py).
const NOT_SENT = {
  "PDU is disabled": "ה-PDU מושבת", "PDU is in maintenance mode": "ה-PDU בתחזוקה", "PDU not found": "ה-PDU לא נמצא",
  "PDU changed since the proposal": "ה-PDU השתנה מאז ההצעה", "PDU state changed": "מצב ה-PDU השתנה מאז ההצעה",
  "PDU maintenance conflict": "ה-PDU הוכנס לתחזוקה או הוצא ממנה בינתיים", "PDU maintenance session changed": "התחזוקה של ה-PDU השתנתה בינתיים",
  "PDU is not in the shutdown batch": "ה-PDU לא כובה בפעולה המקורית", "PDU credentials could not be decrypted": "פרטי הכניסה ל-PDU לא נקראו",
  "Protected outlets configuration is invalid": "רשימת השקעים המוגנים לא תקינה", "Outlet is protected": "השקע מוגן", "Outlet is out of range": "אין שקע כזה ב-PDU",
  "Outlet state is not known": "מצב השקע לא היה ידוע", "Power cycle was not started": "הריסט לא התחיל",
};

// [2, 3, 4, 5, 7] -> "2 עד 5, 7"
export function rangesText(numbers) {
  const runs = [];
  for (const n of [...new Set(numbers)].sort((a, b) => a - b)) { const last = runs[runs.length - 1]; if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]); }
  return runs.map(([from, to]) => (to - from > 1 ? `${from} עד ${to}` : to > from ? `${from}, ${to}` : `${from}`)).join(", ");
}
const portsText = numbers => `${numbers.length === 1 ? "שקע" : "שקעים"} ${rangesText(numbers)}`;

// The server stopped the action early: {reason, pduId, pduName, text} or null. An older form is the bare reason.
function abortOf(p) {
  const r = obj(obj(p)?.result), a = r?.aborted ?? r?.abort_reason;
  if (!a) return null;
  const info = obj(a) || { reason: a }, pduId = str(info.pdu_id);
  return { reason: str(info.reason), pduId, pduName: str(info.pdu_name) || (pduId ? pduInfo(p, pduId).name : ""), text: str(info.text_he) };
}

const row = (base, state, more) => ({ outlet: null, who: "", notes: [], detail: "", done: [], left: [], unknown: [], off: [], extra: [], ...base, ...more, state, tone: STATES[state][1] });

function pduRows(p, status) {
  const { targets, pdus: ids } = impactOf(p), abort = abortOf(p), { done: reached } = progressInfo(p), past = pastOf(p);
  const results = new Map((resultOf(p)?.pdus || []).map(r => [str(r.pdu_id), r]));
  return [...new Set([...ids, ...results.keys()])].filter(Boolean).map((id, i) => {
    const r = results.get(id), info = pduInfo(p, id), planned = targets.filter(t => str(t.pdu_id) === id).map(t => t.outlet).filter(Number.isInteger);
    const base = { key: `pdu:${id}`, type: "pdu", pduId: id, pduName: str(r?.pdu_name) || info.name, rack: info.rack };
    if (!r) {
      if (status === "executing" && i >= reached) return i > reached ? row(base, "pending", { text: "ממתין" }) : row(base, "current", { text: "בביצוע" });
      // Lab Manager was started again while this one was being switched, or what came of it was not kept.
      if (i < reached || (i === reached && status === "interrupted")) return row(base, "unknown", { text: "לא ידוע", unknown: planned });
      return row(base, "skipped", { text: "לא טופל", left: planned });
    }
    const error = str(r.error), done = intList(r.switched), failed = intList(r.failed), extra = intList(r.not_included), stopped = abort?.pduId === id ? abort.reason : "";
    const notes = extra.length ? [`דלקו ולא היו בהצעה, ולכן נשארו דולקים: ${rangesText(extra)}`] : [];
    if (r.ok === true) {
      const text = done.length ? `${pick(past, done.length)} ${outletsText(done.length)}` : past === PAST.off ? "לא היה מה לכבות" : "הוחזר מתחזוקה";
      return row(base, extra.length ? "extra" : "ok", { text, notes, done, extra });
    }
    // Nothing could be read back after the command: the connection was lost, or Lab Manager itself failed there.
    const lost = !NOT_SENT[error] && (stopped === "error" || (stopped === "unreachable" && failed.length > 0));
    const detail = NOT_SENT[error] || stopped ? "" : error;
    if (!lost && !done.length && !failed.length) return row(base, "skipped", { text: "לא טופל", notes: NOT_SENT[error] ? [NOT_SENT[error], ...notes] : notes, detail, left: planned, extra });
    const rest = failed.length ? failed : planned.filter(n => !done.includes(n));
    if (rest.length) notes.unshift(`${lost ? "לא ידוע אם" : "לא"} ${pick(past, rest.length)}: ${portsText(rest)}`);
    const text = done.length ? `${pick(past, done.length)} ${done.length} מתוך ${done.length + rest.length}` : lost ? "לא ידוע" : `לא ${past[0]} אף שקע`;
    return row(base, lost ? "unknown" : "failed", { text, notes, detail, done, [lost ? "unknown" : "left"]: rest, extra });
  });
}

// "<pdu id>:<outlet>" -> the first entry about it
function byOutlet(entries) {
  const found = new Map();
  for (const x of objList(entries)) { const at = `${str(x.pdu_id)}:${x.outlet}`; if (str(x.pdu_id) && Number.isInteger(x.outlet) && !found.has(at)) found.set(at, x); }
  return found;
}

function targetRows(p, status) {
  if (status === "executing") return [];
  const sw = kindSwitch(obj(p)?.kind), result = resultOf(p), planned = byOutlet(impactOf(p).targets), results = byOutlet(result?.targets);
  // A restart that was cut in the middle: Lab Manager gives the power back as soon as it runs again, and notes what came of it.
  const cut = sw === "cycle" && status === "interrupted", again = byOutlet(cut ? result?.raw.recovery_targets : null), waits = cut && Array.isArray(result?.raw.pending_on) ? byOutlet(result.raw.pending_on) : null;
  return [...new Set([...planned.keys(), ...results.keys()])].map(at => {
    const t = planned.get(at), r = again.get(at) || results.get(at), pduId = str((t || r).pdu_id), outlet = (t || r).outlet;
    const base = { key: `target:${at}`, type: "target", pduId, pduName: pduInfo(p, pduId).name, rack: str(t?.rack), outlet, who: str(t?.server) || str(t?.label) };
    const make = (state, part, text, more) => row(base, state, { text, [part]: [outlet], ...more });
    if (!r) {
      if (waits && !waits.has(at)) return make("ok", "done", "דולק");
      return abortOf(p) ? make("skipped", "left", "לא טופל") : make("unknown", "unknown", "לא ידוע");
    }
    const after = str(r.state_after), detail = str(r.error);
    if (r.ok === true) return make("ok", "done", again.has(at) ? "דולק שוב" : sw === "off" ? "כבוי ואומת" : sw === "on" ? "דולק ואומת" : "אותחל ואומת");
    if (sw === "cycle" && after === "off") return make("off", "off", "נשאר כבוי", { detail });
    if (NOT_SENT[detail]) return make("skipped", "left", "לא טופל", { notes: [NOT_SENT[detail]] });
    if (!after || after === "unknown" || after === "cycling") return make("unknown", "unknown", "לא אומת", { notes: ["ייתכן שהמצב השתנה"], detail });
    return make("failed", "left", sw === "cycle" ? "דולק, לא אותחל" : after === "on" ? "נשאר דולק" : "נשאר כבוי", { detail });
  });
}

const RAN = ["succeeded", "partial", "failed", "interrupted"];
function outcomeRows(p) {
  const status = proposalStatus(p), kind = obj(p)?.kind;
  if ((status !== "executing" && !RAN.includes(status)) || kindSwitch(kind) === "none") return [];
  return isPduKind(kind) ? pduRows(p, status) : targetRows(p, status);
}

export function resultRows(p) {
  const rows = outcomeRows(p);
  if (proposalStatus(p) === "executing") return rows.length > 1 ? rows : [];
  return rows.map((r, i) => [r, i]).sort((a, b) => STATES[a[0].state][0] - STATES[b[0].state][0] || a[1] - b[1]).map(([r]) => r);
}

// ---------------------------------------------------------------------------------------------------------------
// The sentence for an action that is over: {text, tone, alert, lines: [str]}. It counts the outlets that were switched
// and names the ones that were not. lines: more sentences (why it stopped, what stayed on, the reasons of a refusal).
// ---------------------------------------------------------------------------------------------------------------
const CHECK = "בדוק בעמוד Power.";
const MOST_NAMED = 4;       // PDUs in a sentence; the table under it has them all
const named = (names, mark) => (names.length > MOST_NAMED + 1 ? `${names.slice(0, MOST_NAMED).join(mark)} ועוד ${names.length - MOST_NAMED} PDU` : names.join(mark));

// One part of the rows (left, unknown, off, extra), PDU by PDU -> {n, text: "PDU 01 שקע 5; PDU 02 שקעים 1 עד 8"}
function gather(rows, part) {
  const pdus = new Map();
  for (const r of rows) if (r[part].length) pdus.set(r.pduId, { name: r.pduName, outlets: [...(pdus.get(r.pduId)?.outlets || []), ...r[part]] });
  const all = [...pdus.values()];
  return { n: all.reduce((n, x) => n + x.outlets.length, 0), text: named(all.map(x => `${x.name} ${portsText(x.outlets)}`), "; ") };
}

// untouched: the PDUs it never got to, named without their outlets.
function tally(p) {
  const rows = outcomeRows(p), untouched = rows.filter(r => r.type === "pdu" && r.state === "skipped"), handled = rows.filter(r => !untouched.includes(r));
  const sum = part => rows.reduce((n, r) => n + r[part].length, 0), done = sum("done");
  return { rows, done, total: done + sum("left") + sum("unknown") + sum("off"), left: gather(handled, "left"), unknown: gather(handled, "unknown"), off: gather(handled, "off"),
    extra: gather(rows, "extra"), untouched: { n: untouched.length, text: named(untouched.map(r => r.pduName), ", ") } };
}

// "כובו 23 מתוך 24 שקעים", "כובו 8 שקעים", "כובה שקע אחד", "לא כובה אף שקע"
function switchedText([one, many], n, total = n) {
  if (!n) return `לא ${one} אף שקע`;
  if (n >= total) return `${n === 1 ? one : many} ${outletsText(n)}`;
  return n === 1 ? `${one} שקע אחד מתוך ${total}` : `${many} ${n} מתוך ${total} שקעים`;
}

const offText = t => (t.off.n === 1 ? `נשאר כבוי: ${t.off.text}. הדלק אותו בעמוד Power.` : `נשארו כבויים: ${t.off.text}. הדלק אותם בעמוד Power.`);
const unknownText = (p, t) => `לא ידוע אם ${pick(pastOf(p) === PAST.cycle ? ["דולק", "דולקים"] : pastOf(p), t.unknown.n)}: ${t.unknown.text}. ${CHECK}`;
const restText = (p, t) => [t.left.n && `לא ${pick(pastOf(p), t.left.n)}: ${t.left.text}.`, t.unknown.n && unknownText(p, t), t.untouched.n && `לא ${pick(["טופל", "טופלו"], t.untouched.n)}: ${t.untouched.text}.`]
  .filter(Boolean).join(" ");
// After a restart: every one of its outlets was read back as on.
const onNow = t => (t.rows.every(r => r.state === "ok" || r.state === "failed") ? `${t.total === 1 ? "השקע דולק" : "כל השקעים דולקים"} עכשיו.` : "");

function succeededText(p, t) {
  const past = pastOf(p), isPdu = isPduKind(obj(p)?.kind), server = isPdu ? "" : serverName(p), n = t.done, pdus = [...new Set(t.rows.map(r => r.pduName))];
  if (past === PAST.cycle) return `${server ? `${server} אותחל` : "הריסט הושלם"}: החשמל נותק והוחזר ${joined("ב", outletsText(n))}.`;
  if (!n) return past === PAST.off ? `${plural(pdus.length, "PDU אחד הוכנס", "PDU הוכנסו")} לתחזוקה. לא היו שקעים דולקים לכיבוי.` : `${plural(pdus.length, "PDU אחד הוחזר", "PDU הוחזרו")} מתחזוקה.`;
  const state = pick(past === PAST.off ? ["ככבוי", "ככבויים"] : ["כדולק", "כדולקים"], n);
  return `${switchedText(past, n)} ${server ? `של ${server}` : joined("ב", pdus.length === 1 ? pdus[0] : pdusText(pdus.length))}, ${n === 1 ? "ואומת" : "וכולם אומתו"} ${state}.`;
}

function endedText(p, status, t) {
  const past = pastOf(p), reset = past === PAST.cycle, server = serverName(p);
  if (status === "succeeded") return succeededText(p, t);
  if (status === "interrupted") {
    const start = "Lab Manager הופעל מחדש באמצע הביצוע, ולכן הפעולה נקטעה.";
    if (reset) return [start, t.off.n && offText(t), t.unknown.n && unknownText(p, t), onNow(t)].filter(Boolean).join(" ");
    return [start, t.done && `${switchedText(past, t.done, t.total)}.`, restText(p, t), t.done && kindSwitch(p.kind) === "maintenance_off" && "PDU שכובה נשאר בתחזוקה."].filter(Boolean).join(" ");
  }
  if (t.off.n) return `החשמל לא הוחזר ${server ? joined("ל", server) : "אחרי הריסט"}. ${offText(t)}${t.unknown.n ? ` ${unknownText(p, t)}` : ""}`;
  if (t.done) return `${status === "partial" ? "בוצע חלקית" : "הפעולה נכשלה באמצע"}: ${switchedText(past, t.done, t.total)}. ${restText(p, t)}`.trim();
  const start = reset ? "הריסט נכשל." : "הפעולה נכשלה.";
  if (t.unknown.n) return `${start} ${restText(p, t)}`;
  return `${start} ${(reset && onNow(t)) || `${switchedText(past, 0)}.`}`;
}

// Why it stopped early (D7): [with the PDU's name, without it].
const ABORT_TEXT = {
  unreachable: ["{pdu} לא היה זמין, ולכן הפעולה נעצרה.", "אחד ה-PDU לא היה זמין, ולכן הפעולה נעצרה."],
  drift: ["המצב של {pdu} השתנה מאז ההצעה, ולכן הפעולה נעצרה.", "המצב של אחד ה-PDU השתנה מאז ההצעה, ולכן הפעולה נעצרה."],
  flag_off: ["פעולות העוזר כובו בהגדרות השרת באמצע הביצוע, ולכן הפעולה נעצרה."],
};
const ABORT_ERROR = ["הפעולה נעצרה בגלל שגיאה ב־{pdu}.", "הפעולה נעצרה בגלל שגיאה."];
export function abortText(p) {
  const abort = abortOf(p);
  if (!abort) return null;
  if (hasHebrew(abort.text)) return abort.text;
  const [withName, without = withName] = ABORT_TEXT[abort.reason] || ABORT_ERROR;
  return abort.pduName ? withName.replace("{pdu}", abort.pduName) : without;
}

// null while it waits, runs, or only opens a console.
export function summarizeResult(p) {
  const status = proposalStatus(p), result = resultOf(p);
  if (["refused", "expired", "cancelled"].includes(status)) {
    // The server's general sentence for a refusal says what this one says.
    const reasons = status === "refused" ? [result?.summary, ...(Array.isArray(result?.raw.details) ? result.raw.details : [])].filter(line => hasHebrew(line) && !line.startsWith("המצב השתנה")) : [];
    return { text: STATUS_LINES[status], tone: status === "refused" ? "warn" : "muted", alert: false, lines: reasons };
  }
  if (status === "unknown") return { text: `מצב הפעולה לא ידוע כאן. ${CHECK}`, tone: "muted", alert: false, lines: [] };
  if (!RAN.includes(status)) return null;
  const t = tally(p), abort = abortText(p), lines = [];
  if (abort) lines.push(abort);
  if (t.extra.n) lines.push(`${t.extra.n === 1 ? "דלק ולא היה בהצעה, ולכן נשאר דולק" : "דלקו ולא היו בהצעה, ולכן נשארו דולקים"}: ${t.extra.text}.`);
  const said = t.rows.some(r => status !== "succeeded" || r.state === "ok" || r.state === "extra");
  const text = said ? endedText(p, status, t) : hasHebrew(result?.summary) ? result.summary : status === "succeeded" ? "הפעולה הושלמה." : `הפעולה לא הושלמה. ${CHECK}`;
  const good = status === "succeeded" && !abort;
  return { text, tone: good ? "ok" : status === "failed" || t.off.n ? "error" : "warn", alert: !good, lines };
}

// ---------------------------------------------------------------------------------------------------------------
// Console entries in a finished result (reset then open KVM). A button is offered only for a final status, a URL
// of the exact form /api/kvms/{id}/autologin?port=N, a matching kvm_id and a KVM that the site knows (SEC-ACT-18).
// ---------------------------------------------------------------------------------------------------------------
export function parseConsoleTarget(url) {
  if (typeof url !== "string") return null;
  const m = /^\/api\/kvms\/([^/?#]+)\/autologin\?port=(\d{1,3})$/.exec(url);
  if (!m) return null;
  let deviceId;
  try { deviceId = decodeURIComponent(m[1]); } catch { return null; }
  const port = Number(m[2]);
  return deviceId && port >= 1 ? { deviceId, port } : null;
}

// {buttons: [{key, entry, deviceId, port, kvmName, label, inUse}], invalid: n, unknown: n}. `entry` is the server's
// console object as it is, for onOpenConsole(entry). Without a `devices` list no KVM is known, so no button.
export function consoleTargets(p, devices) {
  const result = resultOf(p);
  if (!isFinal(proposalStatus(p)) || !result) return { buttons: [], invalid: 0, unknown: 0 };
  const known = new Set((Array.isArray(devices) ? devices : []).filter(d => obj(d) && d.kind === "kvm").map(d => str(d.id)).filter(Boolean));
  const buttons = [];
  let invalid = 0;
  let unknown = 0;
  for (const c of result.consoles) {
    const t = parseConsoleTarget(c.console_url);
    const kvmId = str(c.kvm_id);
    if (!t || (kvmId && kvmId !== t.deviceId) || (c.port !== undefined && c.port !== null && c.port !== t.port)) { invalid += 1; continue; }
    if (!known.has(t.deviceId)) { unknown += 1; continue; }
    const key = `${t.deviceId}:${t.port}`;
    if (buttons.some(b => b.key === key)) continue;
    buttons.push({ key, entry: c, deviceId: t.deviceId, port: t.port, kvmName: str(c.kvm_name) || "KVM", label: str(c.label), inUse: c.in_use === true });
  }
  return { buttons, invalid, unknown };
}

export const CONSOLE_UNKNOWN_NOTE = "ה-KVM של השרת לא נמצא ברשימת הציוד באתר. פתח אותו מעמוד Consoles.";
export const CONSOLE_AFTER_CYCLE_NOTE = "השרת עולה מחדש; ייתכן שהמסך יהיה שחור עד כדקה.";

// ---------------------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------------------
// The server's `code` wherever the API client put it (ACT-8's client), else the transport code.
export function errorCodeOf(err) {
  for (const v of [err?.apiCode, err?.serverCode, err?.data?.code, err?.body?.code, err?.code]) if (typeof v === "string" && v) return v;
  return "";
}

const isTransport = code => ["network", "timeout", "aborted", "bad_response"].includes(code);

// What a failed poll means: "retry" (keep polling with backoff) or a reason to stop.
export function classifyPollError(err) {
  const status = Number(err?.status) || 0;
  const code = errorCodeOf(err);
  if (status === 401) return "session";
  if (code === "disabled" || code === "actions_disabled") return "disabled";
  if (status === 403) return "forbidden";
  if (status === 404 || code === "not_found") return "gone";
  return "retry";
}

// Loading the "recent actions" list.
export function historyErrorText(err) {
  const status = Number(err?.status) || 0;
  const code = errorCodeOf(err);
  if (code === "disabled" || code === "actions_disabled") return "ביצוע פעולות מהעוזר כבוי בהגדרות השרת.";
  if (status === 403) return "דרושה הרשאת Operator כדי לראות פעולות.";
  if (status === 401) return "ההתחברות לאתר פגה. התחבר מחדש.";
  if (isTransport(code) || !status) return "אין חיבור לשרת. בדוק את החיבור ונסה שוב.";
  if (hasHebrew(err?.message)) return err.message;
  if (status === 429) return "יותר מדי בקשות. נסה שוב בעוד מעט.";
  if (status >= 500) return "השרת נכשל בטעינת הפעולות. נסה שוב בעוד מעט.";
  return `טעינת הפעולות נכשלה (HTTP ${status}).`;
}

// True when retrying the list can help (not a permission or feature-flag refusal).
export function historyRetryable(err) {
  const status = Number(err?.status) || 0;
  const code = errorCodeOf(err);
  return !(status === 401 || status === 403 || code === "disabled" || code === "actions_disabled");
}

// Creating the batch_restore proposal (onRestore). Nothing runs until that new proposal is confirmed.
export function restoreErrorText(err) {
  if (hasHebrew(err?.message)) return err.message;
  const status = Number(err?.status) || 0;
  const code = errorCodeOf(err);
  if (code === "disabled" || code === "actions_disabled") return "ביצוע פעולות מהעוזר כבוי בהגדרות השרת.";
  if (code === "password_mode") return "החזרת חשמל לארון או למעבדה זמינה רק כשחשבונות המשתמש פעילים.";
  if (code === "forbidden" || status === 403) return "החזרת חשמל לארון או למעבדה דורשת הרשאת Admin.";
  if (code === "not_found" || status === 404) return "הפעולה המקורית לא נמצאה בשרת.";
  if (code === "busy") return "יש כבר הצעה פתוחה או פעולה שרצה כרגע. סיים או בטל אותה ונסה שוב.";
  if (code === "no_targets") return "אין PDU שממתינים להחזרת חשמל מהפעולה הזו.";
  if (status === 401) return "ההתחברות לאתר פגה. התחבר מחדש.";
  if (status === 429) return "יותר מדי בקשות. נסה שוב בעוד מעט.";
  if (status === 409) return "המצב השתנה. רענן את הפעולות ונסה שוב.";
  if (isTransport(code) || !status) return "החיבור לשרת נקטע. בדוק ב\"פעולות אחרונות\" אם נוצרה הצעת החזרה, ונסה שוב.";
  if (status >= 500) return "השרת נכשל ביצירת הצעת ההחזרה. נסה שוב.";
  return `יצירת הצעת ההחזרה נכשלה (HTTP ${status}).`;
}

export const RESTORE_BUTTON = "החזר חשמל לאותם שקעים";
export const RESTORE_HELP = "יודלקו בהדרגה רק השקעים שכובו בפעולה הזו. PDU שהיו בתחזוקה לפני כן יישארו כמו שהם.";
export const RESTORE_CREATED = "נוצרה הצעה להחזרת חשמל. בדוק ואשר אותה בכרטיס החדש.";

// ---------------------------------------------------------------------------------------------------------------
// Polling rules
// ---------------------------------------------------------------------------------------------------------------
export const POLL_INTERVAL_MS = 2000;          // a visible progress view
export const POLL_HIDDEN_INTERVAL_MS = 5000;   // nobody is looking (panel closed): keep going, slower
export const POLL_BACKOFF_MS = [2000, 4000, 8000, 15000];
export const POLL_MAX_MS = 15 * 60_000;
export const OFFLINE_ALERT_MS = 60_000;

// Milliseconds until the next poll, or null to stop (not executing any more, or polled for maxMs already).
export function nextPollDelay({ status, startedAt, now = Date.now(), failures = 0, visible = true, maxMs = POLL_MAX_MS } = {}) {
  if (status !== "executing") return null;
  if (Number.isFinite(startedAt) && now - startedAt >= maxMs) return null;
  if (failures > 0) return POLL_BACKOFF_MS[Math.min(failures, POLL_BACKOFF_MS.length) - 1];
  return visible ? POLL_INTERVAL_MS : POLL_HIDDEN_INTERVAL_MS;
}

// Why polling is not running: "final", "idle" (pending), "timeout", or null (it should run).
export function pollStopReason({ status, startedAt, now = Date.now(), maxMs = POLL_MAX_MS } = {}) {
  if (isFinal(status)) return "final";
  if (status !== "executing") return "idle";
  if (Number.isFinite(startedAt) && now - startedAt >= maxMs) return "timeout";
  return null;
}

const RANK = s => (s === "pending" ? 0 : s === "executing" ? 1 : isFinal(s) ? 2 : -1);
const progressDone = p => count(obj(obj(p)?.progress)?.done);

// May `incoming` (a copy from the parent, a list or a chat answer) replace `current`? Never go back in the
// lifecycle (pending -> executing -> final) and never move progress backwards: such a copy is older.
export function acceptUpdate(current, incoming) {
  if (!obj(incoming) || !proposalId(incoming)) return false;
  if (!obj(current)) return true;
  if (proposalId(current) !== proposalId(incoming)) return false;
  const a = RANK(current.status);
  const b = RANK(incoming.status);
  if (b < 0) return false;
  if (b < a) return false;
  if (a === 1 && b === 1 && progressDone(incoming) < progressDone(current)) return false;
  return true;
}

// A poll answer is the server's latest word (one request at a time, in order). It may move back from executing
// to pending (a busy refusal puts the proposal back), but never from a final status to a running one.
export function acceptPolled(current, incoming) {
  if (!obj(incoming) || !proposalId(incoming)) return false;
  if (!obj(current)) return true;
  if (proposalId(current) !== proposalId(incoming)) return false;
  if (RANK(incoming.status) < 0) return false;
  return !(isFinal(current.status) && !isFinal(incoming.status));
}

export function sameProposal(a, b) {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

// What a view shows from a proposal. A copy with the same signature (e.g. the parent's normalized copy of what the
// poller handed it) does not replace the poller's raw server copy, which may carry more (abort reason, not_included).
export function proposalSignature(p) {
  const o = obj(p) || {};
  const r = obj(o.result);
  const pr = obj(o.progress) || {};
  return JSON.stringify([proposalId(o), o.status ?? null, count(pr.done), count(pr.total), o.can_restore === true, o.can_execute === true,
    str(o.restore_of), r ? [objList(r.targets).length, objList(r.pdus).length, objList(r.consoles).length, !!(r.aborted ?? r.abort_reason)] : null]);
}

const OFFLINE_SHORT = "החיבור לשרת נקטע. הפעולה ממשיכה לרוץ בשרת, והחיבור מתחדש מעצמו.";
const OFFLINE_LONG = `אין חיבור כבר דקה. מצב הפעולה לא ידוע כאן. ${CHECK}`;
const STOP_NOTICES = {
  timeout: { text: "הפעולה עדיין רצה בשרת אחרי 15 דקות, והעדכון האוטומטי נעצר. לחץ \"בדוק מצב\" כדי לרענן.", tone: "warn", action: "check" },
  gone: { text: `ההצעה כבר לא קיימת בשרת. מצב הפעולה לא ידוע כאן. ${CHECK}`, tone: "warn", action: null },
  forbidden: { text: "דרושה הרשאת Operator כדי לראות את מצב הפעולה.", tone: "warn", action: null },
  disabled: { text: "ביצוע פעולות מהעוזר כבוי בהגדרות השרת, ולכן מצב הפעולה לא מתעדכן כאן.", tone: "warn", action: null },
  session: { text: "ההתחברות לאתר פגה. התחבר מחדש כדי לראות את מצב הפעולה.", tone: "warn", action: null },
  stopped: { text: "העדכון האוטומטי נעצר. לחץ \"בדוק מצב\" כדי לרענן.", tone: "warn", action: "check" },
};

// A notice about the poller itself (not about the action): {text, tone, alert, action: "retry"|"check"|null} | null.
export function pollNotice(state, now = Date.now()) {
  if (!state || state.stopReason === "final") return null;
  if (state.stopReason && STOP_NOTICES[state.stopReason]) return { ...STOP_NOTICES[state.stopReason], alert: false };
  if (state.failures > 0) {
    const long = Number.isFinite(state.offlineSince) && now - state.offlineSince >= OFFLINE_ALERT_MS;
    return long ? { text: OFFLINE_LONG, tone: "error", alert: true, action: "retry" } : { text: OFFLINE_SHORT, tone: "warn", alert: false, action: null };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The shared poller. One timer per executing proposal, shared by every view of it, alive while the assistant panel
// is closed (slower), stopped on a final status, on 401/403/404, after maxMs, or by stopAll() (sign-out).
//   watch(proposal, listener, {visible = true}) -> unwatch   listener(state) now and on every change
//   update(proposal) -> bool        feed a newer copy (e.g. the 202 answer of execute); older copies are ignored
//   refresh(id)                     poll now ("נסה עכשיו" / "בדוק מצב"); restarts a stopped, non-final poller
//   onAny(listener) -> off          every state change of every proposal (panel badge, actions map)
//   get(id) -> state | null         state = {id, proposal, polling, stopReason, failures, offlineSince, startedAt}
//   stopAll(reason = "stopped")     configure({fetchProposal})          reset() (tests)
// ---------------------------------------------------------------------------------------------------------------
export function createActionPoller(options = {}) {
  let fetchProposal = typeof options.fetchProposal === "function" ? options.fetchProposal : null;
  const setTimer = options.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer || (t => clearTimeout(t));
  const now = options.now || (() => Date.now());
  const maxMs = options.maxMs ?? POLL_MAX_MS;
  const maxEntries = options.maxEntries ?? 100;
  const entries = new Map();
  const anyListeners = new Set();

  const safeCall = (fn, value) => { try { fn(value); } catch (e) { setTimeout(() => { throw e; }, 0); } };

  function snapshot(e) {
    return { id: e.id, proposal: e.proposal, polling: e.timer !== null || e.inFlight, stopReason: e.stopReason,
      failures: e.failures, offlineSince: e.offlineSince, startedAt: e.startedAt };
  }

  function emit(e) {
    const s = snapshot(e);
    for (const l of [...e.listeners]) safeCall(l.fn, s);
    for (const fn of [...anyListeners]) safeCall(fn, s);
  }

  function ensure(id) {
    let e = entries.get(id);
    if (!e) {
      e = { id, proposal: null, listeners: new Set(), timer: null, inFlight: false, gen: 0, stopReason: null,
        failures: 0, offlineSince: null, startedAt: null };
      entries.set(id, e);
      prune(id);
    }
    return e;
  }

  // Forget the oldest idle entries beyond maxEntries (never `keep`, never one that is watched or polling).
  function prune(keep) {
    if (entries.size <= maxEntries) return;
    for (const [id, e] of entries) {
      if (entries.size <= maxEntries) break;
      if (id !== keep && !e.listeners.size && e.timer === null && !e.inFlight) entries.delete(id);
    }
  }

  function clear(e) {
    if (e.timer !== null) { clearTimer(e.timer); e.timer = null; }
  }

  const visible = e => [...e.listeners].some(l => l.visible);

  function schedule(e) {
    clear(e);
    if (e.inFlight || e.stopReason) return;
    const status = e.proposal?.status;
    if (status !== "executing") {
      if (isFinal(status)) e.stopReason = "final";
      e.startedAt = null;
      return;
    }
    if (e.startedAt === null) e.startedAt = now();
    const delay = nextPollDelay({ status, startedAt: e.startedAt, now: now(), failures: e.failures, visible: visible(e), maxMs });
    if (delay === null) { e.stopReason = "timeout"; return; }
    e.timer = setTimer(() => { e.timer = null; poll(e); }, delay);
  }

  async function poll(e) {
    if (!fetchProposal || e.inFlight || e.stopReason || entries.get(e.id) !== e) return;
    const gen = e.gen;
    e.inFlight = true;
    let fresh;
    let error = null;
    try { fresh = await fetchProposal(e.id); } catch (err) { error = err || new Error("poll failed"); }
    e.inFlight = false;
    if (gen !== e.gen || entries.get(e.id) !== e) return;   // stopped or forgotten while the request ran
    if (error) {
      const kind = classifyPollError(error);
      if (kind === "retry") {
        e.failures += 1;
        if (e.offlineSince === null) e.offlineSince = now();
      } else {
        e.stopReason = kind;
      }
    } else {
      e.failures = 0;
      e.offlineSince = null;
      if (acceptPolled(e.proposal, fresh) && !sameProposal(e.proposal, fresh)) e.proposal = fresh;
    }
    schedule(e);
    emit(e);
  }

  function update(proposal) {
    const id = proposalId(proposal);
    if (!id) return false;
    const e = ensure(id);
    if (!acceptUpdate(e.proposal, proposal)) return false;
    if (e.proposal && proposalSignature(e.proposal) === proposalSignature(proposal)) return false;
    e.proposal = proposal;   // acceptUpdate never lets a final status go back, so "final" stays final
    schedule(e);
    emit(e);
    return true;
  }

  function watch(proposal, fn, { visible: shown = true } = {}) {
    const id = proposalId(proposal);
    if (!id || typeof fn !== "function") return () => {};
    const e = ensure(id);
    const listener = { fn, visible: shown };
    e.listeners.add(listener);
    // Someone is looking again: a poller stopped for a non-final reason gets another chance.
    if (e.stopReason && e.stopReason !== "final") { e.stopReason = null; e.failures = 0; e.offlineSince = null; e.startedAt = null; }
    if (!update(proposal)) {   // update() already told every listener, this one included
      schedule(e);
      safeCall(fn, snapshot(e));
    }
    return () => {
      if (!e.listeners.delete(listener)) return;
      if (entries.get(id) === e && e.timer !== null) schedule(e);   // switch to the slower interval
      prune();
    };
  }

  function refresh(id) {
    const e = entries.get(String(id));
    if (!e || isFinal(e.proposal?.status) || e.inFlight) return;
    if (e.stopReason) { e.stopReason = null; e.startedAt = null; }
    if (e.proposal?.status !== "executing") return;
    clear(e);
    if (e.startedAt === null) e.startedAt = now();
    poll(e);
    emit(e);
  }

  function stopAll(reason = "stopped") {
    for (const e of entries.values()) {
      clear(e);
      e.gen += 1;
      e.inFlight = false;
      if (e.proposal?.status === "executing") { e.stopReason = reason; emit(e); }
    }
  }

  return {
    configure({ fetchProposal: f } = {}) { if (typeof f === "function") fetchProposal = f; },
    watch,
    update,
    refresh,
    stopAll,
    get(id) { const e = entries.get(String(id)); return e ? snapshot(e) : null; },
    onAny(fn) { if (typeof fn !== "function") return () => {}; anyListeners.add(fn); return () => anyListeners.delete(fn); },
    reset() { for (const e of entries.values()) { clear(e); e.gen += 1; } entries.clear(); anyListeners.clear(); },
  };
}

// The app-wide instance. ActionProgress.jsx configures its fetch function; AssistantPanel may subscribe with onAny.
export const actionPoller = createActionPoller();

// ---------------------------------------------------------------------------------------------------------------
// Recent actions list
// ---------------------------------------------------------------------------------------------------------------
export const HISTORY_LIMIT = 20;

// GET /proposals answers {items: [...]}; a bare list is accepted too. Newest first, unique ids, raw objects kept.
export function normalizeHistory(raw, limit = HISTORY_LIMIT) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : Array.isArray(raw?.proposals) ? raw.proposals : [];
  const seen = new Set();
  return list
    .filter(x => { const id = proposalId(x); if (!id || seen.has(id)) return false; seen.add(id); return true; })
    .map((x, i) => [x, i])
    .sort((a, b) => timeOf(b[0].created_at) - timeOf(a[0].created_at) || a[1] - b[1])
    .map(([x]) => x)
    .slice(0, limit);
}

// The newer of two copies of the same proposal (keeps `current` when `incoming` is older).
export function pickNewer(current, incoming) {
  return acceptUpdate(current, incoming) && !sameProposal(current, incoming) ? incoming : current || incoming;
}

// Fresh list items, each replaced by a newer copy the poller already holds (a list read before a poll answer).
export function mergeHistory(fresh, newerCopy = () => null) {
  return fresh.map(item => {
    const cached = newerCopy(proposalId(item));
    return cached && !acceptUpdate(cached, item) ? cached : item;
  });
}

// Display data for one row: {id, title, status, label, by, createdAt, running, progress: "1 מתוך 3 PDU" while it runs, "23 מתוך 24 שקעים" after}.
export function historyRow(p) {
  const status = proposalStatus(p), running = status === "executing", { done, total, unknown } = tally(p);
  const ended = total < 2 || (!done && unknown.n) ? "" : done === total ? outletsText(done) : `${done} מתוך ${total} שקעים`;
  return { id: proposalId(p), title: proposalTitle(p), status, label: statusLabel(status), by: str(obj(p)?.created_by) || "לא ידוע",
    createdAt: str(obj(p)?.created_at) || null, running, progress: running ? progressInfo(p).text : ended };
}

export const HISTORY_TEXT = { heading: "פעולות אחרונות", refresh: "רענון", empty: "עדיין לא בוצעו פעולות מהעוזר." };
