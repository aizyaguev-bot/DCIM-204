// Equipment (?tab=inventory): its lists, their rows, their columns and every number on the page. Pure (no React, no DOM),
// so the page, the CSV files and the tests read one thing. What a server, a PDU or a rack is comes from the Lab page's own
// model (map/mapModel.js); which record needs what comes from the record index (lab/labIndex.js).
//
//   ?tab=inventory[&type=server,unit,...][&show=<check>][&rack=<name>][&sort=[-]<column>][&q=<text>]
import { ADMIN_ONLY, hasRack, OPERATOR_ONLY, PROBLEMS } from "../lab/labIndex.js";
import { showParam, typeChoice } from "../api/serversList.js";
import { alarmText, devicesNeedLook, deviceTrouble, feedWords, FILTERS, floorKey, freeText, hasWords, kw, many, portsText, searchWords, serverText, shortKvm, wattsText } from "../map/mapModel.js";
import { sortOf } from "../map/mapState.js";
import { placeWord, validFloor } from "../components/racks/floors.js";
import { floorServer, unitTypeText, unitU } from "../units/unitModel.js";
import { placeWords } from "../units/unitText.js";
import { rackLabel } from "../components/racks/floors.js";
import { sumKnown } from "../power.js";
import { itemRef, rackRef, serverRef } from "../twinLinks.js";

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value).trim());
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
const none = value => value == null || value === "";
export const msOf = value => {
  if (none(value)) return NaN;
  return typeof value === "number" ? (value < 1e12 ? value * 1000 : value) : Date.parse(value);
};
export const dayText = value => { const ms = msOf(value); return Number.isFinite(ms) ? new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ""; };

// ── the lists ──
export const TYPES = [
  { type: "server", label: "Servers", one: "server" },
  { type: "unit", label: "Units", one: "unit" },
  { type: "pdu", label: "PDUs", one: "PDU" },
  { type: "kvm", label: "KVMs", one: "KVM" },
  { type: "rack", label: "Racks", one: "rack" },
  { type: "cooling", label: "Cooling units", one: "cooling unit" },
  { type: "other", label: "Only in 3D", one: "3D record" },
];
const TYPE_ORDER = Object.fromEntries(TYPES.map((t, i) => [t.type, i]));
const typeOf = type => TYPES.find(t => t.type === type);
const lower = label => label.replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase());

// What a list of gaps shows, in one sentence. The addresses (show=) are the ones that old links have.
export const CHECKS = [
  { show: "unreachable", label: "Needs a look", note: "What does not answer or cannot be checked" },
  { show: "maybe-gone", label: "Maybe gone", note: "No power and no reply lately, not scanned for 30 days, or only monitored" },
  { show: "no-location", label: "No location", note: "No rack is known for these" },
  { show: "no-owner", label: "No owner", note: "Click the owner of a server to choose somebody" },
  { show: "single-feed", label: "Single feed", note: "Powered by one PDU outlet only" },
  { show: "missing-kvm", label: "No console port", note: "No KVM port carries the name, so its console cannot open" },
  { show: "missing-pdu", label: "No outlet", note: "No PDU outlet carries the name, so its power cannot be read or switched" },
  { show: "not-in-lm", label: "Only monitored", note: "A ping monitor is all the lab knows about these" },
  { show: "free-ports", label: "Free ports", title: "Free outlets and console ports", note: "" },
];
export const DELETED = { show: "deleted", label: "Deleted", title: "Deleted items", note: "Kept for 90 days, then gone for good" };
const SHOWS = [...PROBLEMS, "no-owner"];

// What of the lab was read: { monitoring, owners, units, power, devices } of the map, and the cooling units.
export const knownParts = (map, data) => ({ ...map.known, cooling: data?.chillers != null });
// A list that needs a part of the lab which was not read has no number and is never said to be empty.
const PART = { devices: "the PDUs and KVMs", monitoring: "the ping monitors", owners: "the owners", units: "the units", cooling: "the cooling units" };
const LIST_NEEDS = { unreachable: ["devices", "monitoring"], "maybe-gone": ["devices", "monitoring", "units"], "not-in-lm": ["monitoring"], "no-owner": ["owners"], "no-location": ["devices", "units"], "free-ports": ["devices"],
  unit: ["units"], cooling: ["cooling"], pdu: ["devices"], kvm: ["devices"], rack: ["devices"], all: ["devices", "units", "cooling"] };
const unreadPart = (key, known) => (LIST_NEEDS[key] || []).find(part => known?.[part] === false) || "";
export const unreadIn = (view, known) => PART[(view.show || view.types.length ? [view.show, ...view.types] : ["all"]).map(key => unreadPart(key, known)).find(Boolean)] || "";

// The list an address names. A Viewer has no Deleted list. rack= belongs to the add-server dialog while add=server is
// in the address (window/windowUrl.js), so it is no filter then.
export function readView(search, { operate = true } = {}) {
  const p = new URLSearchParams(search || "");
  const show = showParam(p.get("show"), SHOWS), type = typeChoice(p.get("type"));
  const adding = (p.get("add") || "").trim().toLowerCase() === "server";
  return { show: show === "deleted" && !operate ? null : show, type: type.value, types: type.types, rack: adding ? "" : text(p.get("rack")), sort: sortOf(p.get("sort")) };
}

