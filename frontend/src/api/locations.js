// Where the servers are (GET /api/devices/locations), a move to other ports (POST /api/devices/move-server), the maps of
// the PDU/KVM name editors and Clear location (POST /api/devices/clear-server).
// Kept free of DOM/React so node --test can import this module.

// Mirrors backend ping_monitor.server_identity: "OPTN45 (PSU2)" -> "optn45"; "Outlet 3"/"Port 3"/"" -> null.
export function serverIdentity(label) {
  const name = String(label ?? "").trim();
  if (!name || /^(?:outlet|port)\s*\d+$/i.test(name)) return null;
  const match = /^(optn?\d+)(?:\s*\([^)]*\))?$/i.exec(name);
  return (match ? match[1] : name).toLowerCase();
}

const asArray = value => (Array.isArray(value) ? value : []);
const portRef = p => ({
  device_id: String(p?.device_id ?? ""),
  device_name: String(p?.device_name ?? p?.device_id ?? ""),
  port: String(p?.port ?? ""),
  ...(p?.label != null ? { label: String(p.label) } : {}),
});

const rackOf = value => (value ? String(value) : null);
const slotOf = value => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));

// Tolerates missing fields so a partial response still renders.
export function normalizeLocations(data) {
  const servers = asArray(data?.servers).filter(s => s && (s.key || s.name)).map(s => ({
    key: String(s.key ?? serverIdentity(s.name) ?? s.name),
    name: String(s.name ?? s.key),
    rack: rackOf(s.rack),
    slot: slotOf(s.slot),
    pdu: asArray(s.pdu).map(portRef),
    kvm: asArray(s.kvm).map(portRef),
  }));
  return { servers, racks: asArray(data?.racks).map(String) };
}

export const portKey = p => `${p.device_id}:${p.port}`;
export const kindNoun = kind => (kind === "kvm" ? "port" : "outlet");

// Same rack and U (no rack equals no rack, no U equals no U).
export function sameLocation(a, b) {
  return rackOf(a?.rack) === rackOf(b?.rack) && slotOf(a?.slot) === slotOf(b?.slot);
}

export function formatLocation(loc) {
  if (!loc || (!loc.rack && loc.slot == null)) return "Unplaced";
  return [loc.rack || "No rack", loc.slot != null ? `U${loc.slot}` : null].filter(Boolean).join(" · ");
}

// The ports of one kind, device by device.
export function groupByDevice(ports) {
  const groups = new Map();
  for (const p of ports) {
    if (!groups.has(p.device_id)) groups.set(p.device_id, { device_id: p.device_id, device_name: p.device_name, ports: [] });
    groups.get(p.device_id).ports.push(p);
  }
  return [...groups.values()];
}

// Builds the move-server body from the dialog draft, or an error to show next to the form.
// draft: { mode: "server"|"ports", target, swap, slotSwap, pdu: [ports], kvm: [ports], rack, slot }
// swap is the "Swap with the target server" box and slotSwap the "If that slot holds another server" box. Each mode
// sends only its own box, so unticking one never carries over to the other (a draft without slotSwap uses swap).
// maxSlot: the highest U the form accepts (the server window's Choose ports: 999, as the server).
export function buildMoveRequest(server, draft, dryRun, { maxSlot = 99 } = {}) {
  if (!server?.key) return { error: "Choose a server to move." };
  const swap = (draft?.mode === "server" ? draft?.swap : (draft?.slotSwap ?? draft?.swap)) !== false;
  // units_follow: the units on the floor a server leaves go with it to its new floor (the owner's rule, as on Racks).
  const base = { server: server.key, target_server: null, target_ports: null, target_rack: null, target_slot: null, swap, dry_run: !!dryRun, units_follow: true };
  if (draft?.mode === "server") {
    if (!draft.target) return { error: "Choose the server whose location this server takes." };
    if (draft.target === server.key) return { error: "Choose a different server." };
    return { body: { ...base, target_server: draft.target } };
  }
  const ports = [...(draft?.pdu || []), ...(draft?.kvm || [])];
  if (ports.length === 0) return { error: "Choose at least one PDU outlet or KVM port." };
  const keys = ports.map(portKey);
  if (new Set(keys).size !== keys.length) return { error: "The same port is selected twice." };
  const slotText = String(draft?.slot ?? "").trim();
  let slot = null;
  if (slotText) {
    slot = Number(slotText);
    if (!Number.isInteger(slot) || slot < 1 || slot > maxSlot) return { error: `Slot must be a whole number from 1 to ${maxSlot}.` };
  }
  const rack = String(draft?.rack || "").trim() || (slot != null ? server.rack : null) || null;
  if (slot != null && !rack) return { error: "Choose a rack for the slot." };
  return {
    body: {
      ...base,
      target_ports: ports.map(p => ({ device_id: p.device_id, port: String(p.port) })),
      target_rack: rack,
      target_slot: slot,
    },
  };
}

