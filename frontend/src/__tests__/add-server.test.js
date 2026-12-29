// Add server (server/AddServerDialog.jsx, one-place WP-5): the rack, its free floors, the free PDU outlets and KVM ports
// it offers, the name check and the rack_slots pin (server/addServerModel.js). Pure; node --test.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { floorOutlet } from "../components/racks/serverMove.js";
import { addFloors, addOutlets, addRacks, dcimId, defaultKvm, labelsWith, nameProblem, withPin, withRack, withoutPin, withoutRack } from "../server/addServerModel.js";
import { consoleChoices } from "../server/moveText.js";

const read = rel => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const pdu5 = { id: "pdu5", name: "PDU 05", kind: "pdu", rack: "Rack-05", port_count: 4, labels: { 1: "OPT51", 2: "Spare", 3: "OPT53 (PSU1)", 4: "OPT53 (PSU2)" }, labels_revision: "r5" };
const pdu6 = { id: "pdu6", name: "PDU 06", kind: "pdu", rack: "Rack-06", port_count: 6, labels: { 1: "OPT61", 2: "KVM Power", 3: "OptXXX", 4: "empty", 5: "" } };
const pdu8 = { id: "pdu8", name: "PDU-Rack-08", kind: "pdu", rack: "Rack-08", port_count: 0, labels: {} };
const kvm5 = { id: "kvm5", name: "KVM 05", kind: "kvm", rack: "Rack-05", port_count: 4, labels: { 1: "OPT51", 2: "Spare", 3: "Port 3" } };
const rackRow = { id: "r5", name: "Compute-Rack-05", kind: "rack", rack: "Rack-05", model: "Compute" };
const devices = [pdu5, pdu6, pdu8, kvm5, rackRow];
const row = (name, rack, u, extra = {}) => ({ key: name.toLowerCase(), name, rack, slot: u, pdu: [{ device_id: "pdu5", port: "1", label: name }], kvm: [],
  drawn: { rack, u, auto: false }, ...extra });
const locations = { servers: [row("OPT51", "Rack-05", 1), row("OPT53", "Rack-05", 3), row("OPT74", "Rack-07", 4, { removed: true }),
  { key: "opt90", name: "OPT90", rack: "Rack-02", slot: null, pdu: [], kvm: [{ device_id: "kvm2", port: "2", label: "OPT90" }], drawn: null }],
  empty_ports: { pdu: [{ device_id: "pdu5", port: "2" }, { device_id: "pdu6", port: "3" }, { device_id: "pdu6", port: "4" }, { device_id: "pdu6", port: "5" }, { device_id: "pdu6", port: "6" }],
    kvm: [{ device_id: "kvm5", port: "2" }, { device_id: "kvm5", port: "3" }, { device_id: "kvm5", port: "4" }] } };

test("addRacks: every rack with a PDU, in natural order; the rack it was opened from too", () => {
  assert.deepEqual(addRacks(devices), ["Rack-05", "Rack-06", "Rack-08"]);
  assert.deepEqual(addRacks(devices, "Storage-Main"), ["Rack-05", "Rack-06", "Rack-08", "Storage-Main"]);
});