// A list's parameters and address. Every link of the page is one of these, so it can be opened in a new tab or sent.
export function listParams({ type = "", show = "", rack = "", q = "" } = {}) {
  return Object.fromEntries(Object.entries({ type, show, rack, q: text(q) }).filter(([, value]) => value));
}
export const listHref = params => `/?${new URLSearchParams({ tab: "inventory", ...listParams(params) }).toString().replace(/%2C/gi, ",")}`;

// The same address with the rack or the search text changed (history.replaceState): nothing else in it is touched.
export function withParams(search, changes) {
  const p = new URLSearchParams(search || "");
  for (const [name, value] of Object.entries(changes)) { if (value) p.set(name, value); else p.delete(name); }
  const next = p.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",");
  return next ? `?${next}` : "";
}

const andList = names => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const isDevices = types => types.length === 2 && types.includes("pdu") && types.includes("kvm");
// short: on a phone, where the title is also the menu of the lists.
export function listTitle({ show, types }, short = false) {
  if (show === "deleted") return DELETED.title;
  const check = CHECKS.find(c => c.show === show);
  if (check) return (!short && check.title) || check.label;
  if (!types.length) return "All equipment";
  if (isDevices(types)) return "PDUs and KVMs";
  return andList(types.map((t, i) => (i ? lower(typeOf(t).label) : typeOf(t).label)));
}

// ── status of a PDU or a KVM ── The words are the Lab page's (mapModel deviceTrouble); of a PDU that answers they are what
// it reports as wrong itself: water, heat, its load. A device that was not read is no problem of the device, so it has no
// colour.
export function deviceStatus(d) {
  const trouble = deviceTrouble(d);
  if (!trouble) return { key: "up", word: "Online", tone: "ok", mark: "up", detail: "It answers" };
  const key = d.maintenance ? "maint" : !d.enabled ? "off" : { online: "alarm", offline: "down", error: "error" }[d.reach] || "pending";
  const detail = { maint: `In maintenance${d.maintenance?.reason ? `: ${d.maintenance.reason}` : ""}`, off: `${d.name} is disabled in Lab Manager`, down: d.error || "It does not answer",
    error: d.error || "It answers with an error", alarm: alarmText(trouble), pending: d.reach === "unavailable" ? "Lab Manager could not read it; the device itself may be fine" : "Not read yet" }[key];
  return { key, word: trouble.word, tone: key === "pending" ? "idle" : trouble.tone || "idle", mark: { maint: "error", off: "off", down: "down", error: "error", alarm: "error", pending: "none" }[key], detail };
}
const STATUS_ORDER = ["down", "alarm", "error", "stale", "noaddr", "maint", "unread", "pending", "off", "paused", "unmonitored", "up"];

// ── places ── in the words of the windows. A server stands on a floor; a unit may also be the whole rack's.
export const serverPlace = (rack, n) => (!rack ? "" : n ? `${rackLabel(rack)}, ${placeWord(rack)} ${n}` : `${rackLabel(rack)}, no ${placeWord(rack)}`);
const unitPlace = (rack, item) => (rack ? placeWords(rack, unitU(item), item?.shelf_position) : "");

// The racks a PDU or a KVM serves: "Rack-06 and Rack-07", and a row of three or more as "Rack-01 to Rack-04".
export function racksText(racks) {
  const parts = racks.map(r => /^(.*?)(\d+)$/.exec(r));
  const row = racks.length > 2 && parts.every((m, i) => m && m[1] === parts[0][1] && Number(m[2]) === Number(parts[0][2]) + i);
  return row ? `${racks[0]} to ${racks[racks.length - 1]}` : andList(racks);
}

// ── rows ──
const outletText = s => s.feeds.map(f => `${f.pduName} outlet ${f.n}`).join(", ");
const consoleText = s => s.ports.map(p => `${p.kvmName} port ${p.n}`).join(", ");
const consolesShort = s => s.ports.map(p => `${shortKvm(p.kvmName)} port ${p.n}`).join(", ");
export const consoleShort = s => (s.ports.length ? `${shortKvm(s.ports[0].kvmName)} port ${s.ports[0].n}` : "");
// In a sentence the one PDU of the server's own rack is not named; any other is, or somebody looks for the feed in the
// wrong rack. (The column has the Lab page's words, feedWords; the tooltip and the files always name the PDU.)
function outletsBrief(s) {
  const near = s.rack ? s.feeds.filter(f => !f.away) : [], own = new Set(near.map(f => f.pduId)).size === 1 ? near : [];
  return [own.length && `Outlet${own.length > 1 ? "s" : ""} ${andList(own.map(f => f.n))}`, ...s.feeds.filter(f => !own.includes(f)).map(f => `${f.pduName} outlet ${f.n}`)].filter(Boolean).join(", ");
}

const feedsOff = s => (s?.power.off > 0 ? `${s.power.off} of ${s.feeds.length} feeds off` : "");
// Two feeds of one server may be saved with different owners or switch ports: all of them, the one that is shown first.
const switchText = v => `${v.switch}${v.port ? `:${v.port}` : ""}`;
const allOf = (shown, perKey, show = v => v) => [...new Set([shown, ...Object.values(perKey || {}).map(show)])].filter(Boolean);
const plusMore = list => (list.length > 1 ? `${list[0]} +${list.length - 1}` : list[0] || "");

// Why a server may be gone: what its outlet and its ping say, never a guess.
function goneText(s, problems, twin) {
  if (problems.has("not-in-lm")) return `Only a ping monitor knows it${twin ? `; ${twin} is checked at the same address` : ""}`;
  const up = msOf(s.monitor?.last_up_at);
  const power = !s.feeds.length ? "No outlet" : s.power.state === "off" ? "Its outlet is off" : s.power.state === "on" && s.power.watts != null ? `Draws ${Math.round(s.power.watts)} W` : "No power reading";
  const ping = !s.monitor ? "nothing pings it" : Number.isFinite(up) ? `last answered a ping on ${dayText(up)}` : "it never answered a ping";
  return `${power} and ${ping}`;
}

