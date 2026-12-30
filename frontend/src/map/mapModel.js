// The Lab page's picture of the lab: racks with their floors, the storage shelves, the PDUs and the KVMs, and every
// server with one status. Pure (no React, no DOM): the map, the table, the details band, the Power page, the Consoles
// page and the tests all read this one model, so two screens can never tell two stories.
//
// data: the window provider's data (window/CONTRACT.md). Nothing here guesses: a reading that is missing stays
// "no reading" (null), never 0, and a total that misses a part says so (partial).
import { attentionReasons, deviceProblems } from "../monitorAttention.js";
import { buildRecord } from "../server/serverRecord.js";
import { rackNames, deviceReach } from "../lab/labIndex.js";
import { MAIN_STORAGE } from "../api/inventory.js";
import { serverIdentity } from "../api/locations.js";
import { withoutRemovedStatuses, isRemovedServer } from "../api/removedServers.js";
import { assignedOf } from "../api/assignments.js";
import { foundUse, sentenceOf, STATES, useOf, wordsOf } from "../api/serverUse.js";
import { burnText, foundImage, imageOf, wordsOf as imageWords } from "../api/serverImages.js";
import { placeWord, RACK_FLOORS, rackLabel, STORAGE_SHELVES, setStorageRacks, storageRacksFromDevices } from "../components/racks/floors.js";
import { isFreeOutletLabel, isSpareLabel } from "../components/racks/serverMove.js";
import { stamp } from "../monitor/time.js";
import { sumKnown } from "../power.js";
import { unitTypeText } from "../units/unitModel.js";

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
export const shortPdu = name => text(name).replace(/^PDU[-_\s]*/i, "") || text(name);      // "Rack-05", where the common word only costs room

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
// timeZone: the lab's, when the monitor service named it.
export function serverStatus({ power, monitor, read = true, timeZone = undefined, now = Date.now() }) {
  const on = power?.state === "on" ? "; its outlet is on" : "";
  if (power?.state === "off") return { key: "off", word: "Off", tone: "idle", mark: "off", detail: `${power.where} is off` };
  if (!read) return { key: "unread", word: "Not read yet", tone: "idle", mark: "none", detail: "The ping monitors are not read yet" };
  if (!monitor) return { key: "unmonitored", word: "Not monitored", tone: "idle", mark: "none", detail: "No ping monitor checks this server" };
  const checked = stamp(monitor.checked_at, { timeZone, now }), at = checked && ` at ${checked}`;
  switch (monitor.status) {
    case "up": return { key: "up", word: "Up", tone: "ok", mark: "up", brief: `Answered${at}`,
      detail: `Answered ping${at}${finite(monitor.rtt_ms) ? ` in ${monitor.rtt_ms < 1 ? monitor.rtt_ms.toFixed(1) : Math.round(monitor.rtt_ms)} ms` : ""}` };
    // Since when it is silent, not when it was asked last: a server that died a month ago is not one that died now.
    case "down": return { key: "down", word: "No reply", tone: "bad", mark: "down",
      detail: `No reply, ${monitor.last_up_at ? `last answered ${stamp(monitor.last_up_at, { timeZone, now })}` : "never answered"}${on}` };
    case "error": return { key: "error", word: "Check failed", tone: "warn", mark: "error",
      detail: `${monitor.host || "Its address"} could not be checked${text(monitor.detail) ? `: ${text(monitor.detail).replace(/[.\s]+$/, "")}` : at}` };
    case "stale": return { key: "stale", word: "Check overdue", tone: "warn", mark: "error", detail: `Last ping check${at || " unknown"}; the next one is overdue` };
    case "paused": return { key: "paused", word: "Paused", tone: "idle", mark: "none", detail: "Its ping monitor is paused" };
    case "unconfigured": return { key: "noaddr", word: "No address", tone: "warn", mark: "noaddr", detail: "No address to ping yet" };
    default: return monitor.host ? { key: "pending", word: "Awaiting check", tone: "idle", mark: "none", detail: "Not checked yet" }
      : { key: "noaddr", word: "No address", tone: "warn", mark: "noaddr", detail: "No address to ping yet" };
  }
}

// While an image is burnt on it a server is silent for a while, and that is no fault.
const burningStatus = (burn, options) => ({ key: "burning", word: "Burning", tone: "idle", mark: "none", detail: burnText(burn, options), brief: `Burning ${burn.image}` });

