// What the windows of a PDU, a KVM and a rack say (devices/*): the state in words, the figures, one row per outlet or
// port, and why something cannot be done now. Pure (no React, no DOM) and on top of the one model of the lab
// (map/mapModel.js), so a window, the map and the Power page never tell two numbers.
import { deviceState } from "../api/client.js";
import { isSpareLabel } from "../components/racks/serverMove.js";
import { buildMap, kw, many } from "../map/mapModel.js";
import { maintenanceWhy as maintenanceRule, NEEDS_OPERATOR, outletsToTurnOn, outletWhy as outletRule, turnOnAllWhy as turnOnAllRule } from "../outletRules.js";
import { ranges } from "./rackModel.js";

const list = value => (Array.isArray(value) ? value : []);
const finite = value => typeof value === "number" && Number.isFinite(value);
const text = value => (value == null ? "" : String(value).trim());

export { NEEDS_OPERATOR, outletsToTurnOn };
export const NEEDS_ADMIN = "Needs the Admin role";

// The lab's model for a PDU's or KVM's window, and for Power and Consoles. They also work when the list of servers could
// not be read: the outlets and ports then have their names, and map.known.servers is false.
export function deviceMap(data, can) {
  const operate = !!can?.operate;
  if (data?.locations) return buildMap(data, { operate });
  const map = buildMap({ ...data, locations: { servers: [], racks: [] } }, { operate });
  return { ...map, known: { ...map.known, servers: false } };
}

// ── the state, in words ──
// word and tone: the window's head (window/WindowShell.jsx). say: the sentence under it, only when something is wrong.
// A request of Lab Manager itself that failed is never told as a device that is offline. alarm: what a PDU that answers
// reports as wrong (mapModel.js pduAlarm): water, heat, a load near its limit.
export function deviceWords({ kind, name, status, maintenance = null, enabled = true, alarm = null }) {
  const state = deviceState(status), why = text(status?.error), noun = kind === "kvm" ? "ports" : "outlets";
  const because = why ? `: ${why.replace(/[.\s]+$/, "")}.` : ".";
  const saved = `The names below are the saved ones${kind === "pdu" ? "; its outlets cannot be switched now" : ""}.`;
  const found = {
    online: alarm ? { word: alarm.word, tone: "bad", say: `${name} reports ${alarm.word === "Water leak" ? "a water leak" : alarm.word}.` } : { word: "Online", tone: "ok", say: "" },
    offline: { word: "Offline", tone: "bad", say: `${name} does not answer${because} ${saved}` },
    error: { word: kind === "kvm" ? "Sign-in failed" : "Reports an error", tone: "bad", say: `${name} answers with an error${because}` },
    unavailable: { word: "No reading", tone: "unknown", say: `Lab Manager could not read ${name}${because} This says nothing about the ${kind === "kvm" ? "KVM" : "PDU"} itself.` },
    unknown: { word: "No reading yet", tone: "unknown", say: enabled ? `Reading the ${noun} of ${name}.` : "" },
  }[state];
  return { state, ...found, ...(maintenance ? { word: "In maintenance", tone: "warn" } : !enabled ? { word: "Disabled", tone: "off" } : {}) };
}

// The part of a device's notes that a person wrote ("shared:Rack-07" is how the lab says that a PDU feeds a second rack).
export const plainNotes = notes => text(notes).split(",").map(part => part.trim()).filter(part => part && !/^shared:/i.test(part)).join(", ");

// The name in a row. The map reads "Spare" or "Free" as no name at all; where names are edited it is shown as it was typed.
const nameOf = (entry, live, labels) => entry.label || [live?.label ?? labels?.[entry.n]].map(text).filter(isSpareLabel)[0] || "";

// ── a PDU ──
// Its figures, each { key, label, value, note, tone }. A reading that is missing is left out, never shown as 0; a total
// that misses an outlet says "at least". The limits of the colours are the ones the PDU page always had.
export function pduFacts(pdu) {
  const out = [], add = (key, label, value, note = "", tone = "") => out.push({ key, label, value, note, tone });
  if (pdu.watts != null) add("load", "Load", kw(pdu.watts), pdu.partial ? "at least" : "");
  const amps = pdu.amps ?? (pdu.watts != null && pdu.volts > 0 ? pdu.watts / pdu.volts : null);
  if (amps != null) add("amps", "Current", `${amps.toFixed(1)} of ${pdu.ratedAmps} A`, pdu.amps == null ? "at least" : pdu.ampsEstimated ? "estimate" : "");
  if (pdu.volts != null) add("volts", "Voltage", `${Math.round(pdu.volts)} V`);
  if (pdu.temperature != null) add("temperature", "Temperature", `${pdu.temperature} °C`, pdu.temperature > 35 ? "hot" : pdu.temperature > 24 ? "warm" : "", pdu.temperature > 35 ? "bad" : pdu.temperature > 24 ? "warn" : "");
  if (pdu.humidity != null) add("humidity", "Humidity", `${pdu.humidity}%`, pdu.humidity > 70 ? "high" : "", pdu.humidity > 70 ? "warn" : "");
  if (pdu.leak != null) add("leak", "Water", pdu.leak ? "Leak detected" : "No leak", "", pdu.leak ? "bad" : "");
  return out;
}

