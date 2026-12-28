import test from "node:test";
import assert from "node:assert/strict";
import { changedPorts, draftText, isOpen, leavePort, openDraft, openPort, rebaseDraft, rebasedNamesText, savedNamesText, typeName, undoLabels } from "../devices/portNames.js";
import { labelPatchBody } from "../api/locations.js";

// Made-up names only. 1: a server, 2: the site's "no name", 7: a name that only the device holds.
const labels = { 1: "OPT11", 2: "Outlet 2", 3: "Fan tray" };
const ports = [{ number: 1, label: "OPT11" }, { number: 2, label: "Outlet 2" }, { number: 7, label: "live only" }, { number: 8, label: "Outlet 8" }];
const all = () => openDraft({ labels, ports, revision: "r1" }), one = port => openDraft({ labels, ports, revision: "r1", port });

test("a default name is an empty field, a name only the device holds shows, nothing is changed at the start", () => {
  const d = all();
  assert.deepEqual([1, 2, 3, 7, 8, 9].map(p => draftText(d, p)), ["OPT11", "", "Fan tray", "live only", "", ""]);
  assert.deepEqual(changedPorts(d), []);
  assert.deepEqual([d.all, isOpen(d, 1), isOpen(d, 9), d.revision], [true, true, true, "r1"]);
});

test("typing: 'Outlet 2' may be typed letter by letter; emptied again where there was no name is no change", () => {
  let d = all();
  for (const text of ["O", "Outlet", "Outlet 9"]) { d = typeName(d, 2, text); assert.equal(draftText(d, 2), text, "the field never blanks itself"); }
  assert.deepEqual(changedPorts(d), ["2"]);
  d = typeName(d, 2, " ");
  assert.deepEqual([changedPorts(d), draftText(d, 2)], [[], ""]);
  d = typeName(d, 1, "");
  assert.deepEqual([changedPorts(d), draftText(d, 1)], [["1"], ""], "a name that is emptied is cleared");
  d = typeName(d, 9, "OPT19");
  assert.deepEqual(changedPorts(d), ["1", "9"], "a port that neither list had can be named");
});

test("one name at a time: another one replaces an untouched one and stands beside a changed one", () => {
  let d = one(1);
  assert.deepEqual([d.all, isOpen(d, 1), isOpen(d, 2)], [false, true, false]);
  d = openPort(d, 2);
  assert.deepEqual(d.open, ["2"], "nothing was typed for 1");
  d = openPort(typeName(d, 2, "OPT12"), 1);
  assert.deepEqual(d.open, ["1", "2"]);
  d = leavePort(d, 2);
  assert.deepEqual([d.open, changedPorts(d), draftText(d, 2)], [["1"], [], ""], "its text goes, the other stays open");
  assert.equal(leavePort(d, 1), null, "the last one closes the editor");
});

test("a save sends the saved map with the changed ports only; Undo puts the old names back", () => {
  const d = typeName(typeName(all(), 2, " OPT12 "), 7, "OPT17");
  assert.deepEqual(labelPatchBody(d.base, d.draft, d.original), { 1: "OPT11", 2: "OPT12", 3: "Fan tray", 7: "OPT17" });
  assert.deepEqual(undoLabels(d), { 1: "OPT11", 2: "Outlet 2", 3: "Fan tray", 7: "live only" });
  assert.deepEqual(undoLabels(typeName(all(), 9, "OPT19")), { 1: "OPT11", 2: "Outlet 2", 3: "Fan tray", 9: "" });
});

test("names saved meanwhile are taken in: typed text stays, a port both changed is told", () => {
  const d = typeName(typeName(one(1), 1, "OPT21"), 3, "OPT13");
  const { next, kept, conflicts } = rebaseDraft(d, { labels: { 1: "OPT31", 2: "OPT32", 3: "Fan tray" }, labels_revision: "r2" }, ports);
  assert.deepEqual([kept, conflicts], [["3"], [{ port: "1", theirs: "OPT31" }]]);
  assert.deepEqual([draftText(next, 1), draftText(next, 2), draftText(next, 3), next.revision, next.open, next.stale], ["OPT21", "OPT32", "OPT13", "r2", ["1"], false]);
  assert.deepEqual(labelPatchBody(next.base, next.draft, next.original), { 1: "OPT21", 2: "OPT32", 3: "OPT13" });
});

test("messages after names were saved, here or by somebody else", () => {
  assert.equal(savedNamesText("PDU-Rack-01", "outlet", [{ port: "5", name: "OPT14" }]), "PDU-Rack-01 outlet 5 is named OPT14.");
  assert.equal(savedNamesText("PDU-Rack-01", "outlet", [{ port: "5", name: "" }]), "The name of PDU-Rack-01 outlet 5 is cleared.");
  assert.equal(savedNamesText("KVM-Unit-1", "port", [{ port: "1", name: "a" }, { port: "2", name: "b" }]), "Saved 2 names on KVM-Unit-1.");
  assert.equal(rebasedNamesText({ kept: ["3", "4"], conflicts: [{ port: "7", theirs: "OPT15" }, { port: "8", theirs: "" }] }, "outlet"),
    "Somebody else saved names here while you were typing. Theirs are shown now. What you typed for outlets 3, 4 is kept. Outlet 7 was also changed, to \"OPT15\"; your text is kept and Save replaces theirs. "
    + "Outlet 8 was also changed, to no name; your text is kept and Save replaces theirs. Check the names and save again.");
});
