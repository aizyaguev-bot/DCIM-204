// node --test src/__tests__/inventory-notice.test.js
// Saves of the list of units never use the browser's alert box: both saves (saveRackItems of a scan, putRackItems of the
// windows of a unit) are refused with the reason, a duplicate, a list that changed elsewhere or the server's text, and
// the page shows it. Add a unit shows it in its dialog and keeps what was typed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { takenField, takenText } from "../units/unitDraft.js";
import { addTask, saveList, undoAddTask } from "../units/unitSave.js";
import { placeWords } from "../units/unitText.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = text => text.replace(/^\s*\/\/.*$/gm, "");
// A function of a .jsx file, from its first line to the brace that ends it, to run it as it is written.
function functionIn(source, start) {
  const from = source.indexOf(start), indent = /^ */.exec(start)[0], to = source.indexOf(`\n${indent}}\n`, from);
  assert.ok(from >= 0 && to > from, `${start.trim()} is found`);
  return source.slice(from, to + indent.length + 2).replace(/^export /, "");
}

test("saveRackItems has no alert option and no alert; every caller passes only the lists", () => {
  const inventory = read("../api/inventory.js"), scan = read("../api/unitScan.js");
  assert.match(inventory, /export async function saveRackItems\(updated, previous\) \{/);
  const calls = [...scan.matchAll(/saveRackItems\(([^;]*?)\);/g)].map(m => m[1]);
  assert.ok(calls.length > 0, "unitScan.js saves equipment");
  for (const call of calls) assert.doesNotMatch(call, /alert/, call);
  for (const file of ["../units/UnitForm.jsx", "../units/UnitWindow.jsx", "../units/useUnitEdit.js", "../units/AddUnitDialog.jsx", "../components/racks/ScanUnitDialog.jsx"]) assert.doesNotMatch(code(read(file)), /\balert\(/, file);
  assert.doesNotMatch(code(inventory) + code(scan), /\balert\b/);
});

test("putRackItems says why a save was refused: another unit has the value, the list changed elsewhere, or the server's words", async () => {
  const source = read("../units/UnitForm.jsx");
  const duplicate = /^const DUPLICATE_IDENTITY = .+$/m.exec(source);
  assert.ok(duplicate, "UnitForm.jsx knows the server's words for a duplicate");
  const put = async (status, body) => {
    const sent = [], fetch = async (url, options) => { sent.push([url, options.method, options.headers["If-Match"]]); return new Response(body, { status, headers: { ETag: '"v2"' } }); };
    const run = new Function("fetch", `${duplicate[0]}\n${functionIn(source, "export async function putRackItems(")}\nreturn putRackItems;`)(fetch);
    const result = await run({ "Rack-01": [] }, '"v1"').catch(e => ({ message: e.message, status: e.status, duplicate: e.duplicate, stale: e.stale }));
    assert.deepEqual(sent, [["/api/rack-items", "PUT", '"v1"']]);
    return result;
  };
  const refused = (status, detail) => put(status, JSON.stringify({ detail }));
  assert.deepEqual(await put(200, '{"Rack-01":[]}'), { data: { "Rack-01": [] }, etag: '"v2"' });
  for (const message of ["This MAC address already belongs to another item.", "This barcode or serial number already belongs to another item."]) {
    assert.deepEqual(await refused(409, message), { message, status: 409, duplicate: true, stale: false });
  }
  const elsewhere = "Equipment changed in another session. Nothing was saved; check its place and try again.";
  assert.deepEqual(await refused(409, elsewhere), { message: elsewhere, status: 409, duplicate: false, stale: true });
  assert.equal((await refused(428, "If-Match is required.")).stale, true);
  assert.deepEqual(await refused(422, [{ msg: "The name is empty." }, { msg: "The floor is wrong." }]), { message: "The name is empty.; The floor is wrong.", status: 422, duplicate: false, stale: false });
  assert.equal((await put(502, "<html>")).message, "The equipment list was not saved (HTTP 502).");
});

test("Add a unit shows why a save was refused in the dialog, which stays open; a taken value is said at its field", async () => {
  const source = read("../units/AddUnitDialog.jsx");
  const save = /^  const save = \(task, message\) => .+$/m.exec(source);
  assert.ok(save, "AddUnitDialog.jsx has its save");
  const list = { "Rack-01": [{ id: "u1", name: "Switch B", u: 2, serial_number: "SN-2" }] };
  const unit = { id: "n1", name: "Switch C", type: "switch", serial_number: "SN-2", u: 2 }, form = { name: "Switch C", serial_number: "SN-2", mac: "" };
  // onClose is not among the names: a refused save that closed the dialog would fail here.
  const add = async put => {
    const seen = { puts: [], toasts: [], states: [], taken: [], focus: [], added: [] }, busy = { current: false };
    const env = { saveList, addTask, undoAddTask, placeWords, takenField, takenText, unit, form, busy, errors: {}, place: { rack: "Rack-01", u: 2, position: "" }, data: { rackItems: list }, id: { current: unit.id },
      act: { during: fn => fn(), reload: async () => {}, toast: (...toast) => seen.toasts.push(toast) }, loadLayout: async () => ({ data: structuredClone(list), etag: "v1" }), putRackItems: async doc => { seen.puts.push(doc); return put(); },
      setTried() {}, showMap() {}, setState: state => seen.states.push(state), setTaken: taken => seen.taken.push(taken), goTo: field => seen.focus.push(field), onAdded: added => seen.added.push(added) };
    await new Function(...Object.keys(env), `${save[0]}\n${functionIn(source, "  async function add(e) {")}\nreturn add({ preventDefault() {} });`)(...Object.values(env));
    assert.equal(busy.current, false, "it can be sent again");
    return seen;
  };
  const refuse = (message, more) => () => { throw Object.assign(new Error(message), more); };
  const working = { busy: true, error: "" };
  const forbidden = await add(refuse("Operator role required"));
  assert.deepEqual([forbidden.states, forbidden.added, forbidden.toasts, forbidden.taken], [[working, { busy: false, error: "The unit was not added: Operator role required" }], [], [], []]);
  const taken = await add(refuse("This barcode or serial number already belongs to another item.", { duplicate: true }));
  assert.deepEqual([taken.states, taken.added, taken.toasts, taken.focus], [[working, { busy: false, error: "" }], [], [], ["serial_number"]]);
  assert.deepEqual(taken.taken, [{ field: "serial_number", value: "SN-2", text: "Switch B in Rack-01, floor 2 has this serial number." }]);
  const done = await add(() => ({}));
  assert.deepEqual([done.states, done.added, done.puts], [[working], [unit], [{ "Rack-01": [list["Rack-01"][0], unit] }]]);
  assert.deepEqual([done.toasts.length, done.toasts[0][0], typeof done.toasts[0][1].undo], [1, "Added Switch C to Rack-01, floor 2.", "function"]);
  assert.match(source, /\{state\.error && <p role="alert"[^>]*>\{state\.error\}<\/p>\}/, "the reason is on the screen and read out");
});
