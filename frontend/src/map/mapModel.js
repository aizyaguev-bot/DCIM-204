// The Lab page's picture of the lab: racks with their floors, the storage shelves, the PDUs and the KVMs, and every
// server with one status. Pure (no React, no DOM): the map, the table, the details band, the Power page, the Consoles
// page and the tests all read this one model, so two screens can never tell two stories.
//
// data: the window provider's data (window/CONTRACT.md). Nothing here guesses: a reading that is missing stays
// "no reading" (null), never 0, and a total that misses a part says so (partial).
import { attentionReasons, deviceProblems } from "../monitorAttention.js";
import { buildRecord } from "../server/serverRecord.js";
import { rackNames, deviceReach } from "../lab/labIndex.js";
import { serverIdentity } from "../api/locations.js";
import { withoutRemovedStatuses, isRemovedServer } from "../api/removedServers.js";
import { isStorageRack, RACK_FLOORS, STORAGE_SHELVES, setStorageRacks, storageRacksFromDevices } from "../components/racks/floors.js";
import { sumKnown } from "../power.js";

export const RATED_AMPS = 16;                 // the lab's own assumption for every PDU inlet
const FALLBACK_VOLTS = 208;                   // only to estimate a current when the PDU reports no voltage
const DEFAULT_LABEL = /^(outlet|port)\s*\d+$/i;

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value).trim());
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
// By rack, with what is on no rack at the end.
const byRack = (a, b) => !a - !b || natural(a || "", b || "");
const finite = value => typeof value === "number" && Number.isFinite(value);
export const isDefaultName = label => !text(label) || DEFAULT_LABEL.test(text(label));

// ── words and numbers ──
export const kw = watts => (watts == null ? "–" : watts >= 1000 ? `${(watts / 1000).toFixed(2)} kW` : `${Math.round(watts)} W`);
export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export const shortKvm = name => text(name).replace(/^KVM[-_ ]*Unit[-_ ]*/i, "KVM ");
export const clock = value => {
  const at = value ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "";
};
const atTime = value => (clock(value) ? ` at ${clock(value)}` : "");

// A floor (or a storage shelf) as an address names it: "Rack-05.4", "Storage shelf.12" (a rack name may hold a dot).
export const floorKey = (rack, n) => `${rack}.${n}`;
export function parseFloorKey(key) {
  const match = /^(.+)\.(\d{1,2})$/.exec(text(key));
  return match ? { rack: match[1], n: Number(match[2]) } : null;
}

// ── one status per server ──
// The ping answer decides, the outlet explains. tone: ok | bad | warn | idle; mark: the shape drawn (ui/Icon.jsx Mark).
// A missing power reading is a fault of the reading, so it never turns a server that answers into a problem.
// read: the ping monitors were read. Until then nothing is said about a server's ping, neither good nor bad.
export function serverStatus({ power, monitor, read = true }) {
  const on = power?.state === "on" ? "; its outlet is on" : "";
  if (power?.state === "off") return { key: "off", word: "Off", tone: "idle", mark: "off", detail: `${power.where} is off` };
  if (!read) return { key: "unread", word: "Not read yet", tone: "idle", mark: "none", detail: "The ping monitors are not read yet" };
  if (!monitor) return { key: "unmonitored", word: "Not monitored", tone: "idle", mark: "none", detail: "No ping monitor checks this server" };
  const at = atTime(monitor.checked_at);
  switch (monitor.status) {
    case "up": return { key: "up", word: "Up", tone: "ok", mark: "up",
      detail: `Answered ping${at}${finite(monitor.rtt_ms) ? ` in ${monitor.rtt_ms < 1 ? monitor.rtt_ms.toFixed(1) : Math.round(monitor.rtt_ms)} ms` : ""}` };
    case "down": return { key: "down", word: "No reply", tone: "bad", mark: "down", detail: `No ping reply${at}${on}` };
    case "error": return { key: "error", word: "Check failed", tone: "warn", mark: "error",
      detail: `The address ${monitor.host || ""} could not be checked${at}`.replace("  ", " ") };
    case "stale": return { key: "stale", word: "Check overdue", tone: "warn", mark: "error", detail: `Last ping check${at || " unknown"}; the next one is overdue` };
    case "paused": return { key: "paused", word: "Paused", tone: "idle", mark: "none", detail: "Its ping monitor is paused" };
    case "unconfigured": return { key: "noaddr", word: "No address", tone: "warn", mark: "noaddr", detail: "No address to ping yet" };
    default: return monitor.host ? { key: "pending", word: "Awaiting check", tone: "idle", mark: "none", detail: "Not checked yet" }
      : { key: "noaddr", word: "No address", tone: "warn", mark: "noaddr", detail: "No address to ping yet" };
  }
}

