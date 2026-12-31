// SSH use (/api/ssh/use): who is connected to a server over SSH, what was left running on it, or that it is free. An option
// of the SSH settings, off until an Admin turns it on. The requests, the site's words for it, and what a page may say of one
// server: one that was not read is "not known", never free. Pure but for the requests, so node --test imports it.
import { serverKey, toMillis } from "./ssh.js";
import { span, stamp } from "../monitor/time.js";

// Requests under one address (also api/assignments.js): the answer, or an error with the server's own words.
export const requester = base => async (method, path, body) => {
  let res;
  try {
    res = await fetch(`${base}${path}`, { method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw Object.assign(new Error("Lab Manager did not answer. Check the connection and try again."), { network: true }); }
  const data = await res.json().catch(() => null);
  if (res.ok) return data;
  const detail = typeof data?.detail === "string" ? data.detail : Array.isArray(data?.detail) ? data.detail.map(e => e?.msg).filter(Boolean).join("; ") : "";
  throw Object.assign(new Error(detail || `The request failed (${res.status}).`), { status: res.status, ...(detail ? { detail } : {}) });
};
const req = requester("/api/ssh/use");

// The answers as the server sends them.
export const serverUseApi = {
  get: () => req("GET", ""),                                          // { enabled, interval_minutes, intervals, can_check, why_not, checking, checked_at, next_at, servers }
  set: settings => req("PUT", "", settings),                          // Admin: { enabled, interval_minutes }, either one -> the same answer
  checkAll: () => req("POST", "/check"),                              // Operator: { started }
  check: key => req("POST", `/${encodeURIComponent(key)}/check`),     // Operator: { server, again_at }, up to 25 s
  addresses: () => req("GET", "/addresses"),                          // Operator: { addresses }
  saveAddress: entry => req("PUT", "/addresses", entry),              // Operator: { address, name }, Admin also { address, counts } -> { address }
};

// ── the words ──
// word: tables and details; short: a tile of the map; filter: after a number ("3 in use"); order: the table's, free first.
export const STATES = {
  free: { word: "Free", short: "Free", filter: "free servers", order: 0 },
  idle: { word: "Idle session", short: "Idle", filter: "with an idle session", order: 1 },
  running: { word: "Running a job", short: "Job", filter: "running a job", order: 2 },
  in_use: { word: "In use", short: "In use", filter: "in use", order: 3 },
  unknown: { word: "Not known", short: "?", filter: "with no SSH reading", order: 4 },
};

// Why a server could not be read; each also stands alone as a sentence about it.
const REASONS = {
  waiting: "It was not checked yet",
  unreachable: "It did not answer",
  refused: "Its SSH port is closed",
  auth_failed: "It did not accept Lab Manager's sign-in",
  no_key: "Lab Manager has no SSH key to sign in with",
  host_key_changed: "Its host key changed",
  connect_timeout: "It did not answer in time",
  connection_failed: "The SSH connection failed",
  not_allowed: "SSH is not allowed for it",
  outside: "It is outside the lab networks",
  unresolved: "Its address could not be found",
  no_answer: "It signed in, but its answer could not be read",
  late: "It was not read lately",
  no_address: "Lab Manager has no address for it",
};
export const reasonText = reason => REASONS[reason] || "It could not be read";
// The part of the SSH settings where an Admin puts a reason right ("" is their list of servers); nothing there helps with the others.
export const PUT_RIGHT = { auth_failed: "keys", no_key: "keys", host_key_changed: "host-keys", outside: "networks", unresolved: "networks", no_address: "networks", not_allowed: "" };

// ── what a page shows of one server ──
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value)).trim();
const upperFirst = value => value.slice(0, 1).toUpperCase() + value.slice(1);

