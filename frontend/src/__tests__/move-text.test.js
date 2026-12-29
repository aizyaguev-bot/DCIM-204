import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setStorageRacks } from "../components/racks/floors.js";
import { changeGroups, consoleChoices, firstPlace, floorChanged, floorRows, floorSays, floorWord, freeFloors, freePlaces, kvmWords, listWords, lostWords, outletHint, outletLoad, outletWords, pinWords, portChoices,
  portHolders, portWords, rebasePorts, renameRows, spotWords, standsWords, staysNote, takenParts, takenWords, uncheckedWords, undoPorts, unitMoves } from "../server/moveText.js";

// The words and rows of the dialogs that change where a server stands. What is decided is moveModel.js and the server's
// dry run; these turn a plan into a "Now / After" table in which nothing of the plan is left unsaid.

const pdu = (port, label, name = "PDU-Rack-04") => ({ device_id: name.toLowerCase(), device_name: name, port: String(port), label });
const kvm = (port, label, name = "KVM-Unit-1") => ({ device_id: name.toLowerCase(), device_name: name, port: String(port), label });
const change = (kind, p, before, after) => ({ kind, device_id: p.device_id, device_name: p.device_name, port: p.port, before, after });
const server = (key, name, rack, u, ports = {}) => ({ key, name, rack, drawn: { rack, u }, pdu: ports.pdu || [], kvm: ports.kvm || [] });

test("places and ports in words", () => {
  assert.deepEqual([listWords(["A"]), listWords(["A", "B"]), listWords(["A", "B", "C"]), listWords([])], ["A", "A and B", "A, B and C", ""]);
  assert.equal(spotWords({ rack: "Rack-04", slot: 3 }), "Rack-04, floor 3");
  assert.equal(spotWords(null), "Not on a rack");
  assert.equal(standsWords(server("opt94", "Opt94", "Rack-04", 3)), "Rack-04, floor 3");
  assert.equal(standsWords({ rack: "Rack-04" }), "Rack-04 (not drawn)");
  assert.equal(standsWords({}), "no place");
  assert.equal(portWords(pdu(18, "Opt94"), "pdu"), "PDU-Rack-04 outlet 18");
  assert.equal(portWords(pdu(18, "OPT53 (PSU1)"), "pdu"), "PDU-Rack-04 outlet 18 (PSU1)", "the feed its name carries");
  assert.equal(portWords(kvm(8, "Opt94"), "kvm"), "KVM-Unit-1 port 8");
});

test("a swap: one group per server, the outlet and the console port change hands", () => {
  const a = server("opt94", "Opt94", "Rack-04", 3, { pdu: [pdu(18, "Opt94")], kvm: [kvm(8, "Opt94")] });
  const b = server("opt60", "Opt60", "Rack-04", 4, { pdu: [pdu(9, "Opt60")], kvm: [kvm(7, "Opt60")] });
  const plan = {
    positions: [{ server: "Opt94", before: { rack: "Rack-04", slot: 3 }, after: { rack: "Rack-04", slot: 4 } }, { server: "Opt60", before: { rack: "Rack-04", slot: 4 }, after: { rack: "Rack-04", slot: 3 } }],
    changes: [change("pdu", pdu(18), "Opt94", "Opt60"), change("pdu", pdu(9), "Opt60", "Opt94"), change("kvm", kvm(8), "Opt94", "Opt60"), change("kvm", kvm(7), "Opt60", "Opt94")],
    switch: [{ server: "Opt94", before: { switch: "leaf-1", port: "3" }, after: { switch: "leaf-1", port: "4" } }], unplaced: [],
  };
  const { groups, other } = changeGroups(plan, [a, b]);
  assert.deepEqual(groups.map(g => [g.name, g.rows.map(r => [r.what, r.now, r.after, r.same])]), [
    ["Opt94", [["Place", ["Rack-04, floor 3"], ["Rack-04, floor 4"], false], ["Outlet", ["PDU-Rack-04 outlet 18"], ["PDU-Rack-04 outlet 9"], false],
      ["Console port", ["KVM-Unit-1 port 8"], ["KVM-Unit-1 port 7"], false], ["Switch port", ["leaf-1, port 3"], ["leaf-1, port 4"], false]]],
    ["Opt60", [["Place", ["Rack-04, floor 4"], ["Rack-04, floor 3"], false], ["Outlet", ["PDU-Rack-04 outlet 9"], ["PDU-Rack-04 outlet 18"], false],
      ["Console port", ["KVM-Unit-1 port 7"], ["KVM-Unit-1 port 8"], false]]],
  ]);
  assert.deepEqual(other, []);
});

