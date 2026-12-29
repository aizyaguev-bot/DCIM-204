// Adding a PDU, a KVM or a rack (AddDeviceDialog.jsx) and editing one (DeviceEditDialog.jsx): the fields, what is wrong
// with them, what is sent, and what is asked first. Pure (no React, no DOM). The server checks everything again.
import { many } from "../map/mapModel.js";

const list = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value).trim());
const same = (a, b) => text(a).toLowerCase() === text(b).toLowerCase();
const upper = word => word[0].toUpperCase() + word.slice(1);

export const NOUN = { pdu: "PDU", kvm: "KVM", rack: "rack" };
export const PORT_NOUN = { pdu: "outlet", kvm: "port" };
// The models Lab Manager knows; one that is saved and not among them stays a choice.
const MODELS = { pdu: ["Raritan PDU", "Raritan PX4-5874", "Raritan PX4-5848"], kvm: ["Raritan Dominion KX III", "Raritan Dominion LX II"] };
export const modelChoices = (kind, saved = "") => (saved && !MODELS[kind].includes(saved) ? [...MODELS[kind], saved] : MODELS[kind]);
export const RACK_KINDS = [["Compute", "Compute, 4 floors"], ["Storage", "Storage, 16 shelves"]];
const PORTS_MAX = 512, NO_ADDRESS = new Set(["", "0.0.0.0", "::"]);

