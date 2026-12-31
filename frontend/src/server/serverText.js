// The words of the server window and of the dialogs about a server: short, plain, without separators. Pure (no React, no
// DOM), so node --test imports it (__tests__/server-text.test.js). The models it reads (serverRecord.js, serverHistory.js,
// serverIdentity.js) keep their own texts for the pages that still use them.
import { MAIN_STORAGE } from "../api/inventory.js";
import { rackLabel } from "../components/racks/floors.js";
import { BLOCK } from "../components/racks/serverPower.js";
import { perKeyText } from "./serverIdentity.js";
import { placeText } from "./serverRecord.js";

const text = value => (value == null ? "" : String(value).trim());
const lowerFirst = value => (/^[A-Z][a-z]/.test(value) ? value[0].toLowerCase() + value.slice(1) : value);

// "Rack-04 · floor 3" -> "Rack-04, floor 3"; "a → b" -> "a to b"; "by X — why" -> "by X: why". The server's own sentences
// name Main storage by its key.
export const plain = value => text(value).replaceAll(" · ", ", ").replaceAll(" → ", " to ").replaceAll(" — ", ": ").replaceAll(MAIN_STORAGE, rackLabel(MAIN_STORAGE));
// A button's words: "Choose ports…" -> "Choose ports".
export const plainLabel = value => text(value).replace(/…$/, "");

export const placeWords = record => plain(placeText(record));

// Its name stands on outlets of two floors (serverRecord.js placeConflict): where, and what follows.
export const conflictWords = conflict => plain(conflict?.text)
  .replace("Whole-server power is off until this is fixed", "The server cannot be switched as a whole until this is fixed");

// One outlet's reading: "On, 46 W", "On", "Off", "Cycling", "No reading" (a missing reading is never 0 or off).
export function feedWords({ state, watts } = {}) {
  if (state === "off") return "Off";
  if (state === "cycling") return "Cycling";
  if (state !== "on") return "No reading";
  return watts == null ? "On" : `On, ${watts} W`;
}

// A server's feeds together: "2 feeds, 92 W in all", "2 feeds, one is off", "2 feeds, both off", "2 feeds, no reading";
// "" for one.
export function feedsWords(feeds) {
  const list = Array.isArray(feeds) ? feeds : [];
  if (list.length < 2) return "";
  const count = (n, every, one, more) => (n === list.length ? every : n === 1 ? `one ${one}` : `${n} ${more}`);
  const off = list.filter(f => f.state === "off").length, cycling = list.filter(f => f.state === "cycling").length, silent = list.filter(f => !["on", "off", "cycling"].includes(f.state)).length;
  const known = list.filter(f => f.state === "on" && f.watts != null);
  const parts = [`${list.length} feeds`];
  if (off) parts.push(count(off, list.length === 2 ? "both off" : "all off", "is off", "are off"));
  if (cycling) parts.push(count(cycling, "all cycling", "is cycling", "are cycling"));
  if (silent) parts.push(count(silent, "no reading", "without a reading", "without a reading"));
  if (!off && !cycling && !silent && known.length === list.length) parts.push(`${known.reduce((sum, f) => sum + f.watts, 0)} W in all`);
  return parts.join(", ");
}

// The sentence of a server that is off (map/mapModel.js names one of its outlets): several feeds are said together.
export function offWords(feeds, sentence) {
  const list = Array.isArray(feeds) ? feeds : [];
  return list.length > 1 && list.every(f => f.state === "off") ? `${list.length === 2 ? "Both feeds" : `All ${list.length} feeds`} are off` : sentence;
}

// Why nothing can be switched on a feed (serverPower.js BLOCK), as a sentence about its PDU.
export function blockWords(reason, pdu) {
  return { [BLOCK.offline]: `${pdu} does not answer, so nothing is switched there.`,
    [BLOCK.noStatus]: `Lab Manager could not read ${pdu}, so nothing is switched there.`,
    [BLOCK.cycling]: "This outlet is being power-cycled now. It can be switched again when that has ended.",
    [BLOCK.unknown]: `${pdu} gave no reading for this outlet, so it is not switched.` }[reason] || text(reason);
}