test("what goes over with a place: the rule until the plan is read, then only what the plan changes", () => {
  const all = ["place", "outlet", "console port"], places = ["Opt94", "Opt60"].map(name => ({ server: name }));
  assert.deepEqual(takenParts(null, "opt60"), all);
  const swap = { positions: places, changes: [change("pdu", pdu(18), "Opt94", "Opt60"), change("pdu", pdu(9), "Opt60", "Opt94")], unchecked: [{ device_name: "KVM-Unit-1", kind: "kvm", ports: ["7", "8"] }] };
  assert.deepEqual(takenParts(swap, "opt60"), ["place", "outlet"], "a KVM that does not answer: its port is not promised");
  assert.deepEqual(takenParts({ ...swap, changes: [...swap.changes, change("kvm", kvm(8), "Opt94", "Opt60")] }, "opt60"), all);
  assert.deepEqual(takenParts({ ...swap, changes: [] }, "opt60"), ["place"]);
  assert.deepEqual(takenParts(swap, "opt12"), all, "the last plan was about another server");
  // A take-over: what the other server gives up, not what the one that comes leaves behind.
  const over = { positions: places, changes: [change("pdu", pdu(9), "Opt60", "Opt94"), change("kvm", kvm(8), "Opt94", "Port 8")] };
  assert.deepEqual(takenParts(over, "opt60", true), ["place", "outlet"]);
});

test("a server on an automatic floor that gets another port stays where it is", () => {
  const b = server("opt128", "opt128", "Rack-04", 1, { pdu: [pdu(21, "opt128")] }), place = { rack: "Rack-04", slot: null };
  const { groups } = changeGroups({ positions: [{ server: "opt128", before: place, after: place }], changes: [change("pdu", pdu(7), "Outlet 7", "opt128")] }, [b]);
  assert.deepEqual(groups[0].rows.map(r => [r.what, r.now, r.after, r.same]), [["Place", ["Rack-04, floor 1"], ["Rack-04, floor 1"], true],
    ["Outlets", ["PDU-Rack-04 outlet 21"], ["PDU-Rack-04 outlet 7", "PDU-Rack-04 outlet 21"], false]]);
});

test("a port that stays is said as well, an automatic floor is the floor a person sees, and a second feed counts", () => {
  const a = { ...server("opt94", "Opt94", "Rack-01", 2, { pdu: [pdu(1, "Opt94 (PSU1)"), pdu(2, "Opt94 (PSU2)")], kvm: [kvm(8, "Opt94")] }) };
  const { groups } = changeGroups({ positions: [{ server: "Opt94", before: { rack: "Rack-01", slot: null }, after: { rack: "Rack-05", slot: 4 } }], changes: [change("pdu", pdu(2), "Opt94 (PSU2)", "Outlet 2")] }, [a]);
  assert.deepEqual(groups[0].rows.map(r => [r.what, r.now, r.after, r.same]), [
    ["Place", ["Rack-01, floor 2"], ["Rack-05, floor 4"], false],
    ["Outlets", ["PDU-Rack-04 outlet 1 (PSU1)", "PDU-Rack-04 outlet 2 (PSU2)"], ["PDU-Rack-04 outlet 1 (PSU1)"], false],
    ["Console port", ["KVM-Unit-1 port 8"], ["KVM-Unit-1 port 8"], true],
  ]);
});

