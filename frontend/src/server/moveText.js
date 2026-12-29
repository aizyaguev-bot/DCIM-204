// The words and rows of the dialogs that change where a server stands: Move, Swap, Take over, Pin, Choose ports, Clear
// location, Rename and Add server. What is decided comes from moveModel.js and addServerModel.js, what changes from the
// server's own dry run; here it becomes a "Now / After" table and short sentences. Pure (no React, no DOM), so
// node --test imports it (__tests__/move-text.test.js).
import { floorName, floorsFor, isStorageRack, placeWord, rackLabel, validFloor } from "../components/racks/floors.js";
import { freeOutlets } from "../components/racks/serverMove.js";
import { isServerLabel, windowKey } from "./serverKey.js";
import { freeKvmPorts, kvmValue, occupants, undoBody, unitNamesOf, whereText } from "./moveModel.js";
import { plain, switchWords } from "./serverText.js";

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value).trim());
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

// "Opt94", "Opt94 and Opt207", "Opt94, Opt207 and Opt208".
export const listWords = names => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names.join(""));

// A place of a plan ({ rack, slot }): "Rack-04, floor 3", "Rack-04, U 7", "Rack-04", "Not on a rack".
export const spotWords = place => (place?.rack ? plain(whereText(place)) : "Not on a rack");
// Where a server is drawn now, inside a sentence: "Rack-04, floor 3", "Rack-04 (not drawn)", "no place".
export function standsWords(server) {
  if (server?.drawn?.rack) return spotWords({ rack: server.drawn.rack, slot: server.drawn.u });
  return server?.rack ? `${rackLabel(server.rack)} (not drawn)` : "no place";
}

// "PDU-Rack-04 outlet 18", "KVM-Unit-1 port 8", with the feed its name carries: "PDU-Rack-04 outlet 18 (PSU1)".
export function portWords(port, kind = port?.kind, label = port?.label) {
  const feed = /\(([^()]+)\)\s*$/.exec(text(label))?.[1];
  return `${text(port?.device_name) || text(port?.device_id)} ${kind === "kvm" ? "port" : "outlet"} ${text(port?.port)}${feed && isServerLabel(label) ? ` (${feed})` : ""}`;
}

// ── what changes, server by server ──

const KINDS = [["pdu", "Outlet", "Outlets"], ["kvm", "Console port", "Console ports"]];
const at = p => `${p.device_id}:${p.port}`;

// A dry run ({ changes, positions, switch, unplaced }) as one group per server it involves, the one that moves first:
//   { groups: [{ key, name, unplaced, rows: [{ what, now: [text], after: [text], same }] }], other: [text] }
// servers: moveModel moveServers() (or records): the ports each has now, so a port that stays is said as well.
// other: port names the plan rewrites that belong to none of these servers (nothing is left unsaid).
// notDrawn: a clear's plan, whose place afterwards is only the saved one.
export function changeGroups(plan, servers, { notDrawn = false } = {}) {
  const known = new Map(asArray(servers).map(s => [s.key, s]));
  const changes = asArray(plan?.changes), positions = asArray(plan?.positions), switches = asArray(plan?.switch);
  const lost = new Set(asArray(plan?.unplaced).map(name => windowKey(name)));
  const names = new Map();
  for (const entry of [...positions, ...switches]) { const key = windowKey(entry?.server); if (key && !names.has(key)) names.set(key, text(entry.server)); }
  for (const name of asArray(plan?.unplaced)) { const key = windowKey(name); if (key && !names.has(key)) names.set(key, text(name)); }
  const groups = [...names].map(([key, name]) => {
    const rows = [], position = positions.find(p => windowKey(p?.server) === key), port = switches.find(s => windowKey(s?.server) === key);
    const add = (what, now, after) => { if (now.length || after.length) rows.push({ what, now, after, same: now.join("\n") === after.join("\n") }); };
    if (position) {
      // A place without a floor is a server on an automatic floor: the floor it is drawn on is the one a person sees.
      const drawn = known.get(key)?.drawn, was = position.before?.slot == null && drawn && drawn.rack === position.before?.rack ? { rack: drawn.rack, slot: drawn.u } : position.before;
      const then = position.after?.slot == null && position.before?.slot == null && position.after?.rack === position.before?.rack ? was : position.after;   // it stays on it
      add("Place", [spotWords(was)], [!notDrawn ? spotWords(then) : position.after?.rack ? `${spotWords(position.after)}, not drawn` : "Not on a rack"]);
    }
    for (const [kind, one, more] of KINDS) {
      const mine = changes.filter(c => (c?.kind === "kvm") === (kind === "kvm"));
      const before = new Map(asArray(known.get(key)?.[kind]).map(p => [at(p), portWords(p, kind)]));
      for (const c of mine) if (windowKey(c.before) === key) before.set(at(c), portWords(c, kind, c.before));
      const after = new Map(before);
      for (const c of mine) { if (windowKey(c.after) === key) after.set(at(c), portWords(c, kind, c.after)); else if (windowKey(c.before) === key) after.delete(at(c)); }
      const now = [...before.values()].sort(natural), then = [...after.values()].sort(natural);
      add(Math.max(now.length, then.length) > 1 ? more : one, now, then);
    }
    if (port) add("Switch port", [switchWords(port.before)].filter(Boolean), [switchWords(port.after)].filter(Boolean));
    return { key, name, unplaced: lost.has(key), rows };
  });
  const other = changes.filter(c => !names.has(windowKey(c?.before)) && !names.has(windowKey(c?.after)))
    .map(c => `${portWords(c, c?.kind, "")}: ${text(c?.before) || "no name"} becomes ${text(c?.after) || "no name"}`);
  return { groups, other };
}

