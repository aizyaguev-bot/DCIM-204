import test from "node:test";
import assert from "node:assert/strict";
import { MAIN_STORAGE } from "../api/inventory.js";
import { RACK_NAME_MAX, rackNamesIn, renamedChillers, renamedDevices, renamedLayout, renamedText, renameProblem, renameRack } from "../devices/rackRename.js";

// A made-up lab in memory; addresses are documentation addresses.
const lab = () => ({
  devices: [
    { id: "p1", kind: "pdu", name: "PDU-Rack-01", ip: "192.0.2.1", rack: "Rack-01", model: "Raritan PDU", port_count: 24, notes: "spare fuse, shared:Rack-02" },
    { id: "p2", kind: "pdu", name: "PDU-Rack-02", ip: "192.0.2.3", rack: "Rack-02", model: "Raritan PDU", port_count: 24, notes: "shared:Rack-01, shared:Rack-010" },
    { id: "r1", kind: "rack", name: "Rack-01", ip: "0.0.0.0", rack: "Rack-01", model: "Compute", port_count: 0, notes: "" },
    { id: "k9", kind: "kvm", name: "KVM-Unit-9", ip: "192.0.2.9", rack: "Rack-02", model: "KVM", port_count: 8, notes: "" },
  ],
  layout: {
    "/api/rack-slots": { "Rack-01": { opt11: 1, opt12: 2 }, "Rack-02": { opt21: 1 } }, "/api/rack-positions": { "Rack-01": { x: 0 } },
    "/api/rack-overrides": { opt13: "Rack-01", opt22: "Rack-02" }, "/api/rack-items": { "Rack-01": [{ id: "u1", name: "Switch A", u: 1 }, { id: "u2", name: "Tray", u: 2 }], "Rack-02": [{ id: "u3", name: "Fan", u: 1 }] },
  },
  chillers: { units: [{ id: "c1", name: "Cooling", rack: "Rack-01", u: 1 }, { id: "c2", name: "Cooling 2", rack: "Rack-02", u: 1 }], notes: "kept" },
});
const PATHS = { rack_slots: "/api/rack-slots", rack_positions: "/api/rack-positions", rack_overrides: "/api/rack-overrides", rack_items: "/api/rack-items" };
// fail(step) throws the error of that write. step: "device:p1", "layout", "chillers"
function server(fail = () => null) {
  const state = lab(), log = [];
  let revision = 1;
  const guard = step => { log.push(step); const error = fail(step, log); if (error) throw error; };
  return { state, log, api: {
    devices: async () => structuredClone(state.devices),
    load: async path => ({ data: structuredClone(path === "/api/chillers" ? state.chillers : state.layout[path]), etag: `r${revision}` }),
    saveDevice: async (id, body) => { guard(`device:${id}`); Object.assign(state.devices.find(d => d.id === id), body); },
    saveLayout: async body => {
      guard("layout");
      for (const [name, part] of Object.entries(body)) if (part.if_match !== `r${revision}`) throw Object.assign(new Error("changed"), { status: 409 });
      for (const [name, part] of Object.entries(body)) state.layout[PATHS[name]] = part.data;
      revision++;
    },
    saveChillers: async edit => { guard("chillers"); state.chillers = edit(structuredClone(state.chillers)); },
  }, touch: () => { revision++; } };
}

test("the new name: needed, short enough, printable and not in the lab yet", () => {
  const state = lab(), names = rackNamesIn({ devices: state.devices, layout: Object.fromEntries(Object.entries(PATHS).map(([name, path]) => [name, state.layout[path]])), chillers: state.chillers });
  assert.deepEqual([...names].sort(), ["Rack-01", "Rack-02"]);
  const problem = to => renameProblem("Rack-01", to, names);
  assert.equal(problem("Rack-05"), "");
  assert.equal(problem("RACK-01"), "", "other letters of its own name are a new name");
  for (const [to, why] of [["", /Type a name/], ["   ", /Type a name/], ["rack-02 ", /Rack-02 is in the lab already/], ["x".repeat(RACK_NAME_MAX + 1), /at most/], ["Rack\u0007", /cannot be printed/], [MAIN_STORAGE.toLowerCase(), /already/]]) assert.match(problem(to), why, JSON.stringify(to));
  assert.match(renameProblem(MAIN_STORAGE, "Other", names), /keeps its name/);
});

