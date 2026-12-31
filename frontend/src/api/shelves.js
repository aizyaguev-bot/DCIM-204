// Shelves own the PDU outlets and KVM ports (v3 spec, C:/t/one-place-spec-v3-shelf-ports.md): which outlet or port
// belongs to which rack · shelf · seat, and the texts every screen shares. Pure helpers plus the read of /api/shelves
// (backend routers/shelves.py, WP-S); free of DOM/React, so node --test imports it. The contract: window/CONTRACT.md §11.
//
// Fail soft (spec decision 3): a missing backend route, an unavailable map and an empty map all mean "no shelf map".
// loadShelves answers { unavailable: true, …empty } on 404, the helpers answer null / [] / "" for it, and every caller
// then behaves exactly as before the shelf map existed.
//
//   loadShelves()                                       GET /api/shelves -> { revision, seeded, seed_report, racks,
//                                                       unmapped, off_shelf, problems, etag } (Viewer)
//
// A refusal throws an Error whose message is the server's text, with `status`; a 409 / 422 / 403 whose detail is an
// object ({ code, text, …}) also gets `code` and `info` (the whole object). A backend without the route answers 404:
// the error then has `unavailable: true` and says so.
import { placeWord, placesWord, rackLabel } from "../components/racks/floors.js";

export const SHELVES_PATH = "/api/shelves";
export const UNAVAILABLE_TEXT = "Shelves are not available on this Lab Manager version yet.";

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value));

// A whole number from a number or decimal text ("3", 3), else null.
function toInt(value) {
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  if (typeof value === "string" && /^\s*\d+\s*$/.test(value)) return Number(value);
  return null;
}

// A port's key as the backend writes it: decimal text without a leading zero ("03" -> "3"); other text trimmed.
export function portKey(port) {
  const raw = text(port).trim();
  return /^\d+$/.test(raw) ? String(Number(raw)) : raw;
}

// ── places ──

// A place { rack, shelf, seat, feed?, source?, places? } as the API sends it, cleaned; null when it is not one.
// seat defaults to 1. source is "shelf" or "conflict" (§4.1); places lists every seat of a conflict.
export function normalizePlace(place) {
  if (!place || typeof place !== "object") return null;
  const rack = text(place.rack).trim();
  const shelf = toInt(place.shelf);
  if (!rack || shelf == null || shelf < 1) return null;
  const seat = toInt(place.seat);
  const out = { rack, shelf, seat: seat != null && seat >= 1 ? seat : 1 };
  const feed = toInt(place.feed);
  if (feed != null) out.feed = feed;
  if (place.source === "shelf" || place.source === "conflict") out.source = place.source;
  if (Array.isArray(place.places)) {
    out.places = place.places.map(p => normalizePlace(p && typeof p === "object" ? { rack: p.rack, shelf: p.shelf, seat: p.seat } : null)).filter(Boolean);
  }
  return out;
}

const samePlace = (a, b) => !!a && !!b && a.rack === b.rack && a.shelf === b.shelf && (a.seat || 1) === (b.seat || 1);

// The seat's letter: 1 -> "A", 2 -> "B", … 26 -> "Z", 27 -> "AA". "" for anything that is not a seat.
export function seatLetter(seat) {
  let n = toInt(seat);
  if (n == null || n < 1) return "";
  let out = "";
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  return out;
}

// "Rack-05 · floor 3" (the rack's word, floors.js placeWord, until the WP-8 sweep says "shelf" everywhere), and
// "Rack-06 · floor 1 · B" for a second seat. seats: how many seats the shelf has; with more than one, seat 1 reads
// "· A" too. "" for no place.
export function placeText(place, { seats = null } = {}) {
  const p = normalizePlace(place);
  if (!p) return "";
  const lettered = p.seat > 1 || (toInt(seats) ?? 0) > 1;
  return `${rackLabel(p.rack)} · ${placeWord(p.rack)} ${p.shelf}${lettered ? ` · ${seatLetter(p.seat)}` : ""}`;
}

