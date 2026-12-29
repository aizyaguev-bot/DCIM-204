// Places as Scan & Track names and draws them: { rack, u, position }. u 0 is a whole rack or storage; in a rack u 1-4 is
// a floor (1 at the top), in a storage rack a shelf 1-16; a higher number is an old "U" record. Pure (no React).
import { MAIN_STORAGE } from "../api/inventory.js";
import { RACK_FLOORS, STORAGE_SHELVES, floorsFor, isStorageRack, rackLabel } from "../components/racks/floors.js";

const text = value => (value == null ? "" : String(value).trim());
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });

export const placeOf = item => ({ rack: item.rack, u: item.u ?? 0, position: item.shelf_position || "" });
export const samePlace = (a, b) => Boolean(a && b) && a.rack === b.rack && Number(a.u) === Number(b.u) && text(a.position) === text(b.position);

// A place the server accepts: a rack of the inventory, 0-42 (Main storage: 0-16 and no position).
export const validPlace = (place, racks) => Boolean(place) && racks.includes(place.rack) && Number.isInteger(place.u) && place.u >= 0 && place.u <= 42
  && (place.rack !== MAIN_STORAGE || (place.u <= STORAGE_SHELVES && !text(place.position)));

// "Rack-04, floor 2, left", "Rack-04, U 7", "Storage shelf, shelf 3", "Main storage". whole: say that no floor is named.
export function placeName(place, { whole = false } = {}) {
  if (!place?.rack) return "no place";
  const n = Number(place.u) || 0, storage = isStorageRack(place.rack);
  const level = n ? (storage ? `shelf ${n}` : n <= RACK_FLOORS ? `floor ${n}` : `U ${n}`) : whole && place.rack !== MAIN_STORAGE ? (storage ? "whole storage" : "whole rack") : "";
  return [rackLabel(place.rack), level, text(place.position)].filter(Boolean).join(", ");
}

// "Rosalind (left), Salamandra and 2 more"
export function unitNames(units, most = 3) {
  const names = units.slice(0, most).map(u => `${u.name}${text(u.shelf_position) ? ` (${text(u.shelf_position)})` : ""}`);
  return units.length > most ? `${names.join(", ")} and ${units.length - most} more` : names.join(", ");
}

// Every place of the inventory for the small map: { racks, storages }, each [{ name, storage, floors, loose, units }], and
// known: the servers were read (until then no floor is called free).
//   floors  [{ key, rack, n, server, units }]: the server drawn there (the map's), the units recorded there (the inventory's)
//   loose   units recorded in the rack without one of its floors
// racks: the inventory's own list, so a rack the map does not draw can still be chosen.
export function placeGroups({ racks = [], items = [], map = null } = {}) {
  const drawn = new Map([...(map?.racks || []), ...(map?.storages || [])].map(r => [r.name, r]));
  const byRack = new Map();
  for (const item of items) {
    if (!byRack.has(item.rack)) byRack.set(item.rack, []);
    byRack.get(item.rack).push(item);
  }
  const group = name => {
    const units = byRack.get(name) || [], count = floorsFor(name);
    const floors = Array.from({ length: count }, (_, i) => {
      const n = i + 1;
      return { key: `${name}.${n}`, rack: name, n, server: drawn.get(name)?.floors?.[i]?.server || null, units: units.filter(u => Number(u.u) === n) };
    });
    return { name, storage: isStorageRack(name), floors, units, loose: units.filter(u => !(Number(u.u) >= 1 && Number(u.u) <= count)) };
  };
  const names = [...new Set(racks)].sort(natural);
  return { racks: names.filter(n => !isStorageRack(n)).map(group), storages: names.filter(isStorageRack).map(group), known: map?.ready === true };
}

// What a chosen place holds: its server and the units recorded there (a whole rack: the ones without a floor).
export function atPlace(groups, place) {
  const rack = [...groups.racks, ...groups.storages].find(r => r.name === place?.rack);
  if (!rack) return { rack: null, server: null, units: [] };
  const floor = rack.floors.find(f => f.n === Number(place.u));
  if (floor) return { rack, server: floor.server, units: floor.units };
  return { rack, server: null, units: rack.units.filter(u => (Number(u.u) || 0) === (Number(place.u) || 0)) };
}
