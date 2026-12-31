// node --test src/__tests__/add-device-notice.test.js
// Add device: a missing name or address and a refused create are shown in the dialog (role="alert"), never window.alert;
// the dialog and the typed form stay.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newDevice, newDeviceProblem } from "../devices/deviceEdit.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = text => text.replace(/^\s*\/\/.*$/gm, "");
const dialog = code(read("../devices/AddDeviceDialog.jsx"));
const add = dialog.slice(dialog.indexOf("async function add()"), dialog.indexOf("return <Dialog"));

test("without a name or an address nothing is sent, and the field says what is missing", () => {
  for (const kind of ["pdu", "kvm"]) {
    const form = { ...newDevice(kind), name: "New one", ip: "192.0.2.9" };
    assert.equal(newDeviceProblem(kind, form, [], []), null);
    for (const [field, value] of [["name", ""], ["name", "   "], ["ip", ""], ["ip", "  "]]) {
      const problem = newDeviceProblem(kind, { ...form, [field]: value }, [], []);
      assert.equal(problem?.field, field, `${kind} without its ${field}`);
      assert.ok(problem.text.length > 5);
    }
  }
  assert.equal(newDeviceProblem("rack", newDevice("rack"), [], [])?.field, "name");
  const problem = add.indexOf("const problem = newDeviceProblem(kind, form, data.devices, racks);"), sent = add.indexOf("api.createDevice(");
  assert.ok(problem > 0 && problem < sent, "it is asked before the request");
  assert.match(add.slice(problem, sent), /if \(problem\) \{[^}]*error: problem\.text \}\);[\s\S]*?\.focus\(\);\s*return;\s*\}/, "the field says it, gets the focus, and that was all");
  for (const field of ["name", "ip", "port_count"]) assert.match(dialog, new RegExp(`error=\\{wrong\\("${field}"\\)\\}`), `${field} shows its own problem`);
  assert.match(read("../devices/Dialog.jsx"), /error \? <small role="alert"/);
});

test("the dialog shows why nothing was added above its buttons and keeps the form", () => {
  assert.match(add, /\} catch \(e\) \{\n\s*busy\.current = false;\n\s*setState\(\{ busy: false, field: "", error: `The \$\{noun\} was not added: \$\{errorMessage\(e\)\}` \}\);\n\s*\}\n\s*\}/, "a refusal changes neither the form nor the dialog");
  assert.doesNotMatch(add, /setForm|setKind/, "what was typed is never thrown away");
  assert.match(dialog, /\{state\.error && !state\.field && <p role="alert" [^>]*data-notice-for="add-device"[^>]*>\{state\.error\}<\/p>\}/);
  assert.match(add, /^async function add\(\) \{\n\s*if \(busy\.current\) return;/, "one request per submit");
  assert.ok(add.indexOf("busy.current = true;") < add.indexOf("api.createDevice("));
  assert.equal(add.split("api.createDevice(").length, 2);
  assert.ok(add.indexOf("onAdded?.(device);") > add.indexOf("api.createDevice(") && add.indexOf("onAdded?.(device);") < add.indexOf("onClose?.();"), "closes only after a create");
  assert.equal(add.split("onClose?.()").length, 2);
  for (const file of ["../devices/AddDeviceDialog.jsx", "../devices/DeviceEditDialog.jsx", "../devices/EditRackDialog.jsx", "../devices/Dialog.jsx"]) assert.doesNotMatch(code(read(file)), /\balert\(|window\.alert|window\.confirm/, file);
});