// Its record in the 3D twin ("Show in 3D", while the twin is switched on), or null.
const in3d = row => (row.kind === "server" ? serverRef(row.name) : row.kind === "rack" ? rackRef(row.id) : row.kind === "twin" ? (row.twinType === "setup" ? null : itemRef(row.id)) : row.twinIds?.length ? itemRef(row.twinIds[0]) : null);

// Beside a name there is room for one word; the tooltip and the files have the whole mark.
const IN_MAINTENANCE = "Its PDU is in maintenance";
const plain = reason => text(reason).replaceAll(" · ", " ");

// Why a row cannot be deleted, in the words of the site's other menus.
const BLOCKED = { [ADMIN_ONLY]: "Needs the Admin role", [OPERATOR_ONLY]: "Needs the Operator role" };

function base(row, order) {
  const one = typeOf(row.type)?.one || row.type;
  return { uid: row.uid, kind: row.kind, type: row.type, id: row.id, name: row.name, order, kindText: "", typeText: one[0].toUpperCase() + one.slice(1),
    status: null, look: false, why: "", gone: "", rack: row.rack || "", floor: null, racks: row.rack ? [row.rack] : [], place: "", owner: "", owners: [], switches: [], serverKey: "", serverName: "", address: "", addressNote: "",
    watts: null, powerText: "", free: 0, unread: false, details: "", brief: "", outlets: "", marks: [], mark: "", pn: "", sn: "", model: "", mac: "", seen: "", notes: "", problems: row.problems || new Set(),
    open: row.open, target: row.deleteTarget || null, deleteRole: row.deleteRole, blocked: BLOCKED[row.bulkBlockedWhy] || row.bulkBlockedWhy || "", in3d: in3d(row), searchText: row.searchText || "" };
}

