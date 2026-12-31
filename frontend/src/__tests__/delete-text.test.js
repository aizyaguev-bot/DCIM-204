import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUPS } from "../lab/deletePlan.js";
import { changeRows, deleteTitle, deleteWords, kindWord, offered, optionWords, refusedWords, restoreWords, screenWords } from "../lab/deleteText.js";

// The words of the one delete dialog: the server's lines (backend lab_trash.py) as short sentences beside their subject.

const rows = (...texts) => texts.map((text, i) => ({ key: `k${i}`, text }));
const plan = (items, consequences) => ({ items: items.map(name => ({ kind: "server", id: name.toLowerCase(), name, evidence: [], info: [] })), consequences, blockers: [], screens: [] });

test("one item: its name is not repeated, a freed port says only which port it is", () => {
  const { main, later } = changeRows(plan(["Opt94"], {
    ports_freed: rows("KVM-Unit-1 · port 8: Opt94 → Port 8", "PDU-Rack-04 · outlet 18: Opt94 (PSU1) → Outlet 18"),
    monitors_paused: rows("Opt94: ping monitor paused (history kept)"),
    owners: rows("Opt94: owner Limor Romano removed"),
    notes: rows("1 unit on its floor stays in Rack-04"),
    layout: rows("Opt94: rack order entry removed", "Opt94: rack slots entry removed"),
    twin_deleted: rows("Opt94 (ITEM-0065): 3D record of Opt94"),
    alerts_closed: rows("Opt94: Ping availability: alert closed"),
  }));
  assert.deepEqual(main.map(g => [g.key, g.what, g.lines]), [
    ["ports_freed", "Ports that get free", ["KVM-Unit-1 port 8", "PDU-Rack-04 outlet 18, named Opt94 (PSU1) now"]],
    ["monitors_paused", "Ping monitor", ["Paused, its history is kept"]],
    ["owners", "Owner", ["Limor Romano, removed"]],
    ["notes", "Also", ["1 unit on its floor stays in Rack-04"]],
  ]);
  assert.deepEqual(later.map(g => [g.key, g.lines]), [
    ["alerts_closed", ["Ping availability"]],
    ["twin_deleted", ["Opt94 (ITEM-0065)"]],
    ["layout", ["Order in the rack removed", "Floor removed"]],
  ], "what is only cleaned up comes after, and nothing is left out");
});

test("several items: every line says whose it is", () => {
  const { main } = changeRows(plan(["Opt94", "Opt34"], {
    ports_freed: rows("PDU-Rack-04 · outlet 18: Opt94 → Outlet 18"),
    monitors_paused: rows("Opt94: ping monitor paused (history kept)"),
    owners: rows("Opt94: owner Limor Romano removed"),
  }));
  assert.deepEqual(main.map(g => g.lines), [["PDU-Rack-04 outlet 18, named Opt94 now"], ["Opt94: paused, its history is kept"], ["Opt94: Limor Romano, removed"]]);
});

test("a PDU or a rack: the servers that stay and the ones that lose a port, without separators", () => {
  const { main } = changeRows(plan(["Rack-05"], {
    devices_deleted: rows("PDU-Rack-05 (PDU on Rack-05)"),
    servers_kept: rows("Optn108 is kept (still answers); stays listed as unplaced", "Opt94 is kept (still on KVM-Unit-1 · port 8); stays on Rack-04"),
    servers_lose_port: rows("Opt34 loses PDU-Rack-04 · outlet 21"),
    units_moved: rows("Portia tray: Rack-05 · floor 3 → Storage-Main"),
  }));
  assert.deepEqual(main.flatMap(g => g.lines), ["PDU-Rack-05 (PDU on Rack-05)", "Optn108: still answers, stays listed as unplaced",
    "Opt94: still on KVM-Unit-1 port 8, stays on Rack-04", "Opt34: PDU-Rack-04 outlet 21", "Portia tray: Rack-05, floor 3 to Main storage"]);
});

test("saved places: a server's entries and a rack's lists in words, not by the name of their file", () => {
  const of = (name, ...texts) => changeRows(plan([name], { ports_freed: rows("P · outlet 1: x → Outlet 1"), layout: rows(...texts) })).later[0].lines;
  assert.deepEqual(of("Opt94", "Opt94: rack assignments entry removed", "Opt94: rack slots entry removed", "Opt94: switch assignments entry removed", "Optn108 pinned on Rack-05 floor 3 (so it does not move)"),
    ["Rack removed", "Floor removed", "Switch port removed", "Optn108 stays on Rack-05, floor 3"]);
  const pinned = plan(["Opt94"], { ports_freed: rows("P · outlet 1: x → Outlet 1"), layout: rows("optn108 pinned on Rack-05 floor 3 (so it does not move)", "opt12 pinned on Rack-05 floor 4 (so it does not move)") });
  assert.deepEqual(changeRows(pinned, id => ({ optn108: "Optn108" })[id] || id).later[0].lines, ["Optn108 stays on Rack-05, floor 3", "opt12 stays on Rack-05, floor 4"], "by its name, when the lab data has it");
  assert.deepEqual(of("Rack-05", "Rack-05: rack slots removed", "Rack-05: rack order removed", "3 rack assignments to Rack-05 removed"),
    ["Saved floors removed", "Order of its servers removed", "3 rack assignments to Rack-05 removed"]);
});

