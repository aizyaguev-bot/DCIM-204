// The Ping monitor's list: one row per server, what is wrong first. Pure (no React, no DOM), so node --test imports it.
//
// A server of the lab keeps the status the Lab page gives it (map/mapModel.js serverStatus), so two pages never tell
// two stories; what needs a look follows monitorAttention.js. Nothing here guesses: a time that is not known is "".
import { hasWords, searchWords, serverStatus, shortKvm, wattsText } from "../map/mapModel.js";
import { rackLabel } from "../components/racks/floors.js";
import { consoleShort, placeText } from "../map/tableModel.js";
import { attentionReasons, matchesMonitorFilter } from "../monitorAttention.js";
import { toMs } from "../server/serverHistory.js";
import { span, stamp } from "./time.js";

const asArray = value => (Array.isArray(value) ? value : []);
const natural = (a, b) => String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "base" });
const count = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export const bare = text => String(text || "").replace(/[.\s]+$/, "");      // a message without its full stop, to go into a sentence

// ── rows ──
// The first word a person needs, then the rest: no reply, cannot be checked, another problem, fine, not checked.
function rankOf(status, problem) {
  if (status.key === "down") return 0;
  if (["error", "stale", "noaddr"].includes(status.key)) return 1;
  if (problem) return 2;
  return { up: 3, pending: 4, off: 5, paused: 6 }[status.key] ?? 7;
}

// targets: GET /api/monitoring targets without the removed and placeholder ones; map: buildMap(); incidents: GET
// /api/monitoring/incidents. -> [{ id, key, name, target, server, status, reasons, problem, tone, place, owner, since, incidents }]
//   id      the monitor's id, or "server:<key>" for a server that has no monitor
//   since   { at, word }: when the state began, as far as the record tells ("since", "last answered", "never answered")
export function monitorRows({ targets = [], map = null, incidents = [] } = {}) {
  const byTarget = new Map();
  for (const incident of asArray(incidents)) {
    if (!byTarget.has(incident.target_id)) byTarget.set(incident.target_id, []);
    byTarget.get(incident.target_id).push(incident);
  }
  const rows = [], seen = new Set();
  for (const target of asArray(targets)) {
    const key = target.server_key || null, server = (key && map?.byKey?.get(key)) || null;
    if (key) seen.add(key);
    const own = server?.monitor?.id === target.id;
    const status = own ? server.status : serverStatus({ power: null, monitor: target });
    const given = target.name_synced === false;           // a display name of its own: also what its alerts say
    rows.push(row({ id: String(target.id), key, name: server?.name && own && !given ? server.name : target.name || target.host || "Unnamed", target, server, status, list: byTarget.get(target.id) || [] }));
  }
  for (const server of map?.servers || []) {
    if (seen.has(server.key) || server.monitor) continue;
    rows.push(row({ id: `server:${server.key}`, key: server.key, name: server.name, target: null, server, status: server.status, list: [] }));
  }
  return rows.sort(byNeed);
}
const byNeed = (a, b) => a.rank - b.rank || natural(a.name, b.name);

function row({ id, key, name, target, server, status, list }) {
  const reasons = attentionReasons(target), problem = reasons.length > 0;
  const incidents = [...list].sort((a, b) => (toMs(b.first_failed_at) || 0) - (toMs(a.first_failed_at) || 0));
  return {
    id, key, name, target, server, status, reasons, problem, incidents, rank: rankOf(status, problem),
    tone: status.tone === "bad" ? "bad" : status.tone === "warn" || problem ? "warn" : null,
    rack: server?.rack || target?.rack || "", floor: server?.floor || null, owner: server?.owner || "",
    host: target?.host || "", since: sinceOf(target, status, incidents),
  };
}

// When the present state began: the open incident of a server that does not answer; the end of the last incident of
// one that does. Without an incident, only the last answer is known.
export function sinceOf(target, status, incidents = []) {
  if (!target) return null;
  const last = incidents[0] || null, answered = toMs(target.last_up_at);
  if (status.key === "up") return last?.ended_at && last.end_reason === "recovered" ? { at: toMs(last.ended_at), word: "since" } : null;
  if (["paused", "noaddr", "pending"].includes(status.key)) return answered ? { at: answered, word: "last answered" } : null;
  if (last && !last.ended_at) return { at: toMs(last.first_failed_at), word: "since" };
  return answered ? { at: answered, word: "last answered" } : { at: null, word: "never answered" };
}