// A server's feeds as one reading: on when any feed is on, watts of the feeds that report (null when none does).
function powerOf(feeds) {
  if (!feeds.length) return { state: "none", watts: null, where: "" };
  const state = feeds.some(f => f.state === "on") ? "on" : feeds.some(f => f.state === "off") ? "off" : "unknown";
  const shown = feeds.find(f => f.state === state) || feeds[0];
  return { state, watts: sumKnown(feeds.map(f => f.watts)), where: `${shown.pduName} outlet ${shown.n}` };
}
// "46 W", "Off", "No outlet", or "No reading" when no PDU reported this server's outlet.
export const wattsText = server => (server.power.state === "off" ? "Off" : server.power.state === "none" ? "No outlet"
  : server.power.watts == null ? "No reading" : `${Math.round(server.power.watts)} W`);

// ── one PDU's figures ── (estimates as before: 16 A per inlet; the current is measured at the inlet when it can be)
export function pduFigures(status) {
  const live = status?.reachable === true;
  const volts = live ? status.inlet_voltage ?? null : null;
  const base = volts > 0 ? volts : FALLBACK_VOLTS;
  const watts = live ? status.total_watts ?? null : null;
  const complete = live && status.watts_complete === true;
  const inlets = live ? asArray(status.inlet_readings) : [];
  const measured = inlets.length > 0 && inlets.every(i => i.current != null);
  const amps = measured ? inlets.reduce((sum, i) => sum + i.current, 0) : complete && watts != null ? watts / base : null;
  return { watts, partial: !complete, volts, amps, ampsEstimated: !measured, ratedAmps: RATED_AMPS, maxWatts: RATED_AMPS * base,
    load: amps == null ? null : amps / RATED_AMPS, headroomAmps: amps == null ? null : Math.max(0, RATED_AMPS - amps),
    temperature: live ? status.temperature ?? null : null, humidity: live ? status.humidity ?? null : null, leak: live ? status.leak_detected ?? null : null };
}

// What is wrong with a PDU or a KVM, in a word or two for the map, or null. A request of Lab Manager itself that failed
// is "No reading": it says nothing about the device.
export function deviceTrouble(d) {
  if (d.maintenance) return { word: "Maintenance", tone: "warn" };
  if (!d.enabled) return { word: "Disabled", tone: null };
  switch (d.reach) {
    case "online": return null;
    case "offline": return { word: "Offline", tone: "bad" };
    case "error": return { word: d.device?.kind === "kvm" ? "Sign-in failed" : "Error", tone: "warn" };
    default: return { word: "No reading", tone: "warn" };
  }
}

const unitEntry = item => ({ kind: "unit", id: String(item.id), name: text(item.name) || String(item.id), type: text(item.type) || "other",
  pn: text(item.part_number), sn: text(item.serial_number) || text(item.barcode), item });
const coolingEntry = unit => ({ kind: "cooling", id: String(unit.id), name: text(unit.name) || "Cooling unit", type: "cooling", pn: "", sn: "", item: unit });
const floorNumber = value => {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  return Number.isInteger(n) && n >= 0 ? n : 0;
};