// The same on a button or in a menu, in a few words (planServerPower's reason names the outlet first):
// "PDU-Rack-04 outlet 2: PDU is in maintenance mode; restore it first" -> "PDU-Rack-04 is in maintenance".
const REFUSED = {
  offline: pdu => `${pdu} does not answer`, waiting: pdu => `Waiting for the first reading of ${pdu}`, noStatus: pdu => `${pdu} could not be read`, maintenance: pdu => `${pdu} is in maintenance`,
  disabled: pdu => `${pdu} is disabled. An Admin can enable it in its window`, unknown: (pdu, n) => `Outlet ${n} gave no reading`, cycling: (pdu, n) => `Outlet ${n} is being power-cycled now`,
  protected: (pdu, n) => `Outlet ${n} is protected and is never switched off from here`, protectionInvalid: () => "The list of protected outlets is not valid, so nothing is switched off",
};
export function refusalWords(reason) {
  const said = text(reason), hit = /^(.+) outlet (\d+): (.+)$/.exec(said), rule = hit && Object.keys(REFUSED).find(k => BLOCK[k] === hit[3]);
  return rule ? REFUSED[rule](hit[1], hit[2]) : said;
}

// A switch port: "leaf-1, port 12", "leaf-1", "Port 12", "" for none.
export function switchWords(value) {
  const name = text(value?.switch), port = text(value?.port);
  return name ? `${name}${port ? `, port ${port}` : ""}` : port ? `Port ${port}` : "";
}

// What each feed's name has: "OPT53 (PSU1): Alice, OPT53 (PSU2): Bob".
export const perKeyWords = (record, perKey, show) => perKeyText(record, perKey, show).replaceAll(" → ", ": ");

// The switch port that somebody else saved while its form was open, as a sentence; "" when there is none, or when it is
// what is typed. from, now: record.switch (ownerKey.js switchOf) as the form knew it and as it is read now; a feed whose
// port differs counts too, because saving sets them all.
export function newerSwitch(from, now, typed) {
  const ports = of => [...new Set(Object.values(of?.perKey || {}).map(switchWords).filter(Boolean))].sort();
  const is = ports(now), said = is.join("\n");
  if (said === ports(from).join("\n") || said === switchWords(typed)) return "";
  return `${!is.length ? "It has no switch port now" : is.length > 1 ? `Its feeds have ${is.join(" and ")} now` : `Its switch port is ${is[0]} now`}: somebody else changed it meanwhile.`;
}

// ── Activity ──

// A time beside an event: "14:05" today, "21 Dec 14:05" this year, else "21 Dec 2025 14:05".
export function eventTime(ms, now = Date.now()) {
  if (ms == null || !Number.isFinite(ms)) return "";
  const at = new Date(ms), today = new Date(now);
  const clock = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === today.toDateString()) return clock;
  const day = at.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(at.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
  return `${day} ${clock}`;
}

// A moment inside a sentence: "today at 10:53", "on 21 Dec at 14:05", "on 21 Dec 2025 at 14:05"; "" when it is unknown.
// value: epoch seconds, epoch milliseconds or an ISO string.
export function momentWords(value, now = Date.now()) {
  const ms = value == null || value === "" ? NaN : typeof value === "number" ? (value < 1e12 ? value * 1000 : value) : Date.parse(value);
  const said = eventTime(ms, now), day = said.slice(0, -6);
  return !said ? "" : day ? `on ${day} at ${said.slice(-5)}` : `today at ${said}`;
}
// A server that was removed, and whose name is on new ports since: it is shown again (record.removed, not active); else "".
export function shownAgain(removed) {
  if (!removed || removed.active) return "";
  const when = momentWords(removed.record?.removed_at);
  return `Removed${when && ` ${when}`}, but its name is on new ports now, so it shows again.`;
}
export const fullTime = ms => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

// The second line of a timeline entry (serverHistory.js buildTimeline):
//   incident  "3 failed checks · last failed 14:05 · Reply received 14:09" -> "3 failed checks, last failed 14:05, reply received 14:09"
//   unit      "Rack-05 · floor 3 → Rack-06 · floor 1 · QA"                -> "From Rack-05, floor 3 to Rack-06, floor 1, QA"
//             (the two notes the site writes itself are said in its own words, or not at all)
//   removal   "by Eden Levi — moved out"                                  -> "By Eden Levi: moved out"
const UNIT_NOTES = [[" · Moved with its server in DCIM or 3D Twin", ", with its server"], [" · Edited in DCIM or 3D Twin", ""]];
export function eventDetail(entry) {
  const detail = text(entry?.detail);
  if (!detail) return "";
  if (entry.kind === "incident") return detail.split(" · ").map((part, i) => (i ? lowerFirst(part) : part)).join(", ");
  const words = plain(entry.kind === "unit" ? UNIT_NOTES.reduce((said, [note, own]) => said.replace(note, own), detail) : detail);
  return entry.kind === "unit" ? `From ${words}` : entry.kind === "removal" ? words.replace(/^by /, "By ") : words;
}