test("a server that loses its place, a clear, and a name that belongs to nobody here", () => {
  const a = server("opt94", "Opt94", "Rack-04", 3, { pdu: [pdu(18, "Opt94")] });
  const plan = { positions: [{ server: "Opt94", before: { rack: "Rack-04", slot: 3 }, after: { rack: "Rack-04", slot: 3 } }], unplaced: ["Opt94"], changes: [change("pdu", pdu(18), "Opt94", "Outlet 18"), change("pdu", pdu(5), "Lamp", "")] };
  const { groups, other } = changeGroups(plan, [a], { notDrawn: true });
  assert.equal(groups[0].unplaced, true);
  assert.deepEqual(groups[0].rows.map(r => [r.what, r.after]), [["Place", ["Rack-04, floor 3, not drawn"]], ["Outlet", []]]);
  assert.deepEqual(other, ["PDU-Rack-04 outlet 5: Lamp becomes no name"], "nothing the plan rewrites is left unsaid");
  assert.deepEqual(changeGroups(null, null), { groups: [], other: [] });
});

test("a rename: every port, the ping monitor, and what the server keeps", () => {
  const plan = { changes: [change("pdu", pdu(18), "Opt94", "Opt95"), change("kvm", kvm(8), "Opt94", "Opt95")], monitor: { before: "Opt94", after: "Opt95" }, position: { rack: "Rack-04", slot: 3 }, owner: { name: "Limor Romano" } };
  assert.deepEqual(renameRows(plan).map(r => [r.what, r.now, r.after, r.same]), [
    ["PDU-Rack-04 outlet 18", ["Opt94"], ["Opt95"], false], ["KVM-Unit-1 port 8", ["Opt94"], ["Opt95"], false], ["Ping monitor", ["Opt94"], ["Opt95"], false],
    ["Place", ["Rack-04, floor 3"], [], true], ["Owner", ["Limor Romano"], [], true]]);
  assert.deepEqual(renameRows(null), []);
});

test("servers that get pinned, units that go along, ports nobody could read", () => {
  assert.equal(pinWords([]), "");
  assert.equal(pinWords(["Opt207"]), "Opt207 is pinned to the floor it shows now, so no other server moves.");
  assert.equal(pinWords(["Opt207", "optn85"]), "Opt207 and optn85 are pinned to the floors they show now, so no other server moves.");
  assert.match(pinWords(Array.from({ length: 9 }, (_, i) => `S${i}`)), /^9 other servers are pinned/);
  assert.deepEqual(unitMoves({ units: [{ server: "Opt94", from: { rack: "Rack-04", slot: 3 }, to: { rack: "Rack-05", slot: 4 }, units: [{ id: "u1", name: "Salamandra" }] }] }).map(m => m.text), ["Salamandra goes along to Rack-05, floor 4."]);
  assert.equal(uncheckedWords([]), "");
  assert.equal(uncheckedWords([{ device_id: "kvm1", device_name: "KVM-Unit-1", kind: "kvm", ports: [2, 3] }]),
    "Not checked: KVM-Unit-1 ports 2 and 3. It does not answer now, so its own port names are unknown and stay as they are. If one of them names a server that moves, correct that name afterwards in the window of the PDU or KVM.");
  assert.match(uncheckedWords([{ device_id: "pdu5", kind: "pdu", ports: ["7"] }, { device_name: "KVM 02", kind: "kvm", ports: ["1", "2"] }]),
    /^Not checked: pdu5 outlet 7; KVM 02 ports 1 and 2\. They do not answer now, so their own port names /, "a device without a name by its id");
});