// Every record as one row, in the lab's own order: servers, PDUs and KVMs rack by rack, units and cooling units by place.
// Removed servers are left out (they are in the Deleted list only).
export function equipmentRows(index, map, data = {}) {
  if (!index || !map?.ready) return [];
  const items = data.rackItems && typeof data.rackItems === "object" ? data.rackItems : {};
  const unitItem = new Map(Object.entries(items).flatMap(([rack, list]) => asArray(list).filter(i => i?.id != null).map(i => [String(i.id), { item: i, rack }])));
  const cooling = new Map(asArray(data.chillers?.units).filter(u => u?.id != null).map(u => [String(u.id), u]));
  const trouble = new Map(devicesNeedLook(map).map(p => [String(p.id), p]));
  const rackAt = new Map([...map.racks, ...map.storages].map(r => [r.name, r]));
  const at = new Map(map.servers.map(s => [s.key, s]));
  const addresses = new Map();
  for (const s of map.servers) { const a = s.address.toLowerCase(); if (a) addresses.set(a, [...(addresses.get(a) || []), s]); }
  const spots = new Map([...map.servers.map((s, i) => [`server:${s.key}`, i]), ...map.pdus.map((p, i) => [`dev:${p.id}`, i]), ...map.kvms.map((k, i) => [`dev:${k.id}`, i]),
    ...[...map.racks, ...map.storages].map((r, i) => [`rack:${r.name}`, i])]);
  const out = [];
  for (const row of index.rows) {
    if (row.problems?.has("deleted")) continue;
    const r = base(row, spots.get(row.uid) ?? 1e6);
    if (row.type === "server") {
      const s = at.get(row.id);
      if (!s) continue;
      const others = s.address ? addresses.get(s.address.toLowerCase()).filter(x => x !== s).map(x => x.name) : [];
      const unit = s.units[0], feeds = feedWords(s);
      const kept = !s.rack && row.open.kind === "unit" ? unitItem.get(String(row.open.id)) : null;      // a server that is kept as a unit stands where the unit is
      const rack = s.rack || kept?.rack || "", owners = allOf(s.owner, s.record.owner?.perKey), switches = allOf(s.switchPort, s.record.switch?.perKey, switchText);
      Object.assign(r, { server: s, status: s.status, look: s.problem, rack, floor: kept ? unitU(kept.item) || null : s.floor, racks: rack ? [rack] : [], place: kept ? unitPlace(rack, kept.item) : serverPlace(s.rack, s.floor),
        owner: s.owner, owners, switches, serverKey: s.key, address: s.address, addressNote: others.length ? `${others.join(", ")} ${others.length === 1 ? "is" : "are"} checked at the same address` : "",
        watts: s.power.state === "on" ? s.power.watts : s.power.state === "off" ? 0 : null, powerText: wattsText(s), pn: unit?.pn || "", sn: unit?.sn || "",
        details: [outletText(s), consolesShort(s)].filter(Boolean).join(", "), brief: [outletsBrief(s), consolesShort(s)].filter(Boolean).join(", "), outlets: feeds.text, away: feeds.away,
        marks: [row.open.kind === "unit" && "Also a unit", row.problems.has("not-in-lm") && "Only monitored", s.maintenance && IN_MAINTENANCE].filter(Boolean),
        searchText: `${serverText(s)} ${owners.slice(1).join(" ")} ${switches.slice(1).join(" ")} ${r.searchText}` });
      r.mark = r.marks[0] === IN_MAINTENANCE ? "Maintenance" : r.marks[0] || "";
      r.why = ["bad", "warn"].includes(s.status.tone) || s.status.key === "off" ? s.status.detail : plain(s.reasons[0]);
      r.gone = row.problems.has("maybe-gone") ? goneText(s, row.problems, others[0]) : "";
    } else if (row.kind === "dev") {
      const d = map.pduById.get(row.id) || map.kvmById.get(row.id);
      if (!d) continue;
      const status = deviceStatus(d), problem = trouble.get(String(d.id));
      Object.assign(r, { device: d, status, look: !!problem, rack: d.device.rack || d.racks[0] || "", racks: [...new Set([d.device.rack, ...d.racks].filter(Boolean))], address: d.ip, model: d.model, free: d.free,
        notes: text(d.device.notes).split(",").map(part => part.trim()).filter(part => part && !/^shared:/.test(part)).join(", "),
        marks: !d.enabled && status.key !== "off" ? ["Disabled"] : [] });     // the rest is its status
      r.place = racksText(r.racks.map(rackLabel));
      r.why = problem?.text || (["bad", "warn"].includes(status.tone) ? status.detail : "");
      r.gone = r.why;
      if (row.type === "pdu") Object.assign(r, { watts: d.watts, powerText: d.watts == null ? "No reading" : `${kw(d.watts)}${d.partial ? " at least" : ""}`, total: d.outlets.length, used: d.on,
        unread: d.unknown === d.outlets.length });     // with no reading at all, or no outlet known, nothing is known to be free
      else Object.assign(r, { total: d.ports.length, used: d.ports.filter(p => p.inUse).length, unread: !d.ports.length });
      r.mark = r.marks[0] || "";
      r.details = row.type === "kvm" ? portsText(d) : !d.outlets.length ? "Its outlets are not known yet" : r.unread ? freeText(d)
        : [`${d.on} of ${many(d.outlets.length, "outlet")} on`, `${d.free} free`, d.dark && `${d.dark} off without a name`].filter(Boolean).join(", ");
    } else if (row.type === "unit") {
      const { item, rack } = unitItem.get(row.id) || { item: {}, rack: row.rack };
      const n = unitU(item), server = floorServer(data.locations, rack, n, data.hidden, data.rackOrder);
      const stale = row.badges.find(b => /^Not seen/.test(b));
      Object.assign(r, { item, typeText: `Unit, ${unitTypeText(item.type).toLowerCase()}`, kindText: unitTypeText(item.type), rack, racks: [rack], floor: n || null, place: unitPlace(rack, item), owner: row.owner, serverKey: server?.key || "", serverName: server?.name || "",
        pn: text(item.part_number), sn: text(item.serial_number) || text(item.barcode), model: text(item.model), mac: text(item.mac), seen: item.last_seen_at || "", notes: text(item.notes),
        marks: stale ? [stale.replace("Not seen", "Not scanned for")] : [], mark: stale ? stale.replace("Not seen", "Not scanned for") : "", gone: stale ? `Last scanned on ${dayText(item.last_seen_at)}` : "" });
      r.details = [r.pn && `P/N ${r.pn}`, r.sn && `S/N ${r.sn}`, r.model].filter(Boolean).join(", ");
      r.searchText = `${r.searchText} ${r.pn} ${r.mac} ${r.serverName} ${r.place}`;
    } else if (row.type === "cooling") {
      const unit = cooling.get(row.id) || {}, n = Number(unit.u) || 0, rack = text(unit.rack);
      const server = rackAt.get(rack)?.floors.find(f => f.n === n)?.server || null;
      const lost = rack && !hasRack(data, rack) ? `${rackLabel(rack)} is not in the lab` : "";      // its rack was deleted or renamed
      Object.assign(r, { unit, rack, racks: rack ? [rack] : [], floor: n || null, place: unitPlace(rack, unit), serverKey: server?.key || "", serverName: server?.name || "", model: text(unit.model), sn: text(unit.serial_number), notes: text(unit.notes),
        lost: !!lost, marks: lost ? [lost] : [], mark: lost });
      r.details = [server && `On the floor of ${server.name}`, r.model].filter(Boolean).join(", ");
      r.searchText = `${r.searchText} ${r.place} ${r.serverName}`;
    } else if (row.type === "rack") {
      const rack = rackAt.get(row.id), storage = map.storages.includes(rack);
      const left = !rack ? null : !storage ? rack.free : rack.used == null ? null : rack.floors.length - rack.used;       // a shelf is free as far as the units are read
      const here = rack ? [...rack.floors.flatMap(f => [...(f.server ? [f.server, ...f.more] : []).map(server => ({ kind: "server", server })), ...f.slot]), ...rack.other] : [];
      const count = kind => here.filter(e => e.kind === kind).length;
      Object.assign(r, { name: rackLabel(r.name), thing: rack || null, kindText: storage ? "Storage" : "Compute", place: "", servers: count("server"), units: map.known.units ? count("unit") : null, cooling: data.chillers != null ? count("cooling") : null,
        floors: left, floorsText: left == null ? "" : `${left} of ${rack.floors.length}`,
        pdus: asArray(rack?.pdus).map(id => map.pduById.get(id)?.name).filter(Boolean), kvms: asArray(rack?.kvms).map(id => map.kvmById.get(id)?.name).filter(Boolean),
        watts: rack?.watts ?? null, partial: !!rack?.partial, shared: !!rack?.shared });
      r.typeText = `Rack, ${r.kindText.toLowerCase()}`;
      r.powerText = storage || !r.pdus.length ? "" : r.watts == null ? "No reading" : `${kw(r.watts)}${r.partial ? " at least" : ""}`;
      r.details = [r.servers && many(r.servers, "server"), r.units && many(r.units, "unit"), r.cooling && many(r.cooling, "cooling unit"), r.floors > 0 && `${many(r.floors, storage ? "shelf" : "floor", storage ? "shelves" : "floors")} free`].filter(Boolean).join(", ");
    } else {
      Object.assign(r, { typeText: row.typeText || "3D record", kindText: row.typeText || "", place: row.place || "", details: row.reason || row.connection || "", gone: row.reason || "" });
    }
    out.push(r);
  }
  // Units and cooling units have no order of their own: by rack and floor, those without a rack last.
  const byPlace = (a, b) => (["unit", "cooling"].includes(a.type) ? !a.rack - !b.rack || natural(a.rack, b.rack) || (a.floor || 99) - (b.floor || 99) : 0);
  return out.sort((a, b) => (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) || a.order - b.order || byPlace(a, b) || natural(a.name, b.name)).map((r, i) => ({ ...r, order: i }));
}