// A server's feeds as one reading: on when any feed is on, "cycling" while one is being power-cycled and none is on, off only
// when every one is off (a feed without a reading may still be live); watts of the feeds that report (null when none does).
// partial: the watts miss a feed that is not off; off: how many of its feeds are off while the server as a whole is not.
function powerOf(feeds) {
  if (!feeds.length) return { state: "none", watts: null, partial: false, off: 0, where: "" };
  const off = feeds.filter(f => f.state === "off").length;
  const state = ["on", "cycling"].find(is => feeds.some(f => f.state === is)) || (off === feeds.length ? "off" : "unknown");
  const shown = feeds.find(f => f.state === state) || feeds[0], watts = sumKnown(feeds.map(f => f.watts));
  return { state, watts, partial: watts != null && feeds.some(f => f.state !== "off" && f.watts == null),
    off: ["on", "unknown"].includes(state) ? off : 0, where: `${shown.pduName} outlet ${shown.n}` };
}
// "46 W" ("46 W+" when a feed gave no reading), "Off", "1 of 2 feeds off", "No outlet", or "No reading" when no PDU
// reported this server's outlet, whatever number came with it. "Reading": its PDU was asked and has not answered yet.
export const wattsText = ({ power, feeds }) => (power.state === "off" ? "Off" : power.state === "cycling" ? "Cycling" : power.state === "none" ? "No outlet"
  : power.off ? `${power.off} of ${feeds.length} feeds off` : power.waiting ? "Reading" : power.state === "unknown" || power.watts == null ? "No reading" : `${Math.round(power.watts)} W${power.partial ? "+" : ""}`);
// Its outlets in the map and the table: the number alone while its PDU is the one of its rack, else with the PDU, so
// nobody pulls the outlet with the same number beside the server. away: a feed of a PDU that does not serve its rack.
// text: for a column that is called Outlet; long: where nothing else says what the number is.
export function feedWords({ rack, feeds }) {
  const away = feeds.some(f => f.away), own = !!rack && !away && new Set(feeds.map(f => f.pduId)).size === 1;
  const text = feeds.map(f => (own ? f.n : `${shortPdu(f.pduName)} ${f.n}`)).join(", ");
  return { away, own, text, long: own ? `Outlet ${text}` : feeds.length === 1 ? `${shortPdu(feeds[0].pduName)} outlet ${feeds[0].n}` : text };
}

// ── one PDU's figures ── (estimates as before: 16 A per inlet; the current is measured at the inlet when it can be)
export function pduFigures(status) {
  const live = status?.reachable === true;
  const volts = live ? status.inlet_voltage ?? null : null;
  const base = volts > 0 ? volts : FALLBACK_VOLTS;
  // An outlet that is off draws nothing, also when the PDU sends no number for it: then the total misses nothing.
  const silent = live ? asArray(status.outlets).filter(o => o.watts == null) : [], off = silent.length > 0 && silent.every(o => o.state === "off");
  const complete = live && (status.watts_complete === true || off);
  const watts = live ? status.total_watts ?? (off ? 0 : null) : null;
  const inlets = live ? asArray(status.inlet_readings) : [];
  const measured = inlets.length > 0 && inlets.every(i => i.current != null);
  const amps = measured ? inlets.reduce((sum, i) => sum + i.current, 0) : complete && watts != null ? watts / base : null;
  return { watts, partial: !complete, volts, amps, ampsEstimated: !measured, ratedAmps: RATED_AMPS, maxWatts: RATED_AMPS * base,
    load: amps == null ? null : amps / RATED_AMPS, headroomAmps: amps == null ? null : Math.max(0, RATED_AMPS - amps),
    temperature: live ? status.temperature ?? null : null, humidity: live ? status.humidity ?? null : null, leak: live ? status.leak_detected ?? null : null };
}

// What a PDU itself reports as wrong: water, heat, a load near its limit (the Power page's limits).
export const HOT = 35, FULL = 0.8;
export function pduAlarm(d) {
  if (d.leak === true) return { word: "Water leak", tone: "bad" };
  if (d.temperature > HOT) return { word: `${d.temperature} °C`, tone: "bad" };
  return d.load > FULL ? { word: `${Math.round(d.load * 100)} % load`, tone: "bad" } : null;
}
export const alarmText = alarm => (alarm.word === "Water leak" ? "It reports a water leak" : `It reports ${alarm.word}`);

// What is wrong with a PDU or a KVM, in a word or two for the map, or null. A request of Lab Manager itself that failed
// is "No reading": it says nothing about the device. "Reading": the page asked it and waits for the first answer.
export function deviceTrouble(d) {
  if (d.maintenance) return { word: "Maintenance", tone: "warn" };
  if (!d.enabled) return { word: "Disabled", tone: null };
  switch (d.reach) {
    case "online": return pduAlarm(d);
    case "unknown": return { word: "Reading", tone: null };
    case "offline": return { word: "Offline", tone: "bad" };
    case "error": return { word: d.device?.kind === "kvm" ? "Sign-in failed" : "Error", tone: "warn" };
    default: return { word: "No reading", tone: "warn" };
  }
}

// owner: the unit's own. It counts only where no server stands (unitOwner.js), so beside one floorsOf puts the server's.
const unitEntry = (item, owners = null) => ({ kind: "unit", id: String(item.id), name: text(item.name) || String(item.id), type: text(item.type) || "other",
  pn: text(item.part_number), sn: text(item.serial_number) || text(item.barcode), owner: text(owners?.[`item:${item.id}`]), item });