// Device labels win over nothing: a reachable device's live list first, then its saved labels for the ports it lacks.
function devicePorts(device, status, list, blank) {
  const live = status?.reachable ? asArray(status[list]) : [];
  const out = new Map(live.map(entry => [Number(entry.number), { ...entry, label: text(entry.label), live: true }]));
  for (const [port, label] of Object.entries(device?.labels && typeof device.labels === "object" ? device.labels : {})) {
    const n = Number(port);
    if (Number.isInteger(n) && !out.has(n)) out.set(n, { number: n, label: text(label), live: false, ...blank });
  }
  const count = Number(device?.port_count) || 0;
  for (let n = 1; n <= count; n++) if (!out.has(n)) out.set(n, { number: n, label: "", live: false, ...blank });
  return [...out.values()].sort((a, b) => a.number - b.number);
}

// Columns of a band under the racks: each device spans the racks it serves. Devices of the same racks share a cell;
// when two spans would cross, the band cannot be lined up (null) and is drawn as a plain row.
export function bandCells(devices, racks) {
  const cells = [];
  for (const device of devices) {
    const at = device.racks.map(rack => racks.indexOf(rack)).filter(i => i >= 0);
    if (!at.length) return null;
    const from = Math.min(...at), to = Math.max(...at);
    const same = cells.find(cell => cell.from === from && cell.to === to);
    if (same) { same.ids.push(device.id); continue; }
    if (cells.some(cell => from <= cell.to && to >= cell.from)) return null;
    cells.push({ from, to, ids: [device.id] });
  }
  return cells.sort((a, b) => a.from - b.from);
}

const EMPTY = { ready: false, known: { monitoring: false, owners: false, units: false }, racks: [], storages: [], pdus: [], kvms: [], servers: [], byKey: new Map(), pduById: new Map(), kvmById: new Map(),
  unplaced: [], looseCooling: [], loads: [], deviceProblems: [], filters: [], bands: { pdus: [], kvms: [] },
  totals: { watts: null, partial: true, servers: 0, on: 0, problems: 0, freeFloors: 0, freeOutlets: 0, freePorts: 0, loadsWatts: null } };

// The status line's filters, in their order. main: always shown; the others are in its More menu. needs: what must have
// been read before their number is known (null until then, never 0).
export const FILTERS = [
  { key: "down", word: "no reply", tone: "bad", mark: "down", main: true, needs: "monitoring", test: s => s.status.key === "down" },
  { key: "error", word: "check failed", tone: "warn", mark: "error", main: true, needs: "monitoring", test: s => ["error", "stale"].includes(s.status.key) },
  { key: "noaddr", word: "no address", tone: "warn", mark: "noaddr", main: true, needs: "monitoring", test: s => s.status.key === "noaddr" },
  { key: "noreading", word: "no power reading", main: true, test: s => s.power.state === "unknown" },
  { key: "off", word: "off", test: s => s.power.state === "off" },
  { key: "maint", word: "in maintenance", test: s => s.maintenance },
  { key: "noowner", word: "no owner", needs: "owners", test: s => s.noOwner },
  { key: "nokvm", word: "no console port", test: s => !s.ports.length },
  { key: "unmonitored", word: "not monitored", needs: "monitoring", test: s => ["unmonitored", "paused"].includes(s.status.key) },
  { key: "unplaced", word: "not on a floor", test: s => !s.floor },
];

