// The pure part of Add server (server/AddServerDialog.jsx, map/DockPlace.jsx): which racks can take a new server, its
// floor, the free PDU outlets of the rack, the name check and the rack_slots pin that keeps the floor chosen (the console
// ports it can have: moveText.js consoleChoices). No React, no DOM: node --test imports it.
//
// The owner's rules (2026-11-10): the PDU outlet and the KVM port belong to the FLOOR. A new server is a name on an
// outlet (PATCH /api/devices/{id}/labels with the PDU's saved labels and If-Match), and its floor is pinned in
// rack_slots first, so it lands on the floor chosen and no other server's floor changes.
import { floorsFor, placeWord, rackLabel, validFloor } from "../components/racks/floors.js";
import { rackPdus } from "../components/racks/serverMove.js";
import { floorKvmPort, kvmValue, moveServers, occupants } from "./moveModel.js";
import { isServerLabel, windowKey } from "./serverKey.js";

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value));
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });

// Labels of an outlet that powers equipment, never a server: never offered.
const INFRASTRUCTURE = /^(kvm[\s_-]*power|pdu)$/i;
// "Nothing runs here": a default name, blank, or a free placeholder. Offered first.
const FREE_FIRST = /^((outlet|port)\s*\d+|empty|free|spare|n\/a|-+)?$/i;

// The PDUs of a rack, and those a new server there gets its outlet from: the rack's own, else the ones shared with it.
export const rackOwnPdus = (devices, rack) => asArray(devices).filter(d => d && d.kind === "pdu" && d.rack === rack);
const outletPdus = (devices, rack) => { const own = rackOwnPdus(devices, rack); return own.length ? own : rackPdus(asArray(devices).filter(d => d?.kind === "pdu"), rack); };

// The racks a server can be added to: every rack with a PDU, in natural order, plus `also` (the rack the dialog was
// opened from) when it has none, so the dialog can say why.
export function addRacks(devices, also = null) {
  const names = new Set(asArray(devices).filter(d => d && d.kind === "pdu" && d.rack).map(d => String(d.rack)));
  if (also) names.add(String(also));
  return [...names].sort(natural);
}

// The free outlets of the rack's PDUs, each { value: "<pduId>:<n>", pduId, pduName, outlet, label, rank }. An outlet's
// label is what the pages show: the reachable PDU's live name, else its saved label. Free: not a server name and not
// "KVM Power" / "PDU". empty: GET /api/devices/locations empty_ports.pdu; an outlet within the PDU's outlet count that
// it does not list names a server the backend knows of (for example a name only the PDU itself reports). Blank, default
// and "empty" / "spare" outlets come first (rank 0), other placeholders ("OptXXX") after them (rank 1). shared: the PDU
// stands in another rack, so the number of an outlet says nothing about a floor here (serverMove.js floorOutlet).
export function addOutlets(devices, pduStatuses, rack, empty = null) {
  const open = Array.isArray(empty) ? new Set(empty.map(p => `${p.device_id}:${Number(p.port)}`)) : null;
  const out = [];
  for (const pdu of outletPdus(devices, rack)) {
    const status = pduStatuses?.[pdu.id];
    const live = status?.reachable ? asArray(status.outlets) : [];
    const liveBy = new Map(live.map(o => [Number(o.number), o]));
    const saved = pdu.labels && typeof pdu.labels === "object" ? pdu.labels : {};
    const numbered = [...Object.keys(saved).map(Number), ...liveBy.keys()].filter(n => Number.isInteger(n) && n > 0);
    const portCount = Number(pdu.port_count) || 0;
    const count = Math.min(Math.max(portCount, ...numbered, 0), 96);
    for (let n = 1; n <= count; n++) {
      const label = text(liveBy.has(n) ? liveBy.get(n).label : saved[String(n)]).trim();
      if (isServerLabel(label) || INFRASTRUCTURE.test(label)) continue;
      if (open && n <= portCount && !open.has(`${pdu.id}:${n}`)) continue;
      out.push({ value: `${pdu.id}:${n}`, pduId: pdu.id, pduName: text(pdu.name || pdu.id), outlet: n, label,
        rank: FREE_FIRST.test(label) ? 0 : 1, ...(pdu.rack !== rack && { shared: true }) });
    }
  }
  return out.sort((a, b) => a.rank - b.rank || natural(a.pduName, b.pduName) || a.outlet - b.outlet);
}