const coolingEntry = unit => ({ kind: "cooling", id: String(unit.id), name: text(unit.name) || "Cooling unit", type: "cooling", pn: "", sn: "", owner: "", item: unit });
// All that is known of a unit, a line each: the tooltip of its slot, which has room for its name, P/N and S/N only.
export const unitTip = ({ kind, name, type, pn, sn, owner, item }) => [name, kind === "cooling" ? "Cooling unit" : unitTypeText(type), ...[["P/N", pn], ["S/N", sn], ["Model", text(item?.model)], ["MAC", text(item?.mac)],
  ["Position", text(item?.shelf_position)], ["Owner", owner]].filter(([, value]) => value).map(pair => pair.join(" "))].join("\n");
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

const EMPTY = { ready: false, known: { devices: false, monitoring: false, owners: false, assigned: false, units: false, power: false, use: null }, racks: [], storages: [], pdus: [], kvms: [], servers: [], byKey: new Map(), pduById: new Map(), kvmById: new Map(), rackIds: new Map(),
  unplaced: [], looseCooling: [], loads: [], deviceProblems: [], filters: [], bands: { pdus: [], kvms: [] },
  totals: { watts: null, partial: true, servers: 0, on: 0, problems: 0, freeFloors: 0, freeOutlets: 0, freePorts: 0, loadsWatts: null } };

// Who uses a server over SSH (api/serverUse.js) as the map, the table and the filters say it: nothing about one that is
// switched off, or that an image is being burnt on: its last reading tells of the time before.
export const seenUse = s => (s.use && s.power.state !== "off" && !s.image?.burn ? s.use : null);

// The status line's filters, in their order. main: always shown; some: shown as soon as there is one; the others are in
// its More menu. needs, also: what must have been read before their number is known (null until then, never 0). one: what a
// single server of it is called, when its word is a noun; brief: its word where there is little room.
// The SSH use is an option: while it is off its filters are gone.
const used = (key, state, more) => ({ key, word: STATES[state].filter, needs: "use", test: s => seenUse(s)?.state === state, ...more });
export const FILTERS = [
  { key: "down", word: "no reply", tone: "bad", mark: "down", main: true, needs: "monitoring", test: s => s.status.key === "down" },
  { key: "error", word: "check failed", tone: "warn", mark: "error", main: true, needs: "monitoring", test: s => ["error", "stale"].includes(s.status.key) },
  { key: "noaddr", word: "no address", tone: "warn", mark: "noaddr", main: true, needs: "monitoring", test: s => s.status.key === "noaddr" },
  { key: "noreading", word: "no power reading", main: true, needs: "power", test: s => s.power.state === "unknown" },
  { key: "off", word: "off", mark: "off", some: true, needs: "power", test: s => s.power.state === "off" || s.power.off > 0 },
  { key: "assigned", word: "assigned", some: true, needs: "assigned", test: s => !!s.assigned },
  used("inuse", "in_use", { some: true }),
  used("job", "running", { some: true, brief: n => (n === 1 ? "job" : "jobs") }),
  used("free", "free", { some: true, also: "assigned", one: "free server", brief: () => "free", test: s => seenUse(s)?.state === "free" && !s.assigned }),
  { key: "maint", word: "in maintenance", test: s => s.maintenance },
  { key: "noowner", word: "no owner", needs: "owners", test: s => s.noOwner },
  { key: "nokvm", word: "no console port", test: s => !s.ports.length },
  { key: "unmonitored", word: "not monitored", needs: "monitoring", test: s => ["unmonitored", "paused"].includes(s.status.key) },
  { key: "unplaced", word: "not on a floor", test: s => !s.floor },
  used("idle", "idle"),
  used("nossh", "unknown"),
];
// How many servers a filter leaves: null while that is not known yet, 0 when there is no such filter.
export const leftBy = (map, show) => { const f = map.filters.find(x => x.key === show); return f ? f.n : show && map.known.use === false ? 0 : null; };