// -> { ready, known, racks, storages, pdus, kvms, servers, byKey, pduById, kvmById, unplaced, looseCooling, loads,
//      deviceProblems, filters, bands, totals }. known: which of the lists were read (a list that was not is no answer). admin / operate decide only whether an address is searchable and shown.
export function buildMap(data, { operate = false } = {}) {
  if (!data || data.locations == null) return EMPTY;
  const devices = asArray(data.devices);
  const storageNames = storageRacksFromDevices(devices);
  setStorageRacks(storageNames);              // floors.js answers by rack type from here on
  const hidden = data.hidden;
  const known = { monitoring: data.monitoring != null, owners: data.owners != null, units: data.rackItems != null };
  const pduStatuses = withoutRemovedStatuses(data.pduStatuses || {}, hidden) || {};
  const kvmStatuses = withoutRemovedStatuses(data.kvmStatuses || {}, hidden) || {};
  const maintenanceOf = id => { const m = data.maintenance?.pdus?.[id]; return m && m.active !== false ? m : null; };

  // ── servers ──
  const servers = [], byKey = new Map(), outletOwner = new Map(), portOwner = new Map();
  for (const row of asArray(data.locations.servers)) {
    const key = row?.key || serverIdentity(row?.name);
    if (!key || byKey.has(key) || row.removed === true || hidden?.has?.(key)) continue;
    const record = buildRecord(key, data);
    if (record.removed?.active) continue;
    const feeds = record.pdu.map(p => ({ pduId: p.device_id, pduName: p.device_name, n: Number(p.port), label: p.label, state: p.state, watts: p.watts }));
    const ports = record.kvm.map(p => ({ kvmId: p.device_id, kvmName: p.device_name, n: Number(p.port), label: p.label, inUse: p.inUse }));
    const power = powerOf(feeds), monitor = record.monitor, drawn = record.drawn;
    const sw = record.switch?.value;
    const server = {
      key, name: record.name, record, owner: text(record.owner?.value), rack: drawn?.rack || record.rack || null,
      floor: drawn && Number.isInteger(drawn.u) && drawn.u >= 1 ? drawn.u : null, auto: !!drawn?.auto, drawn: !!drawn,
      feeds, ports, power, monitor, status: serverStatus({ power, monitor, read: known.monitoring }), reasons: attentionReasons(monitor),
      maintenance: feeds.some(f => !!maintenanceOf(f.pduId)),
      switchPort: sw ? `${sw.switch}${sw.port ? `:${sw.port}` : ""}` : "",
      address: operate ? text(monitor?.host) : "",
      units: record.units.map(unitEntry),
    };
    server.problem = server.reasons.length > 0;
    server.noOwner = known.owners && !server.owner;
    servers.push(server); byKey.set(key, server);
    for (const f of feeds) outletOwner.set(`${f.pduId}:${f.n}`, key);
    for (const p of ports) portOwner.set(`${p.kvmId}:${p.n}`, key);
  }

  // ── what lies where ──
  const items = data.rackItems && typeof data.rackItems === "object" ? data.rackItems : {};
  const cooling = asArray(data.chillers?.units);
  const names = new Set([...rackNames(data), ...servers.filter(s => s.drawn).map(s => s.rack)]);
  const placed = new Map();                   // "rack.floor" -> { servers, slot }
  const other = new Map();                    // rack -> what is saved outside its floors, so nothing is lost silently
  const spot = (rack, n) => { const key = floorKey(rack, n); if (!placed.has(key)) placed.set(key, { servers: [], slot: [] }); return placed.get(key); };
  const isStorage = rack => storageNames.includes(rack);
  const fits = (rack, n) => n >= 1 && n <= (isStorage(rack) ? STORAGE_SHELVES : RACK_FLOORS);
  const outside = (rack, entry, n) => { if (!other.has(rack)) other.set(rack, []); other.get(rack).push({ ...entry, at: n }); };
  for (const s of servers) {
    if (!s.drawn) continue;
    if (s.floor && fits(s.rack, s.floor)) spot(s.rack, s.floor).servers.push(s);
    else { outside(s.rack, { kind: "server", id: s.key, name: s.name, server: s }, s.floor || 0); s.floor = null; }
  }
  for (const [rack, list] of Object.entries(items)) for (const item of asArray(list)) {
    if (!item || item.id == null) continue;
    const n = floorNumber(item.u);
    if (fits(rack, n)) spot(rack, n).slot.push(unitEntry(item)); else outside(rack, unitEntry(item), n);
  }
  const looseCooling = [];
  for (const unit of cooling) {
    if (!unit || unit.id == null) continue;
    const n = floorNumber(unit.u), entry = coolingEntry(unit);
    if (!unit.rack || !names.has(unit.rack)) looseCooling.push({ ...entry, rack: null });
    else if (fits(unit.rack, n)) spot(unit.rack, n).slot.push(entry);
    else { looseCooling.push({ ...entry, rack: unit.rack }); outside(unit.rack, entry, n); }
  }

  // ── PDUs and KVMs ──
  const pdus = devices.filter(d => d?.kind === "pdu").map(d => {
    const status = pduStatuses[d.id] || null, figures = pduFigures(status);
    const racks = [...new Set([d.rack, ...text(d.notes).split(",").map(part => /^\s*shared:(.+?)\s*$/.exec(part)?.[1])].filter(Boolean))];
    const keep = asArray(data.maintenance?.protected?.[d.id]).map(Number);
    const outlets = devicePorts(d, status, "outlets", { state: "unknown", watts: null }).map(o => {
      const serverKey = outletOwner.get(`${d.id}:${o.number}`) || null;
      const label = isDefaultName(o.label) || isRemovedServer(o.label, hidden) ? "" : o.label;
      const known = o.state === "on" || o.state === "off";
      const kind = !known ? "unknown" : serverKey ? "server" : label ? "named" : o.watts > 0 ? "anon" : "free";
      return { n: o.number, label, serverKey, state: known ? o.state : "unknown", watts: finite(o.watts) ? o.watts : null, kind, protected: keep.includes(o.number) };
    });
    return { id: d.id, name: text(d.name) || d.id, ip: text(d.ip), model: text(d.model), device: d, status, racks, enabled: d.enabled !== false,
      reach: deviceReach(status), error: text(status?.error), maintenance: maintenanceOf(d.id), ...figures, outlets,
      free: outlets.filter(o => o.kind === "free").length, unknown: outlets.filter(o => o.kind === "unknown").length,
      on: outlets.filter(o => o.state === "on").length };
  }).sort((a, b) => byRack(a.racks[0], b.racks[0]) || natural(a.name, b.name));
  const kvms = devices.filter(d => d?.kind === "kvm").map(d => {
    const status = kvmStatuses[d.id] || null;
    const ports = devicePorts(d, status, "ports", { status: "unknown", in_use: false }).map(p => {
      const serverKey = portOwner.get(`${d.id}:${p.number}`) || null;
      const label = isDefaultName(p.label) || isRemovedServer(p.label, hidden) ? "" : p.label;
      return { n: p.number, label, serverKey, inUse: !!p.in_use, status: p.status || "unknown", source: p.status_source || "unknown" };
    });
    const served = [...new Set(ports.map(p => byKey.get(p.serverKey)?.rack).filter(rack => rack && !isStorage(rack)))].sort(natural);
    return { id: d.id, name: text(d.name) || d.id, ip: text(d.ip), model: text(d.model), rack: d.rack || null, racks: served.length ? served : [d.rack].filter(Boolean),
      device: d, status, enabled: d.enabled !== false, reach: deviceReach(status), error: text(status?.error), ports, free: ports.filter(p => !p.label).length };
  }).sort((a, b) => byRack(a.racks[0], b.racks[0]) || natural(a.name, b.name));

  // ── racks ──
  const floorsOf = (rack, count) => Array.from({ length: count }, (_, i) => {
    const n = i + 1, here = placed.get(floorKey(rack, n)) || { servers: [], slot: [] };
    const [server = null, ...more] = here.servers;
    return { key: floorKey(rack, n), rack, n, server, more, slot: here.slot, auto: here.servers.some(s => s.auto) };
  });
  const all = [...names].sort(natural);
  const racks = all.filter(name => !isStorage(name)).map(name => {
    const own = pdus.filter(p => p.racks.includes(name)), floors = floorsOf(name, RACK_FLOORS);
    return { name, floors, other: other.get(name) || [], pdus: own.map(p => p.id), kvms: kvms.filter(k => k.rack === name || k.racks.includes(name)).map(k => k.id),
      watts: sumKnown(own.map(p => p.watts)), partial: own.some(p => p.partial), shared: own.some(p => p.racks.length > 1),
      status: !own.length ? "nopdu" : own.some(p => p.reach === "offline") ? "offline" : own.every(p => p.reach === "online") ? "online" : "unknown",
      maintenance: own.some(p => p.maintenance), free: floors.filter(f => !f.server).length };
  });
  const storages = all.filter(name => isStorage(name) && (items[name] || devices.some(d => d?.rack === name) || other.has(name) || servers.some(s => s.rack === name)))
    .map(name => { const floors = floorsOf(name, STORAGE_SHELVES); return { name, floors, other: other.get(name) || [], used: floors.filter(f => f.server || f.slot.length).length }; });

  const loads = pdus.flatMap(p => p.outlets.filter(o => o.kind === "anon").map(o => ({ pduId: p.id, pduName: p.name, n: o.n, watts: o.watts }))).sort((a, b) => b.watts - a.watts);
  servers.sort((a, b) => byRack(a.rack, b.rack) || (a.floor || 99) - (b.floor || 99) || natural(a.name, b.name));
  const rackOrder = racks.map(r => r.name);
  return {
    ready: true, known, racks, storages, pdus, kvms, servers, byKey, pduById: new Map(pdus.map(p => [p.id, p])), kvmById: new Map(kvms.map(k => [k.id, k])),
    unplaced: servers.filter(s => !s.floor), looseCooling, loads,
    deviceProblems: deviceProblems(asArray(data.monitoring?.targets).filter(t => t?.removed !== true)),
    filters: FILTERS.map(f => ({ key: f.key, word: f.word, tone: f.tone || null, mark: f.mark || null, main: !!f.main, n: f.needs && !known[f.needs] ? null : servers.filter(f.test).length })),
    bands: { pdus: bandCells(pdus, rackOrder), kvms: bandCells(kvms, rackOrder) },
    totals: { watts: sumKnown(pdus.map(p => p.watts)), partial: pdus.some(p => p.partial), servers: servers.length, on: servers.filter(s => s.power.state === "on").length,
      problems: servers.filter(s => s.problem).length, freeFloors: racks.reduce((n, r) => n + r.free, 0), freeOutlets: pdus.reduce((n, p) => n + p.free, 0),
      freePorts: kvms.reduce((n, k) => n + k.free, 0), loadsWatts: sumKnown(loads.map(l => l.watts)) },
  };
}