// ── the cells of a row ──
export const rttText = ms => (typeof ms === "number" && Number.isFinite(ms) ? `${ms < 1 ? ms.toFixed(1) : Math.round(ms)} ms` : "");

// "No reply" + " since 21 Dec 08:12"; "Up" + ", an outlet is off". tip: every reason and the exact time.
export function pingText(row, { timeZone, now = Date.now() } = {}) {
  const { status, since, target } = row, at = stamp(since?.at, { timeZone, now });
  const linked = [...asArray(target?.pdu).filter(l => l.status === "off").slice(0, 1).map(() => "an outlet is off"), ...asArray(target?.kvm).filter(l => l.status === "empty").slice(0, 1).map(() => "its console port has no target")];
  let rest = "";
  if (status.key === "up") rest = row.problem && linked.length ? `, ${linked.join(", ")}` : at ? ` since ${at}` : "";
  else if (status.key === "down") rest = at ? ` since ${at}` : ", never answered";
  else if (status.key === "off" && since?.word === "since") rest = ` since ${at}`;
  else if (status.key === "stale" && target?.last_result === "down") rest = ", was no reply";
  const lived = !since ? "" : since.at == null ? "It never answered at this address" : since.word === "last answered" ? `Last answered ${at}` : status.key === "up" ? `Answers again since ${at}` : `First failed check ${at}`;
  const checked = target?.checked_at ? [`Checked ${stamp(target.checked_at, { timeZone, now })}`, rttText(target.rtt_ms) && `answered in ${rttText(target.rtt_ms)}`].filter(Boolean).join(", ") : "";
  return { word: status.word, rest, tip: [...(row.reasons.length ? row.reasons : [status.detail]), lived, checked].filter(Boolean).join("\n") };
}

export function checkedText(row, { timeZone, now = Date.now() } = {}) {
  if (!row.target) return { time: "", rtt: "" };
  return { time: stamp(row.target.checked_at, { timeZone, now }), rtt: rttText(row.target.rtt_ms) };
}

// What a PDU outlet or a KVM port said at the last check, in a word. tone: bad and warn are for something to look at; a
// KVM that lists the port without a live state is no fault.
const PDU_WORDS = { on: ["On", "ok"], off: ["Off", "warn"], cycling: ["Cycling", "warn"], unknown: ["No reading", null] };
const KVM_WORDS = { active: ["Active", "ok"], idle: ["Idle", "ok"], configured: ["Set up, no live state", null], empty: ["No target", "warn"], unknown: ["No live state", null] };
const LINK_WORDS = { error: ["Could not be read", "bad"], stale: ["Check overdue", "warn"], pending: ["Not checked yet", null], disabled: ["Disabled", null] };
export function linkState(kind, status) {
  const words = kind === "pdu" ? PDU_WORDS : KVM_WORDS, [word, tone] = words[status] || LINK_WORDS[status] || words.unknown;
  return { word, tone };
}
export const linkName = (kind, link) => `${link.device_name || link.device_id} ${kind === "pdu" ? "outlet" : "port"} ${link.port}`;
// The tooltip of a cell: every outlet or port with its explanation and the time of its device's check.
export function linkTip(links, kind, { timeZone, now = Date.now() } = {}) {
  if (!asArray(links).length) return kind === "pdu" ? "No PDU outlet carries its name" : "No KVM port carries its name";
  return links.map(link => { const at = stamp(link.checked_at, { timeZone, now }); return [`${linkName(kind, link)}: ${linkState(kind, link.status).word}.`, link.detail, at && `Checked ${at}.`].filter(Boolean).join(" "); }).join("\n");
}