// The console port a floor starts on, out of the free ones of the rack's own KVM: the port labelled as a placeholder with
// the floor's number when there is exactly one, else none ("").
export function defaultKvm(ports, floor) {
  const known = floorKvmPort(ports, floor);
  return known ? kvmValue(known) : "";
}

// Every floor (storage: shelf) of the rack with the servers on it: [{ u, taken: [names] }].
export function addFloors(locations, hidden, rack) {
  if (!rack) return [];
  const servers = moveServers(locations, hidden);
  return Array.from({ length: floorsFor(rack) }, (_, i) => i + 1).map(u => ({ u, taken: occupants(servers, rack, u).map(s => s.name) }));
}

// Why the typed name cannot be added, or null: { text, key } (key: the existing server to open). A name must be a
// server name (not "Spare" or "Outlet 3") that no server, removed one included, has yet.
export function nameProblem(name, locations, removed = null) {
  const value = text(name).trim();
  if (!value) return { text: "Type the server's name." };
  if (value.length > 80) return { text: "Use at most 80 characters." };
  if (!isServerLabel(value)) return { text: `“${value}” is not a server name (it reads as a free or default outlet). Type the server's name, for example OPT52.` };
  const key = windowKey(value);
  const gone = asArray(removed?.servers).find(r => r && r.key === key && r.active !== false);
  const row = moveServers(locations).find(s => s.key === key);
  if (gone || row?.removed) {
    const shown = text(gone?.name || row?.name || value);
    return { key, removed: true, name: shown, text: `${shown} was removed from the lab. Restore it, or choose another name.` };
  }
  if (row) {
    const where = row.drawn?.rack ? `${rackLabel(row.drawn.rack)}${validFloor(row.drawn.u, row.drawn.rack) ? `, ${placeWord(row.drawn.rack)} ${row.drawn.u}` : ""}`
      : rackLabel(row.rack) || "not on a rack";
    return { key, name: row.name, text: `${row.name} already exists (${where}). Open it to change its place or ports.` };
  }
  return null;
}

// The DCIM id the new server is drawn by (its label trimmed and lower-cased, a key of rack_slots).
export const dcimId = name => text(name).trim().toLowerCase();

// rack_slots with the new server pinned on its floor. A malformed entry for the rack is never replaced.
export function withPin(doc, rack, id, floor) {
  const slots = doc && typeof doc === "object" && !Array.isArray(doc) ? { ...doc } : {};
  const entry = slots[rack];
  if (entry != null && (typeof entry !== "object" || Array.isArray(entry))) {
    throw new Error(`The saved floors of ${rackLabel(rack)} cannot be read, so nothing was added.`);
  }
  slots[rack] = { ...(entry || {}), [id]: floor };
  return slots;
}

// The same document without that pin (after a label save that failed), when it is still the one written.
export function withoutPin(doc, rack, id, floor) {
  const slots = doc && typeof doc === "object" && !Array.isArray(doc) ? { ...doc } : {};
  const entry = slots[rack];
  if (!entry || typeof entry !== "object" || Array.isArray(entry) || entry[id] !== floor) return slots;
  const rest = { ...entry };
  delete rest[id];
  slots[rack] = rest;
  return slots;
}

// rack_overrides with the rack the new server stands on. Without it a server is drawn on the rack of its outlet's PDU, and
// that is another one when the racks share the PDU. withoutRack takes it back, when it is still the one written.
export const withRack = (doc, id, rack) => ({ ...(doc && typeof doc === "object" && !Array.isArray(doc) ? doc : {}), [id]: rack });
export function withoutRack(doc, id, rack) {
  const next = doc && typeof doc === "object" && !Array.isArray(doc) ? { ...doc } : {};
  if (next[id] === rack) delete next[id];
  return next;
}

// The labels to save on a device: its saved labels with the new name on that port.
export const labelsWith = (device, port, name) => ({ ...(device?.labels && typeof device.labels === "object" ? device.labels : {}), [String(port)]: text(name).trim() });