test("under the question: it can come back, and what a restored server does not get back", () => {
  const server = id => ({ kind: "server", id });
  assert.equal(restoreWords([server("opt94")]), "You can restore it for 90 days in Equipment, Deleted. Its place, switch port, owner and assignment do not come back.");
  assert.equal(restoreWords([server("opt94"), server("opt34")]), "You can restore them for 90 days in Equipment, Deleted. Their places, switch ports, owners and assignments do not come back.");
  assert.equal(restoreWords([{ kind: "unit", id: "u1" }]), "You can restore it for 90 days in Equipment, Deleted.");
  assert.equal(restoreWords([{ kind: "rack", id: "Rack-05" }], { consequences: { servers_deleted: rows("Opt94 (only on this rack)") } }),
    "You can restore it for 90 days in Equipment, Deleted. A server comes back without its switch port, owner and assignment.");
  assert.equal(restoreWords([{ kind: "unit", id: "u1" }, server("opt94")]), "You can restore them for 90 days in Equipment, Deleted. A server comes back without its switch port, owner and assignment.");
});

test("an option that would change nothing is not offered; one that was switched off stays", () => {
  const records = { name: "twin_records", value: true }, some = { consequences: { twin_deleted: rows("Opt94 (ITEM-0065)") } };
  assert.deepEqual([offered(records, some), offered(records, { consequences: {} }), offered({ ...records, value: false }, { consequences: {} }), offered({ name: "keep_labels", value: false }, null)], [true, false, true, true]);
  const servers = { name: "orphan_servers", value: true };
  assert.deepEqual([offered(servers, { consequences: { servers_deleted: rows("Opt94 (only on this PDU)") } }), offered(servers, { consequences: { servers_kept: rows("Opt94 is kept (still answers); stays on Rack-04") } }), offered({ ...servers, value: false }, { consequences: {} })], [true, false, true]);
});

test("an option of one item speaks of that item", () => {
  const servers = { name: "orphan_servers", label: "Delete the 1 server that is only on these devices (servers that still answer are kept)" };
  assert.equal(optionWords(servers, false), "Delete the server that is only on it (servers that still answer are kept)");
  assert.equal(optionWords(servers, true), servers.label);
  assert.equal(optionWords({ label: "Delete their 3D records (1)" }, false), "Delete its 3D records (1)");
  assert.equal(optionWords({ label: "Keep the server's name on its outlets and KVM port" }, false), "Keep the server's name on its outlets and console port");
});

test("a delete with nothing but records shows them at once", () => {
  const { main, later } = changeRows(plan(["Old frame"], { twin_deleted: rows("Old frame (SETUP-009)") }));
  assert.deepEqual([main.map(g => g.key), later], [["twin_deleted"], []]);
  assert.deepEqual(changeRows(null), { main: [], later: [] });
});

test("every group of the plan has a subject, in the words of the site", () => {
  const { main, later } = changeRows(plan(["Opt94"], Object.fromEntries(GROUPS.map(([key]) => [key, rows("x")])))), all = [...main, ...later], titles = Object.fromEntries(GROUPS);
  assert.deepEqual(all.map(g => g.key).sort(), GROUPS.map(([key]) => key).sort(), "none is left out");
  for (const { what } of all) assert.match(what, /^[A-Z3][^·→—…]*$/);
  assert.deepEqual(all.filter(g => g.what === titles[g.key]).map(g => g.key).sort(), ["alerts_closed", "notes", "servers_kept", "units_deleted"],
    "every other one has a subject of its own, not the plan's title");
});

test("a delete that was refused because the lab changed meanwhile: nothing was deleted, and what comes next", () => {
  assert.equal(refusedWords({ items: [], consequences: {}, blockers: [] }), "The lab changed meanwhile, so nothing was deleted. What stands here is up to date now: check it and press Delete again.");
  assert.equal(refusedWords({ items: [], consequences: {}, blockers: [{ kind: "server", id: "opt128", text: "No server named opt128 is in the lab." }] }), "The lab changed meanwhile. Nothing was deleted.", "what blocks it is listed by itself");
});