const KIND_LABEL = { pdu: "outlet", kvm: "port" };
export function describeChange(c) {
  const where = `${c?.device_name || c?.device_id || "Device"} ${KIND_LABEL[c?.kind] || "port"} ${c?.port ?? "?"}`;
  return { where, before: c?.before || "(empty)", after: c?.after || "(empty)" };
}

// The server lists the position of every server involved, moved or not; only real moves are shown and counted.
export function normalizeMoveResult(result) {
  return {
    dryRun: !!result?.dry_run,
    changes: asArray(result?.changes).map(c => ({ ...c, ...describeChange(c) })),
    positions: asArray(result?.positions).filter(p => !sameLocation(p?.before, p?.after))
      .map(p => ({ server: String(p?.server ?? ""), before: formatLocation(p?.before), after: formatLocation(p?.after) })),
    unplaced: asArray(result?.unplaced).map(String),
    // The units (rack items) that move with their servers (units_follow), each server's from its old floor to its new.
    units: asArray(result?.units).map(m => ({ server: String(m?.server ?? ""), from: formatLocation(m?.from), to: formatLocation(m?.to),
      names: asArray(m?.units).map(u => String(u?.name || u?.id || "Unit")) })),
    // PDUs/KVMs whose own port names the server does not know now: those ports were not checked.
    unchecked: asArray(result?.unchecked).filter(d => d && typeof d === "object"),
    // The preview's token: Apply sends it back and the server refuses (409) if the plan changed since.
    planRevision: typeof result?.plan_revision === "string" ? result.plan_revision : null,
  };
}

// The Apply request for a preview: the same body, not a dry run, carrying the preview's plan token.
export const applyBody = preview => ({
  ...preview.body, dry_run: false, ...(preview.planRevision ? { plan_revision: preview.planRevision } : {}),
});

export const moveResultIsEmpty = r => r.changes.length === 0 && r.positions.length === 0 && r.unplaced.length === 0;

// "OPTN44 (PSU2)" -> "(psu2)"; no suffix (or a non-OPT name) -> "".
export function feedSuffix(label) {
  const match = /^(optn?\d+)\s*(\([^)]*\))?$/i.exec(String(label ?? "").trim());
  return match?.[2] ? match[2].replace(/\s+/g, "").toLowerCase() : "";
}

// Label editors change only one port. A new label that names a server already on another port of the same kind
// looks like an attempted move; return those ports so the editor can point to Move on the server instead.
// Not a move: another feed of the same server ("OPT44 (PSU2)" next to "OPT44 (PSU1)") or its first KVM port.
// draft/original: { port: label } for the edited device; devices: the device list with saved labels.
export function labelMoveHints(device, draft, original, devices) {
  const hints = {};
  const others = [];
  for (const d of devices || []) {
    if (!d || d.id === device?.id || d.kind !== device?.kind) continue;
    for (const [port, label] of Object.entries(d.labels || {})) others.push({ device_name: d.name, kind: d.kind, port, label });
  }
  for (const [port, label] of Object.entries(draft || {})) {
    const key = serverIdentity(label);
    if (!key || key === serverIdentity(original?.[port])) continue;
    const suffix = feedSuffix(label);
    const sameFeed = l => serverIdentity(l) === key && (!suffix || !feedSuffix(l) || feedSuffix(l) === suffix);
    const found = [
      ...Object.entries(draft).filter(([p, l]) => p !== port && sameFeed(l))
        .map(([p]) => ({ device_name: device?.name || "This device", kind: device?.kind, port: p })),
      ...others.filter(o => sameFeed(o.label)),
    ];
    if (found.length) hints[port] = { name: String(label).trim(), where: found.map(f => `${f.device_name} ${kindNoun(f.kind)} ${f.port}`) };
  }
  return hints;
}

