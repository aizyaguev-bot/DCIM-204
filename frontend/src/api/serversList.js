// Pure helpers of Equipment (equipment/*) and of the Lab page's file (map/tableModel.js). Free of DOM and React, so
// node --test imports them (__tests__/servers-list.test.js).
//
//   typeChoice(param) / TYPE_CHOICES                        the types the URL asks for (type=pdu,kvm)
//   showParam(value)                                        the URL's show= as a PROBLEMS id (v1 aliases included)
//   outletCountCandidates(devices, pduStatuses)             "Set outlet counts from the PDUs" (Admin)
//   csvText(columns, rows)                                  the CSV of the rows shown
//   openEntries(batch), mayRestore(kind, can), legacyRemoved(removed, batches), KIND_TEXT   the Deleted list
import { TWIN_ENABLED } from "../twinLinks.js";

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value).trim());
const unique = list => [...new Set(list.filter(Boolean))];

// ── filters in the URL ──

// The Type select: [label, URL value]. Any other list shows as "Custom".
export const TYPE_CHOICES = [["All", ""], ["Servers", "server"], ["PDUs & KVMs", "pdu,kvm"], ["PDUs", "pdu"], ["KVMs", "kvm"],
  ["Units", "unit"], ["Cooling", "cooling"], ["Racks", "rack"], ...(TWIN_ENABLED ? [["3D only", "other"]] : [])];
const KNOWN_TYPES = new Set(["server", "pdu", "kvm", "unit", "cooling", "rack", "other"]);

// type= (a comma list) -> { value (normalised list), types: [type], label }.
export function typeChoice(param) {
  const types = unique(String(param || "").split(",").map(t => t.trim().toLowerCase()).filter(t => KNOWN_TYPES.has(t)));
  const value = types.join(",");
  const known = TYPE_CHOICES.find(([, v]) => v === value);
  return { value, types, label: known ? known[0] : "Custom" };
}

const SHOW_ALIASES = { unplaced: "no-location", removed: "deleted", all: null, "": null };
// show= -> a PROBLEMS id, or null (All). v1's unplaced and removed are aliases.
export function showParam(value, problems) {
  const v = String(value ?? "").trim().toLowerCase();
  if (v in SHOW_ALIASES) return SHOW_ALIASES[v];
  return asArray(problems).includes(v) ? v : null;
}

// ── Set outlet counts from the PDUs (Admin) ──

// PDUs with no outlet count whose status lists outlets: [{ id, name, count }].
export function outletCountCandidates(devices, pduStatuses) {
  return asArray(devices).filter(d => d && d.kind === "pdu" && !(Number(d.port_count) > 0)).map(d => {
    const status = pduStatuses?.[d.id];
    const count = status && status.reachable !== false && !status.requestFailed ? asArray(status.outlets).length : 0;
    return { id: String(d.id), name: text(d.name) || String(d.id), count };
  }).filter(c => c.count > 0);
}

// ── CSV ──

const cell = value => {
  const s = value == null ? "" : String(value);
  return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
};
// columns: [[header, row => value]]. Spreadsheet formulas are defused (a leading =, +, - or @ is quoted).
export function csvText(columns, rows) {
  const lines = [columns.map(([h]) => cell(h)).join(",")];
  for (const row of asArray(rows)) lines.push(columns.map(([, get]) => cell(get(row))).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

// ── the Deleted view (§M.6) ──

const ADMIN_KINDS = new Set(["server", "device", "dev", "rack", "cooling"]);
// The role a restore (or delete) of this kind needs: servers, PDUs, KVMs, racks and cooling units are Admin; units and
// 3D records Operator.
export const entryRole = kind => (ADMIN_KINDS.has(kind) ? "admin" : "operator");
export const mayRestore = (kind, can) => (entryRole(kind) === "admin" ? !!can?.admin : !!(can?.operate || can?.admin));

// The entries of a batch Restore batch would bring back (restorable and not restored yet).
export const openEntries = batch => asArray(batch?.entries).filter(e => !e?.restored_at && e?.restorable !== false);

// Servers removed before the Deleted list existed (GET /api/removed-servers records) that no open batch entry covers.
export function legacyRemoved(removed, batches) {
  const covered = new Set();
  for (const batch of asArray(batches)) {
    for (const e of asArray(batch?.entries)) if (e?.kind === "server" && !e.restored_at) covered.add(String(e.id).toLowerCase());
  }
  return asArray(removed?.servers).filter(s => s && s.key && !covered.has(String(s.key).toLowerCase()));
}

export const KIND_TEXT = { server: "Server", device: "PDU / KVM", dev: "PDU / KVM", rack: "Rack", unit: "Unit", cooling: "Cooling unit", twin: "3D record" };