// ── finding ──
// Everything a person may type: name, address, owner, rack and floor, outlet, console port, switch, unit, P/N, S/N.
const slotText = entry => [entry.name, entry.pn, entry.sn, entry.item?.barcode, entry.item?.model, entry.item?.mac_address, entry.item?.notes];
export const serverText = s => [s.name, s.key, s.address, s.owner, s.rack, s.floor && `floor ${s.floor}`, s.floor && isStorageRack(s.rack) && `shelf ${s.floor}`, s.switchPort, s.status.word,
  ...s.feeds.flatMap(f => [f.pduName, `outlet ${f.n}`]), ...s.ports.flatMap(p => [p.kvmName, `port ${p.n}`]), ...s.units.flatMap(slotText)]
  .filter(Boolean).join(" ").toLowerCase();
// The words of a search text, all of which must be found. "floor 2", "outlet 1" and "port 5" are one thing each, not two
// words: "outlet 1" finds neither outlet 13 nor something else with a 1 in it.
export function searchWords(q) {
  const words = [];
  const rest = text(q).toLowerCase().replace(/\b(floor|shelf|outlet|port)\s+(\d+)(?=\s|$)/g, (_, word, n) => { words.push(new RegExp(`\\b${word} ${n}(?!\\d)`)); return " "; });
  return [...rest.split(/\s+/).filter(Boolean), ...words];
}
// value: lower-case text.
export const hasWords = (value, words) => words.every(w => (typeof w === "string" ? value.includes(w) : w.test(value)));