// -> { ready, known, racks, storages, pdus, kvms, servers, byKey, pduById, kvmById, unplaced, looseCooling, loads,
//      deviceProblems, filters, bands, totals }. known: which of the lists were read (a list that was not is no answer);
//      known.use: the option is on, false when it is off. admin / operate decide only whether an address is searchable and shown.
export function buildMap(data, { operate = false } = {}) {
  if (!data || data.locations == null) return EMPTY;
  const devices = asArray(data.devices);
  const storageNames = storageRacksFromDevices(devices);
  setStorageRacks(storageNames);              // floors.js answers by rack type from here on
  const hidden = data.hidden;
  const known = { devices: data.devicesRead !== false, monitoring: data.monitoring != null, owners: data.owners != null, assigned: data.assigned != null, units: data.rackItems != null, power: false, use: data.use == null ? null : data.use.enabled === true };
  const timeZone = text(data.monitoring?.timezone) || undefined;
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
    const image = imageOf(data.images, record.name, { hasAddress: !known.monitoring || !!monitor?.host, timeZone }), burn = image?.burn, sw = record.switch?.value, assigned = assignedOf(data.assigned, key);
    const use = useOf(data.use, record.name, !!monitor?.host, !!assigned || !known.assigned || !!burn);      // it is being burnt, or not known whether somebody has it: not called free
    const server = {
      key, name: record.name, record, owner: text(record.owner?.value), assigned, rack: drawn?.rack || record.rack || null,
      floor: drawn && Number.isInteger(drawn.u) && drawn.u >= 1 ? drawn.u : null, auto: !!drawn?.auto, drawn: !!drawn,
      feeds, ports, power, monitor, image,
      status: burn ? burningStatus(burn, { timeZone }) : serverStatus({ power, monitor, read: known.monitoring, timeZone }), reasons: burn ? [] : attentionReasons(monitor),
      maintenance: feeds.some(f => !!maintenanceOf(f.pduId)),
      switchPort: sw ? `${sw.switch}${sw.port ? `:${sw.port}` : ""}` : "",
      address: operate ? text(monitor?.host) : "", use: use && { ...use, text: sentenceOf(use, { timeZone }) },
      units: record.units.map(item => unitEntry(item)),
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
  // Main storage is a rack only through the units in it, so it keeps its place while the units are not read.
  const names = new Set([...rackNames(data), ...servers.filter(s => s.drawn).map(s => s.rack), ...(known.units ? [] : [MAIN_STORAGE])]);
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
  // Of several servers on one floor the first in the rack's saved order stands for it, then the first by name: its owner
  // is the owner of the units there, as in their windows (units/unitModel.js floorServer).
  const turn = s => { const at = asArray(data.rackOrder?.[s.rack]).findIndex(id => s.record.dcim_ids.includes(id)); return at < 0 ? 1e9 : at; };
  for (const here of placed.values()) here.servers.sort((a, b) => turn(a) - turn(b));
  for (const [rack, list] of Object.entries(items)) for (const item of asArray(list)) {
    if (!item || item.id == null) continue;
    const n = floorNumber(item.u);
    const entry = unitEntry(item, data.owners);
    if (fits(rack, n)) spot(rack, n).slot.push(entry); else outside(rack, entry, n);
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
      const label = isFreeOutletLabel(o.label) || isRemovedServer(o.label, hidden) ? "" : o.label;
      const known = ["on", "off", "cycling"].includes(o.state), spare = isSpareLabel(o.label);
      // anon: on without a name, and it draws power or nobody can say that it draws none. dark: off (or being cycled) and
      // without a name: somebody switched it off, so nobody can say that nothing hangs on it.
      const kind = !known ? "unknown" : serverKey ? "server" : label ? "named" : o.watts > 0 || (o.state === "on" && !finite(o.watts) && !spare) ? "anon" : o.state !== "on" && !spare ? "dark" : "free";
      return { n: o.number, label, serverKey, state: known ? o.state : "unknown", watts: finite(o.watts) ? o.watts : null, kind, protected: keep.includes(o.number) };
    });
    return { id: d.id, name: text(d.name) || d.id, ip: text(d.ip), model: text(d.model), device: d, status, racks, enabled: d.enabled !== false,
      reach: deviceReach(status), error: text(status?.error), maintenance: maintenanceOf(d.id), ...figures, outlets,
      free: outlets.filter(o => o.kind === "free").length, dark: outlets.filter(o => o.kind === "dark").length, unknown: outlets.filter(o => o.kind === "unknown").length,
      on: outlets.filter(o => o.state === "on").length };
  }).sort((a, b) => byRack(a.racks[0], b.racks[0]) || natural(a.name, b.name));
  const kvms = devices.filter(d => d?.kind === "kvm").map(d => {
    const status = kvmStatuses[d.id] || null;
    const ports = devicePorts(d, status, "ports", { status: "unknown", in_use: false }).map(p => {
      const serverKey = portOwner.get(`${d.id}:${p.number}`) || null;
      const label = isFreeOutletLabel(p.label) || isRemovedServer(p.label, hidden) ? "" : p.label;
      return { n: p.number, label, serverKey, inUse: !!p.in_use, status: p.status || "unknown", source: p.status_source || "unknown" };
    });
    const served = [...new Set(ports.map(p => byKey.get(p.serverKey)?.rack).filter(rack => rack && !isStorage(rack)))].sort(natural);
    return { id: d.id, name: text(d.name) || d.id, ip: text(d.ip), model: text(d.model), rack: d.rack || null, racks: served.length ? served : [d.rack].filter(Boolean),
      device: d, status, enabled: d.enabled !== false, reach: deviceReach(status), error: text(status?.error), ports, free: ports.filter(p => !p.label).length };
  }).sort((a, b) => byRack(a.racks[0], b.racks[0]) || natural(a.name, b.name));

  known.power = pdus.every(p => !p.enabled || p.reach !== "unknown");       // every PDU answered, or failed to
  const serves = new Map(pdus.map(p => [p.id, p.racks])), asked = new Set(pdus.filter(p => p.enabled && p.reach === "unknown").map(p => p.id));
  for (const s of servers) {
    for (const f of s.feeds) f.away = !!s.rack && !serves.get(f.pduId)?.includes(s.rack);
    s.power.waiting = s.power.state === "unknown" && s.feeds.every(f => asked.has(f.pduId));      // the first reading is under way: no fault
  }

  // ── racks ──
  const floorsOf = (rack, count) => Array.from({ length: count }, (_, i) => {
    const n = i + 1, here = placed.get(floorKey(rack, n)) || { servers: [], slot: [] };
    const [server = null, ...more] = here.servers, slot = server ? here.slot.map(e => ({ ...e, owner: server.owner })) : here.slot;
    return { key: floorKey(rack, n), rack, n, server, more, slot, auto: here.servers.some(s => s.auto) };
  });
  const all = [...names].sort(natural);
  const racks = all.filter(name => !isStorage(name)).map(name => {
    const own = pdus.filter(p => p.racks.includes(name)), floors = floorsOf(name, RACK_FLOORS);
    return { name, floors, other: other.get(name) || [], pdus: own.map(p => p.id), kvms: kvms.filter(k => k.rack === name || k.racks.includes(name)).map(k => k.id),
      watts: sumKnown(own.map(p => p.watts)), partial: own.some(p => p.partial), shared: own.some(p => p.racks.length > 1),
      status: !own.length ? "nopdu" : own.some(p => p.reach === "offline") ? "offline" : own.every(p => p.reach === "online") ? "online" : "unknown",
      maintenance: own.some(p => p.maintenance), free: floors.filter(f => !f.server).length };
  });
  const storages = all.filter(name => isStorage(name) && (!known.units || items[name] || devices.some(d => d?.rack === name) || other.has(name) || servers.some(s => s.rack === name)))
    .map(name => { const floors = floorsOf(name, STORAGE_SHELVES); return { name, floors, other: other.get(name) || [], used: known.units ? floors.filter(f => f.server || f.slot.length).length : null }; });

  const loads = pdus.flatMap(p => p.outlets.filter(o => o.kind === "anon").map(o => ({ pduId: p.id, pduName: p.name, n: o.n, watts: o.watts }))).sort((a, b) => (b.watts || 0) - (a.watts || 0));
  servers.sort((a, b) => byRack(a.rack, b.rack) || (a.floor || 99) - (b.floor || 99) || natural(a.name, b.name));
  const rackOrder = racks.map(r => r.name);
  return {
    ready: true, known, racks, storages, pdus, kvms, servers, byKey, pduById: new Map(pdus.map(p => [p.id, p])), kvmById: new Map(kvms.map(k => [k.id, k])), rackIds: new Map(devices.filter(d => d?.kind === "rack" && d.rack).map(d => [d.id, d.rack])),
    unplaced: servers.filter(s => !s.floor), looseCooling, loads,
    deviceProblems: deviceProblems(asArray(data.monitoring?.targets).filter(t => t?.removed !== true)),
    filters: FILTERS.filter(f => f.needs !== "use" || known.use).map(f => {
      const n = [f.needs, f.also].some(list => list && !known[list]) ? null : servers.filter(f.test).length;
      return { key: f.key, word: n === 1 && f.one ? f.one : f.word, brief: f.brief?.(n) || null, tone: f.tone || null, mark: f.mark || null, main: !!f.main, some: !!f.some, n };
    }),
    bands: { pdus: bandCells(pdus, rackOrder), kvms: bandCells(kvms, rackOrder) },
    totals: { watts: sumKnown(pdus.map(p => p.watts)), partial: pdus.some(p => p.partial), servers: servers.length, on: servers.filter(s => s.power.state === "on").length,
      problems: servers.filter(s => s.problem).length, freeFloors: racks.reduce((n, r) => n + r.free, 0), freeOutlets: pdus.reduce((n, p) => n + p.free, 0),
      freePorts: kvms.reduce((n, k) => n + k.free, 0), loadsWatts: sumKnown(loads.map(l => l.watts)) },
  };
}

