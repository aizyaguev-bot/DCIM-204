// Scanning units into one place (components/racks/ScanUnitDialog.jsx), without React, so node --test runs whole sessions
// (__tests__/scan-list.test.js). Every code is looked up and joins a list that says what saving it will do:
//   new     no unit has it: it is added here, with what its label says
//   move    a unit has it and is somewhere else: it moves here
//   here    it is here already; only details it does not have yet are added
//   several, conflict, bad   nothing can be saved for this code, and why
// Nothing is saved before Save. A save looks every unit up again (api/unitScan.js), so the list is only what was seen; the
// row then says what really was done, and can be undone while nobody changed the unit again.
// Codes that arrive while one is read or saved wait in order.
import { UNIT_DETAILS, detailText, loadInventory, parseLocationCode } from "../api/inventory.js";
import { parseUnitBarcode, unitTypeLabel } from "../api/scanParse.js";
import { canUndo, claimsFor, filledFields, identityConflict, placeOf, placeScannedUnit, samePlace, scanDetails, undoScannedUnit } from "../api/unitScan.js";
import { rackLabel } from "../components/racks/floors.js";
import { placeWords } from "./unitText.js";

const OPEN = ["new", "move", "here"];
const saveable = row => row.status === "new" || row.status === "move" || (row.status === "here" && row.fills.length > 0);
const where = place => placeWords(place.rack, place.u, place.position);
const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const join = names => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export function scanErrorText(error) {
  if (error?.status === 401) return "Your session ended. Sign in again, then scan the unit again.";
  if (error?.status === 403) return "Your account cannot add units. An Operator or Admin can.";
  if (error?.status === 413) return "This barcode is too long. Scan the serial number on the unit instead.";
  if (error instanceof TypeError || !error?.message) return "The server did not answer. Check the connection, then try again.";
  return error.message;
}
// "serial number, model and MAC address"
export const detailNames = fields => join(UNIT_DETAILS.filter(([field]) => fields.includes(field)).map(([field, label]) => (field === "mac" ? label : label.toLowerCase())));

// What saving this code would do now: { status, item, from, fills, matches, why }.
export function judge(parsed, matches, place, racks) {
  const none = { item: null, from: null, fills: [], matches: null, why: "" };
  if (racks && !racks.includes(place.rack)) return { ...none, status: "bad", why: `${rackLabel(place.rack)} is not in the equipment list. Add the rack first.` };
  if (matches.length > 1) return { ...none, status: "several", matches: matches.map(m => ({ id: m.id, name: m.name || m.id, serial: detailText(m, "serial_number"), place: where(placeOf(m)) })), why: `This code fits ${matches.length} units. Correct the barcode or the serial number of one of them first.` };
  if (!matches.length) return { ...none, status: "new" };
  const item = matches[0], conflict = identityConflict(item, parsed);
  if (conflict) return { ...none, item, status: "conflict", why: conflict.message.replace(" Nothing was changed.", "") };
  const fills = Object.keys(scanDetails(claimsFor(item, parsed))).filter(field => !detailText(item, field).trim()), from = placeOf(item);
  return { ...none, item, fills, from, status: samePlace(from, place) ? "here" : "move" };
}