test("words, the question and the kind of an item", () => {
  assert.equal(deleteWords("PDU-Rack-04 · outlet 18 is on, drawing 46 W"), "PDU-Rack-04 outlet 18 is on, drawing 46 W");
  assert.equal(deleteWords("KVM-Unit-1 · port 8 is in use"), "KVM-Unit-1 port 8 is in use");
  assert.match(deleteWords("Unreachable since 2025-12-28T13:07:41+02:00"), /^Unreachable since 2[78] Dec 2025 \d\d:\d\d$/, "a time in the words of the site, never a stamp");
  assert.equal(deleteWords("Keep the server's name on its outlets and KVM port"), "Keep the server's name on its outlets and console port");
  assert.equal(screenWords(["Lab", "Equipment", "Power"]), "Lab, Equipment and Power");
  assert.equal(screenWords([]), "");
  assert.equal(deleteTitle(1, 1, "Opt94"), "Delete Opt94?");
  assert.equal(deleteTitle(1, 1, undefined), "Delete this item?", "its name is not read yet: never its id");
  assert.equal(deleteTitle(4, 1, "Opt94"), "Delete 1 of 4 items?");
  assert.equal(deleteTitle(4, 4, "Opt94"), "Delete 4 items?");
  assert.equal(deleteTitle(4, 0, "Opt94"), "Delete 4 items?", "nothing ticked: Delete is off, the question stays");
  assert.deepEqual([kindWord({ kind: "device" }), kindWord({ kind: "device" }, { kind: "pdu" }), kindWord({ kind: "cooling" })], ["PDU or KVM", "PDU", "Cooling unit"]);
});

test("DeleteDialog: Cancel is focused, blockers and a missing preview keep Delete off, the typed text stands beside the buttons", () => {
  const source = readFileSync(new URL("../lab/DeleteDialog.jsx", import.meta.url), "utf8");
  assert.match(source, /data-dialog="delete" role="alertdialog"/);
  assert.match(source, /initialRef=\{cancelRef\} busyRef=\{busyRef\}/);
  assert.match(source, /const ready = !!plan && !loading && !blocked && deleting\.length > 0 && confirmed\(rule, typed\);/);
  assert.match(source, /if \(!ready \|\| busyRef\.current\) return;/);
  assert.match(source, /disabled=\{!ready \|\| busy\}/);
  assert.match(source, /setError\(outcome\.plan \? refusedWords\(outcome\.plan\) : deleteWords\(outcome\.error\)\); return;/, "a refused delete never closes the dialog");
  assert.match(source, /const rows = \(\(!bulk && deleting\.length \? deleting : first\?\.items\) \|\| \[\]\)/, "the signs of life of one item are those of the newest preview");
  assert.match(source, /applyOrRepreview\(\{ applyDelete, previewDelete \}, \{ targets: chosen, options, plan, reason: reason\.trim\(\) \}\)/, "what was previewed is what is deleted");
  const actions = source.slice(source.indexOf("actions={<>"), source.indexOf("data-action=\"delete\""));
  assert.ok(actions.indexOf("data-confirm=") < actions.indexOf("ref={cancelRef}"), "the name to type, then Cancel, then Delete");
  assert.doesNotMatch(source, /window\.confirm|window\.alert/);
});

test("DeleteDialog: the Undo says what did not come back and shows what was open; a preview that failed can be read again", () => {
  const source = readFileSync(new URL("../lab/DeleteDialog.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(source, /const \{ text, lost \} = restoredResult\(undone\.plan\);\n\s*act\.toast\(deleteWords\(\[text, \.\.\.lost\]\.join\(" "\)\)/, "the words of Deleted items");
  assert.match(source, /if \(was && here === tab\(\) && !parseWindow\(window\.location\.search\) && !otherModalOpen\(null\)\) act\.open\(\{ kind: was\.kind, id: was\.id, unit \}\);/, "never over what was opened since, a scan for one");
  assert.match(source, /unit = only\?\.kind === "unit" \? only\.id : only\?\.kind === "cooling" \? `cooling:\$\{only\.id\}` : was\?\.unit;/, "of several units of one name it is the one that came back");
  assert.match(source, /about: `delete:\$\{batch\}`/);
  assert.match(source, /\{error && !plan && !loading && <Btn data-action="read-again"/, "not only before the first preview");
  const items = readFileSync(new URL("../equipment/DeletedItems.jsx", import.meta.url), "utf8");
  assert.match(items, /if \(openEntries\(batch\)\.every\(e => back\.some\(b => uidOf\(b\) === uidOf\(e\)\)\)\) act\.dismissToast\(`delete:\$\{batch\.id\}`\);/, "restored there: the Undo in the message has nothing left to do");
  assert.match(items, /purgeDeleted\(batch\.id\)\); act\.dismissToast\(`delete:\$\{batch\.id\}`\);/);
});