// ── what is wrong ── { field, text } or null
const nameProblem = (kind, name, devices, own) => {
  if (!text(name)) return { field: "name", text: kind === "rack" ? "Type the rack's name." : `Type a name for the ${NOUN[kind]}.` };
  const taken = list(devices).find(d => d.kind === kind && d.id !== own && same(d.name, name));
  return taken ? { field: "name", text: `${taken.name} is already the name of another ${NOUN[kind]}.` } : null;
};
const addressProblem = (kind, ip, devices, own) => {
  const value = text(ip);
  if (!value) return { field: "ip", text: `Type the address of the ${NOUN[kind]}.` };
  if (/[\s/'"]|:\/\//.test(value)) return { field: "ip", text: "Type only the address: an IP address or a host name, without http:// and without a path." };
  const taken = NO_ADDRESS.has(value) ? null : list(devices).find(d => (d.kind === "pdu" || d.kind === "kvm") && d.id !== own && same(d.ip, value));
  return taken ? { field: "ip", text: `${taken.name} has this address already. Every PDU and KVM needs its own.` } : null;
};
const countProblem = (kind, count) => (/^\d{1,3}$/.test(text(count)) && Number(count) <= PORTS_MAX ? null
  : { field: "port_count", text: `Type the number of ${PORT_NOUN[kind]}s, up to ${PORTS_MAX}.` });

// ── a new one ── The accounts are the lab's usual ones; a PDU here has 24 outlets.
export const newDevice = (kind, rack = "") => ({ name: "", ip: "", rack: rack || "", model: kind === "rack" ? RACK_KINDS[0][0] : MODELS[kind][0],
  port_count: kind === "kvm" ? "16" : "24", username: kind === "kvm" ? "admin" : "ftlab", password: "" });
// The kind was changed in the dialog: what was typed stays, the choices of the other kind go back to its usual ones.
export const withKind = (form, kind) => ({ ...newDevice(kind, form.rack), name: form.name, ip: form.ip, password: form.password });

export function newDeviceProblem(kind, form, devices, racks = []) {
  if (kind === "rack") {
    const taken = list(racks).find(rack => same(rack, form.name));
    return nameProblem(kind, form.name, devices) || (taken ? { field: "name", text: `${taken} exists already.` } : null);
  }
  return nameProblem(kind, form.name, devices) || addressProblem(kind, form.ip, devices) || countProblem(kind, form.port_count);
}
// A rack has no address: 0.0.0.0 is how the lab's own racks are saved.
export function newDeviceBody(kind, form) {
  const name = text(form.name);
  return kind === "rack" ? { kind, name, rack: name, model: form.model, ip: "0.0.0.0", port_count: 0 }
    : { kind, name, ip: text(form.ip), rack: form.rack, model: form.model, port_count: Number(form.port_count), username: text(form.username), password: form.password };
}

// ── an edit ── The saved account is never sent to a page: its fields are empty, and empty keeps it.
export const editForm = device => ({ name: device.name || "", ip: device.ip || "", model: device.model || "", port_count: String(device.port_count || 0),
  notes: device.notes || "", username: "", password: "", enabled: device.enabled !== false });
export function editProblem(device, form, devices) {
  return (same(form.name, device.name) ? null : nameProblem(device.kind, form.name, devices, device.id))
    || (text(form.ip) === (device.ip || "") ? null : addressProblem(device.kind, form.ip, devices, device.id)) || countProblem(device.kind, form.port_count);
}
// Fields that were typed into and that another session saved too since then: { field: the value that is saved now }.
// was: what was saved when each field was first touched.
export function movedFields(device, draft, was) {
  const now = editForm(device);
  return Object.fromEntries(Object.keys(draft).filter(f => f in was && text(now[f]) !== text(was[f]) && text(now[f]) !== text(draft[f])).map(f => [f, now[f]]));
}
export const movedText = (field, value) => `It was changed meanwhile: ${field === "enabled" ? (value ? "enabled" : "disabled") : text(value) || "empty"} now. Saving replaces it.`;
// Only what differs from the saved device.
export function editBody(device, form) {
  const body = {}, was = editForm(device);
  for (const field of ["name", "ip", "model", "notes", "username"]) if (text(form[field]) !== text(was[field])) body[field] = text(form[field]);
  if (form.password) body.password = form.password;
  if (Number(form.port_count) !== Number(was.port_count)) body.port_count = Number(form.port_count);
  if (form.enabled !== was.enabled) body.enabled = form.enabled;
  return body;
}

// A change that can cut Lab Manager off from the device asks once more, and so does the first number of outlets or ports,
// because from then on names are written to the device. changes: the server's preview. null: nothing to ask.
export function editQuestion(device, changes) {
  const by = new Map(list(changes).map(c => [c.field, c])), noun = NOUN[device.kind], lines = [];
  const off = by.get("enabled")?.after === false, count = by.get("port_count"), counted = !!count && !(count.before > 0) && count.after > 0;
  if (by.has("ip")) lines.push(`Address: ${by.get("ip").before || "none"} becomes ${by.get("ip").after}`);
  if (by.has("username") || by.has("password")) lines.push(by.has("username") ? `Account: it signs in as another user${by.has("password") ? ", with another password" : ""}` : "Account: another password");
  const reach = lines.length > 0;
  if (counted) lines.push(`${countLabel(device.kind)}: not set becomes ${count.after}`);
  if (off) lines.push(`${device.name} is disabled`);
  if (!lines.length) return null;
  return {
    title: `Save these changes to ${device.name}?`, action: "Save", tone: "primary", targets: lines,
    impact: [reach && `If the address or the account is wrong, Lab Manager cannot reach the ${noun} until it is corrected here. The ${noun} itself is not changed.`,
      counted && `From then on the names that are saved here are also written to the ${noun} itself, unless that is turned off for the site.`, off && disabledText(device.kind)].filter(Boolean).join(" "),
  };
}
// What "disabled" means (backend: routers/pdus.py outlet_power, name_sync.py, alerts.py).
export const disabledText = kind => (kind === "pdu" ? "While it is disabled, its outlets cannot be switched, it cannot be shut down for maintenance, and no alert is sent about it. It is still read."
  : "While it is disabled, no name is written to it and no alert is sent about it. Its consoles still open.");

// "Outlets" / "Ports": what the number does. Names go to a device only up to it (backend/app/name_sync.py).
export function countHint(kind, count) {
  const word = PORT_NOUN[kind];
  return Number(count) > 0 ? `Names are written to the ${NOUN[kind]} itself only for ${Number(count) === 1 ? `this ${word}` : `these ${many(Number(count), word)}`}.` : `0: not set, so no name is written to the ${NOUN[kind]} itself.`;
}
export const countLabel = kind => `${upper(PORT_NOUN[kind])}s`;