// ── finding ──
// Everything a person may type: name, address, owner, rack and floor, outlet, console port, switch, unit, P/N, S/N, who
// uses it over SSH, and its PXE image.
// Main storage is found by its name and by its key, "Storage-Main".
const rackWords = rack => (rackLabel(rack) === rack ? rack : `${rackLabel(rack)} ${rack}`);
const slotText = entry => [entry.name, entry.pn, entry.sn, entry.owner, entry.kind === "cooling" && "cooling unit", entry.item?.barcode, entry.item?.model, entry.item?.serial_number, entry.item?.mac, entry.item?.notes];
export const serverText = s => [s.name, s.key, s.address, s.owner, s.assigned && `assigned to ${s.assigned.name} ${s.assigned.note}`, rackWords(s.rack), s.floor && `${placeWord(s.rack)} ${s.floor}`, s.switchPort, s.status.word, ...(seenUse(s) ? [s.use.word, ...wordsOf(s.use)] : []), ...(s.image ? imageWords(s.image) : []),
  ...s.feeds.flatMap(f => [f.pduName, `outlet ${f.n}`, f.label]), ...s.ports.flatMap(p => [p.kvmName, `port ${p.n}`, p.label]), ...s.units.flatMap(slotText)]
  .filter(Boolean).join(" ").toLowerCase();