test("addOutlets: free outlets only (never a server, KVM Power or PDU), blank / default / empty / spare first", () => {
  const five = addOutlets(devices, {}, "Rack-05", locations.empty_ports.pdu);
  assert.deepEqual(five.map(o => [o.value, o.label, o.rank]), [["pdu5:2", "Spare", 0]]);
  const six = addOutlets(devices, {}, "Rack-06", locations.empty_ports.pdu);
  assert.deepEqual(six.map(o => [o.outlet, o.label, o.rank]), [[4, "empty", 0], [5, "", 0], [6, "", 0], [3, "OptXXX", 1]]);
  // A reachable PDU's live name wins over the saved label: a server named only on the PDU itself is not free.
  const live = { pdu6: { reachable: true, outlets: [{ number: 5, label: "OPT65" }, { number: 6, label: "Outlet 6" }] } };
  assert.deepEqual(addOutlets(devices, live, "Rack-06").map(o => o.outlet), [4, 6, 3]);
  // The backend's empty-port list (it knows names the PDU reported earlier): an outlet it leaves out is not offered.
  assert.deepEqual(addOutlets(devices, {}, "Rack-06", [{ device_id: "pdu6", port: "6" }]).map(o => o.outlet), [6]);
  // No outlet count and no reading: nothing to offer.
  assert.deepEqual(addOutlets(devices, {}, "Rack-08", []), []);
  assert.deepEqual(addOutlets(devices, {}, "Rack-09"), []);
});

test("a rack without a PDU of its own gets the free outlets of the one shared with it, and none of them by its number", () => {
  const shared = { ...pdu6, notes: "top, shared:Rack-07", labels: { ...pdu6.labels, 4: "spare" } }, all = [pdu5, shared, kvm5, rackRow];
  const seven = addOutlets(all, {}, "Rack-07", locations.empty_ports.pdu);
  assert.deepEqual(seven.map(o => [o.value, o.shared]), [["pdu6:4", true], ["pdu6:5", true], ["pdu6:6", true], ["pdu6:3", true]]);
  assert.deepEqual(addOutlets([...all, { ...pdu8, rack: "Rack-07", port_count: 1 }], {}, "Rack-07").map(o => o.value), ["pdu8:1"], "its own PDU comes first");
  const six = addOutlets(all, {}, "Rack-06");
  assert.ok(six.every(o => !("shared" in o)));
  assert.equal(floorOutlet(six, 4)?.value, "pdu6:4", "on its own rack the number names the floor");
  assert.equal(floorOutlet(seven, 4), null, "for the other rack it may mean a floor of either, so the person chooses");
});

test("the rack of a new server on a shared PDU's outlet: written beside the others, and taken back only when it is still the one written", () => {
  const doc = { opt61: "Rack-07" };
  assert.deepEqual(withRack(doc, "opt99", "Rack-07"), { opt61: "Rack-07", opt99: "Rack-07" });
  assert.deepEqual(doc, { opt61: "Rack-07" }, "the document that was read stays as it is");
  assert.deepEqual(withoutRack({ opt61: "Rack-07", opt99: "Rack-07" }, "opt99", "Rack-07"), { opt61: "Rack-07" });
  assert.deepEqual(withoutRack({ opt99: "Rack-03" }, "opt99", "Rack-07"), { opt99: "Rack-03" }, "somebody else moved it meanwhile");
  assert.deepEqual([withRack(null, "a", "b"), withoutRack([], "a", "b")], [{ a: "b" }, {}]);
});

// addServerSave.js imports the site's requests, so its text is run with made-up layout files and PDUs.
const saveText = readFileSync(new URL("../server/addServerSave.js", import.meta.url), "utf8").replace(/^import .*$/gm, "").replace("export async function", "async function");
function labFiles({ refuse = null } = {}) {
  const files = { "/api/rack-slots": { "Rack-06": { opt61: 1 } }, "/api/rack-overrides": {} }, calls = [];
  const saveLayout = async (path, edit) => { files[path] = edit(files[path]); calls.push(path); };
  const act = { during: run => run(), reload: async () => {}, app: { saveLabels: async (id, labels) => { calls.push(id); if (refuse) throw refuse; files[id] = labels; } } };
  const put = async (key, id) => { calls.push(`owner:${key}:${id}`); };
  const run = new Function("saveLayout", "putOwner", "saveMonitorAddress", "windowKey", "dcimId", "labelsWith", "withPin", "withRack", "withoutPin", "withoutRack", `${saveText}\nreturn saveNewServer;`)(
    saveLayout, put, async () => {}, name => name.toLowerCase(), dcimId, labelsWith, withPin, withRack, withoutPin, withoutRack);
  return { files, calls, add: (rack, outlet) => run({ act, devices: [pdu5, pdu6], rack, floor: 3, outlet: { pduId: "pdu6", outlet }, name: "OPT99" }) };
}

