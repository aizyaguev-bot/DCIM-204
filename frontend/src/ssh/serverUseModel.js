// "SSH use" of the SSH settings, its rules and words (pure: no React, no DOM, no network): how the last round went, which
// servers could not be read, and the addresses people connect from. What a state and a reason are called everywhere, and
// where a reason is put right: api/serverUse.js.
import { PUT_RIGHT, reasonText, STATES } from "../api/serverUse.js";
import { toMillis } from "../api/ssh.js";
import { fullStamp, stamp } from "../monitor/time.js";
import { byName, count, has } from "./settingsModel.js";

const text = value => (value == null ? "" : String(value)).trim();
// A name as the server keeps it: no spaces around it, one between two words.
export const tidy = value => text(value).replace(/\s+/g, " ");
export const MAX_NAME = 60;

export const ABOUT = [
  "While this is on, Lab Manager signs in to every server that SSH is allowed for, every few minutes, as the SSH terminal does, and reads who is connected and what was left running. The map and the table then show which servers are in use and which are free.",
  "It only reads there and changes nothing on a server. The server writes each check to its own log, like any sign-in. Once a day Lab Manager also reads from which PXE image each server was installed, its serial number and its network cards.",
];

// ── the option ──
const minutes = data => count(Number(data?.interval_minutes) || 0, "minute");
export const howSet = data => (data?.enabled ? `The check is on, every ${minutes(data)}.` : "The check is off.");
// Why this VM cannot check, as a sentence about the switch; "" when it can.
export const whyStopped = data => (!data || data.can_check ? "" : `${data.enabled ? "Nothing is checked now." : "It cannot be turned on now."} ${text(data.why_not) || "This VM cannot check."}`);
// What stands beside the part's name in the list of parts. A number is only said when somebody is known to be there.
export function railOf(data) {
  if (!data) return null;
  if (!data.enabled) return { n: "Off" };
  if (!data.can_check) return { n: "Stopped", tone: "error" };
  const n = Object.values(data.servers || {}).filter(s => s?.state === "in_use").length;
  return { n: n ? `${n} in use` : "On" };
}

// ── the last round ──
// A server without a reading is one of three things: it could not be read ("unknown", listed with its reason), its turn did
// not come yet, or the rounds stopped coming.
const kindOf = entry => (Object.hasOwn(STATES, entry?.state || "") && entry.state !== "unknown" ? entry.state : ["waiting", "late"].includes(entry?.reason) ? entry.reason : "unknown");
// The last word is the map's own filter for these servers (map/mapModel.js FILTERS); the others are listed on this page or
// have no list.
const TALLY = [["in_use", STATES.in_use.filter, "inuse"], ["running", STATES.running.filter, "job"], ["idle", STATES.idle.filter, "idle"], ["free", "free", "free"], ["unknown", "not known"], ["waiting", "not checked yet"], ["late", "not read lately"]];

// { checking, said, sofar, tally: [{ id, n, word, show }] }. sofar: how far a round that runs now has come, which also counts
// the servers whose turn did not come yet. Nobody in use and nothing free are said as 0 only when servers were read.
// show: the filter that shows them on the map, "" when there is nothing to show.
export function roundOf(data, { now, timeZone } = {}) {
  const servers = Object.values(data?.servers || {}), kinds = servers.map(kindOf), read = kinds.some(kind => !["unknown", "waiting", "late"].includes(kind));
  const at = value => stamp(value, { now, timeZone }), ended = toMillis(data?.checked_at), checking = !!data?.checking;
  const done = servers.filter(s => toMillis(s?.checked_at) != null && (ended == null || toMillis(s.checked_at) > ended)).length;
  const last = at(data?.checked_at), next = at(data?.next_at);
  return {
    checking,
    said: checking ? "Reading the servers now." : last ? `Last check ${last}${next && data.can_check ? `, the next one ${next}` : ""}.` : "No check has ended yet.",
    sofar: checking && servers.length ? `${done} of ${count(servers.length, "server")} read so far.` : "",
    tally: TALLY.map(([id, word, show]) => { const n = kinds.filter(kind => kind === id).length; return { id, word, n, show: (n && show) || "" }; }).filter(t => (t.n && !(checking && t.id === "waiting")) || (read && ["in_use", "free"].includes(t.id))),
  };
}