// short: for the table's narrow column. A server with two feeds can have one of them off: "1 of 2 off".
export function powerCell(row, time) {
  const links = asArray(row.target?.pdu), power = row.server?.power, some = power?.off > 0, off = some || links.some(l => l.status === "off") || power?.state === "off";
  const text = power ? wattsText(row.server) : links.length ? linkState("pdu", links[0].status).word : row.target ? "No outlet" : "";
  return { text, short: some ? `${power.off} of ${asArray(row.server.feeds).length} off` : text, tone: off ? "warn" : /^\d/.test(text) || text === "On" ? null : "dim", tip: row.target ? linkTip(links, "pdu", time) : "" };
}
export function consoleCell(row, time) {
  const links = asArray(row.target?.kvm), port = row.server?.ports?.[0] || null, empty = links.some(l => l.status === "empty");
  const text = port ? consoleShort(row.server) : links.length ? `${shortKvm(links[0].device_name)} port ${links[0].port}` : "";
  return { text: text || "No port", short: port ? `Port ${port.n}` : "", tone: empty ? "warn" : text ? null : "dim", port, inUse: !!port?.inUse, empty, tip: row.target ? linkTip(links, "kvm", time) : "" };
}
// A monitor added by hand has a server without a place: then the rack that was typed for it.
export const placeCell = row => (row.server && placeText(row.server)) || rackLabel(row.target?.rack) || "";

// ── filters ──
// main: always shown, small: on a phone too; the others are in the More menu. attention, device and unlinked are
// monitorAttention.js's rules.
export const MONITOR_FILTERS = [
  { key: "all", word: n => (n === 1 ? "server" : "servers"), main: true, small: true, test: () => true },
  { key: "attention", word: n => (n === 1 ? "needs a look" : "need a look"), label: "Need a look", tone: "warn", mark: "error", main: true, small: true, test: r => r.problem },
  { key: "down", word: () => "no reply", label: "No reply", tone: "bad", mark: "down", main: true, small: true, test: r => r.status.key === "down" },
  { key: "up", word: () => "up", label: "Up", mark: "up", main: true, test: r => r.status.key === "up" },
  { key: "paused", word: () => "paused or not monitored", label: "Paused or not monitored", mark: "none", main: true, test: r => !r.target || r.status.key === "paused" },
  { key: "error", word: () => "check failed", label: "Check failed or overdue", test: r => ["error", "stale"].includes(r.status.key) },
  { key: "noaddr", word: () => "no address", label: "No address", test: r => r.status.key === "noaddr" },
  { key: "off", word: () => "off", label: "Off", test: r => r.status.key === "off" },
  { key: "device", word: () => "on a PDU or KVM that could not be read", label: "On a PDU or KVM that could not be read", test: r => !!r.target && matchesMonitorFilter(r.target, "device") },
  { key: "unlinked", word: () => "without a PDU or KVM link", label: "No PDU or KVM link", test: r => !!r.target && matchesMonitorFilter(r.target, "unlinked") },
];
export const monitorFilter = key => MONITOR_FILTERS.find(f => f.key === key) || MONITOR_FILTERS[0];

const rowText = r => [r.name, r.server?.name, r.key, r.host, r.rack, r.floor && `floor ${r.floor}`, r.owner, r.status.word, ...asArray(r.server?.ports).flatMap(p => [p.kvmName, `port ${p.n}`]),
  ...asArray(r.server?.feeds).flatMap(f => [f.pduName, `outlet ${f.n}`])].filter(Boolean).join(" ").toLowerCase();
export function findRows(rows, { show = "all", q = "" } = {}) {
  const words = searchWords(q), { test } = monitorFilter(show);
  return rows.filter(r => test(r) && (!words.length || hasWords(rowText(r), words)));
}

// ── columns ──
// sort: the value a column is ordered by ("" and null go last in both directions). wide: only on a wide screen.
export const MONITOR_COLUMNS = [
  { key: "name", label: "Server", sort: r => r.name },
  { key: "ping", label: "Ping", sort: r => r.rank },
  { key: "checked", label: "Last check", sort: r => toMs(r.target?.checked_at) },
  { key: "address", label: "Address", sort: r => r.host },
  { key: "place", label: "Place", sort: placeCell },
  { key: "owner", label: "Owner", wide: true, sort: r => r.owner },
  { key: "power", label: "Power", num: true, sort: r => r.server?.power?.watts ?? null },
  { key: "console", label: "Console", sort: r => (consoleCell(r).tone === "dim" ? "" : consoleCell(r).text) },
  { key: "strip", label: "Last 24 hours", strip: true, sort: r => failureStrip(r.incidents).reduce((sum, p) => sum + p.to - p.from, 0) || null },
];
// sort { key, dir: 1 | -1 }; without a key the page's own order stays: what needs a look first.
export function sortMonitorRows(rows, sort) {
  const column = MONITOR_COLUMNS.find(c => c.key === sort?.key);
  if (!column) return rows;
  const dir = sort.dir === -1 ? -1 : 1, none = v => v == null || v === "";
  return rows.map(r => ({ r, v: column.sort(r) })).sort((a, b) => {
    if (none(a.v) || none(b.v)) return none(a.v) - none(b.v) || byNeed(a.r, b.r);
    return dir * (typeof a.v === "number" ? a.v - b.v : natural(a.v, b.v)) || byNeed(a.r, b.r);
  }).map(x => x.r);
}

