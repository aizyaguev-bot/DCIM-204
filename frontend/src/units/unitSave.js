// Changes to the list of units (GET and PUT /api/rack-items): one unit changed, moved, added or taken back. The list is one
// document that every session saves, so a save names the revision it was made on. When somebody else saved meanwhile, the
// list is read again once: the change is made on it when it still fits, else nothing is saved and the reason is said.
// Pure (the requests are handed in), so node --test runs it (__tests__/unit-save.test.js).
import { addUnit, editUnit, findUnit, moveUnit, unitU } from "./unitModel.js";
import { changedElsewhere, fieldWord, savedText, untouchedSince } from "./unitDraft.js";
import { placeWords, unitWhere } from "./unitText.js";

const nameOf = item => item?.name || item?.id;
const isAt = (found, place) => !!found && found.rack === place.rack && unitU(found.item) === (place.u || 0) && savedText(found.item, "shelf_position").trim() === (place.position || "");

// task: { change(list) -> list, blocked(list) -> "" | why it does not fit any more }
// list, etag: the list the person sees; without one it is read first. load() -> { data, etag }, put(list, etag) saves;
// a put that was refused because the list is not the latest throws an error with .stale.
export async function saveList(task, { list = null, etag = null, load, put }) {
  const again = async () => {
    const fresh = await load(), why = task.blocked(fresh.data);
    if (why) throw Object.assign(new Error(why), { refused: true });
    return put(task.change(fresh.data), fresh.etag);
  };
  if (!list || !etag) return again();
  try { return await put(task.change(list), etag); }
  catch (e) { if (!e.stale) throw e; }
  return again();
}

// The fields of a unit. seen: the unit as the person saw it.
export const editTask = (seen, changes) => ({
  change: list => editUnit(list, seen.id, changes),
  blocked(list) {
    const now = findUnit(list, seen.id)?.item;
    if (!now) return `${nameOf(seen)} was deleted in another session, so nothing was saved.`;
    const others = changedElsewhere(seen, now, changes);
    return others.length ? `Nothing was saved: ${others.map(f => `the ${fieldWord(f)} ${f === "notes" ? "are" : "is"} ${savedText(now, f) ? `"${savedText(now, f)}"` : "empty"} now`).join(" and ")}, saved in another session. Check it and save again.` : "";
  },
});
// The fields of a saved edit back to what they said before (unitDraft.js editBefore).
export const undoEditTask = (item, changes, before) => ({
  change: list => editUnit(list, item.id, before),
  blocked: list => (untouchedSince(findUnit(list, item.id)?.item, changes) ? "" : `Not undone: ${nameOf(item)} was changed again meanwhile.`),
});

// A unit to another place { rack, u, position }. at: where the person saw it.
export const moveTask = (item, at, place) => ({
  change: list => editUnit(moveUnit(list, item.id, place.rack, place.u || 0), item.id, { shelf_position: place.position || "" }),
  blocked(list) {
    const now = findUnit(list, item.id);
    if (!now) return `${nameOf(item)} was deleted in another session, so nothing was moved.`;
    return isAt(now, at) ? "" : `${nameOf(item)} is in ${unitWhere(now.item, now.rack)} now, moved in another session. Nothing was moved; choose again.`;
  },
});
export const undoMoveTask = (item, at, place) => ({ change: moveTask(item, place, at).change,
  blocked: list => (isAt(findUnit(list, item.id), place) ? "" : `Not undone: ${nameOf(item)} was moved or deleted again meanwhile.`) });

// A new unit, and its Undo while it is exactly what was added.
export const addTask = (rack, unit) => ({ change: list => addUnit(list, rack, unit), blocked: () => "" });
export const undoAddTask = (rack, unit) => ({
  change: list => ({ ...list, [rack]: list[rack].filter(item => String(item?.id) !== String(unit.id)) }),
  blocked(list) {
    const now = findUnit(list, unit.id);
    if (!now) return `${nameOf(unit)} was already removed.`;
    return now.rack === rack && untouchedSince(now.item, Object.fromEntries(Object.entries(unit).filter(([field]) => field !== "u"))) && unitU(now.item) === (unit.u || 0) ? ""
      : `Not undone: ${nameOf(unit)} was changed in ${placeWords(now.rack, unitU(now.item))} meanwhile. Open it to look at it.`;
  },
});
