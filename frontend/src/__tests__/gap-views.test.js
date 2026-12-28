// node --test src/__tests__/gap-views.test.js
// Regression tests for pure helpers that no other test covered: the names of outlets and ports, the PDU maintenance
// column and dialog, What's New text, and the assistant work-item helpers; and that drawing the lab leaves its data
// alone. Most helpers live in .jsx modules, so their plain-JS source is sliced out and evaluated without React,
// a JSX loader or a bundler. Nothing here touches the network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeDraft, PRIORITIES } from "../api/assistant.js";
import { equipmentRows } from "../equipment/equipmentModel.js";
import { buildLabIndex } from "../lab/labIndex.js";
import { buildMap, isDefaultName } from "../map/mapModel.js";
import { isDefaultPort } from "../map/portName.js";
import { isServerLabel } from "../server/serverKey.js";

// Evaluate the source between two markers of a product file and return its exported helpers by name.
function loadHelpers(file, from, to, deps = {}) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${JSON.stringify(from)} … ${JSON.stringify(to)} found in ${file}`);
  const body = source.slice(start, end);
  const names = [...body.matchAll(/^export (?:const|function) (\w+)/gm)].map(m => m[1]);
  assert.ok(names.length, `exported helpers found in ${file}`);
  const code = body.replace(/^export (?=const |function )/gm, "");
  return new Function(...Object.keys(deps), `"use strict";\n${code}\nreturn { ${names.join(", ")} };`)(...Object.values(deps));
}

const { formatMaintenanceTime, maintenanceStateFor } =
  loadHelpers("../components/MaintenanceColumn.jsx", "export function formatMaintenanceTime(", "export default function");
const { isNamedOutlet, passwordLabel } =
  loadHelpers("../components/MaintenanceDialog.jsx", "export const isNamedOutlet", "// The password is read");
const { plain } = loadHelpers("../components/WhatsNew.jsx", "export function plain(", "export function SectionBody(");
const { draftPayload } = loadHelpers("../components/assistant/DraftEditor.jsx", "export const LIMITS",
  "export function PriorityBadge(", { normalizeDraft, PRIORITIES });
const { normalizeItems } = loadHelpers("../components/assistant/WorkItemsList.jsx", "const STATUS = {",
  "export default function WorkItemsList(", { normalizeDraft });

// ─── names of outlets and ports ───────────────────────────────────────────────────────────────
test("default outlet/port labels are recognised with or without spaces and padding, the same on every page; real names are not", () => {
  // the map and the windows (mapModel.js), the name field of the details band (portName.js), the server windows (serverKey.js)
  const rules = [isDefaultName, isDefaultPort, label => !isServerLabel(label)];
  for (const label of [undefined, null, "", "Outlet12", "  port 7 ", "PORT\t3", "outlet   4", "\n"]) {
    assert.deepEqual(rules.map(rule => rule(label)), [true, true, true], JSON.stringify(label));
  }
  for (const label of ["Outlet 1A", "Outlets 1", "Port", "Outlet", "Opt 1", "port 7 spare", "1"]) {
    assert.deepEqual(rules.map(rule => rule(label)), [false, false, false], JSON.stringify(label));
  }
});

test("a KVM or PDU that cannot be read shows the names saved for it; one that answers shows its own, and a saved one only where it says nothing", () => {
  const names = (kind, labels, status, count = 4) => {
    const map = buildMap({ devices: [{ id: "d", kind, name: "D", rack: "Rack-01", port_count: count, labels }], pduStatuses: { d: status }, kvmStatuses: { d: status }, maintenance: { pdus: {}, protected: {} },
      locations: { servers: [], empty_ports: { pdu: [], kvm: [] }, racks: [] }, rackItems: {}, chillers: { units: [] }, owners: {}, switches: {}, engineers: [], removed: { servers: [] }, hidden: new Set(), monitoring: { targets: [] } }, { operate: true });
    return (kind === "pdu" ? map.pduById.get("d").outlets : map.kvmById.get("d").ports).map(p => [p.n, p.label]);
  };
  const saved = { 1: "OPT11", 3: "Port 3", 4: "OPT14", 7: "OPT17" };
  for (const [kind, list] of [["kvm", "ports"], ["pdu", "outlets"]]) {
    for (const status of [undefined, { reachable: false, [list]: [], error: "Timeout" }, { requestFailed: true, [list]: [], error: "HTTP 502" }]) {
      assert.deepEqual(names(kind, saved, status), [[1, "OPT11"], [2, ""], [3, ""], [4, "OPT14"], [7, "OPT17"]], `${kind}: every port, the saved one beyond its count too`);
    }
    // The answer of a device already carries the saved names, and it is read again and again: it is the newer one.
    const live = { reachable: true, [list]: ["OPT11", "OPT12", "OPT99"].map((label, i) => ({ number: i + 1, label, state: "on", watts: 1 })) };
    assert.deepEqual(names(kind, saved, live), [[1, "OPT11"], [2, "OPT12"], [3, "OPT99"], [4, "OPT14"], [7, "OPT17"]], kind);
    assert.deepEqual(names(kind, {}, { reachable: false, [list]: [] }, 0), [], `${kind}: nothing saved, nothing to show`);
  }
});

// ─── the lab's data ───────────────────────────────────────────────────────────────────────────
test("drawing the lab never reorders or edits its data", () => {
  const row = (name, rack, u, pdu = []) => ({ key: name.toLowerCase(), name, rack, slot: u, pdu, kvm: [], drawn: { rack, u, auto: false }, dcim_ids: [name.toLowerCase()], removed: false });
  const data = {
    devices: [{ id: "p2", kind: "pdu", name: "PDU-Rack-02", rack: "Rack-02", labels: {} }, { id: "p1", kind: "pdu", name: "PDU-Rack-01", rack: "Rack-01", labels: { 1: "OPT11", 2: "empty" } }],
    pduStatuses: { p1: { reachable: true, outlets: [{ number: 2, label: "empty", state: "off", watts: 0 }, { number: 1, label: "OPT11", state: "on", watts: 90 }] } }, kvmStatuses: {}, maintenance: { pdus: {}, protected: {} },
    locations: { servers: [row("OPT21", "Rack-02", 1), row("OPT13", "Rack-01", "U3"), row("OPT12", "Rack-01", 9), row("OPT11", "Rack-01", 1, [{ device_id: "p1", device_name: "PDU-Rack-01", port: "1", label: "OPT11" }])], empty_ports: { pdu: [], kvm: [] }, racks: [] },
    rackItems: { "Rack-02": [{ id: "x", name: "Later", u: "3" }, { id: "y", name: "Sooner", u: 1 }], "Rack-01": [{ id: "z", name: "Nowhere", u: 99 }] }, chillers: { units: [{ id: "c", name: "Pump", rack: "Rack-01", u: 1 }] },
    owners: { opt21: "Dana Levi" }, switches: {}, engineers: [], removed: { servers: [] }, hidden: new Set(["opt74"]), monitoring: { targets: [{ id: "t", server_key: "opt11", name: "opt11", status: "down", pdu: [], kvm: [] }] },
  };
  const before = structuredClone(data);
  assert.ok(equipmentRows(buildLabIndex(data, "admin", { twin: false }), buildMap(data, { operate: true }), data).length > 0);
  assert.deepEqual(data, before);
});

// ─── PDU maintenance column and dialog ──────────────────────────────────────────────────────────────────────
const pad = n => String(n).padStart(2, "0");

// formatMaintenanceTime uses the runtime's default locale. The literal HH:MM checks below hold for locales that write a
// 24-hour time as ASCII digits with ':' (en, he, de, ...); on others (fi-FI '13.07', ar '١٣:٠٧') they are skipped.
const colonLocale = new Date(2000, 0, 1, 13, 7).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) === "13:07";

test("maintenance times: missing is a dash, today is 24-hour HH:MM (midnight 00:05), older entries add the date", t => {
  assert.equal(formatMaintenanceTime(null), "—");
  assert.equal(formatMaintenanceTime(undefined), "—");
  if (!colonLocale) { t.skip(`default locale ${Intl.DateTimeFormat().resolvedOptions().locale} does not write HH:MM`); return; }
  const midnight = new Date(); midnight.setHours(0, 5, 0, 0);
  assert.equal(formatMaintenanceTime(midnight.getTime() / 1000), "00:05");
  const afternoon = new Date(); afternoon.setHours(13, 7, 0, 0);
  assert.equal(formatMaintenanceTime(afternoon.getTime() / 1000), "13:07");
  const old = new Date(); old.setDate(old.getDate() - 3); old.setHours(23, 59, 0, 0);   // never "today", whatever the clock says
  assert.equal(formatMaintenanceTime(old.getTime() / 1000), `${old.toLocaleDateString()} 23:59`);
  // epoch 0 is a real (1970) timestamp, not "missing"
  const epoch = new Date(0);
  assert.equal(formatMaintenanceTime(0), `${epoch.toLocaleDateString()} ${pad(epoch.getHours())}:${pad(epoch.getMinutes())}`);
});

test("maintenance state is looked up by PDU id as a string key and is null when absent", () => {
  const state = { active: true, outlets_off: [1, 2] };
  const maintenance = { pdus: { 7: state, "12": { active: false } } };
  assert.equal(maintenanceStateFor(maintenance, 7), state);
  assert.equal(maintenanceStateFor(maintenance, "7"), state);
  assert.deepEqual(maintenanceStateFor(maintenance, 12), { active: false });
  assert.equal(maintenanceStateFor(maintenance, 8), null);
  assert.equal(maintenanceStateFor({}, 7), null);
  assert.equal(maintenanceStateFor(null, 7), null);
  assert.equal(maintenanceStateFor(undefined, 7), null);
});

test("the dialog lists only labelled outlets; Raritan 'Outlet N' defaults and restore placeholders are unlabelled", () => {
  for (const outlet of [{ number: 3, label: "OPT71" }, { number: 4, label: "KVM Power" }, { number: 5, label: "Outlet 5 (spare)" }, { number: 6, label: "Outlet 6b" }]) {
    assert.equal(isNamedOutlet(outlet), true, outlet.label);
  }
  for (const outlet of [{ number: 7, label: "Outlet 7" }, { number: 8, label: "" }, { number: 9 }, null, undefined]) {
    assert.equal(isNamedOutlet(outlet), false, JSON.stringify(outlet));
  }
});

test("the password prompt names the account password only in account mode", () => {
  assert.equal(passwordLabel("account"), "Your account password");
  for (const mode of ["shared", "unavailable", undefined, null, "Account"]) {
    assert.equal(passwordLabel(mode), "Lab Manager password", String(mode));
  }
});

// ─── What's New ─────────────────────────────────────────────────────────────────────────────────────────────
test("release notes drop bold and code markers but keep every other character", () => {
  assert.equal(plain("**DCIM:** run `npm test` before **v2.39**"), "DCIM: run npm test before v2.39");
  assert.equal(plain("snake_case #12 *one* a*b ~x~"), "snake_case #12 *one* a*b ~x~");
  assert.equal(plain("כרטיס **ארון** `Rack-01`"), "כרטיס ארון Rack-01");
});

// ─── Assistant work-item helpers ────────────────────────────────────────────────────────────────────────────
test("a work-item draft payload is cleaned exactly as the API stores it", () => {
  const form = {
    title: "  Replace\tPSU \n on OPT71‮ ",
    description: "  line one\r\n\tline two\u0007\u000b  ",
    priority: "urgent",
    rationale: "⁦because⁩ fan failed ",
    steps: [{ key: "s1", text: " power off \n OPT71 " }, { key: "s2", text: " \t " }, { key: "s3", text: "swap\u0000 PSU" }],
    entity_refs: [{ kind: "server", id: "opt71", label: "OPT71", extra: "dropped" }],
  };
  assert.deepEqual(draftPayload(form), {
    title: "Replace PSU on OPT71",
    description: "line one\r\n\tline two",
    entity_refs: [{ kind: "server", id: "opt71", label: "OPT71" }],
    priority: "medium",
    rationale: "because fan failed",
    steps: ["power off OPT71", "swap PSU"],
  });
});

test("a work-item draft keeps valid priorities and turns missing text into empty strings", () => {
  for (const priority of ["high", "medium", "low"]) {
    const payload = draftPayload({ title: null, description: undefined, priority, rationale: null, steps: [], entity_refs: [] });
    assert.deepEqual(payload, { title: "", description: "", entity_refs: [], priority, rationale: "", steps: [] });
  }
});

test("work items load from any list shape and drop entries without an id", () => {
  const raw = [
    { id: 7, title: "Swap PSU", status: "done", priority: "high", created_at: "2026-10-01T08:00:00Z", updated_at: 5, created_by: "ada", updated_by: 3 },
    null, "text", ["array"], { title: "no id" }, { id: "", title: "blank id" },
    { id: "w2", title: "Check KVM", status: "archived", priority: "bogus" },
    { id: 0, title: "zero id" },
  ];
  const items = normalizeItems(raw);
  assert.deepEqual(items.map(i => i.id), ["7", "w2", "0"]);
  assert.deepEqual([items[0].status, items[0].priority, items[0].created_at, items[0].updated_at, items[0].created_by, items[0].updated_by],
    ["done", "high", "2026-10-01T08:00:00Z", null, "ada", ""]);
  assert.deepEqual([items[1].status, items[1].priority, items[1].created_at], ["saved", "medium", null]);
  assert.deepEqual(normalizeItems({ items: raw }), items);
  assert.deepEqual(normalizeItems({ work_items: raw }), items);
  for (const empty of [null, undefined, {}, { items: "x" }, "list"]) assert.deepEqual(normalizeItems(empty), [], String(empty));
});