test("the ports a server can have: its own and every free one, also of a PDU without a port count", () => {
  const devices = [{ id: "pdu-rack-04", name: "PDU-Rack-04", kind: "pdu", rack: "Rack-04", port_count: 0, labels: { 1: "opt128", 2: "Outlet 2", 3: "empty", 18: "Opt94" } }];
  const list = portChoices("pdu", { locations: { empty_ports: { pdu: [] } }, devices, server: { pdu: [pdu(18, "Opt94")] } });
  assert.deepEqual(list.map(p => [p.port, !!p.current]).slice(0, 3), [["2", false], ["3", false], ["4", false]]);
  assert.deepEqual(list.at(-1), { ...pdu(18, "Opt94"), current: true });
  assert.ok(!list.some(p => p.port === "1"), "an outlet that names another server is not offered");
  // The names on the PDU itself count while it answers: outlet 3 names a server there, outlet 5 has no saved name.
  const reading = { reachable: true, outlets: [{ number: 1, label: "opt128" }, { number: 2, label: "Outlet 2" }, { number: 3, label: "Opt77" }, { number: 5, label: "" }] };
  const read = portChoices("pdu", { locations: { empty_ports: { pdu: [] } }, devices: [{ ...devices[0], labels: { 1: "opt128" } }], server: { pdu: [] }, statuses: { "pdu-rack-04": reading } });
  assert.deepEqual(read.map(p => p.port), ["2", "4", "5"]);
  const dialogs = ["MoveDialog", "PortsMoveDialog"].map(name => readFileSync(new URL(`../server/${name}.jsx`, import.meta.url), "utf8"));
  assert.match(dialogs[0], /freeOutlets\(pdus, rack, data\.locations\?\.empty_ports\?\.pdu, data\.pduStatuses\)/);
  assert.match(dialogs[1], /portChoices\("pdu", \{[^\n]*statuses: data\.pduStatuses \}\)/);
});

test("Choose ports: the server got other ports elsewhere, and what was added or taken off here goes on from those", () => {
  const was = [pdu(21, "opt128")], now = [pdu(24, "opt128")], ports = list => list.map(p => [p.port, !!p.current]);
  assert.deepEqual(ports(rebasePorts([{ ...was[0], current: true }], was, now)), [["24", true]], "untouched: it just follows");
  assert.deepEqual(ports(rebasePorts([{ ...was[0], current: true }, pdu(7, "Outlet 7")], was, now)), [["24", true], ["7", false]], "the added one stays added");
  assert.deepEqual(ports(rebasePorts([pdu(7, "Outlet 7")], was, [pdu(21, "opt128"), pdu(24, "opt128")])), [["24", true], ["7", false]], "what was taken off stays off");
  assert.deepEqual(ports(rebasePorts([{ ...was[0], current: true }, pdu(24, "Outlet 24")], was, now)), [["24", true]], "it has the added one already");
  assert.deepEqual(rebasePorts([], [], []), []);
  const dialog = readFileSync(new URL("../server/PortsMoveDialog.jsx", import.meta.url), "utf8");
  assert.match(dialog, /setDraft\(d => \(\{ \.\.\.d, pdu: rebasePorts\(d\.pdu, was\.pdu, server\.pdu\), kvm: rebasePorts\(d\.kvm, was\.kvm, server\.kvm\) \}\)\);/);
});

test("a chosen port that somebody holds meanwhile is named", () => {
  const locations = { servers: [{ key: "opt60", name: "Opt60", pdu: [pdu(9, "Opt60")], kvm: [] }, { key: "opt94", name: "Opt94", pdu: [pdu(18, "Opt94")], kvm: [] }] };
  assert.deepEqual(portHolders([pdu(9), pdu(18), pdu(2)], { locations, key: "opt94", kind: "pdu" }), { "pdu-rack-04:9": "Opt60" });
  assert.deepEqual(portHolders([pdu(2)], { locations, key: "opt94", kind: "pdu", inUse: { device_name: "PDU-Rack-04", port: 2, owner: "Opt77" } }), { "pdu-rack-04:2": "Opt77" }, "what a refused save named");
});