// What the search text or the filter leaves: { servers, floors } or null when neither is set. floors: the places whose
// unit (no server there) or storage shelf holds a hit, each with the entry that was found.
export function findInMap(map, { q = "", show = "" } = {}) {
  const words = searchWords(q);
  if (words.length) {
    const hit = value => hasWords(value.filter(Boolean).join(" ").toLowerCase(), words);
    const servers = map.servers.filter(s => hasWords(serverText(s), words));
    const floors = [];
    for (const place of [...map.racks, ...map.storages]) for (const floor of place.floors) {
      if (floor.server && servers.includes(floor.server)) continue;
      const entry = floor.slot.find(e => hit([...slotText(e), place.name, `shelf ${floor.n}`, `floor ${floor.n}`]));
      if (entry) floors.push({ floor, entry });
    }
    return { servers, floors };
  }
  const filter = FILTERS.find(f => f.key === show);
  return filter ? { servers: map.servers.filter(filter.test), floors: [] } : null;
}

// ── what needs a look ──
// The servers with a problem of their own (monitorAttention.js), and the PDUs and KVMs with one: a check that failed
// (with the servers it hides), no answer now, or an answer that is an error (a rejected sign-in). Each device once. A
// device that was not read yet, or whose request failed on Lab Manager's side, is no problem of the device.
export const serversNeedLook = map => map.servers.filter(s => s.problem);
export const needLookText = (n, read = true) => (n ? `${many(n, "server")} ${n === 1 ? "needs" : "need"} a look` : read ? "Every server is fine" : "The ping monitors are not read yet");
// The free outlets of a PDU in words. With no reading at all nothing is known to be free.
export const freeText = pdu => (pdu.unknown === pdu.outlets.length ? `${many(pdu.outlets.length, "outlet")}, none with a reading`
  : `${pdu.free} of ${many(pdu.outlets.length, "outlet")} free${pdu.unknown ? `, ${pdu.unknown} without a reading` : ""}`);