// ── the address: ?tab=monitoring[&view=failures][&show=<filter>][&focus=<server key or monitor id>][&q=<text>] ──
export function monitorState(search) {
  const params = new URLSearchParams(search), show = params.get("show") || "all";
  return { view: params.get("view") === "failures" ? "failures" : "servers", show: monitorFilter(show).key, focus: (params.get("focus") || "").slice(0, 200) };
}
export function monitorSearch(search, { view, show, focus, q = "" }) {
  const params = new URLSearchParams(search), set = (key, value) => { if (value) params.set(key, value); else params.delete(key); };
  set("view", view === "failures" ? view : ""); set("show", show === "all" ? "" : show); set("focus", focus); set("q", q.trim());
  return `?${params}`;
}
export const focusOf = row => row.key || row.id;
// The row the address names. last: { focus, id } of the row that was open under this address. The monitor of a server that
// is renamed keeps its id, so the open server is found again under its new name.
export const rowAt = (rows, focus, last = null) => (!focus ? null : rows.find(r => r.key === focus) || rows.find(r => r.id === focus)
  || (last?.focus === focus && rows.find(r => r.target && r.id === last.id)) || null);

// ── words ──
// "23 of 31 servers answer": of the ones that are checked.
export function answering(rows) {
  const checked = rows.filter(r => r.target && r.status.key !== "paused");
  return { up: checked.filter(r => r.status.key === "up").length, checked: checked.length, all: rows.length };
}
// { answer: "23 of 31 servers answer.", rounds: "Last round 08:48, next 08:53." }
export function headline(rows, overview, { now = Date.now() } = {}) {
  if (!overview) return { answer: "", rounds: "" };
  const { up, checked, all } = answering(rows), time = { timeZone: overview.timezone, now };
  const answer = !all ? "No server is monitored yet." : checked === all ? `${up} of ${count(all, "server")} ${up === 1 ? "answers" : "answer"}.` : `${up} of ${count(checked, "monitored server")} ${up === 1 ? "answers" : "answer"}.`;
  if (overview.service === "running") return { answer, rounds: "A round is running now." };
  const last = stamp(overview.last_completed_at, time), next = overview.service === "disabled" ? "" : stamp(overview.next_run_at, time);
  return { answer, rounds: `${last ? `Last round ${last}` : "No round finished yet"}${next ? `, next ${next}` : ""}.` };
}

// What stops the checks, in words, or null. (disabled | not_started | overdue | error; the server's own reason wins.)
export function serviceProblem(overview) {
  if (!overview) return null;
  if (overview.service === "disabled") return "Monitoring is switched off in the server configuration, so no checks run. Ask a lab administrator to switch it on.";
  const word = { not_started: "The monitor has not started.", overdue: "The monitor is overdue.", error: "The monitor stopped with an error." }[overview.service];
  return word ? `${word} ${overview.error || "Check that the Lab Manager backend is running and that monitoring is switched on."}` : null;
}

// ── failures ──
export const FAILURES_READ = 200;                       // GET /api/monitoring/incidents answers with the latest 200
const endWords = { recovered: "reply received", paused: "monitoring paused", address_changed: "address changed", removed: "server removed" };
export const endText = incident => (!incident?.ended_at ? "no reply yet" : endWords[incident.end_reason || "recovered"] || String(incident.end_reason).replaceAll("_", " "));