// One row per outlet: mapModel's outlet with its server ({ key, name, owner, rack, floor }), its own name and its
// current. name: the label on the outlet itself ("OPT45 (PSU1)"), which is what the row edits.
export function outletRows(pdu, map) {
  const read = new Map((pdu.status?.reachable ? list(pdu.status.outlets) : []).map(o => [Number(o.number), o]));
  return pdu.outlets.map(o => {
    const amps = read.get(o.n)?.current;
    return { ...o, server: map.byKey.get(o.serverKey) || null, name: nameOf(o, read.get(o.n), pdu.device?.labels), amps: finite(amps) ? amps : null };
  });
}
export const OUTLET_STATE = { on: "On", off: "Off", cycling: "Cycling", unknown: "No reading", waiting: "–" };
// What a row without a name says: "Free" only when a reading shows that nothing draws power there. "dark" is an outlet that
// somebody switched off: nobody can say that nothing hangs on it.
export const outletBlank = kind => (kind === "free" ? "Free" : "No name");

// "23 of 24 on, 4 servers, 7 draw 404 W without a name, 13 free, 1 without a reading"; before the first reading (waiting)
// only what is known without one: "4 servers".
export function outletsSentence(rows, { waiting = false } = {}) {
  const count = kind => rows.filter(o => o.kind === kind).length;
  const on = rows.filter(o => o.state === "on").length, unread = count("unknown"), read = rows.length - unread;
  const servers = new Set(rows.map(o => o.serverKey).filter(Boolean)).size, loads = rows.filter(o => o.kind === "anon");
  const watts = loads.reduce((sum, o) => sum + (o.watts || 0), 0);
  return [read && (on === rows.length ? `All ${rows.length} on` : `${on} of ${rows.length} on`), servers && many(servers, "server"),
    loads.length && `${loads.length} ${loads.length === 1 ? "draws" : "draw"} ${kw(watts)} without a name`, count("dark") && `${count("dark")} off without a name`, count("free") && `${count("free")} free`,
    unread && !waiting && `${unread} without a reading`].filter(Boolean).join(", ");
}

// Why an outlet, all of them or the maintenance cannot be switched now ("" when it can): the rules of the whole site (outletRules.js);
// only for a disabled PDU its own window says something else. protection: the state of the list of protected outlets.
const disabled = (pdu, can) => can?.operate && !pdu.enabled && `${pdu.name} is disabled in Lab Manager`;
export const outletWhy = (action, { pdu, outlet, can, busy = false, protection = null }) =>
  (!busy && disabled(pdu, can)) || outletRule(action, { pdu, outlet, operate: can?.operate, busy, protection });
export const turnOnAllWhy = ({ pdu, status, can }) => disabled(pdu, can) || turnOnAllRule({ ...pdu, status, reach: deviceState(status) }, { operate: can?.operate });
export const maintenanceWhy = (maintenance, can, pdu) => (!pdu.maintenance && disabled(pdu, can)) || maintenanceRule(maintenance, { operate: can?.operate, pdu });

// The maintenance a PDU is in, told: { title, reason, back, failed }.
export function maintenanceText(m, when) {
  if (!m) return null;
  const off = list(m.outlets_off), failed = list(m.failed);
  return {
    title: `In maintenance since ${when(m.started_at)}${m.started_by ? ` by ${m.started_by}` : ""}`, reason: text(m.reason),
    back: off.length ? `Restore power switches on ${off.length === 1 ? "outlet" : `${off.length} outlets:`} ${off.join(", ")}.` : "No outlet was on, so Restore power switches none on.",
    failed: failed.length ? `Failed: ${failed.length === 1 ? "outlet" : "outlets"} ${failed.join(", ")}.` : "",
  };
}

