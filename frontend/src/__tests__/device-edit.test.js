import test from "node:test";
import assert from "node:assert/strict";
import { countHint, countLabel, disabledText, editBody, editForm, editProblem, editQuestion, modelChoices, movedFields, movedText, newDevice, newDeviceBody, newDeviceProblem, withKind } from "../devices/deviceEdit.js";

// Made-up names and documentation addresses only.
const devices = [
  { id: "p1", kind: "pdu", name: "PDU-Rack-01", ip: "192.0.2.1", rack: "Rack-01", model: "Raritan PDU", port_count: 24, notes: "", enabled: true },
  { id: "k1", kind: "kvm", name: "KVM-Unit-1", ip: "192.0.2.2", rack: "Rack-01", model: "An older KVM", port_count: 8, notes: "spare cable inside", enabled: true },
  { id: "r1", kind: "rack", name: "Rack-01", ip: "0.0.0.0", rack: "Rack-01", model: "Compute" },
];
const [pdu, kvm] = devices;
const form = over => ({ ...newDevice("pdu"), name: "PDU-Rack-02", ip: "192.0.2.9", ...over });
const field = problem => problem?.field || "";

test("a new PDU or KVM needs a name and an address of its own", () => {
  assert.equal(newDeviceProblem("pdu", form(), devices), null);
  assert.equal(field(newDeviceProblem("pdu", form({ name: "  " }), devices)), "name");
  assert.match(newDeviceProblem("pdu", form({ name: "pdu-rack-01" }), devices).text, /PDU-Rack-01 is already the name of another PDU/);
  assert.equal(newDeviceProblem("kvm", form({ name: "PDU-Rack-01", port_count: "8" }), devices), null, "a KVM may have the name of a PDU, as the server allows");
  assert.equal(field(newDeviceProblem("pdu", form({ ip: "" }), devices)), "ip");
  for (const ip of ["http://192.0.2.9", "192.0.2.9/login", "192.0.2.9 x", "'192.0.2.9'"]) assert.match(newDeviceProblem("pdu", form({ ip }), devices).text, /Type only the address/, ip);
  assert.match(newDeviceProblem("kvm", form({ ip: "192.0.2.1" }), devices).text, /PDU-Rack-01 has this address already/, "a KVM cannot have the address of a PDU");
  assert.equal(newDeviceProblem("pdu", form({ ip: "pdu-02.lab.example" }), devices), null, "a host name is an address too");
});

test("the number of outlets or ports is a number up to 512", () => {
  for (const port_count of ["", "x", "-1", "1.5", "513", "9999"]) assert.equal(field(newDeviceProblem("pdu", form({ port_count }), devices)), "port_count", port_count);
  for (const port_count of ["0", "24", " 48 ", "512"]) assert.equal(newDeviceProblem("pdu", form({ port_count }), devices), null, port_count);
  assert.match(newDeviceProblem("kvm", form({ port_count: "x" }), devices).text, /number of ports/);
});

test("a new rack needs a name that no rack has, in the list of devices or of the lab", () => {
  const rack = name => newDeviceProblem("rack", { ...newDevice("rack"), name }, devices, ["Rack-01", "Rack-02"]);
  assert.equal(rack("Rack-03"), null);
  for (const name of ["", "rack-01", "RACK-02"]) assert.equal(field(rack(name)), "name", name);
  assert.deepEqual(newDeviceBody("rack", { ...newDevice("rack"), name: " Rack-03 " }), { kind: "rack", name: "Rack-03", rack: "Rack-03", model: "Compute", ip: "0.0.0.0", port_count: 0 });
});

test("what is sent for a new device, and what stays when the kind is changed in the dialog", () => {
  assert.deepEqual(newDeviceBody("pdu", form({ name: " PDU-Rack-02 ", rack: "Rack-02", password: " with spaces " })),
    { kind: "pdu", name: "PDU-Rack-02", ip: "192.0.2.9", rack: "Rack-02", model: "Raritan PDU", port_count: 24, username: "ftlab", password: " with spaces " });
  const next = withKind(form({ rack: "Rack-02", password: "typed" }), "kvm");
  assert.deepEqual([next.name, next.ip, next.rack, next.password], ["PDU-Rack-02", "192.0.2.9", "Rack-02", "typed"]);
  assert.deepEqual([next.model, next.port_count, next.username], ["Raritan Dominion KX III", "16", "admin"]);
  assert.deepEqual(modelChoices("kvm", "An older KVM").slice(-1), ["An older KVM"], "a saved model that is not in the list stays a choice");
  assert.equal(modelChoices("pdu", "Raritan PDU").length, modelChoices("pdu").length);
});