// A rename's dry run (POST /api/devices/rename-opt) as rows: every port, the ping monitor, and what the server keeps.
export function renameRows(plan) {
  const rows = asArray(plan?.changes).map(c => ({ what: portWords(c, c?.kind, ""), now: [text(c.before)], after: [text(c.after)], same: false }));
  if (plan?.monitor) rows.push({ what: "Ping monitor", now: [text(plan.monitor.before)], after: [text(plan.monitor.after)], same: false });
  if (plan?.position?.rack) rows.push({ what: "Place", now: [spotWords(plan.position)], after: [], same: true });
  if (plan?.owner?.name) rows.push({ what: "Owner", now: [text(plan.owner.name)], after: [], same: true });
  return rows;
}
// Servers without a saved floor are numbered by their name's place in the list; a rename or a clear that would shift them
// saves the floors they show now instead: "3 other servers are pinned to the floors they show now, so no server moves."
export function pinWords(names) {
  if (!names.length) return "";
  const shown = names.length <= 6 ? listWords(names) : `${names.length} other servers`;
  return names.length > 1 ? `${shown} are pinned to the floors they show now, so no other server moves.` : `${shown} is pinned to the floor it shows now, so no other server moves.`;
}

// What goes over with a place: ["place", "outlet", "console port"]. Once the plan is read only what it changes is named:
// the names on a KVM that does not answer stay as they are, so its port is not promised. target: the key of the other
// server; loses: it gives its ports up (a take-over), so only the ports its own name is on count.
export function takenParts(plan, target, loses = false) {
  const read = asArray(plan?.positions).some(p => windowKey(p?.server) === target);
  const goes = kvm => !read || asArray(plan.changes).some(c => (c?.kind === "kvm") === kvm && (!loses || windowKey(c.before) === target));
  return ["place", ...(goes(false) ? ["outlet"] : []), ...(goes(true) ? ["console port"] : [])];
}

// The units a plan moves, one sentence per server: "Salamandra goes along to Rack-05, floor 4."
export const unitMoves = plan => asArray(plan?.units).map(m => {
  const names = unitNamesOf(m);
  return { server: text(m.server), names, text: `${listWords(names)} ${names.length > 1 ? "go" : "goes"} along to ${spotWords(m.to)}.` };
});

// PDUs and KVMs whose own port names could not be read, so a server's name may stay on them: which ports, and what to do.
export function uncheckedWords(unchecked) {
  const list = asArray(unchecked);
  if (!list.length) return "";
  const where = list.map(d => { const ports = asArray(d?.ports).map(String); return `${text(d?.device_name) || text(d?.device_id)} ${d?.kind === "pdu" ? "outlet" : "port"}${ports.length > 1 ? "s" : ""} ${listWords(ports)}`; });
  return `Not checked: ${where.join("; ")}. ${list.length > 1 ? "They do" : "It does"} not answer now, so ${list.length > 1 ? "their" : "its"} own port names are unknown and stay as they are. `
    + "If one of them names a server that moves, correct that name afterwards in the window of the PDU or KVM.";
}

// ── choosing ports ──

const portOrder = (a, b) => natural(a.device_name, b.device_name) || Number(a.port) - Number(b.port) || natural(a.port, b.port);