// ── which rows a list holds ──
const inCheck = (row, show) => (show === "unreachable" ? row.look : show === "no-owner" ? !!row.server?.noOwner : show === "free-ports" ? row.free > 0 : row.problems.has(show));
export function listRows(rows, { show = null, types = [] } = {}) {
  return rows.filter(row => (!types.length || types.includes(row.type)) && (!show || show === "deleted" || inCheck(row, show)));
}
// The bar's text finds what it finds on the Lab page: "outlet 1" is one thing, not two words.
export function filterRows(rows, { q = "", rack = "" } = {}) {
  const words = searchWords(q);
  return !words.length && !rack ? rows : rows.filter(row => (!rack || row.racks.includes(rack)) && hasWords(row.searchText.toLowerCase(), words));
}

// Power, as a filter of the server lists. key: what the server's outlets say (mapModel powerOf). "Off" is the Lab page's
// own: a server that has lost one of its feeds is there too, and it is on as well.
export const POWERS = [["on", "On"], ["off", "Off"], ["unknown", "No reading"], ["none", "No outlet"]];
const isOff = FILTERS.find(f => f.key === "off").test;
export const byPower = (rows, power) => (power ? rows.filter(r => r.server && (power === "off" ? isOff(r.server) : r.server.power.state === power)) : rows);

// The rail's numbers: what each list would show with the rack and the search as they are now; null: not known.
export function railCounts(rows, filter = {}, known = {}) {
  const shown = filterRows(rows, filter), n = (key, view) => (unreadPart(key, known) ? null : listRows(shown, view).length);
  const free = shown.reduce((sum, r) => sum + r.free, 0);
  return { all: unreadPart("all", known) ? null : shown.length, types: Object.fromEntries(TYPES.map(t => [t.type, n(t.type, { types: [t.type] })])),
    checks: Object.fromEntries(CHECKS.map(c => [c.show, c.show !== "free-ports" || unreadPart(c.show, known) ? n(c.show, { show: c.show }) : free || (shown.some(r => r.unread) ? null : 0)])) };
}

// ── columns ──
// sort: what the column is ordered by (null and "" go last in both directions); num: right aligned, first click puts the
// largest first; csv: what the file says when it is not the sorted value.
const COLUMN = {
  name: { label: "Name", sort: r => r.name },
  type: { label: "Type", sort: r => r.typeText },
  kind: { label: "Type", sort: r => r.kindText },
  status: { label: "Status", sort: r => (r.status ? STATUS_ORDER.indexOf(r.status.key) : null), csv: r => r.status?.word || "" },
  why: { label: "Why", sort: r => r.why },
  gone: { label: "Why", sort: r => r.gone },
  place: { label: "Place", sort: r => r.place },
  racks: { label: "Rack", sort: r => r.place },
  owner: { label: "Owner", sort: r => r.owner, csv: r => (r.owners.length ? r.owners.join("; ") : r.owner) },
  power: { label: "Power", num: true, sort: r => r.watts, csv: r => (r.server ? (r.server.power.state === "on" && r.watts != null ? String(Math.round(r.watts)) : r.powerText) : r.watts == null ? r.powerText : String(Math.round(r.watts))) },
  outlet: { label: "Outlet", sort: r => (r.server ? outletText(r.server) : "") },
  console: { label: "Console port", sort: r => (r.server ? consoleText(r.server) : "") },
  switch: { label: "Switch port", sort: r => r.switches[0] || "", csv: r => r.switches.join("; ") },
  address: { label: "Address", sort: r => r.address },
  unit: { label: "Unit", sort: r => r.server?.units[0]?.name || "", csv: r => asArray(r.server?.units).map(u => u.name).join("; ") },
  server: { label: "Server", sort: r => r.serverName },
  pn: { label: "P/N", sort: r => r.pn },
  sn: { label: "S/N", sort: r => r.sn },
  model: { label: "Model", sort: r => r.model },
  mac: { label: "MAC", sort: r => r.mac },
  seen: { label: "Last scan", sort: r => (Number.isFinite(msOf(r.seen)) ? msOf(r.seen) : null), csv: r => dayText(r.seen) },
  notes: { label: "Notes", sort: r => r.notes },
  on: { label: "On", num: true, sort: r => (r.device?.reach === "online" ? r.used : null), csv: r => (r.device?.reach === "online" ? `${r.used} of ${r.total}` : "") },
  total: { label: "Ports", num: true, sort: r => r.total },
  used: { label: "In use now", num: true, sort: r => (r.device?.reach === "online" ? r.used : null), csv: r => (r.device?.reach === "online" ? r.used : "No reading") },
  free: { label: "Free", num: true, sort: r => (r.unread ? null : r.free), csv: r => (r.unread ? "No reading" : r.free) },
  load: { label: "Load", num: true, sort: r => r.device?.load ?? null, csv: r => (r.device?.load == null ? "" : `${Math.round(r.device.load * 100)}%`) },
  servers: { label: "Servers", num: true, sort: r => r.servers },
  units: { label: "Units", num: true, sort: r => r.units },
  cooling: { label: "Cooling units", num: true, sort: r => r.cooling },
  floors: { label: "Free places", num: true, sort: r => r.floors, csv: r => r.floorsText },
  pdus: { label: "PDUs", sort: r => asArray(r.pdus).join(", ") },
  kvms: { label: "KVMs", sort: r => asArray(r.kvms).join(", ") },
  details: { label: "Details", sort: r => r.details },
};
export const column = key => ({ key, ...COLUMN[key] });

