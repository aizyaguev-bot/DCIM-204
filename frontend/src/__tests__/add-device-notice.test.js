// node --test src/__tests__/add-device-notice.test.js
// Add device: a missing name or IP and a refused create are shown in the dialog (role="alert"), never window.alert; the
// dialog and the typed form stay.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = text => text.replace(/^\s*\/\/.*$/gm, "");

test("the modal shows why nothing was added next to its button and keeps the form", () => {
  const modal = read("../components/AddDeviceModal.jsx");
  assert.match(modal, /if \(!name \|\| !form\.ip\) \{ setError\("Name and IP are required\."\); return; \}/, "nothing is sent");
  assert.match(modal, /\} catch \(e\) \{\n      if \(mountedRef\.current\) setError\(e\?\.message \|\| String\(e\)\);\n    \} finally \{/);
  assert.match(modal, /<Notice tone="error" className="mt-3 text-sm text-rose-300" data-notice-for="add-device">\{error\}<\/Notice>/);
  assert.match(modal, /if \(savingRef\.current\) return;/, "one request per submit, as before");
  assert.doesNotMatch(code(modal), /\balert\(|window\.alert/);
  const dialog = read("../devices/AddDeviceDialog.jsx");
  assert.match(dialog, /throw new Error\(`Failed to add device: \$\{errorMessage\(e\)\}`\);/);
  assert.ok(dialog.indexOf("onAdded?.(device);") < dialog.indexOf("onClose?.();"), "closes only after a create");
  assert.doesNotMatch(code(dialog), /\balert\(|window\.alert/);
});