// The ports of one kind a server can have, over the whole lab: its own (current: true) and every free one. The server's
// list of empty ports (GET /locations empty_ports) only covers a device whose port count is filled in; the free names of
// the others are read as Move reads them. server: a row or record; statuses: the readings of the PDUs, whose own names
// count while they answer. -> [{ device_id, device_name, port, label?, current? }]
export function portChoices(kind, { locations, devices, server, statuses = null }) {
  const empty = locations?.empty_ports?.[kind], out = new Map();
  const add = p => { const id = at(p); if (!out.has(id)) out.set(id, p); };
  for (const p of asArray(server?.[kind])) add({ ...p, port: String(p.port), current: true });
  for (const p of asArray(empty)) add({ device_id: String(p.device_id), device_name: text(p.device_name) || String(p.device_id), port: String(p.port), ...(p.label != null ? { label: text(p.label) } : {}) });
  for (const d of asArray(devices)) {
    if (d?.kind !== kind) continue;
    const free = kind === "pdu" ? freeOutlets([d], d.rack, empty, statuses).map(o => [o.outlet, o.label]) : freeKvmPorts([d], d.rack, empty).map(p => [p.port, p.label]);
    for (const [port, label] of free) add({ device_id: String(d.id), device_name: text(d.name) || String(d.id), port: String(port), label });
  }
  return [...out.values()].sort(portOrder);
}

// Choose ports over a server that got other ports elsewhere meanwhile: what was taken off and added here is done again on
// what it has now, so nothing is changed back that nobody here touched. chosen: the choice; was: the ports it started from.
export function rebasePorts(chosen, was, now) {
  const keys = list => new Set(asArray(list).map(at)), had = keys(was), kept = keys(chosen), has = keys(now);
  return [...asArray(now).filter(p => !had.has(at(p)) || kept.has(at(p))).map(p => ({ ...p, current: true })), ...asArray(chosen).filter(p => !had.has(at(p)) && !has.has(at(p)))];
}

// The free console ports a floor of this rack can have: of the KVMs that stand in the rack or are shared with it (own;
// only one of those can be a floor's default), then of a KVM that is saved in another rack and serves servers of this one
// already. servers: moveModel.js moveServers(); empty: GET /locations empty_ports.kvm. -> { own, all: [{ ..., value }] }
export function consoleChoices({ devices, servers, rack, empty = null }) {
  const own = freeKvmPorts(devices, rack, empty), mine = new Set(own.map(kvmValue));
  const serving = new Set(asArray(servers).filter(s => !s?.removed && s?.drawn?.rack === rack).flatMap(s => asArray(s.kvm).map(p => String(p.device_id))));
  const more = asArray(devices).filter(d => d?.kind === "kvm" && serving.has(String(d.id))).flatMap(d => freeKvmPorts([d], d.rack, empty)).filter(p => !mine.has(kvmValue(p)));
  return { own, all: [...own, ...more].map(p => ({ ...p, value: kvmValue(p) })) };
}

// A port that was chosen and is not free any more is said, never replaced by another one: the outlet that is saved is the
// one Power switches later. value: "device:port"; who has it now is named when the lab data (locations) says so; others:
// there is another one to choose.
export function lostWords(word, value, { locations = null, kind = "pdu", others = true } = {}) {
  const [, device_id = "", port = ""] = /^(.*):([^:]*)$/.exec(value) || [];
  const holder = portHolders([{ device_id, port }], { locations, kind })[value];
  return `${word} ${port} ${holder ? `was taken by ${holder} meanwhile` : "is not free any more"}.${others ? " Choose another one." : ""}`;
}

// Chosen ports that another server holds meanwhile: { "device:port": its name }. inUse: what a refused save named
// (api/locations.js parsePortInUse).
export function portHolders(chosen, { locations, key, kind, inUse = null }) {
  const holders = new Map();
  for (const s of asArray(locations?.servers)) if (s?.key !== key) for (const p of asArray(s?.[kind])) holders.set(at(p), text(s.name) || s.key);
  const taken = {};
  for (const p of asArray(chosen)) {
    const named = inUse && p.device_name === inUse.device_name && Number(p.port) === Number(inUse.port) ? inUse.owner : "";
    const holder = named || holders.get(at(p));
    if (holder) taken[at(p)] = holder;
  }
  return taken;
}