// use: the answer of get(). null while the option is off or nothing was read yet: then a page says nothing about it. Else
// the server's own entry under the key its requests take, with the words of its state, and people and jobs that are lists.
// A name with a space or a dot has another key there: the name in its entry finds it. A server without an entry is not
// checked, or (hasAddress) it is newer than this answer. why: this VM cannot check anything now.
// given: it was given to an engineer (api/assignments.js): with nobody connected it is not in use, but it is not free either.
export function useOf(use, name, hasAddress = false, given = false) {
  const own = use?.enabled === true && use.servers ? serverKey(name) : null;
  if (!own) return null;
  const key = Object.hasOwn(use.servers, own) ? own : Object.keys(use.servers).find(k => serverKey(use.servers[k]?.name) === own) || own;
  const entry = use.servers[key] || { state: "unknown", reason: hasAddress ? "waiting" : "no_address" };
  const state = Object.hasOwn(STATES, entry.state) ? entry.state : "unknown";
  return { ...entry, ...STATES[state], ...(given && state === "free" && { word: "Not in use", short: "", given: true }), key, state, why: use.can_check === false ? text(use.why_not).replace(/\.$/, "") : "", people: asArray(entry.people), jobs: asArray(entry.jobs), busiest: asArray(entry.busiest) };
}

// Two that have no name of their own, by their kind and by what the server calls them where it gives no kind.
const PLACES = { console: "somebody at its own console", vm: "the Lab Manager VM", "At its console": "somebody at its own console", "Lab Manager VM": "the Lab Manager VM" };
const placeOf = person => PLACES[person?.kind] || PLACES[text(person?.name)] || "";
const nameOf = person => placeOf(person) || text(person?.name);
// "Dana Levi", "Dana Levi and noam-vm", "Dana Levi and 2 more", "somebody", "2 people". people: one of them or a list. A
// Viewer is not told an address, so somebody without a name is only counted.
export function whoText(people, most = 2) {
  const all = [people].flat().filter(Boolean), names = [...new Set(all.map(nameOf).filter(Boolean))], unnamed = all.filter(p => !nameOf(p)).length;
  if (!names.length) return unnamed > 1 ? `${unnamed} people` : unnamed ? "somebody" : "";
  const shown = names.slice(0, names.length + unnamed > most ? Math.max(1, most - 1) : most), more = names.length + unnamed - shown.length;
  return more ? `${shown.join(", ")} and ${more} more` : shown.join(" and ");
}
const listText = names => whoText(names.filter(name => text(name)).map(name => ({ name })));

// "just now", "12 min ago", "3 h ago", "2 d ago"; "" when there is no time.
const ago = seconds => (seconds < 60 ? "just now" : `${span(seconds).split(" ").slice(0, 2).join(" ")} ago`);
export function agoText(value, now = Date.now()) {
  const ms = toMillis(value);
  return ms == null ? "" : ago(Math.max(0, (now - ms) / 1000));
}
// "since 08:44", "since 21 Dec 08:44"; "" when it is not known. options, here and below: { timeZone, now } (monitor/time.js).
export const sinceText = (value, options) => { const at = stamp(value, options); return at && `since ${at}`; };
// "at 08:44", "on 21 Dec at 08:44", "on 21 Dec 2025"; "" when it is not known.
export function atText(value, options) {
  const said = stamp(value, options), time = /\d\d:\d\d$/.exec(said)?.[0] || "", day = said.slice(0, said.length - time.length).trim();
  return [day && `on ${day}`, time && `at ${time}`].filter(Boolean).join(" ");
}