test("the floors of a rack: whose each is, a storage unit has shelves", () => {
  const list = [server("opt94", "Opt94", "Rack-04", 3), server("opt60", "Opt60", "Rack-04", 4)];
  const rows = floorRows(list, list[0], "Rack-04");
  assert.deepEqual(rows.map(floorSays), ["Free", "Free", "Here now", "Opt60"]);
  assert.deepEqual(floorRows(list, list[0], "Rack-04", { "Rack-04": [{ id: "a", u: 1 }, { id: "b", u: "2" }, { id: "c", u: 2 }, { id: "d", u: 4 }, { id: "e", u: 0 }] }).map(floorSays),
    ["Free, 1 unit", "Free, 2 units", "Here now", "Opt60"], "the units where no server stands");
  assert.equal(floorWord("Rack-04"), "Floor");
  setStorageRacks(["Storage shelf"]);
  try { assert.equal(floorWord("Storage shelf"), "Shelf"); assert.equal(floorRows(list, list[0], "Storage shelf").length, 16); } finally { setStorageRacks([]); }
});

test("Undo of a change of ports or a clear: only when every port gets back exactly the name it had", () => {
  const one = { ...server("opt94", "Opt94", "Rack-04", 3, { pdu: [pdu(18, "Opt94")], kvm: [kvm(8, "Opt94")] }), monitor: { name: "Opt94" } };
  const back = { server: "Opt94", target_ports: [{ device_id: "pdu-rack-04", port: "18" }, { device_id: "kvm-unit-1", port: "8" }], target_rack: "Rack-04", target_slot: 3, swap: false, units_follow: true };
  assert.deepEqual(undoPorts(one, []), back);
  assert.deepEqual(undoPorts(one, one.pdu), back);
  assert.deepEqual(undoPorts(one, [...one.pdu, ...one.kvm], { cleared: true }), back);
  assert.equal(undoPorts({ ...one, monitor: null }, [...one.pdu, ...one.kvm], { cleared: true }), null, "without its monitor the lab no longer knows how a cleared server's name is written");
  assert.equal(undoPorts({ ...one, monitor: { name: "OPT94" } }, one.pdu, { cleared: true }), null);
  const two = server("opt53", "OPT53", "Rack-04", 1, { pdu: [pdu(1, "OPT53 (PSU1)"), pdu(2, "OPT53 (PSU2)")] });
  assert.equal(undoPorts(two, [two.pdu[1]]), null, "the feed's own name would be lost");
  assert.ok(undoPorts(two, []), "a port that is only added can be taken off again");
  assert.equal(undoPorts(server("opt9", "OPT9", null, null), []), null, "it had no port to go back to");
});

test("a refused place or port: who has it and what one can do", () => {
  assert.equal(takenWords({ slotTaken: { slot: 2, rack: "Rack-04", owner: "opt128" } }), "opt128 is on floor 2 of Rack-04. Swap with it, or choose a free floor.");
  assert.equal(takenWords({ slotTaken: { slot: 12, rack: "Rack-04", owner: "opt128" } }), "opt128 is on U 12 of Rack-04. Swap with it, or choose a free place.");
  assert.equal(takenWords({ inUse: { port: "3", device_name: "PDU 01", owner: "OPT99" } }), "Port 3 of PDU 01 is used by OPT99 now. Swap with it, or take off that port.");
  assert.equal(takenWords({}), "");
  assert.equal(takenWords(), "");
});

test("where there is room when a rack is full: the free floors of the lab, never its own floor and never a storage shelf", () => {
  const full = [1, 2, 3, 4].map(u => server(`a${u}`, `A${u}`, "Rack-01", u)), other = [server("b1", "B1", "Rack-02", 1), server("b3", "B3", "Rack-02", 3), server("b4", "B4", "Rack-02", 4)];
  const list = [...full, ...other];
  setStorageRacks(["Storage shelf"]);
  try {
    assert.deepEqual(freeFloors(list, full[0], ["Rack-01", "Rack-02", "Storage shelf"]), [{ rack: "Rack-02", u: 2, words: "Rack-02, floor 2" }]);
    assert.deepEqual(freeFloors(list, other[0], ["Rack-01"]), []);
    assert.deepEqual(freeFloors(list, other[0], ["Rack-02"]).map(p => p.u), [2], "the floor it stands on is not a free one");
  } finally { setStorageRacks([]); }
});