const OF_TYPE = {
  server: ["name", "status", "place", "owner", "power", "outlet", "console", "switch", "address", "unit"],
  unit: ["name", "kind", "place", "owner", "server", "pn", "sn", "model", "mac", "seen"],
  pdu: ["name", "status", "racks", "address", "model", "on", "free", "power", "load", "notes"],
  kvm: ["name", "status", "racks", "address", "model", "total", "used", "free", "notes"],
  rack: ["name", "kind", "servers", "units", "cooling", "floors", "pdus", "kvms", "power"],
  cooling: ["name", "place", "server", "model", "sn", "notes"],
  other: ["name", "kind", "place", "details"],
};
// Shown only when a record of the list has a value there: an empty column helps nobody.
const WHEN_USED = ["model", "sn", "mac", "seen", "notes"];
const filled = (rows, key) => rows.some(r => !none(COLUMN[key].sort(r)));

// The one type a list holds, by its address or by what is in it ("" for a mix): a list of servers shows the columns of
// servers, whatever put them there.
export function listType(rows, { types }) {
  if (types.length === 1) return types[0];
  const found = new Set(rows.map(r => r.type));
  return found.size === 1 ? [...found][0] : "";
}

// rows: the whole list before the search and the rack, so the columns do not change while somebody types. tight: a window
// that is too narrow for every column of a server; its switch port is in its window and in the file then.
export function columnsFor(rows, view, { operate = false, tight = false } = {}) {
  const type = listType(rows, view), check = { unreachable: "why", "maybe-gone": "gone" }[view.show];
  const keys = check ? ["name", ...(type ? [] : ["type"]), "status", check, "place", ...(type && !["server", "unit"].includes(type) ? [] : ["owner"]), ...(type === "unit" ? ["server", "sn"] : ["power", "address"])]
    : type ? OF_TYPE[type] : ["name", "type", "status", "place", "owner", "address", "details"];
  // A Viewer may see the address of a PDU or a KVM, but not of a server: a list with servers has no address column then.
  const seen = operate || (rows.some(r => r.device) && !rows.some(r => r.server));
  return keys.filter(key => (!WHEN_USED.includes(key) || filled(rows, key)) && !(tight && key === "switch") && (key !== "address" || seen)).map(column);
}

// sort: { key, dir: 1 | -1 }, "" for the lab's own order. Empty values go last; equal ones keep the lab's order.
export function sortRows(rows, sort) {
  const by = COLUMN[sort?.key]?.sort;
  if (!by) return rows;
  const dir = sort.dir === -1 ? -1 : 1;
  return rows.map(row => ({ row, v: by(row) })).sort((a, b) => (none(a.v) || none(b.v) ? none(a.v) - none(b.v)
    : dir * (typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : natural(a.v, b.v))) || a.row.order - b.row.order).map(x => x.row);
}
// A click on a heading: its order, then the other way round, then the lab's own order again.
export function nextSort(sort, key) {
  const first = COLUMN[key]?.num ? -1 : 1;
  return sort?.key !== key ? { key, dir: first } : sort.dir === first ? { key, dir: -first } : { key: "", dir: 1 };
}

// All equipment in the lab's own order: one group per type. Any other list, and any other order: one plain list.
export function groupRows(rows, { sort, types, show }) {
  if (sort?.key || show || types.length === 1) return [{ key: "", label: "", rows }];
  const groups = TYPES.map(t => ({ key: t.type, label: t.label, rows: rows.filter(r => r.type === t.type) })).filter(g => g.rows.length);
  return groups.length > 1 ? groups : [{ key: "", label: "", rows }];
}
// The lines that are drawn: those of a folded group (folded: its keys) are not. The boxes, a range of them and what the bar
// calls not shown go by these, so nothing that nobody sees is chosen, and deleted.
export const drawnRows = (groups, folded) => groups.filter(g => !folded.has(g.key)).flatMap(g => g.rows);