// ── a KVM ──
// One row per port: mapModel's port with its server; active: the KVM itself reports somebody on it.
export function portRows(kvm, map) {
  const read = new Map((kvm.status?.reachable ? list(kvm.status.ports) : []).map(p => [Number(p.number), p]));
  return kvm.ports.map(p => ({ ...p, server: map.byKey.get(p.serverKey) || null, name: nameOf(p, read.get(p.n), kvm.device?.labels), active: p.status === "active" }));
}

// "5 of 8 free, 2 active now": a port without a name is free; the KVM itself reports a signal on an active port. (Not
// "3 used", which would read like the In use marks.)
export function portsSentence(rows) {
  const free = rows.filter(p => !p.label).length, active = rows.filter(p => p.active).length;
  return [free ? `${free} of ${rows.length} free` : `No free port, ${rows.length} named`, active && `${active} active now`].filter(Boolean).join(", ");
}
// Who holds a console now: "Opt94 on port 8 and Optn87 on port 10", or "".
export function inUseText(rows) {
  const names = rows.filter(p => p.inUse).map(p => (p.name ? `${p.name} on port ${p.n}` : `port ${p.n}`));
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
// Why no mark can be cleared ("" when one can). The marks come with the KVM's own answer: without one nobody knows them.
export function markFreeWhy(rows, reach) {
  if (rows.some(p => p.inUse)) return "";
  return ["online", "error"].includes(reach) ? "No port is marked in use" : "Its In use marks cannot be read now";
}

// ── the names on the device itself (components/DeviceNamesPanel.jsx) ──
// The result of the last write of one name, as a mark in its row: what needs a look and what is on its way. all: also a
// name that is never written, with the reason (the comparison shows it).
export function syncMark(row, all = false) {
  const why = text(row?.reason), because = why ? `: ${why}` : "";
  if (row?.status === "failed") return { symbol: "!", tone: "bad", text: `Its name was not written to the device${because}` };
  if (row?.status === "pending") return { symbol: "…", tone: "", text: "Its name is being written to the device" };
  return all && row?.status === "skipped" ? { symbol: "–", tone: "", text: `Its name is not written to the device${because}` } : null;
}
// "22 written, 1 failed": what is known of the names that were sent (deviceNames.js syncSummary), "" when none was.
export const syncText = summary => [summary.synced && `${summary.synced} written`, summary.pending && `${summary.pending} on the way`,
  summary.failed && `${summary.failed} failed`, summary.skipped && `${summary.skipped} not written`].filter(Boolean).join(", ");
// The comparison in a sentence: "2 names differ, 20 the same, 1 never written." Of a name that is never written, or that
// was not read, it is not said that it is the same.
export function comparedWords(rows) {
  const count = state => rows.filter(p => p.state === state).length, same = count("in_sync");
  if (same === rows.length) return "Every name on the device is the same as here.";
  const parts = [[count("differs"), "differs", "differ", ""], [same, "is the same", "are the same", "the same"], [count("not_writable"), "is never written", "are never written", "never written"],
    [count("unknown"), "could not be read", "could not be read", "not read"]].filter(([n]) => n);
  return `${parts.map(([n, one, more, short], i) => (i ? `${n} ${short}` : `${many(n, "name")} ${n === 1 ? one : more}`)).join(", ")}.`;
}
// Why some names are never written, in the server's words: "Outlets 17 to 24: Port is outside this device's port count".
export function neverWritten(ports, word) {
  const by = new Map();
  for (const p of list(ports)) if (p?.state === "not_writable" && text(p.reason)) by.set(text(p.reason), [...(by.get(text(p.reason)) || []), Number(p.port)]);
  return [...by].map(([why, numbers]) => `${word}${numbers.length === 1 ? "" : "s"} ${ranges(numbers)}: ${why}`);
}
// Whether a comparison already shows the names that are saved now.
export const showsNames = (compare, labels) => list(compare?.ports).every(p => text(p.site) === text(labels?.[p.port]));
// One name, before it is written: 'Outlet 5: "optn44" becomes "optn45"'. "" is the device's own default name.
const quoted = name => (name == null ? "an unknown name" : name === "" ? "the default name" : `"${name}"`);
export const writeLine = (row, word) => `${word} ${row.port}: ${quoted(row.device)} becomes ${quoted(row.write)}`;
// What became of it.
export function writtenLine(result, word) {
  const why = text(result.reason), head = `${word} ${result.port}`;
  if (result.status === "synced") return `${head}: written as ${quoted(result.device)}`;
  if (result.status === "pending") return `${head}: on the way`;
  return `${head}: ${result.status === "skipped" ? "not written" : "failed"}${why ? `: ${why}` : ""}`;
}