// The words of a search text, all of which must be found. "floor 2", "outlet 1" and "port 5" are one thing each, not two
// words: "outlet 1" finds neither outlet 13 nor something else with a 1 in it. "rack 4", "pdu4" and "kvm 1" are Rack-04,
// PDU-Rack-04 and KVM-Unit-1; "pdu 7" is also PDU-Rack-06/07.
export function searchWords(q) {
  const words = [], one = pattern => { words.push(new RegExp(pattern, "u")); return " "; };
  const rest = text(q).toLowerCase().replace(/\b(floor|shelf|outlet|port)\s+(\d+)(?=\s|$)/g, (_, word, n) => one(`\\b${word} ${n}(?!\\d)`))
    .replace(/(?<![^\s])(rack|pdu|kvm)\s*0*(\d+)(?=\s|$)/g, (_, word, n) => one(`\\b${word}[\\p{L}\\-_ ]*(?:\\d+/)*0*${n}(?!\\d)`));
  return [...rest.split(/\s+/).filter(Boolean), ...words];
}
// value: lower-case text.
export const hasWords = (value, words) => words.every(w => (typeof w === "string" ? value.includes(w) : w.test(value)));

// Which of several units on a floor is meant, in an address ("&unit=") and in a selection; that one comes first.
export const unitRef = entry => (entry.kind === "unit" ? entry.id : `${entry.kind}:${entry.id}`);
export const unitFirst = (slot, ref) => (ref ? [...slot].sort((a, b) => (unitRef(b) === ref) - (unitRef(a) === ref)) : slot);
// The unit that a selection names (ref) and that is not among these entries any more: { floor } where it stands now, or {}
// when it stands on no floor or was deleted. null: it is here, or none is named. No other unit is ever shown in its place.
export function unitAway(map, entries, ref) {
  if (!ref || entries.some(e => unitRef(e) === ref)) return null;
  const floor = [...map.racks, ...map.storages].flatMap(r => r.floors).find(f => f.slot.some(e => unitRef(e) === ref));
  return floor ? { floor } : {};
}
// A unit beside others: its S/N (or P/N) where another one has the same name.
export const unitName = (entry, all) => (all.some(e => e !== entry && e.name === entry.name) && (entry.sn || entry.pn) ? `${entry.name}, ${entry.sn ? `S/N ${entry.sn}` : `P/N ${entry.pn}`}` : entry.name);

