// A unit's owner, by the lab owner's rule (2026-11-10): "a product (unit) on a floor or shelf belongs to whoever is
// registered on the server there". units/unitModel.js unitOwner decides it on the lab's own lists, map/mapModel.js on the
// map; here is the owner saved for the unit itself. Pure (no DOM, no React).
//
//   a unit on a floor or shelf with a server   that server's owner (none when the server has none). Several servers on
//                                              one floor: the first in slot order, the server the map and the shelf
//                                              label show first.
//   a unit on a floor or shelf with no server, its own saved owner ("item:<id>" in the owner map), else none.
//   on the rack level (u 0) or outside a rack
//
// The owner is derived when it is shown: nothing is migrated and a unit's saved owner is never changed. It counts again
// when the unit moves to a floor without a server.

// The owner map's key for a unit (rack item).
export const itemOwnerKey = id => `item:${id}`;

const clean = value => (value == null ? "" : String(value).trim());

// A unit's own saved owner ("" for none).
export const ownerOfUnit = (owners, id) => clean(owners?.[itemOwnerKey(id)]);
