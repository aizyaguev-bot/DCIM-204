// SSH use (/api/ssh/use): who is connected to a server over SSH, what was left running on it, or that it is free. An option
// of the SSH settings, off until an Admin turns it on. The requests, the site's words for it, and what a page may say of one
// server: one that was not read is "not known", never free. Pure but for the requests, so node --test imports it.
import { serverKey, toMillis } from "./ssh.js";
import { span, stamp } from "../monitor/time.js";

async function req(method, path, body) {
  let res;
  try {
    res = await fetch(`/api/ssh/use${path}`, { method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw Object.assign(new Error("Lab Manager did not answer. Check the connection and try again."), { network: true }); }
  const data = await res.json().catch(() => null);
  if (res.ok) return data;
  const detail = typeof data?.detail === "string" ? data.detail : Array.isArray(data?.detail) ? data.detail.map(e => e?.msg).filter(Boolean).join("; ") : "";
  throw Object.assign(new Error(detail || `The request failed (${res.status}).`), { status: res.status, ...(detail ? { detail } : {}) });
}

// The answers as the server sends them.
export const serverUseApi = {
  get: () => req("GET", ""),                                          // { enabled, interval_minutes, intervals, can_check, why_not, checking, checked_at, next_at, servers }
  set: settings => req("PUT", "", settings),                          // Admin: { enabled, interval_minutes }, either one -> the same answer
  checkAll: () => req("POST", "/check"),                              // Operator: { started }
  check: key => req("POST", `/${encodeURIComponent(key)}/check`),     // Operator: { server }, up to 25 s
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
  host_key_changed: "Its host key changed",
  connect_timeout: "It did not answer in time",
  connection_failed: "The SSH connection failed",
  not_allowed: "An Admin turned SSH off for it",
  outside: "It is outside the lab networks",
  unresolved: "Its address could not be found",
  no_answer: "It signed in, but its answer could not be read",
  no_address: "Lab Manager has no address for it",
};
export const reasonText = reason => REASONS[reason] || "It could not be read";

// ── what a page shows of one server ──
const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value)).trim();

// use: the answer of get(). null while the option is off or nothing was read yet: then a page says nothing about it. Else
// the server's own entry, with the words of its state and people and jobs that are lists.
export function useOf(use, name) {
  const key = use?.enabled === true && use.servers ? serverKey(name) : null;
  if (!key) return null;
  const entry = use.servers[key] || { state: "unknown", reason: "no_address" };
  const state = Object.hasOwn(STATES, entry.state) ? entry.state : "unknown";
  return { ...entry, state, ...STATES[state], people: asArray(entry.people), jobs: asArray(entry.jobs), busiest: asArray(entry.busiest) };
}

// People without a name: a Viewer is not told an address, so they are only counted.
const NAMELESS = { console: "somebody at its own console", vm: "the Lab Manager VM" };
const nameOf = person => text(person?.name) || NAMELESS[person?.kind] || "";
// "Dana Levi", "Dana Levi and noam-vm", "Dana Levi and 2 more", "somebody", "2 people". people: one of them or a list.
export function whoText(people, most = 2) {
  const all = [people].flat().filter(Boolean), names = [...new Set(all.map(nameOf).filter(Boolean))], unnamed = all.filter(p => !nameOf(p)).length;
  if (!names.length) return unnamed > 1 ? `${unnamed} people` : unnamed ? "somebody" : "";
  const shown = names.slice(0, names.length + unnamed > most ? Math.max(1, most - 1) : most), more = names.length + unnamed - shown.length;
  return more ? `${shown.join(", ")} and ${more} more` : shown.join(" and ");
}

// "just now", "12 min ago", "3 h ago", "2 d ago"; "" when there is no time.
export function agoText(value, now = Date.now()) {
  const ms = toMillis(value), seconds = ms == null ? 0 : Math.max(0, (now - ms) / 1000);
  return ms == null ? "" : seconds < 60 ? "just now" : `${span(seconds).split(" ").slice(0, 2).join(" ")} ago`;
}
// "since 08:44", "since 21 Dec 08:44"; "" when it is not known.
export const sinceText = (value, options) => { const at = stamp(value, options); return at && `since ${at}`; };
