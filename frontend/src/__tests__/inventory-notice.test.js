// node --test src/__tests__/inventory-notice.test.js
// Equipment saves never alert: saveRackItems rejects with the reason (duplicate, reloaded or the server's text) and the
// one caller that relied on the alert, Racks › + Equipment (AddEquipmentModal), shows it in the dialog.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = text => text.replace(/^\s*\/\/.*$/gm, "");

test("saveRackItems has no alert option and no alert; every caller passes only the lists", () => {
  const inventory = read("../api/inventory.js");
  assert.match(inventory, /export async function saveRackItems\(updated, previous\) \{/);
  assert.doesNotMatch(code(inventory), /\balert\b/);
  for (const [file, source] of [["unitScan.js", read("../api/unitScan.js")], ["DcimView.jsx", read("../pages/DcimView.jsx")]]) {
    const calls = [...source.matchAll(/saveRackItems\(([^;]*?)\);/g)].map(m => m[1]);
    assert.ok(calls.length > 0, `${file} saves equipment`);
    for (const call of calls) assert.doesNotMatch(call, /alert/, `${file}: ${call}`);
  }
});

test("Add Equipment shows why a save was refused in the dialog; a stale list is still replaced by the reloaded one", () => {
  const view = read("../pages/DcimView.jsx");
  const modal = view.slice(view.indexOf("function AddEquipmentModal("), view.indexOf("// ─── RACK DETAIL VIEW"));
  assert.match(modal, /catch \(e\) \{ setSaveError\(e\?\.message \|\| String\(e\)\); \}/);
  assert.match(modal, /<Notice tone="error" className="text-\[11px\] text-rose-400" data-notice-for="add-equipment">\{saveError\}<\/Notice>/);
  assert.doesNotMatch(code(modal), /\balert\(/);
  const save = view.slice(view.indexOf("const saveItems = useCallback("), view.indexOf("}), [customItems, live]);"));
  assert.match(save, /if \(e\.reloaded\) setCustomItems\(e\.reloaded\);\n      throw e;/, "the reason still reaches the dialog");
});
