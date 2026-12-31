// What the Power page (pages/PowerPage.jsx) works out from the lab's one model (map/mapModel.js): its address, which
// outlets a filter or the search leaves, where a new unit can be connected, and who draws the most. Why something cannot
// be switched: outletRules.js. Pure (no React, no DOM): __tests__/power-page.test.js. A reading that is missing is said,
// never counted as 0.
import { FULL, HOT, isDefaultName, kw, many } from "../map/mapModel.js";

export const PER_ROW = 12;                    // outlets side by side, the same places as on the map of the Lab page
export const MAINTENANCE = "maintenance";     // focus=maintenance: every PDU's maintenance and what was done
const text = value => (value == null ? "" : String(value).trim());
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
const known = value => typeof value === "number" && Number.isFinite(value);
const sum = list => (list.some(known) ? list.filter(known).reduce((a, b) => a + b, 0) : null);
// A number and its unit stay on one line: "16 A", "2.87 kW".
export const whole = sentence => String(sentence).replace(/(\d) (A|W|kW|V|°C|%)(?![\p{L}\d])/gu, "$1\u00a0$2");

// ── the filters, in their order ──
export const FILTERS = [
  { key: "noname", word: "without a name", tone: "warn", test: o => o.kind === "anon" },
  { key: "noreading", word: "no reading", test: o => o.kind === "unknown" },
  { key: "off", word: "off", test: o => o.state === "off" },
  { key: "free", word: "free", test: o => o.kind === "free" },
];

// ── the address: ?tab=power&show=<filter>&q=<text>&focus=<pdu id>[:<outlet>] ──
export const outletId = (pduId, n) => `${pduId}:${n}`;
export function parsePower(search) {
  const params = new URLSearchParams(search || ""), show = params.get("show") || "";
  return { show: FILTERS.some(f => f.key === show) ? show : "", focus: text(params.get("focus")).slice(0, 200) };
}
const withParams = (search, values) => {
  const params = new URLSearchParams(search || "");
  for (const [name, value] of Object.entries(values)) if (value) params.set(name, value); else params.delete(name);
  const next = params.toString().replace(/%3A/gi, ":");
  return next ? `?${next}` : "";
};
export const powerSearch = (search, { show = "", q = "" }) => withParams(search, { show, q: text(q) });
export const focusSearch = (search, focus) => withParams(search, { focus });

// What an address or a click names: { kind: "outlet", pdu, o } | { kind: "pdu", pdu } | { kind: "maintenance" } |
// { kind: "missing" } (it was removed) | null (nothing).
export function pickOf(map, focus) {
  const value = text(focus);
  if (!value) return null;
  if (value === MAINTENANCE) return { kind: "maintenance" };
  const whole = map.pduById.get(value);
  if (whole) return { kind: "pdu", pdu: whole };
  const match = /^(.+):(\d{1,4})$/.exec(value), pdu = match && map.pduById.get(match[1]);
  if (!pdu) return { kind: "missing" };
  const o = pdu.outlets.find(x => x.n === Number(match[2]));
  return o ? { kind: "outlet", pdu, o } : { kind: "pdu", pdu };
}

// ── words for one outlet ──
export const outletName = (o, server = null) => server?.name || o.label || "";
// Without a name an outlet is free only when it is on and draws nothing (or is labelled so). One that draws power (anon) is
// used by something, and of one that is off (dark) nobody can say what hangs on it: somebody switched it off.
const nameless = o => o.kind === "anon" || o.kind === "dark";
const kindWord = o => (nameless(o) ? "no name" : o.kind === "free" ? "free" : "");
export const outletWord = (o, server = null) => outletName(o, server) || (nameless(o) ? "No name" : o.kind === "unknown" ? "" : "Free");
// About how wide a name is in the bold type, in em: the cell of an outlet makes the letters as large as they fit (power.css).
const EM = [[.28, " .,:;'|!Iijl"], [.36, "()[]"], [.44, "frt-/"], [.56, "Lacesvxyz_"], [.69, "ABCGKPRUVXY"], [.76, "DHNOQ"], [.97, "MWmw@%&"]];
export const nameWidth = name => +Math.max(1, [...name].reduce((sum, letter) => sum + (EM.find(([, letters]) => letters.includes(letter))?.[0] ?? .61), 0)).toFixed(2);
// The right end of its cell. An outlet that is on without a value says "On", not 0.
export const outletReading = o => ({ unknown: "No reading", off: "Off", cycling: "Cycling" }[o.state] || (o.watts == null ? "On" : `${Math.round(o.watts)} W`));
// Read out: what is seen on the cell, in its order, then what is not.
export function outletSays(o, server = null) {
  const name = outletName(o, server) || kindWord(o), seen = o.kind === "free" && o.state === "on" ? "" : outletReading(o);
  return [`Outlet ${o.n}`, /W$/.test(seen) ? seen : seen.toLowerCase(), name, o.state === "on" && seen !== "On" && "on",
    o.protected && "protected", server?.status?.tone === "bad" && "its server gives no ping reply"].filter(Boolean).join(", ");
}