// The words of a row: { name, serial, text, tone }. tone: "" | "ok" | "bad"
export function rowWords(row) {
  const item = row.result?.item || row.item, name = item?.name || item?.id || row.parsed?.name || row.code;
  const serial = item ? detailText(item, "serial_number") || detailText(item, "barcode") : row.parsed ? row.parsed.serial || row.parsed.code : "";
  const words = (text, tone = "") => ({ name, serial: name.toLowerCase().includes(serial.toLowerCase()) ? "" : serial, text, tone });
  const place = where(row.place), gets = row.fills?.length ? `gets its ${detailNames(row.fills)}` : "";
  if (row.error) return words(row.error, "bad");
  if (row.status === "reading") return words("Looking it up");
  if (row.status === "saving") return words("Saving");
  if (row.status === "new") return words(`New, goes to ${place}`);
  if (row.status === "move") return words(`Moves to ${place} from ${where(row.from)}${gets && ` and ${gets}`}`);
  if (row.status === "here") return words(gets ? `Is in ${place} already and ${gets}` : `Is in ${place} already`);
  if (!row.result) return words(row.why, "bad");
  const { action, before, after, fillError } = row.result, filled = filledFields(row.result);
  if (row.status === "undone") return words(action === "created" ? "Taken out again" : action === "moved" ? `Is in ${where(before)} again` : `Has no ${detailNames(filled)} again`);
  const added = filled.length ? `, its ${detailNames(filled)} ${filled.length > 1 ? "were" : "was"} added` : "", failed = fillError ? `. What its label says was not saved: ${fillError}` : "";
  return words((action === "created" ? `Added to ${where(after)}` : action === "moved" ? `Moved to ${where(after)} from ${where(before)}` : `Is in ${where(after)}`) + added + failed, fillError ? "bad" : "ok");
}

// "Added 3 units and moved 1 to Rack-04, floor 3."
export function savedWords(results) {
  const added = results.filter(r => r.action === "created"), moved = results.filter(r => r.action === "moved"), one = results.length === 1 ? results[0].item?.name || results[0].item?.id : "";
  const to = results.every(r => samePlace(r.after, results[0].after)) ? ` to ${where(results[0].after)}` : "";
  if (!added.length && !moved.length) return one ? `Saved what the label of ${one} says.` : `Saved what the labels of ${results.length} units say.`;
  const parts = [added.length && `added ${one || many(added.length, "unit")}`, moved.length && `moved ${one || (added.length ? moved.length : many(moved.length, "unit"))}`].filter(Boolean).join(" and ") + to;
  return `${parts[0].toUpperCase()}${parts.slice(1)}.`;
}