test("an edit sends only what differs, and never the saved account", () => {
  const start = editForm(kvm);
  assert.deepEqual([start.username, start.password], ["", ""]);
  assert.deepEqual(editBody(kvm, start), {});
  assert.deepEqual(editBody(kvm, { ...start, name: " KVM-Unit-1 ", notes: "spare cable inside " }), {}, "spaces around a value are no change");
  assert.deepEqual(editBody(kvm, { ...start, name: "KVM-A", port_count: "16", enabled: false, password: " x " }), { name: "KVM-A", port_count: 16, enabled: false, password: " x " });
  assert.equal(editProblem(kvm, { ...start, name: "KVM-UNIT-1" }, devices), null, "its own name in other letters");
  assert.equal(field(editProblem(kvm, { ...start, ip: "192.0.2.1" }, devices)), "ip");
  assert.equal(field(editProblem(pdu, { ...editForm(pdu), port_count: "many" }, devices)), "port_count");
});

test("a field that another session saved too, while it is typed into here, is told; the others just follow", () => {
  const was = { name: kvm.name, notes: "spare cable inside" }, now = { ...kvm, name: "KVM left", ip: "192.0.2.99", notes: "Fuse 12" };
  assert.deepEqual(movedFields(kvm, { name: "KVM-A" }, was), {}, "nobody else saved it");
  assert.deepEqual(movedFields(now, { name: "KVM-A", notes: "Fuse 12" }, was), { name: "KVM left" }, "the same text twice is no conflict, and the address was not touched here");
  assert.deepEqual(movedFields({ ...kvm, enabled: false }, { password: "x", enabled: true }, { password: "", enabled: true }), { enabled: false }, "the account is never known here, so it is never told");
  assert.deepEqual([movedText("name", "KVM left"), movedText("notes", ""), movedText("enabled", false)],
    ["KVM left", "empty", "disabled"].map(value => `It was changed meanwhile: ${value} now. Saving replaces it.`));
});

test("a change that can cut Lab Manager off asks once more, and says what each part means", () => {
  assert.equal(editQuestion(pdu, [{ field: "name", before: "a", after: "b" }, { field: "notes", before: "", after: "x" }]), null);
  const address = editQuestion(pdu, [{ field: "ip", before: "192.0.2.1", after: "192.0.2.7" }, { field: "password", before: "saved", after: "changed" }]);
  assert.deepEqual(address.targets, ["Address: 192.0.2.1 becomes 192.0.2.7", "Account: another password"]);
  assert.match(address.impact, /cannot reach the PDU until it is corrected here/);
  const off = editQuestion(kvm, [{ field: "enabled", before: true, after: false }]);
  assert.deepEqual(off.targets, ["KVM-Unit-1 is disabled"]);
  assert.equal(off.impact, disabledText("kvm"));
  assert.doesNotMatch(off.impact, /cannot reach/);
  assert.match(disabledText("pdu"), /outlets cannot be switched/);
  assert.match(disabledText("kvm"), /consoles still open/);
  assert.equal(editQuestion(kvm, [{ field: "enabled", before: false, after: true }]), null, "enabling it again asks nothing");
});

test("the first number of outlets asks: from then on names are written to the device", () => {
  const first = editQuestion(pdu, [{ field: "port_count", before: 0, after: 24 }]);
  assert.deepEqual(first.targets, ["Outlets: not set becomes 24"]);
  assert.match(first.impact, /names that are saved here are also written to the PDU itself/);
  assert.doesNotMatch(first.impact, /cannot reach/);
  assert.equal(editQuestion(pdu, [{ field: "port_count", before: 16, after: 24 }]), null);
  assert.equal(editQuestion(pdu, [{ field: "port_count", before: 24, after: 0 }]), null);
});

test("the number of outlets says what it is for", () => {
  assert.deepEqual([countLabel("pdu"), countLabel("kvm")], ["Outlets", "Ports"]);
  assert.equal(countHint("pdu", 24), "Names are written to the PDU itself only for these 24 outlets.");
  assert.equal(countHint("kvm", 1), "Names are written to the KVM itself only for this port.");
  assert.match(countHint("kvm", 0), /not set, so no name is written/);
});