// The place of one PDU outlet or KVM port from GET /api/devices (device.places { "<port>": { rack, shelf, seat, feed } },
// §6.2): { rack, shelf, seat, feed } or null (not a shelf port, or an older backend without places).
export function portPlace(device, port) {
  const places = device?.places;
  if (!places || typeof places !== "object") return null;
  const key = portKey(port);
  const p = normalizePlace(Object.prototype.hasOwnProperty.call(places, key) ? places[key] : places[text(port)]);
  return p ? { rack: p.rack, shelf: p.shelf, seat: p.seat, feed: p.feed ?? null } : null;
}

// ── the /api/shelves document ──

// The document of a backend without /api/shelves (or before WP-S): no map. Callers behave as before.
export function unavailableShelves() {
  return { unavailable: true, revision: null, seeded: null, seed_report: null, racks: [], unmapped: { pdu: [], kvm: [] },
    off_shelf: [], problems: [], etag: null };
}

// A GET /api/shelves body with every list present (missing lists are empty).
export function normalizeShelves(body, etag = null) {
  const doc = body && typeof body === "object" ? body : {};
  return { ...doc, revision: doc.revision ?? null, seeded: doc.seeded ?? null, seed_report: doc.seed_report ?? null,
    racks: asArray(doc.racks), unmapped: { pdu: asArray(doc.unmapped?.pdu), kvm: asArray(doc.unmapped?.kvm) },
    off_shelf: asArray(doc.off_shelf), problems: asArray(doc.problems), etag: etag || doc.revision || null };
}

// The backend has the shelf map: GET /api/devices/locations carries shelves_revision (§3.3; WP-S always sends it, also
// for an empty map). The window provider asks GET /api/shelves only then, so an older backend never sees the request.
export const shelvesAvailable = locations => !!locations && typeof locations === "object" && Object.prototype.hasOwnProperty.call(locations, "shelves_revision");

// At least one outlet or port is assigned to a shelf. false for null, unavailable or an empty map (decision 3).
export function hasShelfMap(shelves) {
  if (!shelves || shelves.unavailable) return false;
  return asArray(shelves.racks).some(r => asArray(r?.shelves).some(s => asArray(s?.seats).some(seat => asArray(seat?.pdu).length > 0 || !!seat?.kvm)));
}

// The seat that shows this server (status "used"): { rack, shelf, seat, seats, status, mapped, kvm_only } or null.
// seats: how many seats that shelf has.
export function serverSeat(shelves, key) {
  if (!key || !shelves || shelves.unavailable) return null;
  for (const r of asArray(shelves.racks)) {
    for (const s of asArray(r?.shelves)) {
      const seats = asArray(s?.seats);
      const found = seats.find(seat => seat?.server && text(seat.server.key) === key);
      if (found) return { rack: text(r.rack), shelf: toInt(s.shelf), seat: toInt(found.seat) ?? 1, seats: Math.max(1, seats.length),
        status: text(found.status), mapped: found.mapped !== false, kvm_only: !!found.kvm_only };
    }
  }
  return null;
}

// ── conflicts (§4.1 source "conflict"; §7.11 whole-server power is off) ──

const COUNT_WORD = { 2: "two", 3: "three", 4: "four", 5: "five" };
const listText = items => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items.join(""));

// Every server whose name is on outlets of more than one seat: Map key -> { key, name, places: [place] }. Read from the
// /locations rows (place.source "conflict") and from GET /api/shelves problems ("split" with its key, or "split:<key>").
// An empty Map without either.
export function placeConflicts(locations, shelves) {
  const out = new Map();
  for (const row of asArray(locations?.servers)) {
    const place = normalizePlace(row?.place);
    if (place?.source !== "conflict" || !row?.key) continue;
    const places = place.places?.length ? place.places : [{ rack: place.rack, shelf: place.shelf, seat: place.seat }];
    out.set(text(row.key), { key: text(row.key), name: text(row.name || row.key), places });
  }
  if (shelves && !shelves.unavailable) {
    for (const p of asArray(shelves.problems)) {
      const code = text(p?.code);
      if (code !== "split" && !code.startsWith("split:")) continue;
      const key = text(p.key || code.slice(6)).trim();
      if (!key || out.has(key)) continue;
      const places = (Array.isArray(p.places) ? p.places : [p.place]).map(normalizePlace).filter(Boolean)
        .map(x => ({ rack: x.rack, shelf: x.shelf, seat: x.seat }));
      out.set(key, { key, name: text(p.name || key), places });
    }
  }
  return out;
}