// place: { rack, u, position }; floors: the floors that may be chosen (a scanned floor label then chooses one), or null.
export function createScanList({ place, floors = null, api = {}, during = work => work() }) {
  const calls = { loadInventory, placeScannedUnit, undoScannedUnit, ...api };
  const listeners = new Set();
  let state = { place, rows: [], waiting: 0, busy: "", note: null }, queue = [], number = 0, running = false;
  const set = patch => { state = { ...state, ...patch }; for (const tell of listeners) tell(); };
  const change = (n, patch) => set({ rows: state.rows.map(r => (r.n === n ? { ...r, ...patch } : r)) });
  const say = (text, tone = "") => set({ note: text ? { text, tone, n: ++number } : null });

  async function look(code) {
    let at = null;
    try { at = parseLocationCode(code.trim()); } catch { /* the unit's parser says what it is */ }
    if (at) {
      if (at.rack === state.place.rack && floors?.includes(at.u)) { set({ place: { ...at, position: at.position || "" } }); say(`Now scanning into ${where(state.place)}.`); }
      else say(`This is the label of ${where(at)}. Scan the units themselves; they go to ${where(state.place)}.`, "bad");
      return;
    }
    // A code that cannot be read gets a row as well, so nobody scans on without seeing it; scanned again, it is one row.
    let parsed;
    const again = r => r.status === "bad" && r.code.toLowerCase() === (parsed?.code || code.trim().slice(0, 60)).toLowerCase();
    try { parsed = parseUnitBarcode(code); }
    catch (e) { set({ rows: [{ n: ++number, code: code.trim().slice(0, 60), parsed: null, place: state.place, status: "bad", why: e.message, item: null, from: null, fills: [] }, ...state.rows.filter(r => !again(r))] }); return; }
    const to = state.place, same = state.rows.find(r => OPEN.includes(r.status) && r.parsed.code.toLowerCase() === parsed.code.toLowerCase());
    if (same && samePlace(same.place, to)) {
      const { name } = rowWords(same);      // the units of a pile are all "Switch": the code says which one it is
      set({ rows: [same, ...state.rows.filter(r => r !== same)] });
      say(`${name.toLowerCase().includes(same.code.toLowerCase()) ? name : `${name}, ${same.code},`} is in the list already.`);
      return;
    }
    const n = ++number;
    set({ rows: [{ n, code: parsed.code, parsed, place: to, status: "reading", item: null, from: null, fills: [] }, ...state.rows.filter(r => r !== same && !again(r))] });
    try {
      const keys = [...new Map([parsed.code, parsed.raw, parsed.serial, parsed.mac].filter(Boolean).map(k => [k.toLowerCase(), k])).values()], found = new Map();
      let racks = null;
      for (const key of keys) {
        const { data } = await calls.loadInventory(key);
        racks = data.racks || racks;
        for (const match of data.matches || []) found.set(match.id, match);
      }
      const seen = judge(parsed, [...found.values()], to, racks);
      change(n, seen);
      if (seen.item) set({ rows: state.rows.filter(r => r.n === n || !(OPEN.includes(r.status) && r.item?.id === seen.item.id)) });   // the same unit by another code
    } catch (e) { change(n, { status: "bad", why: scanErrorText(e) }); }
  }
  async function drain() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const [next, ...rest] = queue;
        queue = rest;
        set({ busy: "reading", waiting: queue.length, note: null });
        await look(next);
      }
    } finally { running = false; set({ busy: "", waiting: 0 }); }
  }
  // Saving and undoing wait for a scan that is being read; scans that come meanwhile wait for them.
  async function alone(busy, work) {
    if (running) return null;
    running = true;
    set({ busy, note: null });
    try { return await during(work); }
    finally { running = false; set({ busy: "" }); drain(); }
  }

  return {
    get: () => state,
    subscribe: tell => { listeners.add(tell); return () => listeners.delete(tell); },
    scan(code) { if (!String(code || "").trim()) return false; queue = [...queue, String(code)]; set({ waiting: queue.length }); drain(); return true; },
    setPlace: next => set({ place: next, note: null }),
    drop: n => set({ rows: state.rows.filter(r => r.n !== n), note: null }),
    // The type of a new unit; a name that is only the word for the type follows it.
    setType(n, type) {
      const row = state.rows.find(r => r.n === n);
      if (row?.status === "new") change(n, { parsed: { ...row.parsed, type, name: row.parsed.name === unitTypeLabel(row.parsed.type) ? unitTypeLabel(type) : row.parsed.name } });
    },
    open: () => state.rows.filter(saveable),
    // Saves the open rows in the order they were scanned. Resolves to { done: [{ n, result }], failed }.
    save: () => alone("saving", async () => {
      const done = [];
      let failed = 0;
      for (const { n, status, parsed, place: to } of state.rows.filter(saveable).reverse()) {
        change(n, { status: "saving", error: "" });
        try { const result = await calls.placeScannedUnit(parsed, to); change(n, { status: "saved", result }); done.push({ n, result }); }
        catch (e) {
          failed++;
          change(n, { status, error: scanErrorText(e) });
          if (!e?.status || e.status === 401 || e.status === 403) break;        // the next one would fail as well
        }
      }
      return { done, failed };
    }),
    canUndo: row => row.status === "saved" && canUndo(row.result),
    // Takes back what a save did, the last one first. Resolves to { undone, error, saved: the list the server answered }.
    undo: numbers => alone("undoing", async () => {
      let undone = 0, saved = null;
      for (const n of [...numbers].sort((a, b) => b - a)) {
        const row = state.rows.find(r => r.n === n);
        if (!row || row.status !== "saved" || !canUndo(row.result)) continue;
        try { saved = await calls.undoScannedUnit(row.result); change(n, { status: "undone", error: "" }); undone++; }
        catch (e) { change(n, { error: scanErrorText(e) }); return { undone, saved, error: `Not undone: ${scanErrorText(e)}` }; }
      }
      return { undone, saved, error: "" };
    }),
  };
}