test("somebody else puts a server on the chosen floor, or takes it away: said, with the button that goes on", () => {
  const on = (...names) => names.map(name => ({ key: name.toLowerCase(), name })), move = { name: "Opt94", rack: "Rack-04", floor: 3 };
  const says = (seen, here) => { const c = floorChanged(on(...seen), on(...here), move); return c && [c.text, c.again]; };
  assert.equal(says([], []), null, "still free");
  assert.equal(says(["opt128"], ["opt128"]), null, "still the same server");
  assert.equal(says(["a", "b"], ["b", "a"]), null, "the order says nothing");
  assert.deepEqual(says([], ["opt128"]), ["opt128 is on floor 3 now. The floor was free when you chose it.", "Swap with opt128"], "a move would have become a swap");
  assert.deepEqual(says(["opt128"], []), ["opt128 is not on floor 3 any more, so it is free.", "Move Opt94 there"], "a swap would have become a move");
  assert.deepEqual(says(["opt128"], ["opt129"]), ["opt129 is on floor 3 now, not opt128.", "Swap with opt129"], "a swap with somebody else");
  assert.deepEqual(says(["opt128"], ["opt128", "opt60"]), ["opt60 is on floor 3 now as well.", ""], "two share it now: each has a Swap button of its own");
  assert.deepEqual(says(["opt128", "opt60"], ["opt60"]), ["opt128 is not on floor 3 any more.", "Swap with opt60"]);
  assert.deepEqual(says([], ["opt128", "opt60"]), ["opt128 and opt60 are on floor 3 now. The floor was free when you chose it.", ""]);
  setStorageRacks(["Storage shelf"]);
  try { assert.equal(floorChanged([], on("opt128"), { name: "Opt94", rack: "Storage shelf", floor: 7 }).text, "opt128 is on shelf 7 now. The shelf was free when you chose it."); } finally { setStorageRacks([]); }
});

test("the console ports of a floor: also of a KVM that is saved in another rack and serves this one", () => {
  const kvmOf = (id, rack, labels, extra = {}) => ({ id, name: id.toUpperCase(), kind: "kvm", rack, port_count: 4, labels, ...extra });
  const devices = [kvmOf("k1", "Rack-01", { 1: "Opt207", 2: "Opt94", 3: "Port 3", 4: "" }), kvmOf("k2", "Rack-06", { 1: "Opt250", 2: "spare" }), kvmOf("k3", "Rack-05", { 1: "OPT9", 2: "Port 2" }, { notes: "shared:Rack-04" })];
  const servers = [server("opt207", "Opt207", "Rack-01", 1, { kvm: [kvm(1, "Opt207", "K1")] }), server("opt94", "Opt94", "Rack-04", 3, { kvm: [kvm(2, "Opt94", "K1")] }), { ...server("gone", "Gone", "Rack-04", 1, { kvm: [kvm(1, "Gone", "K2")] }), removed: true }];
  const four = consoleChoices({ devices, servers, rack: "Rack-04" });
  assert.deepEqual(four.own.map(p => `${p.kvmId}:${p.port}`), ["k3:2", "k3:3", "k3:4"], "its own KVM, or one shared with it, comes first: only that one can name the floor's port");
  assert.deepEqual(four.all.map(p => p.value), ["k3:2", "k3:3", "k3:4", "k1:3", "k1:4"], "K1 stands in Rack-01 and serves Opt94 in Rack-04; K2 served only a removed server");
  assert.deepEqual(consoleChoices({ devices, servers, rack: "Rack-01" }).all.map(p => p.value), ["k1:3", "k1:4"], "a port is offered once");
  assert.deepEqual(consoleChoices({ devices, servers, rack: "Rack-04", empty: [{ device_id: "k1", port: "4" }] }).all.map(p => p.value), ["k1:4"], "a port whose name only the KVM itself knows is not free");
  assert.deepEqual(consoleChoices({ devices: [], servers: [], rack: "Rack-04" }), { own: [], all: [] });
});