test("everything that names the rack gets the new name, and nothing else changes", () => {
  const state = lab();
  const rows = renamedDevices(state.devices, "Rack-01", "Row A");
  assert.deepEqual(rows.map(r => [r.id, r.body.name, r.body.rack, r.body.notes]), [["p1", "PDU-Rack-01", "Row A", "spare fuse, shared:Rack-02"], ["p2", "PDU-Rack-02", "Rack-02", "shared:Row A, shared:Rack-010"], ["r1", "Row A", "Row A", ""]],
    "a PDU keeps its own name; one elsewhere that feeds the rack names it in its notes; Rack-010 is another rack");
  assert.deepEqual(Object.keys(rows[0].body).sort(), ["ip", "kind", "model", "name", "notes", "port_count", "rack"], "the whole device is saved, without its account");
  const layout = renamedLayout({ rack_slots: state.layout["/api/rack-slots"], rack_positions: {}, rack_overrides: state.layout["/api/rack-overrides"], rack_items: state.layout["/api/rack-items"] }, "Rack-01", "Row A");
  assert.deepEqual(Object.keys(layout).sort(), ["rack_items", "rack_overrides", "rack_slots"], "a list that does not name the rack is not saved");
  assert.deepEqual(layout.rack_overrides, { opt13: "Row A", opt22: "Rack-02" });
  assert.deepEqual(Object.keys(layout.rack_items), ["Row A", "Rack-02"]);
  assert.deepEqual(renamedChillers(state.chillers, "Rack-01", "Row A"), { units: [{ id: "c1", name: "Cooling", rack: "Row A", u: 1 }, { id: "c2", name: "Cooling 2", rack: "Rack-02", u: 1 }], notes: "kept" });
});

test("a rename writes the devices, the layout and the cooling units, and says what moved with the name", async () => {
  const { api, state, log } = server();
  assert.deepEqual(await renameRack({ from: "Rack-01", to: " Row A " }, api), { devices: 3, units: 2, cooling: 1 });
  assert.deepEqual(log, ["device:p1", "device:p2", "device:r1", "layout", "chillers"]);
  assert.doesNotMatch(JSON.stringify(state), /"Rack-01"|shared:Rack-01[,"]/, "no list names the old rack any more");
  assert.deepEqual(state.layout["/api/rack-slots"]["Row A"], { opt11: 1, opt12: 2 }, "every server keeps its floor");
  assert.equal(renamedText("Rack-01", "Row A", { units: 2, cooling: 1 }), "Renamed Rack-01 to Row A, with its 2 units and 1 cooling unit.");
  assert.equal(renamedText("Rack-01", "Row A"), "Renamed Rack-01 to Row A.");
});

test("a step that fails takes back the steps before it", async () => {
  const before = JSON.stringify(lab().devices);
  const { api, state } = server((step, log) => (step === "layout" && log.filter(s => s === "layout").length === 1 ? Object.assign(new Error("disk full"), { status: 500 }) : null));
  await assert.rejects(renameRack({ from: "Rack-01", to: "Row A" }, api), e => e.message === "Nothing was renamed: disk full" && e.partial === false);
  assert.equal(JSON.stringify(state.devices), before);
  assert.ok("Rack-01" in state.layout["/api/rack-slots"]);
});

test("when a step cannot be taken back either, the message says what has which name", async () => {
  const { api } = server((step, log) => (step === "layout" || (step === "device:p1" && log.filter(s => s === step).length > 1) ? new Error("no answer") : null));
  await assert.rejects(renameRack({ from: "Rack-01", to: "Row A" }, api), e => e.partial === true && /only partly renamed/.test(e.message) && /PDU-Rack-01 already says Row A, the rest still says Rack-01/.test(e.message) && /Rename it again to finish/.test(e.message));
});

test("a layout that somebody saved meanwhile is read once more, on their lists", async () => {
  const world = server();
  const load = world.api.load;
  let first = true;
  world.api.saveLayout = (save => async body => { if (first) { first = false; world.state.layout["/api/rack-items"]["Rack-01"].push({ id: "u9", name: "Theirs", u: 3 }); world.touch(); } return save(body); })(world.api.saveLayout);
  world.api.load = load;
  await renameRack({ from: "Rack-01", to: "Row A" }, world.api);
  assert.deepEqual(world.state.layout["/api/rack-items"]["Row A"].map(u => u.id), ["u1", "u2", "u9"], "their unit is in the renamed rack");
});

test("a name that was taken meanwhile is refused before anything is written", async () => {
  const { api, log } = server();
  await assert.rejects(renameRack({ from: "Rack-01", to: "rack-02" }, api), /Rack-02 is in the lab already/);
  assert.deepEqual(log, []);
});