// A save refused because another server has that floor or that port: who, and what one can do about it.
//   slotTaken { slot, rack, owner }, inUse { port, device_name, owner } (api/locations.js parsePortInUse)
export function takenWords({ slotTaken = null, inUse = null } = {}) {
  if (slotTaken) {
    const floor = validFloor(slotTaken.slot, slotTaken.rack), word = floor ? placeWord(slotTaken.rack) : "place";
    return `${slotTaken.owner} is on ${floor ? `${word} ${slotTaken.slot}` : `U ${slotTaken.slot}`} of ${rackLabel(slotTaken.rack)}. Swap with it, or choose a free ${word}.`;
  }
  return inUse ? `Port ${inUse.port} of ${inUse.device_name} is used by ${inUse.owner} now. Swap with it, or take off that port.` : "";
}

// The Undo of a change of ports or of a clear: a move back to the ports and the place it had (moveModel.js undoBody), or
// null when that would not give every port the name it had. A port that is taken again gets the server's plain name, so
// a feed name ("OPT53 (PSU2)") would be lost; and a cleared server has only its monitor's name left.
//   gone: the ports it gives up; cleared: it gives up all of them
export function undoPorts(record, gone, { cleared = false } = {}) {
  if (asArray(gone).some(p => text(p?.label) !== text(record.name))) return null;
  if (cleared && text(record.monitor?.name) !== text(record.name)) return null;
  return undoBody("move", record, { units_follow: true });
}

// ── choosing a place ──

// The floors of a rack (storage: shelves) for the list in Move: who is on each, how many units lie there, and which one is
// the server's own. rackItems: the units, once they were read.
export function floorRows(servers, record, rack, rackItems = null) {
  const units = asArray(rackItems?.[rack]);
  return Array.from({ length: floorsFor(rack) }, (_, i) => i + 1).map(u => ({
    u, own: record?.drawn?.rack === rack && record.drawn.u === u, names: occupants(servers, rack, u, record?.key).map(s => s.name), units: units.filter(item => Number(item?.u) === u).length,
  }));
}
// The free floors of the racks a server could move to (never a storage shelf): [{ rack, u, words }].
export function freeFloors(servers, record, racks) {
  return asArray(racks).filter(r => !isStorageRack(r)).flatMap(rack => floorRows(servers, record, rack).filter(f => !f.own && !f.names.length)
    .map(f => ({ rack, u: f.u, words: floorName(rack, f.u) })));
}
export const floorWord = rack => (placeWord(rack) === "shelf" ? "Shelf" : "Floor");
// What a row of that list says beside its number.
export const floorSays = row => (row.own ? "Here now" : row.names.length ? listWords(row.names) : row.units ? `Free, ${row.units} ${row.units === 1 ? "unit" : "units"}` : "Free");

// Who stands on the chosen floor is part of the choice. When that changes elsewhere while the dialog is open, a move
// would become a swap under the person's hand (or a swap a move), so it is said and has to be chosen again.
//   seen, here   who stood there when it was chosen and who stands there now: [{ key, name }] (moveModel.js occupants)
//   -> null, or { text, again }: what happened, and the words of the button that goes on with the floor as it is now
//      ("" when several servers share it, because each of them has a Swap button of its own)
export function floorChanged(seen, here, { name, rack, floor }) {
  const came = here.filter(s => !seen.some(o => o.key === s.key)), left = seen.filter(s => !here.some(o => o.key === s.key));
  if (!came.length && !left.length) return null;
  const place = `${placeWord(rack)} ${floor}`, names = list => listWords(list.map(s => s.name)), are = list => (list.length > 1 ? "are" : "is");
  const text = !came.length ? `${names(left)} ${are(left)} not on ${place} any more${here.length ? "" : ", so it is free"}.`
    : `${names(came)} ${are(came)} on ${place} now${left.length ? `, not ${names(left)}.` : seen.length ? " as well." : `. The ${placeWord(rack)} was free when you chose it.`}`;
  return { text, again: here.length > 1 ? "" : here.length ? `Swap with ${here[0].name}` : `Move ${name} there` };
}

// What an outlet draws now by its PDU's last reading, in W; 0 when it is off, draws nothing or was not read. An outlet
// nobody named may still feed something, so a free one that draws power says so wherever it is offered.
export function outletLoad(pduId, outlet, statuses) {
  const reading = asArray(statuses?.[pduId]?.outlets).find(o => Number(o?.number) === Number(outlet));
  return reading?.state === "on" && Number(reading.watts) > 0 ? Number(reading.watts) : 0;
}
// A free outlet in a list of choices: "PDU-Rack-05 outlet 12, draws 217 W now".
export function outletWords(outlet, statuses = null) {
  const watts = outletLoad(outlet.pduId, outlet.outlet, statuses);
  const label = text(outlet.label), says = label && !/^outlet\s*\d+$/i.test(label) ? `, named "${label}"` : "";
  return `${outlet.pduName} outlet ${outlet.outlet}${says}${watts ? `, draws ${watts} W now` : ""}`;
}
export const kvmWords = port => { const label = text(port.label); return `${port.kvmName} port ${port.port}${label && !/^port\s*\d+$/i.test(label) ? `, named "${label}"` : ""}`; };