// ── the sentence beside the heading ──
const plus = (value, partial) => (value == null ? "" : `${kw(value)}${partial ? " at least" : ""}`);
// A number that may miss some: "98 free outlets at least", and in words when nothing is known ("no outlet is known to be free").
const counted = (n, one, misses, none, unsure) => (n ? `${many(n, one)}${misses ? " at least" : ""}` : misses ? unsure : none);
// edit: owners can be clicked here (not for a Viewer, and not on two-line rows).
export function listNote(view, rows, type, { edit = true } = {}) {
  const check = CHECKS.find(c => c.show === view.show);
  if (view.show === "free-ports") {
    const outlets = rows.filter(r => r.type === "pdu").reduce((n, r) => n + r.free, 0), ports = rows.filter(r => r.type === "kvm").reduce((n, r) => n + r.free, 0);
    return [outlets && many(outlets, "outlet"), ports && many(ports, "console port")].filter(Boolean).join(" and ");
  }
  if (view.show === "deleted") return DELETED.note;
  if (check) return check.show === "no-owner" && !edit ? "" : check.note;
  if (!rows.length) return "";
  if (type === "server") {
    const on = rows.filter(r => r.server.power.state === "on"), quiet = rows.filter(r => r.server.power.state === "unknown").length;
    const drawing = on.length ? `${on.length} on, drawing ${plus(sumKnown(on.map(r => r.watts)), on.some(r => r.watts == null) || quiet > 0) || "an unknown amount"}` : quiet ? "" : "None is on";
    return [drawing, quiet && `${quiet} without a power reading`].filter(Boolean).join(", ");
  }
  if (type === "unit") { const stored = rows.filter(r => r.rack && placeWord(r.rack) === "shelf").length; return [rows.length - stored && `${rows.length - stored} in racks`, stored && `${stored} in storage`].filter(Boolean).join(", "); }
  if (type === "pdu") return [`${plus(sumKnown(rows.map(r => r.watts)), rows.some(r => r.watts == null || r.device.partial)) || "No reading"}`, counted(rows.reduce((n, r) => n + r.free, 0), "free outlet", rows.some(r => r.device.unknown || r.unread), "no free outlet", "no outlet is known to be free")].join(", ");
  if (type === "kvm") {
    const used = rows.reduce((n, r) => n + r.used, 0), silent = rows.some(r => r.device.reach !== "online");
    return [counted(rows.reduce((n, r) => n + r.free, 0), "free port", rows.some(r => r.unread), "no free port", "no port is known to be free"), used ? `${used} in use now${silent ? " at least" : ""}` : silent ? "none known to be in use" : "none in use now"].join(", ");
  }
  if (type === "rack") { const free = rows.filter(r => r.kindText === "Compute").reduce((n, r) => n + (r.floors || 0), 0); return `${many(free, "free floor")} in the compute racks`; }
  if (type === "cooling") { const loose = rows.filter(r => !r.rack || r.lost || !validFloor(r.floor, r.rack)).length; return loose ? `${loose} not on a floor or a shelf` : "Every one has its place"; }
  return "";
}

// What an empty list says when no filter made it empty.
const EMPTY = {
  unreachable: "Nothing needs a look: every server that is monitored answers, and every PDU and KVM can be reached.", "maybe-gone": "Nothing looks gone.", "no-location": "Everything has a rack.", "no-owner": "Every server has an owner.",
  "single-feed": "No server depends on a single outlet.", "missing-kvm": "Every server has a console port.", "missing-pdu": "Every server has an outlet.", "not-in-lm": "Everything that is monitored is known to the lab.", "free-ports": "No outlet and no console port is free.",
};
export function emptyText(view, known = {}) {
  const part = unreadIn(view, known);
  if (part) return `Nothing is known here yet: ${part} are not read.`;
  return EMPTY[view.show] || `No ${view.types.length ? andList(view.types.map(t => lower(typeOf(t).label))) : "equipment"} yet.`;
}
// The same when a filter did. more: a filter by power or by type is on.
export function noneText({ q = "", rack = "", more = false } = {}) {
  if (text(q)) return `Nothing in this list matches “${text(q)}”${rack ? ` in ${rackLabel(rack)}` : ""}.`;
  return more || !rack ? "Nothing in this list matches these filters." : `${rackLabel(rack)} has nothing in this list.`;
}

// ── free outlets and console ports, device by device ──
// cells: every outlet or port with what is on it, in words, so a taken one says by whom.
export function freeDevices(rows, map) {
  return rows.filter(r => r.device).map(r => {
    const d = r.device, pdu = r.type === "pdu";
    const cells = (pdu ? d.outlets : d.ports).map(p => {
      const name = map.byKey.get(p.serverKey)?.name || p.label || "";
      const free = pdu ? p.kind === "free" : !p.label;
      const why = free ? "Free" : name ? `${name}${pdu && p.state !== "unknown" ? `, ${p.state}` : ""}${pdu && p.watts != null && p.state === "on" ? `, ${p.watts} W` : ""}`
        : pdu && p.kind === "anon" ? (p.watts == null ? "On, but its power is not known and it has no name" : `Draws ${p.watts} W, but has no name`) : pdu && p.kind === "dark" ? "Off, and has no name" : "No reading";
      return { n: p.n, free, name, why, anon: pdu && p.kind === "anon", dark: pdu && p.kind === "dark", unknown: pdu && p.kind === "unknown" };
    });
    const n = what => cells.filter(c => c[what]).length;
    return { row: r, cells, free: n("free"), dark: n("dark"), unknown: n("unknown") };
  });
}

// ── owners ── Only an active engineer can be chosen. An owner who is none stays what he is, and the menu says why he is not
// among the others: { label, note }, or null when there is nothing to say.
export function pastOwner(engineers, owner) {
  const known = asArray(engineers).find(e => e?.name === owner);
  return !owner || known?.active ? null : { label: owner, note: known ? "Inactive, so not offered any more" : "Not in the list of engineers" };
}