// What the search text or the filter leaves, or null when neither is set: { servers, floors, others, units }.
//   floors   every unit that was found and whose server was not: { floor, entry }
//   units    server key -> the unit on its floor that the text means, when that is not the first one there
//   others   racks, PDUs, KVMs, units and cooling units saved on no floor, and outlets and ports whose name is no
//            server's: { id, kind, name, detail, place, target, exact }. target: what a click selects or opens.
export function findInMap(map, { q = "", show = "" } = {}) {
  const words = searchWords(q);
  if (words.length) {
    const hit = value => hasWords(value.filter(Boolean).join(" ").toLowerCase(), words);
    const servers = map.servers.filter(s => hasWords(serverText(s), words));
    const floors = [], others = [], units = new Map(), typed = bare(q), kind = /^\s*(rack|pdu|kvm)\s*\d+\s*$/i.exec(q)?.[1].toLowerCase();      // "pdu 4" means that PDU
    const add = (row, more = []) => { if (hit([row.name, row.detail, row.place, ...more])) others.push({ ...row, exact: bare(row.name) === typed || (row.kind === kind && hit([row.name])) }); };
    for (const place of [...map.racks, ...map.storages]) for (const floor of place.floors) {
      const has = e => hit([...slotText(e), rackWords(place.name), `${placeWord(place.name)} ${floor.n}`, floor.server?.name]);
      if (floor.server && servers.includes(floor.server)) { const at = floor.slot.findIndex(has); if (at > 0) units.set(floor.server.key, floor.slot[at]); }
      else for (const entry of floor.slot) if (has(entry)) floors.push({ floor, entry });
    }
    for (const r of [...map.racks, ...map.storages]) add({ id: `rack:${r.name}`, kind: "rack", name: rackLabel(r.name), detail: "", note: rackLine(r), place: "", target: { kind: "rack", id: r.name } }, [r.name]);
    for (const d of [...map.pdus, ...map.kvms]) add({ id: `dev:${d.id}`, kind: d.device.kind, name: d.name, detail: d.ip, note: d.outlets ? freeText(d) : portsText(d), place: racksText(d), target: { kind: "dev", id: d.id } },
      [d.device.kind, d.model, d.device.notes]);
    for (const [list, word] of [[map.pdus, "outlet"], [map.kvms, "port"]]) for (const d of list) for (const p of d.outlets || d.ports)
      if (p.label && !p.serverKey) add({ id: `${word}:${d.id}:${p.n}`, kind: word, name: p.label, detail: `${d.name} ${word} ${p.n}`, place: racksText(d), target: { kind: "dev", id: d.id, port: p.n } });
    const loose = [...[...map.racks, ...map.storages].flatMap(r => r.other.map(entry => ({ ...entry, rack: r.name }))), ...map.looseCooling.filter(c => !c.rack)];
    for (const entry of loose) if (entry.kind !== "server") add({ id: `${entry.kind}:${entry.id}`, kind: entry.kind, name: entry.name, detail: entry.sn || entry.pn, place: rackLabel(entry.rack) || "Not on a rack",
      target: { kind: entry.kind, id: entry.id } }, [...slotText(entry), entry.rack]);
    return { servers, floors, others, units };
  }
  const filter = FILTERS.find(f => f.key === show && (f.needs !== "use" || map.known.use));
  return filter ? { servers: map.servers.filter(filter.test), floors: [], others: [], units: new Map() } : null;
}
// The results in the order they are listed, one row each: { id, kind, target, server | floor, entry | other }. First what
// was typed by its whole name, then the servers, the rest, and the units without a server.
export function foundRows(found) {
  if (!found) return [];
  const meant = entry => (entry ? { unit: unitRef(entry) } : {});
  const servers = found.servers.map(server => ({ id: `server:${server.key}`, kind: "server", server, target: { kind: "server", id: server.key, ...meant(found.units?.get(server.key)) } }));
  const others = found.others.map(other => ({ id: other.id, kind: other.kind, other, target: other.target }));
  const units = found.floors.map(({ floor, entry }) => { const one = floor.slot.length > 1 ? meant(entry) : {}; return { id: ["floor", floor.key, one.unit].filter(Boolean).join(":"), kind: "place", floor, entry, target: { kind: "floor", id: floor.key, ...one } }; });
  return [...others.filter(r => r.other.exact), ...servers, ...others.filter(r => !r.other.exact), ...units];
}
// "3 servers, 1 PDU for “rack-04”": what was found, counted by kind, in the order of the rows.
const KIND_WORDS = { server: "server", unit: "unit", cooling: "cooling unit", rack: "rack", pdu: "PDU", kvm: "KVM", outlet: "outlet", port: "port" };
export function foundTitle(rows, q) {
  const counts = new Map();
  for (const r of rows) { const kind = r.kind === "place" ? r.entry.kind : r.kind; counts.set(kind, (counts.get(kind) || 0) + 1); }
  return `${counts.size ? [...counts].map(([kind, n]) => many(n, KIND_WORDS[kind] || kind)).join(", ") : "Nothing found"} for “${text(q)}”`;
}
const bare = value => text(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");      // "PDU rack 04" is PDU-Rack-04
// "Rack-06 and Rack-07"; from three on, racks that follow each other are "Rack-01 to Rack-04".
export function racksText(d) {
  const racks = d.racks.map(rackLabel), at = racks.map(name => /^(.*?)(\d+)$/.exec(name));
  const row = racks.length > 2 && at.every((m, i) => m && m[1] === at[0][1] && Number(m[2]) === Number(at[0][2]) + i);
  return row ? `${racks[0]} to ${racks.at(-1)}` : racks.join(racks.length > 2 ? ", " : " and ") || "No rack";
}
// A rack or a storage in a list: how many servers it has, how many shelves are used.
const rackLine = r => (r.used !== undefined ? r.used == null ? "" : `${r.used} of ${r.floors.length} shelves used` : `${many(r.floors.reduce((n, f) => n + (f.server ? 1 + f.more.length : 0), 0), "server")}, ${r.free ? many(r.free, "free floor") : "no free floor"}`);

// ── what needs a look ──
// The servers with a problem of their own (monitorAttention.js), and the PDUs and KVMs with one: a check that failed
// (with the servers it hides), no answer now, or an answer that is an error (a rejected sign-in). Each device once. A
// device that was not read yet, or whose request failed on Lab Manager's side, is no problem of the device.
export const serversNeedLook = map => map.servers.filter(s => s.problem);
export const needLookText = (n, read = true) => (n ? `${many(n, "server")} ${n === 1 ? "needs" : "need"} a look` : read ? "Every server is fine" : "The ping monitors are not read yet");
// The free outlets of a PDU in words. With no reading at all nothing is known to be free.
export const freeText = pdu => (pdu.unknown === pdu.outlets.length ? `${many(pdu.outlets.length, "outlet")}, none with a reading`
  : [`${pdu.free} of ${many(pdu.outlets.length, "outlet")} free`, pdu.dark && `${pdu.dark} off without a name`, pdu.unknown && `${pdu.unknown} without a reading`].filter(Boolean).join(", "));
// The ports of a KVM: a used one has a name (a server), whether somebody has its console open or not.
export const portsText = kvm => (!kvm.ports.length ? "Its ports are not known yet" : kvm.free ? `${kvm.free} of ${many(kvm.ports.length, "port")} free` : `${many(kvm.ports.length, "port")}, none free`);
export function devicesNeedLook(map) {
  const rows = map.deviceProblems.map(p => ({ id: p.device_id, name: p.device_name, text: p.detail || "", servers: p.servers.length }));
  for (const d of [...map.pdus, ...map.kvms]) {
    if (!["offline", "error"].includes(d.reach) || !d.enabled || rows.some(r => r.id === d.id)) continue;
    rows.push({ id: d.id, name: d.name, text: "", servers: 0 });
  }
  // A PDU that answers and reports water, heat or a load near its limit.
  for (const d of map.pdus) {
    const alarm = d.enabled && d.reach === "online" && !rows.some(r => r.id === d.id) && pduAlarm(d);
    if (alarm) rows.push({ id: d.id, name: d.name, alarm: alarmText(alarm), servers: map.servers.filter(s => s.feeds.some(f => f.pduId === d.id)).length });
  }
  // Red when it does not answer, amber for anything else; the device's own words come after what they mean.
  const byId = id => map.pduById.get(id) || map.kvmById.get(id) || null;
  return rows.map(row => {
    if (row.alarm) return { id: row.id, name: row.name, servers: row.servers, text: row.alarm, tone: "bad", mark: "error" };
    const d = byId(row.id), down = d?.reach === "offline", why = d?.error || row.text;
    const means = down ? "Does not answer" : d?.reach === "error" ? (d.device?.kind === "kvm" ? "Its sign-in failed" : "It answers with an error") : "";
    return { ...row, text: means && why ? `${means}: ${why}` : means || why || "Its check failed", tone: down ? "bad" : "warn", mark: down ? "down" : "error" };
  });
}

// What the text found in a server that its row does not show by itself: a unit, its switch, its address, who uses it, its
// PXE image, an outlet or a console port. "" when its name, owner or place did it.
export function foundBy(server, q = "") {
  const shown = [server.name, server.owner, rackWords(server.rack), server.floor && `${placeWord(server.rack)} ${server.floor}`].filter(Boolean).join(" ").toLowerCase();
  const words = searchWords(q).filter(w => !hasWords(shown, [w])), has = value => !!value && words.some(w => hasWords(String(value).toLowerCase(), [w]));
  // Of several units on its floor the one that has the most of the words.
  const count = u => words.filter(w => hasWords([u.name, u.pn, u.sn].join(" ").toLowerCase(), [w])).length;
  const unit = server.units.reduce((best, u) => (count(u) > (best ? count(best) : 0) ? u : best), null);
  if (unit) return [unit.name, has(unit.sn) ? `S/N ${unit.sn}` : unit.pn ? `P/N ${unit.pn}` : ""].filter(Boolean).join(", ");
  if (has(server.switchPort)) return `Switch ${server.switchPort}`;
  if (has(server.address)) return `Address ${server.address}`;
  const use = seenUse(server), user = use && (foundUse(use, has) || (has(use.word) && use.text));
  if (user) return user;
  const image = server.image && foundImage(server.image, has);
  if (image) return image;
  return server.feeds.map(f => `${f.pduName} outlet ${f.n}`).find(has) || server.ports.map(p => `${p.kvmName} port ${p.n}`).find(has) || "";
}
// Why a server is in a result: what the text found in it, who uses it when a filter of the SSH use shows it, else its
// status or what needs a look.
export function whyFound(server, q = "", show = "") {
  const by = foundBy(server, q) || (FILTERS.some(f => f.key === show && f.needs === "use") && server.use?.text);
  if (by) return { text: by, tone: null };
  const own = ["bad", "warn"].includes(server.status.tone);
  return { text: own || !server.problem ? server.status.brief || server.status.detail : server.reasons[0], tone: own ? server.status.tone : server.problem ? "warn" : null };
}