// Under the outlet of an empty floor: why it is the one chosen, or that nobody told Lab Manager which one it is.
// free: serverMove.js freeOutlets; chosen: the value of the first feed; own: the server has an outlet now; read: the PDUs
// of the rack were read (one without saved names tells its free outlets only then).
export function outletHint({ free, floor, rack, chosen, own, read = true }) {
  const word = placeWord(rack), where = rackLabel(rack);
  const known = free.find(o => o.outlet === floor && chosen === `${o.pduId}:${o.outlet}` && /^(empty|free|spare|n\/a|-+)$/i.test(text(o.label)));
  if (known) return `It is named "${text(known.label)}" and has the number of this ${word}. Choose another one if a different outlet feeds it.`;
  if (!free.length) return !read ? `The PDU of ${where} was not read yet, so free outlets may follow.` : `${where} has no free outlet${own ? ", so it keeps the one it has" : ""}.`;
  return own ? `Lab Manager does not know which outlet feeds this ${word}. Choose it, or keep the one it has.` : `Lab Manager does not know which outlet feeds this ${word}. Choose it.`;
}

// Units that never go along with a server, said where its units are decided: cooling units and units of the whole rack.
export function staysNote(rack, { rackItems = null, chillers = null } = {}) {
  if (!rack) return "";
  const cooling = asArray(chillers?.units).some(u => u?.rack === rack), level = asArray(rackItems?.[rack]).some(item => item && !(Number(item.u) >= 1));
  return cooling && level ? "Cooling units and units of the whole rack stay." : cooling ? "Cooling units stay." : level ? "Units of the whole rack stay." : "";
}

// ── adding a server ──

// The place Add a server opens on (an id of freePlaces, "" for none): the one it was asked for, another free one of that
// rack, or, asked for none, the only one there is. read: every PDU was read. A PDU without a saved outlet count names its
// free outlets only then, so before that a place that is missing is not decided against: null, ask again.
export function firstPlace(places, { rack = null, u = null, read = true } = {}) {
  const asked = rack ? places.find(p => p.rack === rack && p.u === u) || places.find(p => p.rack === rack) : null;
  return asked ? asked.id : !read ? null : !rack && places.length === 1 ? places[0].id : "";
}

// Every free place a new server can take, rack by rack, and why the other racks are not offered.
//   racks           the racks to look at; asked: the rack the dialog was opened for, always answered for
//   floorsOf(rack)  addServerModel addFloors; outletsOf(rack) addServerModel addOutlets; hasPdu(rack): it has its own PDU
//   shares(rack)    { name, rack } of the PDU it shares with another rack, or null
//   -> { places: [{ id: "Rack-05.4", rack, u, words }], blocked: why the asked rack has none ("" when it has), not: [text] }
export function freePlaces({ racks, asked = null, floorsOf, outletsOf, hasPdu, shares = () => null }) {
  const places = [], full = [], not = [];
  let blocked = "";
  for (const rack of racks) {
    const free = floorsOf(rack).filter(f => !f.taken.length), own = hasPdu(rack), other = shares(rack);
    if (own && free.length && outletsOf(rack).length) { for (const f of free) places.push({ id: `${rack}.${f.u}`, rack, u: f.u, words: floorName(rack, f.u) }); continue; }
    if (!own && rack !== asked && !other) continue;       // a rack without power (the storage) is no place for a server
    const where = rackLabel(rack), why = !free.length ? "" : own ? `${where} has no free outlet that Lab Manager knows of.`
      : other ? `${where} has no PDU of its own (it shares ${other.name} with ${other.rack}). Add the server on ${other.rack}, then move it here.` : `${where} has no PDU, so a server there has no outlet. Add a PDU to it in Equipment first.`;
    if (rack === asked) blocked = why || `${where} has no free ${placeWord(rack)}.`;
    else if (why) not.push(why);
    else full.push(where);
  }
  if (full.length) not.unshift(`${listWords(full)} ${full.length > 1 ? "have" : "has"} no free floor.`);
  return { places, blocked, not };
}
