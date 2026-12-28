// The equipment list of Scan & Track: every unit of the inventory with its place, what the filters and the search leave,
// and the order of a column. Pure (no React), so node --test imports it.
import { toMs } from "../server/serverHistory.js";
import { unitTypeLabel } from "../api/scanParse.js";
import { placeName, placeOf } from "./places.js";

const text = value => (value == null ? "" : String(value).trim());
const natural = (a, b) => String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "base" });
export const typeLabel = type => (type === "other" || !type ? "Other" : unitTypeLabel(type));

// The types a unit can be registered with by hand.
export const UNIT_TYPES = ["switch", "computer", "patchpanel", "cable", "pdu", "kvm", "ups", "other"].map(type => [type, typeLabel(type)]);

export const UNIT_FILTERS = [
  { key: "all", word: n => (n === 1 ? "unit" : "units"), test: () => true },
  { key: "nobarcode", word: () => "without a barcode", test: u => !text(u.barcode) },
  { key: "unconfirmed", word: () => "never confirmed", test: u => toMs(u.last_seen_at) == null },
];

// key, label; sort: the value the column is ordered by ("" goes last in both directions).
export const UNIT_COLUMNS = [
  { key: "name", label: "Unit", sort: u => text(u.name) },
  { key: "type", label: "Type", sort: u => typeLabel(u.type) },
  { key: "place", label: "Place", sort: u => `${text(u.rack)} ${String(u.u ?? 0).padStart(2, "0")} ${text(u.shelf_position)}` },      // the racks, then the storage, as on the map
  { key: "serial", label: "Serial or barcode", sort: u => text(u.serial_number) || text(u.barcode) },
  { key: "part", label: "Part number", sort: u => text(u.part_number) },
  { key: "seen", label: "Confirmed", sort: u => toMs(u.last_seen_at) ?? "" },
];

const unitText = u => [u.name, u.barcode, u.serial_number, u.part_number, u.model, u.mac, u.id, typeLabel(u.type), placeName(placeOf(u))].filter(Boolean).join(" ").toLowerCase();

// The units that match every word of q and the filter, by place unless a column is chosen: sort { key, dir: 1 | -1 }.
export function findUnits(items, { q = "", show = "all", sort = null } = {}) {
  const words = text(q).toLowerCase().split(/\s+/).filter(Boolean), filter = UNIT_FILTERS.find(f => f.key === show) || UNIT_FILTERS[0];
  const rows = items.filter(u => { if (!filter.test(u)) return false; if (!words.length) return true; const t = unitText(u); return words.every(w => t.includes(w)); });
  const column = UNIT_COLUMNS.find(c => c.key === sort?.key) || UNIT_COLUMNS[2], dir = column.key === sort?.key && sort.dir === -1 ? -1 : 1;
  return rows.map(u => ({ u, v: column.sort(u) })).sort((a, b) => {
    if (a.v === "" || b.v === "") return (a.v === "") - (b.v === "") || natural(a.u.name, b.u.name);
    return dir * (typeof a.v === "number" ? a.v - b.v : natural(a.v, b.v)) || natural(a.u.name, b.u.name);
  }).map(x => x.u);
}
