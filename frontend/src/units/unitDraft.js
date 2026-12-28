// What is typed about a unit in its window and which part of it a save sends. Pure (no React, no DOM), so node --test
// imports it (__tests__/unit-draft.test.js). The server checks everything again (backend/app/inventory_store.py).
//
//   A field that was not touched follows the saved unit, and only what differs from it is sent.
//   A linked barcode never changes; a unit without one can be given one.
//   The lab owner's rule, as a scan applies it: a serial number typed for a unit that nothing names yet makes it a switch,
//   unless its part number or model names another product, or a type is chosen by hand.
import { UNIT_DETAILS, detailText, unitDetailChanges } from "../api/inventory.js";
import { GENERIC_UNIT_NAME, isGenericUnit, serialUnitType, unitTypeLabel } from "../api/scanParse.js";
import { unitWhere } from "./unitText.js";

// The rows of the window, in their order: [field, label].
export const UNIT_FIELDS = [["name", "Name"], ["type", "Type"], ["model", "Model"], ["part_number", "Part number"], ["serial_number", "Serial number"],
  ["mac", "MAC address"], ["barcode", "Barcode"], ["shelf_position", "Position"], ["notes", "Notes"]];
export const FIELD_LABEL = Object.fromEntries(UNIT_FIELDS);
export const fieldWord = field => (field === "mac" ? "MAC address" : (FIELD_LABEL[field] || "details").toLowerCase());   // inside a sentence
export const FIELD_MAX = { name: 120, barcode: 120, shelf_position: 120 };   // the others say what is too long (unitDetailChanges)
export const NEW_NOTES_MAX = 500;
const DETAILS = new Set(UNIT_DETAILS.map(([field]) => field));

export const savedText = (item, field) => (field === "type" ? item?.type || "other" : detailText(item, field));
export const isLinked = item => detailText(item, "barcode").trim() !== "";

// draft: { field: text } of the touched fields. from: { field: the saved text when it was first touched }.
// taken: { field, value, text }: what the server refused because another unit has it.
// Returns { value(field), auto (the serial number makes it a switch), changes, errors: { field: text }, moved: { field:
// the text somebody else saved meanwhile }, dirty }.
export function unitEdit(item, draft, { from = {}, taken = null } = {}) {
  const typed = field => draft[field] ?? savedText(item, field);
  const auto = !("type" in draft) && isGenericUnit(item) && !detailText(item, "serial_number").trim() && typed("serial_number").trim() !== ""
    && serialUnitType({ part_number: typed("part_number"), model: typed("model"), code: [typed("serial_number"), item?.barcode].filter(Boolean).join(" ") }) === "switch";
  const plainName = savedText(item, "name").trim().toLowerCase() === GENERIC_UNIT_NAME.toLowerCase();
  const value = field => (auto && field === "type" ? "switch" : auto && field === "name" && !("name" in draft) && plainName ? unitTypeLabel("switch") : typed(field));
  const changes = {}, details = Object.fromEntries([...DETAILS].filter(field => field in draft).map(field => [field, draft[field]]));
  const { changes: changed, errors } = unitDetailChanges(item || {}, details);
  if (value("name").trim() && value("name").trim() !== savedText(item, "name")) changes.name = value("name").trim();
  if ("name" in draft && !draft.name.trim()) errors.name = "A unit needs a name.";
  if (value("type") !== savedText(item, "type")) changes.type = value("type");
  Object.assign(changes, changed);
  if (!isLinked(item) && typed("barcode").trim()) changes.barcode = typed("barcode").trim();
  for (const field of ["shelf_position", "notes"]) if (field in draft && draft[field].trim() !== savedText(item, field)) changes[field] = draft[field].trim();
  if (taken && typed(taken.field) === taken.value && !errors[taken.field]) errors[taken.field] = taken.text;
  const moved = {};
  for (const field of Object.keys(draft)) if (field in from && savedText(item, field) !== from[field] && field in changes) moved[field] = savedText(item, field);
  return { value, auto, changes, errors, moved, dirty: Object.keys(changes).length > 0 || Object.keys(errors).length > 0 };
}

// The field a refusal is about, when another unit has the value: "mac", "barcode" (typed here, the serial number was not)
// or "serial_number"; "" for any other error.
export const takenField = (error, changes = {}) => (!error?.duplicate ? "" : /MAC address/.test(error.message) ? "mac"
  : "barcode" in changes && !("serial_number" in changes) ? "barcode" : "serial_number");

// Which unit has it: "Chameleon in Rack-04, floor 4 has this serial number.". said: the server's words, when the list that
// is known here does not show it. A MAC address is the same in every spelling, as on the server (identity_key).
const sameKey = value => { const text = String(value ?? "").trim(), hex = text.replace(/[:.-]/g, ""); return (/^[0-9a-f]{12}$/i.test(hex) ? hex : text).toLowerCase(); };
export function takenText(list, id, field, value, said) {
  const key = sameKey(value);
  for (const [rack, items] of Object.entries(list || {})) for (const item of Array.isArray(items) ? items : []) {
    if (!item || String(item.id) === String(id) || !key || !["serial_number", "barcode", "mac", "id"].some(f => sameKey(item[f]) === key)) continue;
    return `${item.name || item.id} in ${unitWhere(item, rack)} has this ${fieldWord(field)}.`;
  }
  return said;
}

// The fields of these changes that somebody else saved meanwhile (seen: the unit as the person saw it, now: as it is).
export const changedElsewhere = (seen, now, changes) => Object.keys(changes).filter(field => savedText(seen, field) !== savedText(now, field));

// "the serial number", "the name and 2 other fields": what is not saved yet, for the question before the window closes.
export function editedWords(changes) {
  const fields = Object.keys(changes), first = `the ${fieldWord(fields[0])}`;
  return !fields.length ? "" : fields.length === 1 ? first : `${first} and ${fields.length === 2 ? "another field" : `${fields.length - 1} other fields`}`;
}

// ── Undo of a saved edit ── what the fields said before. null: it cannot be taken back (a linked barcode stays linked).
export const editBefore = (item, changes) => ("barcode" in changes ? null : Object.fromEntries(Object.keys(changes).map(field => [field, savedText(item, field)])));
// Only while the unit still says what was saved then.
export const untouchedSince = (now, changes) => !!now && Object.entries(changes).every(([field, value]) => savedText(now, field) === String(value));

// ── a new unit ── the form of Add unit: every field as text; a name is needed, and a serial number or MAC address that
// another unit has is refused by the server at its field.
export const newUnitForm = () => ({ name: "", type: "other", ...Object.fromEntries([...DETAILS].map(field => [field, ""])), notes: "" });
export function newUnit(id, form, place) {
  const { changes, errors } = unitDetailChanges({}, Object.fromEntries([...DETAILS].map(field => [field, form[field] || ""])));
  if (!form.name.trim()) errors.name = "Type a name for the unit.";
  const unit = { id, name: form.name.trim(), type: form.type, u: place.u, ...(place.position ? { shelf_position: place.position } : {}), ...(form.notes.trim() ? { notes: form.notes.trim() } : {}), ...changes };
  return { unit, errors };
}