test("a new server on a shared PDU's outlet: its floor and its rack are saved before its name, and both go back when that is refused", async () => {
  const good = labFiles();
  assert.deepEqual(await good.add("Rack-07", 4), { key: "opt99", name: "OPT99", notSaved: [] });
  assert.deepEqual(good.calls, ["/api/rack-slots", "/api/rack-overrides", "pdu6"], "nobody sees it on the other rack in between");
  assert.deepEqual([good.files["/api/rack-slots"], good.files["/api/rack-overrides"], good.files.pdu6["4"]], [{ "Rack-06": { opt61: 1 }, "Rack-07": { opt99: 3 } }, { opt99: "Rack-07" }, "OPT99"]);
  const refused = labFiles({ refuse: Object.assign(new Error("x"), { status: 409 }) });
  await assert.rejects(refused.add("Rack-07", 4), /^Error: Nothing was added: The port names of PDU 06 were changed in another session\./);
  assert.deepEqual([refused.files["/api/rack-slots"], refused.files["/api/rack-overrides"]], [{ "Rack-06": { opt61: 1 }, "Rack-07": {} }, {}], "nothing is left half added");
  const own = labFiles();
  await own.add("Rack-06", 4);
  assert.deepEqual(own.calls, ["/api/rack-slots", "pdu6"], "on the PDU's own rack its rack is not saved: it follows from the outlet");
});

test("defaultKvm: the spare port with the floor's number, out of the rack's own free ones, is preselected", () => {
  const { own, all } = consoleChoices({ devices, servers: [], rack: "Rack-05", empty: locations.empty_ports.kvm });
  assert.deepEqual(all.map(p => [p.value, p.label]), [["kvm5:2", "Spare"], ["kvm5:3", "Port 3"], ["kvm5:4", ""]]);
  assert.equal(defaultKvm(own, 2), "kvm5:2");
  assert.equal(defaultKvm(own, 4), "", "no KVM port unless the KVM says which one serves the floor");
});

test("addFloors: the rack's floors with the servers on them; a removed server takes none", () => {
  const taken = rack => addFloors(locations, new Set(), rack).map(f => [f.u, f.taken]);
  assert.deepEqual(taken("Rack-05"), [[1, ["OPT51"]], [2, []], [3, ["OPT53"]], [4, []]]);
  assert.deepEqual(taken("Rack-07"), [[1, []], [2, []], [3, []], [4, []]], "OPT74 was removed");
  assert.deepEqual(addFloors(locations, null, ""), []);
});