// One server's conflict from a Map, a plain object or a Set of keys (a Set gives { key, places: [] }); null for none.
export function conflictOf(conflicts, key) {
  if (!conflicts || !key) return null;
  if (conflicts instanceof Map) return conflicts.get(key) || null;
  if (conflicts instanceof Set) return conflicts.has(key) ? { key, name: key, places: [] } : null;
  return typeof conflicts === "object" && Object.prototype.hasOwnProperty.call(conflicts, key) ? conflicts[key] || null : null;
}

const uniquePlaces = places => asArray(places).map(normalizePlace).filter(Boolean)
  .filter((p, i, all) => all.findIndex(q => samePlace(p, q)) === i);
const countWord = places => { const n = uniquePlaces(places).length; return n > 2 ? COUNT_WORD[n] || String(n) : "two"; };
const pluralWord = places => placesWord(uniquePlaces(places)[0]?.rack ?? null);

// §8.3 "Power disabled reason": "Its outlets are on two floors; switch single outlets from the PDU window." (the rack's
// word until the WP-8 sweep: "shelves").
export function conflictPowerReason(conflict) {
  const places = conflict?.places;
  return `Its outlets are on ${countWord(places)} ${pluralWord(places)}; switch single outlets from the PDU window.`;
}

// §8.3 conflict banner: "OPT53's name is on outlets of two floors (Rack-05 · floor 3 and Rack-05 · floor 4). Whole-server
// power is off until this is fixed: open the PDU and assign or clear the outlet." name: the server's display name.
export function conflictBannerText(name, conflict) {
  const places = uniquePlaces(conflict?.places);
  const where = places.length ? ` (${listText(places.map(p => placeText(p)))})` : "";
  return `${text(name)}'s name is on outlets of ${countWord(places)} ${pluralWord(places)}${where}. Whole-server power is off until this is fixed: open the PDU and assign or clear the outlet.`;
}

// Why a power request is refused for a conflict (§7.11): whole-server requests (scope "server") are, a single outlet
// (scope "feed") is not. null when it may be asked.
export function placePowerBlock(conflict, scope = "server") {
  return conflict && scope !== "feed" ? conflictPowerReason(conflict) : null;
}

// A power group (serverPower.js serverPowerGroup) with its conflict: { …group, placeConflict, wholeServerBlocked: reason }.
// The same group object when there is no conflict (or no group).
export function withPlaceConflict(group, conflict) {
  if (!group || !conflict) return group;
  return { ...group, placeConflict: conflict, wholeServerBlocked: conflictPowerReason(conflict) };
}

// ── the request ──

// The Error of a refused request (see the header).
export function shelfError(status, body) {
  const detail = body && typeof body === "object" ? body.detail : undefined;
  let message = "";
  let info = null;
  if (typeof detail === "string") message = detail;
  else if (Array.isArray(detail)) message = detail.map(d => d?.msg).filter(Boolean).join("; ");
  else if (detail && typeof detail === "object") { info = detail; message = text(detail.text || detail.message || detail.detail); }
  const unavailable = status === 404 && !info && (!message || /^not found$/i.test(message.trim()));
  const error = new Error(unavailable ? UNAVAILABLE_TEXT : message || `Request failed (HTTP ${status})`);
  error.status = status;
  if (unavailable) error.unavailable = true;
  else if (message) error.detail = message;
  if (info) { error.info = info; if (info.code != null) error.code = text(info.code); }
  return error;
}

// GET /api/shelves (Viewer; never contacts a device). 404 (no such route yet) or a page that is not JSON (an older
// server's index.html): unavailableShelves(). Other failures throw.
export async function loadShelves() {
  const response = await fetch(SHELVES_PATH, { cache: "no-store" });
  if (response.status === 404) return unavailableShelves();
  const type = response.headers?.get?.("content-type") || "";
  if (response.ok && type && !type.includes("json")) return unavailableShelves();
  const data = await response.json().catch(() => null);
  if (!response.ok) throw shelfError(response.status, data);
  if (!data || typeof data !== "object") return unavailableShelves();
  return normalizeShelves(data, response.headers?.get?.("ETag") || null);
}