// ---- PDU/KVM label editor: PATCH /api/devices/{id}/labels replaces the device's whole map ----
// The form holds every saved label plus every port the live status lists (saved labels win).
export function labelEditState(saved, ports) {
  const draft = {};
  for (const [k, v] of Object.entries(saved || {})) draft[String(k)] = typeof v === "string" ? v : "";
  for (const p of ports || []) {
    const k = String(p?.number ?? "");
    if (k && !(k in draft)) draft[k] = p.label ?? "";
  }
  return { draft, original: { ...draft }, base: { ...(saved || {}) } };
}

const changed = (draft, original, k) => String(draft[k] ?? "").trim() !== String(original?.[k] ?? "").trim();
export const labelChanges = (draft, original) => Object.keys(draft || {}).filter(k => changed(draft, original, k));

// Body for the PATCH: the saved map as it was when editing started, plus only the ports the user changed.
// An emptied port is sent as "" (the server stores its default name); untouched live names are never saved.
export function labelPatchBody(base, draft, original) {
  const body = {};
  for (const [k, v] of Object.entries(base || {})) body[String(k)] = v;
  for (const k of labelChanges(draft, original)) body[k] = String(draft[k] ?? "").trim();
  return body;
}

// ---- Choose ports: a port that is no longer free ----
// The server's 409 text: "Port 3 on PDU 01 is used by OPT99. Choose OPT99 as the target to swap."
// (older wording: "...is used by OPT99; choose it as target_server to swap").
export function parsePortInUse(detail) {
  const match = /^Port (\S+) on (.+?) is used by (.+?)(?:\. Choose |;)/.exec(String(detail || ""));
  return match ? { port: match[1], device_name: match[2], owner: match[3] } : null;
}

// ---- Clear location (the server window): one atomic POST /api/devices/clear-server ----
// Every PDU outlet and KVM port that names the server gets its default name in one save; its saved rack place is kept
// (it is no longer drawn on Racks). The dry run returns the plan ({ changes, positions, unplaced, pins? }) and a
// plan_revision; the Apply sends it back and is refused (409) when anything changed since. Operator.
async function postJson(path, body) {
  const res = await globalThis.fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    const raw = await res.text();
    const err = new Error(`${res.status}: ${raw}`);
    err.status = res.status;
    try {
      const detail = JSON.parse(raw).detail;
      err.detail = typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map(e => e?.msg).filter(Boolean).join("; ") || undefined : undefined;
    } catch {}
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

export const CLEAR_SERVER_PATH = "/api/devices/clear-server";
export const previewClear = server => postJson(CLEAR_SERVER_PATH, { server, dry_run: true });
export const clearServer = (server, planRevision) => postJson(CLEAR_SERVER_PATH, {
  server, dry_run: false, ...(planRevision ? { plan_revision: planRevision } : {}) });

// The clear-server plan as the dialog shows it: the label changes (as normalizeMoveResult shapes them), the place that
// is kept, and the other servers whose automatic U is pinned so they stay on their floors.
export function normalizeClearResult(result) {
  const position = asArray(result?.positions)[0] || null;
  return {
    changes: asArray(result?.changes).map(c => ({ ...c, ...describeChange(c) })),
    kept: position ? formatLocation(position.after) : "Unplaced",
    pins: asArray(result?.pins).filter(p => p && p.rack && p.id != null).map(p => ({ rack: String(p.rack), id: String(p.id), slot: p.slot })),
    planRevision: typeof result?.plan_revision === "string" ? result.plan_revision : null,
  };
}