test("nameProblem: a server name that is new; a placeholder, an existing or a removed server is refused", () => {
  assert.equal(nameProblem("OPT52", locations), null);
  assert.equal(nameProblem("  opt52 (psu1) ", locations), null);
  assert.match(nameProblem("", locations).text, /Type the server's name/);
  assert.match(nameProblem("Spare", locations).text, /is not a server name/);
  assert.match(nameProblem("Outlet 3", locations).text, /is not a server name/);
  assert.match(nameProblem("OptXXX", locations).text, /is not a server name/);
  assert.deepEqual(nameProblem("opt51", locations), { key: "opt51", name: "OPT51", text: "OPT51 already exists (Rack-05, floor 1). Open it to change its place or ports." });
  assert.equal(nameProblem("OPT53 (PSU2)", locations).key, "opt53", "a feed name is its server");
  assert.match(nameProblem("OPT90", locations).text, /^OPT90 already exists \(Rack-02\)/, "a KVM-only server exists too");
  assert.deepEqual(nameProblem("OPT74", locations), { key: "opt74", removed: true, name: "OPT74", text: "OPT74 was removed from the lab. Restore it, or choose another name." });
  assert.equal(nameProblem("OPT98", locations, { servers: [{ key: "opt98", name: "OPT98", active: true }] }).removed, true, "removed, with no row any more");
  assert.equal(nameProblem("OPT98", locations, { servers: [{ key: "opt98", name: "OPT98", active: false }] }), null, "restored long ago");
});

test("withPin / withoutPin: the new server's floor in rack_slots, and taken back only while it is the one written", () => {
  const doc = { "Rack-05": { opt51: 1 }, "Rack-06": { opt61: 1 } };
  const pinned = withPin(doc, "Rack-05", dcimId(" OPT52 "), 2);
  assert.deepEqual(pinned, { "Rack-05": { opt51: 1, opt52: 2 }, "Rack-06": { opt61: 1 } });
  assert.deepEqual(doc["Rack-05"], { opt51: 1 }, "the input is not changed");
  assert.deepEqual(withPin({}, "Rack-09", "opt91", 1), { "Rack-09": { opt91: 1 } });
  assert.throws(() => withPin({ "Rack-05": [1] }, "Rack-05", "opt52", 2), /cannot be read/);
  assert.deepEqual(withoutPin(pinned, "Rack-05", "opt52", 2), doc);
  assert.deepEqual(withoutPin({ "Rack-05": { opt52: 3 } }, "Rack-05", "opt52", 2), { "Rack-05": { opt52: 3 } }, "moved meanwhile: kept");
});

test("labelsWith: the device's saved labels with the new name on that port (Racks' old + OPT write)", () => {
  assert.deepEqual(labelsWith(pdu5, 2, " OPT52 "), { 1: "OPT51", 2: "OPT52", 3: "OPT53 (PSU1)", 4: "OPT53 (PSU2)" });
  assert.deepEqual(labelsWith({}, "3", "OPT13"), { 3: "OPT13" });
});

test("one save for the dialog and the Lab page's free floor: the floor is pinned first, the label is the same PATCH as before, a refusal takes the pin back", () => {
  const save = read("../server/addServerSave.js");
  const pin = save.indexOf('saveLayout("/api/rack-slots", doc => withPin('), label = save.indexOf("act.app.saveLabels(pdu.id, labelsWith(");
  assert.ok(pin > 0 && label > pin, "pin, then the outlet label");
  assert.match(save, /act\.app\.saveLabels\(pdu\.id, labelsWith\(pdu, outlet\.outlet, serverName\), pdu\.labels_revision\)/, "the PDU's saved labels, with their revision");
  assert.match(save, /if \(pinned\) await saveLayout\("\/api\/rack-slots", doc => withoutPin\(/);
  const refusal = save.indexOf("throw new Error(`Nothing was added:");
  for (const optional of ["labelsWith(kvm,", "putOwner(ownerKey, engineerId)", "saveMonitorAddress({"]) {
    assert.ok(save.indexOf(optional) > refusal, `${optional} comes after the server itself is saved`);
  }
  assert.equal((save.match(/notSaved\.push\(/g) || []).length, 3, "the KVM port, the owner and the address are each reported, never undoing the server");
  const dialog = read("../server/AddServerDialog.jsx"), band = read("../map/DockPlace.jsx");
  for (const [file, source] of [["AddServerDialog", dialog], ["DockPlace", band]]) {
    assert.match(source, /saveNewServer\(\{/, `${file} saves through it`);
    assert.doesNotMatch(source, /withPin\(|labelsWith\(/, `${file} has no save of its own`);
  }
  assert.match(dialog, /act\.openServer\(key\)/, "then the new server opens");
  assert.match(dialog, /data-dialog="add-server"/);
  assert.match(read("../map/StatusLine.jsx"), /\{can\.operate && <Btn [^>]*data-action="add-server" onClick=\{onAddServer\}>/, "Operator and up");
});
