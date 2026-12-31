// Servers an Admin removed from the lab (backend routers/removed_servers.py). Pure helpers, free of DOM/React so
// node --test can import them; the shared state lives in ../removedServers.jsx.
//
// The one filter every page uses: a server is hidden when its server identity (serverIdentity: "OPTN44 (PSU2)" ->
// "optn44") is in the `hidden` list GET /api/removed-servers returns, or in its `hidden_names`. The backend's keys
// are Python str.casefold() ("Straße" -> "strasse") while serverIdentity only lower-cases ("straße"); hidden_names
// lists those lower-cased spellings, so a page hides exactly what the backend hides, for any Unicode name. The
// identity is compared exactly, never as a prefix or substring, so removing optn44 never hides optn4 or optn440. A renamed server has another identity and
// shows. The server decides what is hidden: a removed name written on another PDU/KVM port later stops being hidden
// there (see the key rule in the backend module), so pages never second-guess the list.
import { serverIdentity } from "./locations.js";

export const REMOVED_PATH = "/api/removed-servers";

// GET body -> Set of hidden identity keys (hidden + hidden_names). Anything malformed hides nothing (fail open:
// servers stay visible).
export function hiddenSet(data) {
  const list = [data?.hidden, data?.hidden_names].flatMap(v => (Array.isArray(v) ? v : []));
  return new Set(list.filter(k => typeof k === "string" && k).map(k => k.toLowerCase()));
}

export function isRemovedServer(name, hidden) {
  if (!hidden || !hidden.size) return false;
  const key = serverIdentity(name);
  return !!key && hidden.has(key);
}

// The list without removed servers. nameOf picks the server's name (or key) from an entry; the same array comes back
// when nothing is hidden, so memoised pages do not re-render.
export function withoutRemoved(list, hidden, nameOf = s => s?.name) {
  if (!Array.isArray(list)) return [];
  if (!hidden || !hidden.size) return list;
  const kept = list.filter(entry => !isRemovedServer(nameOf(entry), hidden));
  return kept.length === list.length ? list : kept;
}

// Ping monitor targets (GET /api/monitoring) carry their server identity as server_key; older answers do not, so the
// monitor's inventory name is used then.
export function withoutRemovedTargets(targets, hidden) {
  return withoutRemoved(targets, hidden, t => (typeof t?.server_key === "string" && t.server_key ? t.server_key : t?.inventory_name || t?.name));
}

// What is shown of a PDU or a KVM (the map, Power, Consoles, their windows): the name of a removed server that is still
// written on an outlet or port reads as that port's default name, so a removed server shows nowhere.
// Saved labels become "" (the default); status readings become "Outlet N" / "Port N". Same object back when nothing
// changes, so memoised pages do not re-render.
export function maskRemovedLabels(labels, hidden) {
  if (!labels || typeof labels !== "object" || !hidden || !hidden.size) return labels;
  let changed = false;
  const out = {};
  for (const [port, label] of Object.entries(labels)) {
    if (typeof label === "string" && isRemovedServer(label, hidden)) { out[port] = ""; changed = true; }
    else out[port] = label;
  }
  return changed ? out : labels;
}

export function withoutRemovedDevice(device, hidden) {
  if (!device) return device;
  const labels = maskRemovedLabels(device.labels, hidden);
  return labels === device.labels ? device : { ...device, labels };
}

export function withoutRemovedStatus(status, hidden) {
  if (!status || typeof status !== "object" || !hidden || !hidden.size) return status;
  let changed = false;
  const mask = (list, word) => (Array.isArray(list) ? list.map(entry => {
    if (typeof entry?.label === "string" && isRemovedServer(entry.label, hidden)) { changed = true; return { ...entry, label: `${word} ${entry.number}` }; }
    return entry;
  }) : list);
  const outlets = mask(status.outlets, "Outlet");
  const ports = mask(status.ports, "Port");
  if (!changed) return status;
  return { ...status, ...(Array.isArray(status.outlets) ? { outlets } : {}), ...(Array.isArray(status.ports) ? { ports } : {}) };
}

export function withoutRemovedStatuses(statuses, hidden) {
  if (!statuses || !hidden || !hidden.size) return statuses;
  let changed = false;
  const out = {};
  for (const [id, status] of Object.entries(statuses)) { out[id] = withoutRemovedStatus(status, hidden); if (out[id] !== status) changed = true; }
  return changed ? out : statuses;
}

// Removed servers' monitors are paused, so the monitoring document without them (targets only; the rest unchanged).
export function withoutRemovedMonitoring(monitoring, hidden) {
  if (!monitoring || !Array.isArray(monitoring.targets)) return monitoring;
  const targets = withoutRemovedTargets(monitoring.targets, hidden);
  return targets === monitoring.targets ? monitoring : { ...monitoring, targets };
}

async function call(method, path, body, headers = {}) {
  const response = await fetch(path, {
    method, cache: "no-store",
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof data?.detail === "string" ? data.detail : "";
    const error = new Error(detail || `Request failed (HTTP ${response.status})`);
    error.status = response.status;
    throw error;
  }
  return { data, etag: response.headers.get("ETag") };
}

export async function loadRemoved() {
  return call("GET", REMOVED_PATH);
}

// key: exactly as the list gives it, sent in the body (a key can hold "/", which a URL path segment cannot carry).
// etag: the ETag of the list the page shows, never a fresh read, so a change made in another session meanwhile is refused
// (409) instead of being overwritten unseen; without one the server answers 428.
export async function restoreServer(key, etag) {
  return (await call("POST", `${REMOVED_PATH}/restore`, { key }, etag ? { "If-Match": etag } : {})).data;
}