// ── the sentences ──
const joined = (parts, by = ", ") => parts.filter(Boolean).join(by);
// "In use over SSH since 08:44"; "…, seen since 08:44" where the server tells no time: a check saw it then for the first time.
function lasts(said, use, options) {
  const at = sinceText(use.since, options);
  return at ? `${said}${use.since_seen ? ", seen" : ""} ${at}` : said;
}
const whyText = use => use.why || reasonText(use.reason);
const inside = sentence => sentence.replace(/^(Its?|The|An)\b/, word => word.toLowerCase());      // "SSH …" and "Lab Manager …" stay
const oldest = jobs => jobs.reduce((first, job) => (toMillis(job.since) < toMillis(first) ? job.since : first), jobs[0].since);
const lastUsed = (use, options) => (use.last_used ? joined(["last used", text(use.last_used.by) && `by ${listText([use.last_used.by])}`, atText(use.last_used.at, options)], " ") : "");
// A server counts as busy from a twentieth of its cores on, so only the figure is told; a Viewer does not get it.
const busyText = use => (use.load == null ? "its processor is busy" : joined([`load ${use.load}${use.cores ? ` on ${use.cores} cores` : ""}`, use.busiest.length > 0 && `mostly ${listText(use.busiest)}`]));
// Who signed in on the server's own screen is there without SSH.
const bySsh = people => !people.length || people.some(p => placeOf(p) !== PLACES.console);

// All of it in one sentence, for a tooltip, an accessible name and a line of a list.
export function sentenceOf(use, options) {
  const { state, people, jobs } = use, who = whoText(people), ssh = bySsh(people);
  const runs = listText(people.flatMap(p => asArray(p.running))), from = listText(jobs.map(job => job.from)), idle = people.map(p => p.idle_minutes).filter(m => m != null);
  switch (state) {
    case "in_use": return joined([lasts(joined(["In use", ssh && "over SSH", who && `by ${who}`], " "), use, options), runs && `running ${runs}`]);
    case "running": return jobs.length ? joined([joined(["Running", listText(jobs.map(job => job.name)), sinceText(oldest(jobs), options)], " "), from && `left by ${from}`])
      : joined([lasts("Running a job", use, options), use.busy && busyText(use)], ": ");
    case "idle": return joined([joined(["Idle", ssh && "SSH", "session", who && `of ${who}`], " "), idle.length > 0 && `last active ${ago(Math.min(...idle) * 60)}`]);
    case "free": return `${use.given ? "No SSH session" : "Free"}, ${lastUsed(use, options) || "not seen in use yet"}`;
    default: return `SSH use not known: ${inside(whyText(use))}`;
  }
}
// What a check of one server came out with, from the answer as it is sent. again_at: it was not asked, because it refused
// or hung a moment ago. Then this is what it said at that time, and whoever has put it right since must not read "just now".
export function checkedText(answer, options) {
  const { server: entry, again_at } = answer || {}, again = toMillis(again_at);
  if (again != null) return `Tried ${atText(entry?.checked_at, options)}. It can be checked again from ${stamp(Math.ceil(again / 60000) * 60000, options)}.`;
  return `Checked just now: ${["free", "idle", "running", "in_use"].includes(entry?.state) ? STATES[entry.state].word.toLowerCase() : inside(reasonText(entry?.reason))}`;
}
// How all this is known, under a server's own facts (docs/ssh-terminal.md 8a; the Help page says more).
export const howKnown = minutes => `Lab Manager signs in to the server every ${minutes || "few"} minutes and asks which SSH sessions are open. It knows a person by the address (IP) of the computer or VM they come from.`;