export function devicesNeedLook(map) {
  const rows = map.deviceProblems.map(p => ({ id: p.device_id, name: p.device_name, text: p.detail || "", servers: p.servers.length }));
  for (const d of [...map.pdus, ...map.kvms]) {
    if (!["offline", "error"].includes(d.reach) || !d.enabled || rows.some(r => r.id === d.id)) continue;
    rows.push({ id: d.id, name: d.name, text: "", servers: 0 });
  }
  // Red when it does not answer, amber for anything else; the device's own words come after what they mean.
  const byId = id => map.pduById.get(id) || map.kvmById.get(id) || null;
  return rows.map(row => {
    const d = byId(row.id), down = d?.reach === "offline", why = d?.error || row.text;
    const means = down ? "Not reachable" : d?.reach === "error" ? (d.device?.kind === "kvm" ? "Its sign-in failed" : "It answers with an error") : "";
    return { ...row, text: means && why ? `${means}: ${why}` : means || why || "Its check failed", tone: down ? "bad" : "warn", mark: down ? "down" : "error" };
  });
}

// Why a server is in a result: the unit the text found, else its status or what needs a look.
export function whyFound(server, q = "") {
  const words = searchWords(q).filter(w => typeof w === "string"), has = value => !!value && words.some(w => String(value).toLowerCase().includes(w));
  const unit = words.length && !has(server.name) ? server.units.find(u => has(u.name) || has(u.pn) || has(u.sn)) : null;
  if (unit) return { text: [unit.name, has(unit.sn) ? `S/N ${unit.sn}` : unit.pn ? `P/N ${unit.pn}` : ""].filter(Boolean).join(", "), tone: null };
  const own = ["bad", "warn"].includes(server.status.tone);
  return { text: own || !server.problem ? server.status.detail : server.reasons[0], tone: own ? server.status.tone : server.problem ? "warn" : null };
}
