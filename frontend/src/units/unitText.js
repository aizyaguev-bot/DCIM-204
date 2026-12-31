// The words of the unit and cooling windows and of the dialogs about them: where something is, when it was last scanned,
// what happened to it. Pure (no React, no DOM), so node --test imports it (__tests__/unit-text.test.js).
import { validFloor } from "../components/racks/floors.js";
import { placeName } from "../scan/places.js";
import { eventTime } from "../server/serverText.js";
import { NOT_SEEN_DAYS, UNIT_TYPES, daysSince, unitTypeText, unitU } from "./unitModel.js";

const text = value => (value == null ? "" : String(value).trim());

// A type of unit, in the words of Scan & Track.
const TYPE_WORDS = { patchpanel: "Patch panel", cable: "Cable", blank: "Blank panel" };
export const typeWords = type => TYPE_WORDS[type] || unitTypeText(type);
export const TYPE_CHOICES = UNIT_TYPES.map(([type]) => [type, typeWords(type)]);

// "Rack-04, floor 3", "Rack-04, floor 3, left", "Rack-04, whole rack", "Rack-04, U 7", "Storage shelf, shelf 4", "Main storage"
export const placeWords = (rack, u = 0, position = "") => placeName({ rack, u, position }, { whole: true });
export const unitWhere = (item, rack) => placeWords(rack, unitU(item), item?.shelf_position);

// What "Show on the map" selects: the exact floor or shelf, else the rack. unit: which of the units there is shown first
// (its id, "cooling:<id>" for a cooling unit: mapModel.js unitRef).
export const mapTarget = (rack, u, unit = "") => (validFloor(u, rack) ? { kind: "floor", id: `${rack}.${u}`, ...(unit && { unit: String(unit) }) } : { kind: "rack", id: rack });

const timeOf = value => (value == null || value === "" ? NaN : typeof value === "number" ? (value < 1e12 ? value * 1000 : value) : Date.parse(value));
export const whenWords = (value, now = Date.now()) => eventTime(timeOf(value), now);

// When a scan last confirmed a unit: { text, old }. old: so long ago that it may be gone.
export function seenWords(item, now = Date.now()) {
  const days = daysSince(item?.last_seen_at, now);
  if (days == null) return { text: "Never scanned", old: false };
  return days >= NOT_SEEN_DAYS ? { text: `Not seen for ${days} days`, old: true } : { text: `Last seen ${whenWords(item.last_seen_at, now)}`, old: false };
}

// ── the history ── newest first: { at, text, detail }. An entry names its places as { rack, u, position }; one from an
// older list is already a text.
const where = place => (typeof place === "string" ? place.replaceAll(" · ", ", ") : place?.rack ? placeWords(place.rack, Number(place.u) || 0, place.position) : "");
const NOTES = { "Edited in DCIM or 3D Twin": "", "Moved with its server in DCIM or 3D Twin": "Together with its server" };
const upper = word => word[0].toUpperCase() + word.slice(1);

export function unitEvents(item) {
  return (Array.isArray(item?.tracking_history) ? item.tracking_history : []).filter(h => h && typeof h === "object").map(h => {
    const action = text(h.action) || "changed", from = where(h.from), to = where(h.to), note = text(h.note), detail = NOTES[note] ?? note;
    const looked = action === "details updated" && /^Details from (.+?): (.+)$/.exec(note);
    if (looked) return { at: h.at || null, text: "Details filled in from its serial number", detail: `${looked[2]} (${looked[1]})` };
    const said = action === "registered" ? `Registered${to && ` in ${to}`}` : action === "confirmed" ? `Confirmed${to && ` in ${to}`}`
      : action === "moved" ? `Moved${from && ` from ${from}`}${to && ` to ${to}`}` : action === "details updated" ? "Details changed" : action === "barcode linked" ? "Barcode linked"
      : `${upper(action)}${from && from !== to ? ` from ${from}` : ""}${to ? ` ${from && from !== to ? "to" : "in"} ${to}` : ""}`;
    return { at: h.at || null, text: said, detail };
  }).reverse();
}
