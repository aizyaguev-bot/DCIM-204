// What is selected on the Lab page, from the address's window target, and the way back: a floor's target. Pure.
import { floorName, rackLabel } from "../components/racks/floors.js";
import { parseFloorKey } from "./mapModel.js";

const NOTHING = { kind: "", id: "" };

// { kind: "server", id, server, floor? } | { kind: "pdu" | "kvm", id, device, n } | { kind: "free", id, floor, outlet? } |
// { kind: "shelf", id, floor } (a storage shelf, or a floor that holds only units) | { kind: "rack", id, rack } |
// { kind: "missing", id, what } (the address names something that is not here) | { kind: "" }
// outlet: the one that was chosen for a new server there, "<pdu>:<n>" (on the Power page).
// unit: which of several units on that floor is meant (mapModel.js unitRef); the band shows it first.
// held: the key of a free floor whose form holds typed text. It stays that form when somebody else puts a server there
// meanwhile; taken says which.
export function selectedThing(map, target, held = "") {
  if (!target || !map.ready) return NOTHING;
  const meant = target.unit ? { unit: target.unit } : {};
  if (target.kind === "server") {
    const server = map.byKey.get(target.id);
    return server ? { kind: "server", id: `server:${server.key}`, server, ...meant } : { kind: "missing", id: `server:${target.id}`, what: "server", name: target.id };
  }
  if (target.kind === "dev") {
    const pdu = map.pduById.get(target.id), kvm = map.kvmById.get(target.id);
    if (pdu) return { kind: "pdu", id: `dev:${pdu.id}`, device: pdu, n: target.port || 0 };
    if (kvm) return { kind: "kvm", id: `dev:${kvm.id}`, device: kvm, n: target.port || 0 };
    if (map.rackIds.has(target.id)) return selectedThing(map, { kind: "rack", id: map.rackIds.get(target.id) });      // old links name a rack so
    return { kind: "missing", id: `dev:${target.id}`, what: "device", name: target.id };
  }
  if (target.kind === "rack") {
    const rack = [...map.racks, ...map.storages].find(r => r.name === target.id);
    return rack ? { kind: "rack", id: `rack:${rack.name}`, rack } : { kind: "missing", id: `rack:${target.id}`, what: "rack", name: rackLabel(target.id) };
  }
  if (target.kind === "floor") {
    const floor = floorAt(map, target.id), at = parseFloorKey(target.id);
    if (!floor) return { kind: "missing", id: `floor:${target.id}`, what: "floor", name: at ? floorName(at.rack, at.n) : target.id };
    const outlet = target.outlet || "";
    if (floor.server && held === floor.key) return { kind: "free", id: `floor:${floor.key}`, floor, outlet, taken: floor.server };
    if (floor.server) return { kind: "server", id: `server:${floor.server.key}`, server: floor.server, floor, ...meant };
    return { kind: map.storages.some(s => s.name === floor.rack) ? "shelf" : "free", id: `floor:${floor.key}`, floor, outlet, ...meant };
  }
  return NOTHING;
}

export function floorAt(map, key) {
  const at = parseFloorKey(key);
  const place = at && [...map.racks, ...map.storages].find(r => r.name === at.rack);
  return place?.floors[at.n - 1] || null;
}

export const floorTarget = (floor, outlet = "") => ({ kind: "floor", id: floor.key, ...(outlet && { outlet }) });
export const targetOf = floor => (floor.server ? { kind: "server", id: floor.server.key } : floorTarget(floor));
// The free floors a new server can get, in the order they are offered: the racks with a PDU of their own, then those that
// share one with another rack; near: that rack first.
export function freeFloors(map, near = "") {
  const own = new Set(map.pdus.map(p => p.device.rack)), fed = new Set(map.pdus.flatMap(p => p.racks));
  const racks = [...map.racks.filter(r => own.has(r.name)), ...map.racks.filter(r => !own.has(r.name) && fed.has(r.name))];
  return [...racks.filter(r => r.name === near), ...racks.filter(r => r.name !== near)].flatMap(r => r.floors).filter(f => !f.server);
}
export const floorOf = (map, server) => (server?.floor ? floorAt(map, `${server.rack}.${server.floor}`) : null);

// The next floor from the selected one, a column or a row away: the racks, then the storage shelves (four of them beside
// each floor). Without a selection: the first floor.
export function stepFloor(map, thing, dx, dy) {
  const columns = [...map.racks, ...map.storages];
  if (!columns.length) return null;
  const from = thing.floor || floorOf(map, thing.server);
  const c = from ? columns.findIndex(r => r.name === from.rack) : -1;
  if (c < 0) return columns[0].floors[0];
  const next = Math.max(0, Math.min(columns.length - 1, c + dx));
  let row = from.n - 1;
  if (next !== c) row = Math.round(((row + .5) / columns[c].floors.length) * columns[next].floors.length - .5);
  return columns[next].floors[Math.max(0, Math.min(columns[next].floors.length - 1, row + dy))];
}