// ── choosing several ──
export const BULK_MAX = 50;
export const canSelect = row => !!row.target && !row.blocked;
export function toggleRow(selected, rows, uid, from = null) {
  const next = new Set(selected), on = !next.has(uid);
  const ids = rows.map(r => r.uid), a = ids.indexOf(from), b = ids.indexOf(uid);
  const range = from && a >= 0 && b >= 0 ? rows.slice(Math.min(a, b), Math.max(a, b) + 1).filter(canSelect).map(r => r.uid) : [uid];
  for (const id of range) { if (!on) next.delete(id); else if (next.size < BULK_MAX) next.add(id); }
  return next;
}
// The heading's box: everything shown (at most BULK_MAX), or none of what is shown.
export function toggleAll(selected, rows) {
  const shown = rows.filter(canSelect).map(r => r.uid), next = new Set(selected);
  if (shown.some(id => next.has(id))) { for (const id of shown) next.delete(id); return next; }
  for (const id of shown) { if (next.size >= BULK_MAX) break; next.add(id); }
  return next;
}

// ── where a row is on the Lab page ── (unit: which of several units on that floor or shelf is shown first)
export function mapTarget(row) {
  if (row.type === "server" && (row.server.rack || !row.rack)) return { kind: "server", id: row.id };
  if (row.kind === "dev") return { kind: "dev", id: row.id };
  if (row.type === "rack") return { kind: "rack", id: row.id };
  if (["server", "unit", "cooling"].includes(row.type) && row.rack && !row.lost) return validFloor(row.floor, row.rack) ? { kind: "floor", id: floorKey(row.rack, row.floor), ...(row.type !== "server" && { unit: `${row.type === "cooling" ? "cooling:" : ""}${row.id}` }) } : { kind: "rack", id: row.rack };
  return null;
}

// ── a row on a phone: under the name, and at the right of it ──
export function rowLines(row, view = {}) {
  const why = view.show === "unreachable" ? row.why : view.show === "maybe-gone" ? row.gone : "";
  const place = row.place || (["server", "unit", "cooling"].includes(row.type) ? "Not on a rack" : "");
  const under = row.type === "server" ? [place, plusMore(row.owners) || (row.server.noOwner ? "no owner" : "")] : row.type === "unit" ? [place, row.owner] : row.kind === "dev" ? [place, row.address] : row.type === "rack" ? [row.details] : [place, row.details];
  const right = row.type === "server" ? row.powerText : row.kind === "dev" ? (row.unread ? "" : `${row.free} free`) : row.type === "rack" ? row.powerText : row.type === "unit" ? row.kindText : "";
  return { under: under.filter(Boolean).join(", "), right, more: why || (row.type === "unit" ? row.details : "") };
}

// ── files ──
const get = key => row => { const c = COLUMN[key], value = (c.csv || c.sort)(row); return value == null ? "" : String(value); };
const BASIC = [["Name", get("name")], ["Type", r => r.typeText], ["Status", get("status")], ["Place", get("place")], ["Owner", get("owner")], ["Address", get("address")], ["Details", get("details")]];
const SERVER_FILE = [["Name", get("name")], ["Status", get("status")], ["Status detail", r => r.status?.detail || ""], ["Rack", r => r.rack], ["Floor", r => r.floor || ""], ["Owner", get("owner")], ["Power (W)", get("power")],
  ["PDU", r => r.server.feeds.map(f => f.pduName).join("; ")], ["Outlet", r => r.server.feeds.map(f => f.n).join("; ")], ["PDU address", r => [...new Set(asArray(r.server.record.pdu).map(p => p.pduIp).filter(Boolean))].join("; ")],
  ["KVM", r => r.server.ports.map(p => p.kvmName).join("; ")], ["Console port", r => r.server.ports.map(p => p.n).join("; ")], ["Switch port", get("switch")], ["Address", get("address")], ["Unit", get("unit")], ["P/N", get("pn")], ["S/N", get("sn")]];
// A total that misses a part says so in the file too, and so does the power of a PDU that stands at each rack it feeds: a
// sum of the column would count it twice.
const powerNotes = r => (r.watts == null ? [] : [(r.server ? r.server.power : r.device || r).partial && "Power at least: an outlet gave no reading", r.shared && "Power of a PDU that feeds another rack too"]);
// [heading, row => text] of a list's file: the columns of its type (more than fit on the screen), its marks and its id.
export function fileColumns(type) {
  const own = type === "server" ? SERVER_FILE : type ? OF_TYPE[type].map(key => [{ power: "Power (W)", on: "Outlets on", used: "In use now" }[key] || COLUMN[key].label, get(key)]) : BASIC;
  return [...own, ["Marks", r => [...r.marks, feedsOff(r.server), ...powerNotes(r), r.server?.auto && "Automatic floor"].filter(Boolean).join("; ")], ["Id", r => r.id]];
}
// The file of the free outlets and console ports: one line per device (freeDevices).
export const FREE_FILE = [["Name", d => d.row.name], ["Type", d => d.row.typeText], ["Rack", d => d.row.place], ["Free", d => (d.row.unread ? "No reading" : d.free)], ["Free numbers", d => d.cells.filter(c => c.free).map(c => c.n).join("; ")], ["No reading", d => d.unknown || ""], ["Id", d => d.row.id]];
export function fileName(view, day = new Date().toISOString().slice(0, 10)) {
  return `lab-${[view.show, ...view.types].filter(Boolean).join("-") || "equipment"}-${day}.csv`;
}