// The same line by line, for a server's details (the band of the Lab page and the server's window):
//   { head, people, jobs, notes, read }   notes: whole sentences; read: when it was read, or tried
// people and jobs: { id, name, address, text, more, unnamed }   more: for a tooltip, or a line of its own where there is
// room; unnamed: the address, when nobody has given it a name yet
export function factsOf(use, options) {
  const { state, people, jobs, jobs_total: total = 0 } = use, ssh = bySsh(people), last = lastUsed(use, options), read = atText(use.checked_at, options);
  const head = joined({ in_use: ["In use", ssh && "over SSH"], running: ["Running a job"], idle: ["Idle", ssh && "SSH", "session"], free: [use.given ? "No SSH session" : "Free, no SSH session"], unknown: ["SSH use not known"] }[state], " ");
  return {
    head: ["free", "unknown"].includes(state) ? head : lasts(head, use, options), people: people.map((p, i) => personLine(p, i, options)), jobs: jobs.map((job, i) => jobLine(job, i, options)),
    notes: [state === "unknown" && whyText(use), total > 0 && !jobs.length && `${total} ${total === 1 ? "program was" : "programs were"} left running`,      // a Viewer is told how many, not which
      (use.busy || (state === "running" && !total)) && upperFirst(busyText(use)), ["free", "unknown"].includes(state) && upperFirst(last), state === "free" && !last && "Not seen in use yet"].filter(Boolean),
    read: read && `${state !== "unknown" ? "Read" : use.reason === "late" ? "Last read" : "Tried"} ${read}`,
  };
}
const ACTIVE = 5;                        // this many minutes without a key are not "now" any more
function personLine(p, i, options) {
  const own = text(p.name), address = text(p.address), host = text(p.host), idle = p.idle_minutes, runs = listText(asArray(p.running));
  const more = joined([sinceText(p.since, options) && `connected ${sinceText(p.since, options)}`, p.connections > 1 && `${p.connections} connections`, p.user && `as ${p.user}`]);
  return { id: `${p.kind}:${own || i}:${address}`, name: upperFirst(placeOf(p)) || own || "Somebody", address: address === own ? "" : address,
    text: joined([runs && `runs ${runs}`, idle >= ACTIVE ? `last active ${ago(idle * 60)}` : !runs && (idle != null ? "active now" : "connected")]),
    more: host && host !== own ? joined([host, more]) : upperFirst(more), unnamed: ["host", "address"].includes(p.kind) ? address : "" };
}
function jobLine(job, i, options) {
  const from = listText([job.from]), address = text(job.address);
  return { id: `job:${i}:${job.name}`, name: text(job.name), address: "", text: joined([job.count > 1 && `${job.count} of them`, joined(["left running", from && `by ${from}`, sinceText(job.since, options)], " ")]),
    more: upperFirst(joined([address && address !== from && `from ${address}`, job.user && `as ${job.user}`])), unnamed: "" };
}

// ── the table, its file and the search ──
// The word and who or what: "In use, Dana Levi", "Running a job, stress.sh".
export const cellOf = use => joined([use.word, use.state === "running" ? listText(use.jobs.length ? use.jobs.map(job => job.name) : use.busiest) : ["in_use", "idle"].includes(use.state) && whoText(use.people)]);
// Everybody it is used by, or who left what runs: "Dana Levi; noam-vm".
export const usedBy = use => [...new Set((use.state === "running" && use.jobs.length ? use.jobs.map(job => ({ name: job.from })) : use.people).map(nameOf).filter(Boolean))].join("; ");
// What a server is found by: who is connected or left something there, and what runs.
const personWords = p => [p.name, p.host, p.address, ...asArray(p.running)], jobWords = job => [job.name, job.from, job.address];
export const wordsOf = use => [...use.people.flatMap(personWords), ...use.jobs.flatMap(jobWords)].filter(Boolean);
// … and what a text found there. has(value): the text, or a word of it, is in it.
//   "Used by Dana Levi", "Used by Dana Levi (10.7.12.33)", "Dana Levi runs bringup.py", "Runs stress.sh, left by noam-vm"; "" for nothing
export function foundUse(use, has) {
  const p = use.people.find(person => personWords(person).some(has)), job = use.jobs.find(left => jobWords(left).some(has));
  const at = (who, of) => { const value = !has(who) && [of.address, of.host].find(v => v && has(v)); return value ? `${who} (${value})` : who; };
  if (p) { const who = nameOf(p), runs = asArray(p.running).find(has); return runs ? `${upperFirst(who)} runs ${runs}` : `${use.state === "idle" ? "Idle session of" : "Used by"} ${at(who, p)}`; }
  return job ? joined([`Runs ${text(job.name)}`, text(job.from) && `left by ${at(text(job.from), job)}`]) : "";
}