// One failure in the words of the list: { title, when, checks, length, open }.
export function failureText(incident, { timeZone, now = Date.now() } = {}) {
  const time = { timeZone, now }, first = stamp(incident.first_failed_at, time), last = stamp(incident.last_failed_at, time), ended = stamp(incident.ended_at, time);
  const n = Number(incident.failed_checks) || 0, open = !incident.ended_at;
  return {
    open, length: span(incident.observed_seconds), first, last, ended, end: endText(incident), n,
    when: open ? `Since ${first}, ${endText(incident)}` : `${first} to ${ended}, ${endText(incident)}`,
    checks: `${count(n, "failed check")}${last && last !== first ? `, the last at ${last}` : ""}`,
  };
}

// The failures that a text and "not over yet" leave, newest first.
export function findFailures(incidents, { q = "", open = false } = {}) {
  const words = searchWords(q);
  return asArray(incidents).filter(i => (!open || !i.ended_at) && (!words.length || hasWords([i.name, i.host, i.rack, endText(i)].filter(Boolean).join(" ").toLowerCase(), words)));
}
// Who fails most often in the list: [{ target_id, name, n, seconds, open }].
export function failsMost(incidents, most = 8) {
  const by = new Map();
  for (const i of asArray(incidents)) {
    const e = by.get(i.target_id) || { target_id: i.target_id, name: i.name, n: 0, seconds: 0, open: false };
    e.n += 1; e.seconds += Math.max(0, Number(i.observed_seconds) || 0); e.open ||= !i.ended_at;
    by.set(i.target_id, e);
  }
  return [...by.values()].sort((a, b) => b.n - a.n || b.seconds - a.seconds || natural(a.name, b.name)).slice(0, most);
}

// The last hours as parts of a line, for a small strip: [{ from, to, open }] with 0..1 positions, oldest first.
export function failureStrip(incidents, { now = Date.now(), hours = 24 } = {}) {
  const start = now - hours * 3600000, at = ms => Math.max(0, Math.min(1, (ms - start) / (now - start)));
  return asArray(incidents).map(i => {
    const first = toMs(i.first_failed_at), end = toMs(i.ended_at) ?? now;
    return first == null || end < start || first > now ? null : { from: at(first), to: at(end), open: !i.ended_at, id: i.id };
  }).filter(Boolean).sort((a, b) => a.from - b.from);
}
export const stripText = parts => (parts.length ? `${count(parts.length, "failure")} in the last 24 hours` : "No failure recorded in the last 24 hours");
// The strips are drawn only when they can say something true: a failure in that time, and a list that reaches back 24
// hours (the server sends the latest 200 failures, so a bad day may not fit).
export function stripsShown(incidents, { now = Date.now(), hours = 24 } = {}) {
  const list = asArray(incidents), start = now - hours * 3600000;
  const whole = list.length < FAILURES_READ || list.some(i => (toMs(i.first_failed_at) ?? now) <= start);
  return whole && failureStrip(list, { now, hours }).length > 0;
}

// ── email alerts ──
// { broken, word, why: [text] }: broken only when alerts are switched on and do not go out.
export function emailState(alerts) {
  if (!alerts) return null;
  const problems = asArray(alerts.problems).map(bare), failed = asArray(alerts.recent).filter(m => m.error && !m.sent_at);
  if (!alerts.enabled) return { broken: false, word: "Off", why: problems };
  if (!alerts.ready) return { broken: true, word: "Not working", why: problems.length ? problems : ["Setup is not finished"] };
  if (["error", "not_running"].includes(alerts.worker)) return { broken: true, word: "Not working", why: [alerts.worker === "error" ? "The mail worker stopped with an error" : "The mail worker is not running"] };
  if (failed.length) return { broken: true, word: "Not delivered", why: [`${failed.length === 1 ? "An email waits" : `${failed.length} emails wait`} for another try: ${bare(failed[0].error)}`] };
  return { broken: false, word: "On", why: [] };
}
export const deliveryText = mail => (mail.sent_at ? "Accepted by the mail relay" : mail.error ? `Waits for another try: ${mail.error}` : "Queued");
export const powerRulesText = rules => asArray(rules).map(r => `${r.metric} ${r.side} ${r.value} ${r.unit}`).join(", ");