// ── the servers that could not be read ──
// What an Admin can put right in the settings comes first, what an Admin turned off on purpose last.
const ORDER = ["no_key", "auth_failed", "host_key_changed", "outside", "unresolved", "no_address", "no_answer", "connection_failed", "connect_timeout", "refused", "unreachable", "", "not_allowed"];
const rank = reason => ORDER.indexOf(ORDER.includes(reason) ? reason : "");
// part: null when there is nowhere to go.
export function unreadRows(data, { now, timeZone } = {}) {
  return Object.entries(data?.servers || {}).filter(([, s]) => kindOf(s) === "unknown")
    .map(([key, s]) => ({ key, name: text(s?.name) || key, reason: text(s?.reason), why: reasonText(s?.reason), part: PUT_RIGHT[s?.reason] ?? null, since: stamp(s?.since, { now, timeZone }), full: fullStamp(s?.since, { timeZone }) }))
    .sort((a, b) => rank(a.reason) - rank(b.reason) || byName(a.name, b.name));
}
export const filterUnread = (rows, q) => (text(q) ? rows.filter(r => has(q, r.name, r.why)) : rows);
export const changedKeys = data => Object.entries(data?.servers || {}).filter(([, s]) => s?.reason === "host_key_changed").map(([key]) => key);
// These are not tried again before an hour is over (the last two once a command hangs, or it has failed for ten minutes), so
// that a wrong key never locks the VM out of a server and nothing piles up on a sick one: backend server_use.py save().
export const triedLater = rows => rows.some(r => ["auth_failed", "host_key_changed", "no_answer", "connection_failed"].includes(r.reason));
export const TRIED_LATER = "A server that refused the sign-in, whose host key changed, on which a command hangs, or whose connection has failed for ten minutes is tried again an hour later. “Check all now” tries it earlier, but not within two and a half minutes of the last try.";

// ── the addresses people connect from ──
// The names of the servers by key: the addresses tell only the keys, and a name with a space has one that says nothing.
export const serverNames = data => new Map(Object.entries(data?.servers || {}).map(([key, s]) => [key, text(s?.name) || key]));
// The VM's own address carries no mark: whoever came through this site's terminal, or from the VM itself, came from there.
export function vmAddress(data) {
  for (const server of Object.values(data?.servers || {})) for (const p of server?.people || []) if (["vm", "site"].includes(p?.kind) && p.address) return p.address;
  return "";
}

// The connected ones first, by address, so that a row stays where it is when it gets a name; then by when they were seen
// last. on: the option; while it is off nobody is known to be connected.
export function addressRows(addresses, { names = new Map(), vm = "", on = true, now, timeZone } = {}) {
  return (addresses || []).filter(a => a?.address).map(a => {
    const name = text(a.name), host = text(a.host), isVm = !!vm && a.address === vm;
    return {
      address: a.address, host, name, suggested: name || isVm ? "" : text(a.suggested), counts: a.counts !== false, vm: isVm, at: toMillis(a.last_seen) || 0,
      servers: on ? (a.servers || []).map(key => ({ key, name: names.get(key) || key })).sort((x, y) => byName(x.name, y.name)) : [],
      seen: stamp(a.last_seen, { now, timeZone }), full: fullStamp(a.last_seen, { timeZone }),
    };
  }).sort((a, b) => Number(!a.servers.length) - Number(!b.servers.length) || (a.servers.length ? 0 : b.at - a.at) || byName(a.address, b.address));
}
export const nameless = row => !row.name && !row.vm;
// "Dana Levi, 10.7.12.33": which row a control belongs to, for somebody who hears it alone.
export const whose = row => [row.name || (row.vm ? "the Lab Manager VM" : ""), row.address].filter(Boolean).join(", ");
export const filterAddresses = (rows, q) => (text(q) ? rows.filter(r => has(q, r.name, r.suggested, r.address, r.host, ...r.servers.map(s => s.name), r.vm && "lab manager vm", !r.counts && "tool")) : rows);
// While a name is being typed its row and the order of the others stay, whatever arrives meanwhile. before: the rows as they
// were shown; found: the ones the filter leaves now; typing: the addresses whose name is a field.
export function heldRows(before, found, all, typing) {
  if (!typing.length) return found;
  const now = new Map(all.map(r => [r.address, r])), left = new Set(found.map(r => r.address));
  const kept = (before.length ? before : all).filter(r => left.has(r.address) || typing.includes(r.address)).map(r => now.get(r.address) || r), there = new Set(kept.map(r => r.address));
  return [...kept, ...found.filter(r => !there.has(r.address))];
}
// The names to choose from: who the site saw at this address, then the engineers.
export function offeredNames(engineers, suggested = "") {
  const active = (engineers || []).filter(p => p?.active !== false).map(p => text(p?.name)).filter(Boolean).sort(byName);
  return [...new Set([text(suggested), ...active].filter(Boolean))];
}

export const namedText = (address, name) => (name ? `${address} is ${name} now.` : `${address} has no name now.`);
export const countedText = (row, counts) => (counts ? `Connections from ${row.name || row.address} count as use now.` : `Connections from ${row.name || row.address} do not count as use now.`);