// The saved name as a person knows it: "" for a default one, because a cleared name may be saved as "Outlet 4".
export const ownName = saved => (isDefaultName(saved) ? "" : text(saved));

// The name field while somebody types. typed: { text, base } or null (base: the saved name when the typing began); saved:
// the name now; label: "" for a default one. editing: the field is there, and it stays as long as it holds text, also
// when a name arrives from elsewhere; changed: that happened, so the new name is shown before it can be replaced.
export const nameField = ({ typed, saved, label, open, operate }) => ({ editing: !!operate && (!!open || !label || !!typed), changed: !!typed && ownName(typed.base) !== ownName(saved) });

// How many outlets each filter leaves, and how many there are. While no PDU gave a reading, how many are free, off or
// without a name is not known (null), not 0.
export function countOutlets(map) {
  const all = map.pdus.flatMap(p => p.outlets), read = all.some(o => o.state !== "unknown");
  return { all: all.length, ...Object.fromEntries(FILTERS.map(f => [f.key, read || f.key === "noreading" ? all.filter(f.test).length : null])) };
}

// "18 outlets draw 1.56 kW without a name, 4 more without a power reading". One that is on without a value is not counted
// as drawing, and its watts are nowhere added as 0. loads: map.loads, also said on the Lab page.
export function unnamedText(loads) {
  const n = loads.filter(l => known(l.watts)).length, quiet = loads.length - n;
  if (!n) return `${many(quiet, "outlet")} ${quiet === 1 ? "is" : "are"} on without a name, ${quiet === 1 ? "its" : "their"} power is not known`;
  return `${many(n, "outlet")} ${n === 1 ? "draws" : "draw"} ${whole(kw(sum(loads.map(l => l.watts))))} without a name${quiet ? `, ${quiet} more without a power reading` : ""}`;
}
// What the ones that are not listed draw together: "at least 37 W" when a part of them has no value, "" when none has.
export function restText(loads) {
  const watts = sum(loads.map(l => l.watts));
  return watts == null ? "" : `${loads.every(l => known(l.watts)) ? "" : "at least "}${whole(kw(watts))}`;
}
// None is said only of what was read.
export function loadsText(map) {
  const { noreading, all } = countOutlets(map);
  if (map.loads.length) return unnamedText(map.loads);
  return noreading === all ? "Outlets without a name" : noreading ? "No outlet with a reading draws power without a name" : "Every outlet that draws power has a name";
}

