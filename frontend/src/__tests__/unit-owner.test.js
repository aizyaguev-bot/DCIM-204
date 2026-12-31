// node --test src/__tests__/unit-owner.test.js
// A unit's owner (the rule: unitOwner.js): the owner of the server on its floor, else its own saved owner. The unit's
// window and the lists have it from units/unitModel.js, the labels from shelfLabels.js. Which one of several servers on a
// floor it is: server-identity.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildLabIndex } from "../lab/labIndex.js";
import { buildShelfLabels } from "../shelfLabels.js";
import { itemOwnerKey, ownerOfUnit } from "../unitOwner.js";
import { floorServer, unitOwner } from "../units/unitModel.js";

const server = (key, name, rack, u) => ({ key, name, rack, slot: u, pdu: [], kvm: [], dcim_ids: [key], drawn: { rack, u, auto: false } });
const unit = (id, u, name = id) => ({ id, name, u });
// Whose a unit on that rack is: [its owner, the server it has it from].
const ownerOn = (rack, item, servers, owners) => { const found = unitOwner(item, rack, { locations: { servers }, owners }); return [found.owner, found.server?.name ?? null]; };

test("a unit on a floor with a server takes the server's owner, not its own", () => {
  assert.deepEqual(ownerOn("Rack-01", unit("tray", 2), [server("opt12", "OPT12", "Rack-01", 2)], { opt12: "Ariel Vinograd", "item:tray": "Dana" }), ["Ariel Vinograd", "OPT12"]);
});

test("the server has no owner: the unit has none either (its own saved owner does not count there)", () => {
  assert.deepEqual(ownerOn("Rack-01", unit("tray", 3), [server("s", "OPT3", "Rack-01", 3)], { "item:tray": "Dana" }), ["", "OPT3"]);
});

test("no server on the floor, the rack level or a storage shelf without a server: the unit's own owner, else none", () => {
  const servers = [server("s0", "OPT0", "Rack-01", 0), server("s72", "OPT72", "Storage-Main", 3)];
  const owners = { s0: "Server owner", s72: "Hardware team", "item:alone": "Dana", "item:whole": "Rack owner", "item:box": "Eden Levi", "item:nic": "Someone" };
  assert.deepEqual(ownerOn("Rack-01", unit("alone", 1), servers, owners), ["Dana", null]);
  assert.deepEqual(ownerOn("Rack-01", unit("nobody", 2), servers, owners), ["", null]);
  assert.deepEqual(ownerOn("Rack-01", unit("whole", 0), servers, owners), ["Rack owner", null], "u 0 is no floor");
  assert.equal(floorServer({ servers }, "Rack-01", 0), null);
  assert.equal(floorServer(null, "Rack-01", 1), null);
  assert.deepEqual(ownerOn("Storage-Main", unit("box", 7), servers, owners), ["Eden Levi", null]);
  assert.deepEqual(ownerOn("Storage-Main", unit("nic", 3), servers, owners), ["Hardware team", "OPT72"], "a storage shelf with a server: the server's owner");
});

test("the shown owner follows a move and a change of the server's owner", () => {
  const servers = [server("opt11", "OPT11", "Rack-01", 1), server("opt12", "OPT12", "Rack-01", 2)], owners = { opt11: "Owner 1", opt12: "Owner 2", "item:tray": "Own" };
  assert.deepEqual([1, 2, 4].map(u => ownerOn("Rack-01", unit("tray", u), servers, owners)[0]), ["Owner 1", "Owner 2", "Own"]);
  assert.equal(ownerOn("Rack-01", unit("tray", 1), servers, { ...owners, opt11: "New owner" })[0], "New owner");
});

test("the unit's window names the server it has its owner from, and says whether that is a floor or a shelf", () => {
  const source = readFileSync(new URL("../units/UnitWindow.jsx", import.meta.url), "utf8");
  assert.match(source, /const word = rackHasFloors\(rack\) \? "floor" : "shelf"/);
  assert.match(source, /data-action="open-owner-server" onClick=\{openServer\}>\{server\.name\}<\/Lk>, the server on this \{word\}\./);
});

test("a unit's own owner is saved under its key in the owner map", () => {
  assert.equal(itemOwnerKey("ci-1"), "item:ci-1");
  const saved = { opt12: "Ariel", "item:tray": " Dana " };
  assert.deepEqual([ownerOfUnit(saved, "tray"), ownerOfUnit(saved, "none"), ownerOfUnit(undefined, "tray")], ["Dana", "", ""]);
});

test("search by the server's owner finds the unit on its floor; the unit's own old owner no longer does", () => {
  const { rows } = buildLabIndex({ locations: { servers: [server("opt12", "OPT12", "Rack-01", 2)] }, rackItems: { "Rack-01": [unit("tray", 2, "Portia tray")] },
    owners: { opt12: "Ariel Vinograd", "item:tray": "Dana" } }, "viewer");
  const found = word => rows.filter(row => row.searchText.includes(word)).map(row => row.uid).sort();
  assert.deepEqual([found("ariel"), found("dana")], [["server:opt12", "unit:tray"], []]);
});

test("shelf labels: a unit-only floor keeps its own owner, a server floor shows the server's owner", () => {
  const entry = (kind, id, name) => ({ kind, data: { id, name } });
  const rows = [{ u: 1, items: [entry("custom", "alone", "Box")] }, { u: 2, items: [entry("server", "opt12", "OPT12"), entry("custom", "tray", "Tray")] }];
  const labels = buildShelfLabels([{ rack: "Rack-01", storage: false, rows }], { opt12: "Ariel", "item:alone": "Dana", "item:tray": "Old" });
  assert.deepEqual(labels.map(l => [l.u, l.owner, l.server]), [[1, "Dana", "—"], [2, "Ariel", "OPT12"]]);
});