test("a chosen port that is not free any more is said, never replaced", () => {
  const locations = { servers: [server("opt128", "opt128", "Rack-04", 2, { pdu: [pdu(12, "opt128")], kvm: [kvm(5, "opt128")] })] };
  assert.equal(lostWords("Outlet", "pdu-rack-04:12", { locations }), "Outlet 12 was taken by opt128 meanwhile. Choose another one.");
  assert.equal(lostWords("Port", "kvm-unit-1:5", { locations, kind: "kvm" }), "Port 5 was taken by opt128 meanwhile. Choose another one.");
  assert.equal(lostWords("Outlet", "pdu-rack-04:7", { locations }), "Outlet 7 is not free any more. Choose another one.", "nobody in the lab data has it");
  assert.equal(lostWords("Port", "kvm-unit-1:5"), "Port 5 is not free any more. Choose another one.");
  assert.equal(lostWords("Port", "kvm-unit-1:5", { others: false }), "Port 5 is not free any more.", "nothing else to choose");
  const add = readFileSync(new URL("../server/AddServerDialog.jsx", import.meta.url), "utf8");
  assert.match(add, /const outletId = outletChoice \?\? \(at && floorOutlet\(outlets, at\.u\)\?\.value\) \?\? ""/, "the outlet is named by the PDU or chosen by the person, never the next free one");
  assert.match(add, /if \(!at \|\| !outlet \|\| lostPort\) \{[^\n]*return; \}/, "nothing is saved while a choice is missing or gone");
  assert.match(add, /if \(start\.current == null && !loading && devices\.length\) start\.current = firstPlace\(places, /, "the place it opened on is decided once");
  const band = readFileSync(new URL("../map/DockPlace.jsx", import.meta.url), "utf8"), why = "while it is saved the lab stays as it was: the lists that are read again have the new server on that place already";
  assert.match(add, /const kept = useRef\(now\); if \(!busy\) kept\.current = now;\s+const data = kept\.current,/, why);
  assert.match(band, /if \(!state\.busy \|\| !kept\.current\) kept\.current = \{ data: lab\.data, map: mapNow \};/, why);
});

test("Add a server opens on the place it was asked for, also when its PDU is read a moment later", () => {
  const places = [{ id: "Rack-04.2", rack: "Rack-04", u: 2 }, { id: "Rack-05.3", rack: "Rack-05", u: 3 }, { id: "Rack-05.4", rack: "Rack-05", u: 4 }];
  assert.equal(firstPlace(places, { rack: "Rack-05", u: 4, read: false }), "Rack-05.4");
  assert.equal(firstPlace(places, { rack: "Rack-05", u: 1 }), "Rack-05.3", "a taken floor: the next free one of that rack");
  assert.equal(firstPlace(places, { rack: "Rack-06", u: 1, read: false }), null, "not decided while a PDU was not read");
  assert.equal(firstPlace(places, { rack: "Rack-06", u: 1 }), "", "never a place of another rack");
  assert.equal(firstPlace(places), "");
  assert.equal(firstPlace(places.slice(0, 1)), "Rack-04.2", "the only one");
  assert.equal(firstPlace(places.slice(0, 1), { read: false }), null, "and that is known only when all were read");
  const add = readFileSync(new URL("../server/AddServerDialog.jsx", import.meta.url), "utf8");
  assert.match(add, /\{blocked && read && <p className="k-warn"/, "a rack whose PDU was not read yet is not said to have no free outlet");
  assert.match(add, /\{!loading && read && not\.length > 0 && /);
});

test("a free outlet that draws power says so; a reading that is missing or off is no load", () => {
  const statuses = { p5: { outlets: [{ number: 12, state: "on", watts: 217 }, { number: 13, state: "off", watts: 0 }, { number: 14, state: "on", watts: null }] } };
  assert.deepEqual([12, 13, 14, 15].map(n => outletLoad("p5", n, statuses)), [217, 0, 0, 0]);
  assert.equal(outletWords({ pduId: "p5", pduName: "PDU-Rack-05", outlet: 12, label: "Outlet 12" }, statuses), "PDU-Rack-05 outlet 12, draws 217 W now");
  assert.equal(outletWords({ pduId: "p5", pduName: "PDU-Rack-05", outlet: 13, label: "empty" }, statuses), 'PDU-Rack-05 outlet 13, named "empty"');
  assert.equal(kvmWords({ kvmName: "KVM-Unit-3", port: 3, label: "Port 3" }), "KVM-Unit-3 port 3");
});

test("why an outlet is chosen, or that nobody told which one feeds the floor", () => {
  const free = [{ pduId: "p5", pduName: "PDU-Rack-05", outlet: 4, label: "empty" }, { pduId: "p5", pduName: "PDU-Rack-05", outlet: 7, label: "Outlet 7" }];
  assert.match(outletHint({ free, floor: 4, rack: "Rack-05", chosen: "p5:4", own: true }), /^It is named "empty" and has the number of this floor\./);
  assert.match(outletHint({ free, floor: 2, rack: "Rack-05", chosen: "p5:7", own: true }), /does not know which outlet feeds this floor\. Choose it, or keep the one it has\.$/);
  assert.equal(outletHint({ free: [], floor: 2, rack: "Rack-05", chosen: "", own: true }), "Rack-05 has no free outlet, so it keeps the one it has.");
  assert.equal(outletHint({ free: [], floor: 2, rack: "Rack-05", chosen: "keep", own: true, read: false }), "The PDU of Rack-05 was not read yet, so free outlets may follow.", "a PDU without saved names");
  assert.equal(staysNote("Rack-04", { chillers: { units: [{ rack: "Rack-04" }] }, rackItems: { "Rack-04": [{ u: 0 }] } }), "Cooling units and units of the whole rack stay.");
  assert.equal(staysNote("Rack-04", {}), "");
});

test("adding a server: every free place, and why the other racks have none", () => {
  const floors = { "Rack-04": [1, 2], "Rack-05": [], "Rack-06": [3], "Rack-07": [], "Storage-Main": [1], "Rack-08": [1] };
  const outlets = { "Rack-04": 3, "Rack-05": 2, "Rack-06": 0, "Rack-07": 0, "Rack-08": 0 };
  const look = asked => freePlaces({ racks: Object.keys(floors), asked, floorsOf: rack => floors[rack].map(u => ({ u, taken: [] })).concat({ u: 9, taken: ["X"] }), outletsOf: rack => Array.from({ length: outlets[rack] || 0 }),
    hasPdu: rack => ["Rack-04", "Rack-05", "Rack-06"].includes(rack), shares: rack => (rack === "Rack-07" ? { name: "PDU-Rack-06/07", rack: "Rack-06" } : null) });
  const any = look(null);
  assert.deepEqual(any.places.map(p => [p.id, p.words]), [["Rack-04.1", "Rack-04, floor 1"], ["Rack-04.2", "Rack-04, floor 2"]]);
  assert.deepEqual(any.not, ["Rack-05 and Rack-07 have no free floor.", "Rack-06 has no free outlet that Lab Manager knows of."], "the storage has no power, so it is not spoken of");
  assert.equal(any.blocked, "");
  assert.equal(look("Rack-04").blocked, "");
  assert.equal(look("Rack-05").blocked, "Rack-05 has no free floor.", "the rack that was asked for answers first");
  assert.ok(!look("Rack-05").not.some(line => line.includes("Rack-05")), "and only once");
  assert.equal(look("Rack-08").blocked, "Rack-08 has no PDU, so a server there has no outlet. Add a PDU to it in Equipment first.");
  floors["Rack-07"] = [2];
  assert.equal(look("Rack-07").blocked, "Rack-07 has no PDU of its own (it shares PDU-Rack-06/07 with Rack-06). Add the server on Rack-06, then move it here.");
});