// ── finding ── words of the text must all be there: PDU, rack, address, "outlet 12" (that number exactly) or 12, name,
// owner, state.
export function findOutlets(map, { q = "", show = "" } = {}) {
  const words = text(q).toLowerCase().replace(/\boutlet\s+(\d+)\b/g, "#$1").split(/\s+/).filter(Boolean);
  const filter = words.length ? null : FILTERS.find(f => f.key === show);
  if (!words.length && !filter) return null;
  const hits = [];
  for (const pdu of map.pdus) for (const o of pdu.outlets) {
    const server = map.byKey.get(o.serverKey) || null;
    if (filter ? !filter.test(o) : !matches(words, pdu, o, server)) continue;
    hits.push({ id: outletId(pdu.id, o.n), pdu, o, server });
  }
  return hits;
}
function matches(words, pdu, o, server) {
  const names = [pdu.name, ...pdu.racks, o.label, server?.name, server?.owner].filter(Boolean).join(" ").toLowerCase();
  const rest = [pdu.ip, "outlet", o.state === "unknown" ? "no reading" : o.state, kindWord(o), o.protected && "protected", pdu.maintenance && "maintenance"].filter(Boolean).join(" ").toLowerCase();
  // A bare number is an outlet's number or part of a name, never a piece of an address or of another outlet's number.
  return words.every(w => (/^#\d+$/.test(w) ? `#${o.n}` === w : /^\d+$/.test(w) ? String(o.n) === w || names.includes(w) : names.includes(w) || rest.includes(w)));
}

// ── the keyboard ── Left and Right follow the numbers, Up and Down the rows, from one PDU to the next.
export function stepOutlet(map, at, key) {
  const pdus = map.pdus.filter(p => p.outlets.length);
  if (!pdus.length) return null;
  const i = pdus.findIndex(p => p.id === at?.pduId);
  const of = (pdu, o) => (o ? { pduId: pdu.id, n: o.n } : null);
  if (i < 0) return of(pdus[0], pdus[0].outlets[0]);
  const pdu = pdus[i], list = pdu.outlets, here = list.findIndex(o => o.n === at.n);
  if (here < 0 || key === "Home") return of(pdu, list[0]);
  if (key === "End") return of(pdu, list[list.length - 1]);
  if (key === "ArrowLeft") return of(pdu, list[here - 1]);
  if (key === "ArrowRight") return of(pdu, list[here + 1]);
  const down = key === "ArrowDown", row = n => Math.floor((n - 1) / PER_ROW), col = n => (n - 1) % PER_ROW;
  const nearest = (p, r) => p.outlets.filter(o => row(o.n) === r).reduce((best, o) => (!best || Math.abs(col(o.n) - col(at.n)) < Math.abs(col(best.n) - col(at.n)) ? o : best), null);
  const rows = p => [...new Set(p.outlets.map(o => row(o.n)))].sort((a, b) => a - b);
  const next = down ? rows(pdu).find(r => r > row(at.n)) : rows(pdu).filter(r => r < row(at.n)).pop();
  if (next != null) return of(pdu, nearest(pdu, next));
  const other = pdus[i + (down ? 1 : -1)];
  return other ? of(other, nearest(other, down ? rows(other)[0] : rows(other).pop())) : null;
}

// ── one PDU ──
// The limits of the old page: red above 80 % of the 16 A (as on the map), amber above 55 %.
export const loadTone = load => (load == null ? null : load > FULL ? "bad" : load > 0.55 ? "warn" : null);
// From 70 % of the 16 A on, a PDU is no place for a new unit.
export const nearlyFull = load => load != null && load >= 0.7;
export const ampsText = pdu => (pdu.amps == null ? "" : `${pdu.ampsEstimated ? "about " : ""}${pdu.amps.toFixed(1)} of ${pdu.ratedAmps} A`);
// About how many more watts its headroom allows, at the voltage it reports.
export const spareWatts = pdu => (pdu.headroomAmps == null ? null : (pdu.headroomAmps * pdu.maxWatts) / pdu.ratedAmps);

// What a person has to know about a PDU before its outlets, or null when it answers. A failed request is not "offline".
export function pduState(pdu) {
  const why = pdu.error ? `: ${pdu.error}` : "";
  if (pdu.reach === "offline") return { word: "Offline", tone: "bad", mark: "down", detail: `Does not answer${why}` };
  if (!pdu.enabled) return { word: "Disabled", tone: "warn", mark: "error", detail: "Disabled: an Admin can enable it in its window" };
  if (pdu.reach === "error") return { word: "Reports an error", tone: "warn", mark: "error", detail: `Answers with an error${why}` };
  if (pdu.reach === "unavailable") return { word: "Could not be read", tone: "warn", mark: "error", detail: `Lab Manager could not read it now${why}` };
  return pdu.reach === "online" ? null : { word: "No reading yet", tone: null, mark: "none", detail: "Waiting for its first reading" };
}

// What its sensors report: amber above 24 °C and 70 % humidity, red above 35 °C. [] without sensors. short: for one
// line with all three.
export function climate(pdu) {
  const out = [];
  if (pdu.leak === true) out.push({ key: "leak", text: "Water leak", short: "Leak", tone: "bad" });
  if (pdu.temperature != null) out.push({ key: "temperature", text: `${pdu.temperature} °C`, tone: pdu.temperature > HOT ? "bad" : pdu.temperature > 24 ? "warn" : null });
  if (pdu.humidity != null) out.push({ key: "humidity", text: `${pdu.humidity} % humidity`, short: `${pdu.humidity} %`, tone: pdu.humidity > 70 ? "warn" : null });
  return out;
}

// [1, 2, 3, 5] -> "1–3, 5"; with most, as many as fit into that many characters: "1–3 and 1 more".
export function ranges(numbers, most = Infinity) {
  const list = [...new Set(numbers)].sort((a, b) => a - b), runs = [];
  for (const n of list) {
    const last = runs[runs.length - 1];
    if (last && last[1] === n - 1) last[1] = n; else runs.push([n, n]);
  }
  const words = runs.map(([a, b]) => ({ said: a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a}–${b}`, n: b - a + 1 }));
  let said = "", left = list.length;
  for (const [i, word] of words.entries()) {
    const next = said ? `${said}, ${word.said}` : word.said;
    if (i && next.length > most) return `${said} and ${left} more`;
    said = next; left -= word.n;
  }
  return said;
}

// ── the whole lab ──
// "At least 1.99 kW and 10.1 A, 116 of 144 outlets on". Every PDU once, a shared one too; "from 5 of 6 PDUs" when one
// gave nothing. How many outlets have no reading is the filter beside it.
export function totalText(map) {
  const n = map.pdus.length, { watts, partial } = map.totals, all = map.pdus.flatMap(p => p.outlets);
  if (!n) return "";
  if (watts == null && all.every(o => o.state === "unknown")) return `No reading yet from ${many(n, "PDU")}`;
  const amps = sum(map.pdus.map(p => p.amps)), answered = map.pdus.filter(p => p.watts != null).length;
  const load = watts == null ? "Load not known" : `${partial ? "At least " : ""}${kw(watts)}${amps == null ? "" : ` and ${amps.toFixed(1)} A`}${answered < n ? ` from ${answered} of ${n} PDUs` : ""}`;
  return `${load}, ${all.filter(o => o.state === "on").length} of ${many(all.length, "outlet")} on`;
}

// Where a new unit can be connected: the PDU with the most current to spare first, then those whose current is not
// known, then the ones that cannot take it now (why). first: the outlet to use, one that is on when there is one.
export function connectList(map) {
  return map.pdus.map(pdu => {
    const free = pdu.outlets.filter(o => o.kind === "free");
    const why = !pdu.enabled ? "disabled" : pdu.reach === "offline" ? "offline" : !["online", "error"].includes(pdu.reach) ? "no reading now" : pdu.maintenance ? "in maintenance" : !free.length ? "no free outlet" : "";
    return { pdu, why, free: free.map(o => o.n), first: (free.find(o => o.state === "on") || free[0])?.n ?? null, amps: pdu.headroomAmps, watts: spareWatts(pdu), full: nearlyFull(pdu.load) };
  }).sort((a, b) => !!a.why - !!b.why || (a.amps == null) - (b.amps == null) || (b.amps ?? 0) - (a.amps ?? 0) || natural(a.pdu.name, b.pdu.name));
}

// The free floors a new server on this PDU can get. A server is drawn on the rack of its outlet's PDU, so a rack that only
// shares the PDU takes none (the same rule as the Lab page's form, map/DockPlace.jsx).
export const floorsFor = (map, pdu) => (map.racks.find(r => r.name === pdu.device.rack)?.floors || []).filter(f => !f.server);

// The biggest consumers with a name: a server with all its feeds, or other named equipment. partial: a feed gave no value.
export function consumers(map, most = 10) {
  const list = map.servers.filter(s => s.power.watts > 0).map(s => ({ key: `server:${s.key}`, name: s.name, watts: s.power.watts, partial: s.power.partial, pduId: s.feeds[0].pduId, n: s.feeds[0].n }));
  for (const pdu of map.pdus) for (const o of pdu.outlets) if (o.kind === "named" && o.watts > 0) list.push({ key: outletId(pdu.id, o.n), name: o.label, watts: o.watts, partial: false, pduId: pdu.id, n: o.n });
  return list.sort((a, b) => b.watts - a.watts || natural(a.name, b.name)).slice(0, most);
}

// One line of the maintenance log: { what, detail, tone }. A refused try names what was tried (its reason).
export function logEntry(entry, name) {
  const pdu = name || `PDU ${entry.device_id}`, ok = entry.ok ?? 0, failed = entry.failed || 0;
  const bad = failed ? `, ${failed} failed` : "";
  if (entry.action === "shutdown") return { what: `${pdu} shut down`, detail: `${many(ok, "outlet")}${bad}`, reason: text(entry.reason), tone: failed ? "bad" : null };
  if (entry.action === "restore") return { what: `${pdu} restored`, detail: `${many(ok, "outlet")}${bad}`, reason: text(entry.reason), tone: failed ? "bad" : null };
  if (entry.action === "denied") return { what: `${pdu}: ${entry.reason === "restore" ? "restore" : "shutdown"} refused`, detail: "wrong password", reason: "", tone: "warn" };
  return { what: `${pdu}: ${entry.action}`, detail: "", reason: text(entry.reason), tone: null };
}
