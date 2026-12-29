// Scan & Track's rules, without React and without a page, so node --test runs whole scanning sessions against them.
//
// A person stands at a rack: a scanned (or tapped) place stays chosen, and every unit scanned after it belongs there.
//   a new barcode     is registered there at once ("Register new barcodes automatically"), with Undo
//   a known unit      waits in a list until Save; nothing moves before that, and a second place starts the next group
//   a unit first      (no place yet) is shown; the next place it gets is where it will wait
//   several units     with one code: nothing changes, the person picks one
// Scans that come while a request runs wait in order. When one fails, the ones behind it are not guessed at: they are
// dropped and named, because they may have depended on it.
import { loadInventory, updateInventory, parseLocationCode } from "../api/inventory.js";
import { canUndo, placeOf as storedPlace, undoScannedUnit } from "../api/unitScan.js";
import { parseUnitBarcode, serialUnitType, typeForPart, unitTypeLabel } from "../api/scanParse.js";
import { placeName, placeOf, samePlace, unitNames, validPlace } from "./places.js";

export const BARCODE_MAX = 200;               // the server's limit for a unit's barcode; a place label may be longer
export const NAME_MAX = 160;
const LOG_MAX = 200, KEPT_UNDO = 30;
export const READ_ONLY = "Your role can look up equipment and choose places. Saving a place, linking a barcode and registering a unit need the Operator or Admin role.";

const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const firstChars = (value, n) => Array.from(String(value)).slice(0, n).join("");
const short = code => (Array.from(String(code)).length > 60 ? `${firstChars(code, 57)}...` : String(code));

// fetch() rejects with a TypeError when the request never reaches the server (Chromium "Failed to fetch", Firefox
// "NetworkError...", Safari "Load failed"). Any other error keeps its own text, so a fault of the code stays visible.
const networkFailure = e => e instanceof TypeError && /fetch|network|load failed/i.test(e.message || "");
const LABEL_WORDS = [
  [/^Invalid (rack|shelf) label/, "This label cannot be read. Choose the place on the map."],
  [/^Unknown storage label/, "This is not the Main storage label. Scan that one, or choose the place on the map."],
];
export function errorText(e) {
  if (networkFailure(e)) return "Could not reach the server. Check the connection, then scan again.";
  const message = e?.message || "Something went wrong. Scan again.";
  return LABEL_WORDS.find(([test]) => test.test(message))?.[1] || message;
}

// The type of an automatically registered unit: a scanned serial number is most likely a switch (the lab owner's rule),
// unless the code names another product (a NIC, DPU or cable part number, a board OPN, a server, a MAC address).
export function autoType(code) {
  try { return parseUnitBarcode(code).type; } catch { return typeForPart(code) || serialUnitType({ description: code, code }); }
}

// "switch", "patch panel", "PDU": a type inside a sentence.
export const typeWord = type => { const label = unitTypeLabel(type); return /^[A-Z]+$/.test(label) ? label : label.toLowerCase(); };

// A scan by its name: a place label as its place, anything else as it is.
export function scanName(scan) {
  if (scan.place) return placeName(scan.place);
  let place = null;
  try { place = parseLocationCode(scan.code); } catch { /* a label that cannot be read is named by its text */ }
  return place ? placeName(place) : short(scan.code);
}

// ── what the page says ── { tone, title, place, text }: ok saved | wait not saved yet | info | ask | bad
const notProcessed = dropped => (dropped.length ? ` Not processed, scan again: ${dropped.join(", ")}.` : "");
export const say = {
  place: (place, operate) => ({ tone: "info", title: placeName(place, { whole: true }), text: operate ? "Place chosen. Now scan the equipment that lies here." : "Place chosen. Scan equipment to look it up." }),
  placeForNew: (place, code) => ({ tone: "ask", title: code, code: true, place, text: "Place chosen. Now link the new barcode to a unit, or register it here." }),
  found: (item, operate) => ({ tone: "info", title: item.name, place: placeOf(item), text: operate ? "Found. Now scan the place where it lies, or confirm that it is still here." : "Found. This is its saved place." }),
  looked: item => ({ tone: "info", title: item.name, place: placeOf(item), text: "This is its saved place." }),
  // near: the other units recorded on that floor or shelf
  waits: (item, to, { twice, near = [] } = {}) => ({ tone: "wait", title: item.name, place: to, text: `${twice ? "Already in the list. " : ""}${samePlace(placeOf(item), to) ? "It is recorded here. Save to confirm it."
    : `Save to move it here from ${placeName(placeOf(item))}.${near.length ? ` Also here: ${unitNames(near)}. Check that there is room.` : ""}`}` }),
  several: (code, n, dropped) => ({ tone: "ask", title: short(code), code: true, text: `This code fits ${n} units. Choose the right one by its place; nothing has been changed.${notProcessed(dropped)}` }),
  registered: (item, auto) => ({ tone: "ok", title: item.name, place: placeOf(item), text: auto ? `New ${typeWord(item.type)}. Registered and saved here.` : "Registered and saved here." }),
  fresh: (code, { operate, auto }) => ({ tone: "ask", title: short(code), code: true, text: !operate ? "New barcode. No unit has it."
    : auto ? "New barcode. Scan the place where it lies to register it there, or link it to a unit below." : "New barcode. Link it to a unit, or register it below." }),
  linked: (item, to) => ({ tone: to ? "wait" : "ok", title: item.name, place: to || placeOf(item), text: to ? "Barcode linked. Save to record it here; its saved place has not changed yet." : "Barcode linked. Its serial number and place were kept." }),
  confirmed: item => ({ tone: "ok", title: item.name, place: placeOf(item), text: "Confirmed and saved." }),
  moved: (item, from) => ({ tone: "ok", title: item.name, place: placeOf(item), text: `Saved. It was in ${placeName(from)}.` }),
  savedMany: (done, place) => { const moved = done.filter(d => d.moved).length, stay = done.length - moved;
    return { tone: "ok", title: `${done.length} units saved`, place, text: [moved && `${moved} moved`, stay && `${stay} confirmed`].filter(Boolean).join(", ") + "." }; },
  undone: (name, before) => ({ tone: "ok", title: name, place: before, text: before ? "Undone. It is back here." : "Undone. The new unit was removed again." }),
  refreshed: notes => ({ tone: notes.length ? "ask" : "info", title: "List refreshed", text: notes.join(" ") || "This is the equipment as it is saved now." }),
  // By whom is not known here: it may have been this person, in the unit's window or with an import.
  gone: name => ({ tone: "bad", title: name, text: "This unit was removed." }),
  changed: item => ({ tone: "ask", title: item.name, place: placeOf(item), text: "This unit has changed. Check its saved place before you save." }),
  failed: (title, e, dropped, code) => ({ tone: "bad", title, code, text: errorText(e) + notProcessed(dropped) }),
};

// The next thing to do, in one short sentence: { text, place }. place is printed after the text, in the accent.
export function nextStep(state, operate) {
  if (!state.ready) return { text: state.busy ? "Reading the equipment list" : "The equipment list could not be read" };
  if (state.choices) return { text: "Choose the right unit below" };
  if (!operate) return { text: "Scan equipment to look it up" };          // a chosen place only shows what lies there
  if (state.unknown) return state.place ? { text: "Link the new barcode or register it in", place: state.place }
    : { text: state.auto ? "Now scan the place where it lies" : "Link the new barcode or register it" };
  if (state.place) return { text: "Scan what lies in", place: state.place };
  return { text: state.takes ? "Now scan the place where it lies" : "Scan a place, then the equipment in it" };
}

// ── the session ──
const START = { ready: false, busy: false, items: [], racks: [], historyLimit: 100, revision: null, auto: true,
  place: null,        // the chosen place; it stays until another one is chosen
  shown: null,        // the id of the unit the page shows
  takes: "",          // the shown unit waits for a place: "next" takes the next one, "tap" only one tapped on the map
  unknown: "",        // a new barcode that is not registered
  choices: null,      // { code, ids }: several units have this code
  result: null,       // the last answer (say.*), with undo: [log numbers] and n: a number that changes with every answer
  waiting: [],        // [{ id, name, was, to }]: known units until Save; was: the place the person saw
  notes: [],          // what changed elsewhere about them
  log: [],            // [{ n, at, kind, id, name, code, place, from, undo, undone }], newest first
  queue: [] };        // [{ code } | { place }]: scans that wait for the running request

const OPEN_KINDS = ["found", "fresh", "several", "missed"];       // nothing was saved for these; a later scan replaces them

// What a reload of the page keeps (sessionStorage: this tab only): the place, whether new barcodes are registered by
// themselves there, the waiting list and the session's list.
export const keptOf = state => ({ place: state.place, auto: state.auto, waiting: state.waiting, log: state.log.map((e, i) => (i < KEPT_UNDO ? e : { ...e, undo: null })) });
function restore(kept) {
  if (!kept || typeof kept !== "object") return {};
  const place = kept.place?.rack && Number.isInteger(kept.place.u) ? kept.place : null;
  return { place, auto: kept.auto !== false, waiting: Array.isArray(kept.waiting) ? kept.waiting.filter(w => w?.id && w.to?.rack && w.was) : [], log: Array.isArray(kept.log) ? kept.log.filter(e => e?.kind).slice(0, LOG_MAX) : [] };
}

export function createScanSession({ api = {}, operate = false, during = fn => fn(), onIdle = null, now = Date.now, kept = null } = {}) {
  const calls = { loadInventory, updateInventory, undoScannedUnit, ...api };
  const listeners = new Set();
  let role = operate, alive = true, answer = 0, hooks = { during, onIdle };
  let state = { ...START, ...restore(kept) };
  let number = state.log.reduce((max, e) => Math.max(max, e.n || 0), 0);

  const set = patch => { state = { ...state, ...patch }; if (alive) for (const tell of listeners) tell(); };
  const result = (words, extra = {}) => set({ result: { ...words, ...extra, n: ++answer } });
  const itemOf = id => state.items.find(i => i.id === id) || null;
  function log(kind, entry) {
    const n = ++number;
    const same = e => OPEN_KINDS.includes(e.kind) && ((entry.id && e.id === entry.id) || (entry.code && e.code === entry.code));
    set({ log: [{ n, at: now(), kind, id: null, name: "", code: "", place: null, from: null, undo: null, undone: false, ...entry }, ...state.log.filter(e => !same(e))].slice(0, LOG_MAX) });
    return n;
  }

  // ── the inventory ──
  // Takes a fresh list in. A waiting unit that was moved or removed elsewhere is said so, and its row is corrected.
  function take(answerOf, { quiet = false } = {}) {
    const { data, revision } = answerOf, items = data.items || [], byId = new Map(items.map(i => [i.id, i])), notes = [], waiting = [];
    for (const w of state.waiting) {
      const item = byId.get(w.id);
      if (!item) { notes.push(`${w.name} was removed meanwhile.`); continue; }
      const at = placeOf(item);
      if (!samePlace(at, w.was)) notes.push(`${item.name} was moved to ${placeName(at)} meanwhile.`);
      waiting.push({ ...w, name: item.name, was: at });
    }
    set({ ready: true, items, racks: data.racks || [], historyLimit: data.history_limit || state.historyLimit, revision, waiting: role ? waiting : [], ...(notes.length && !quiet ? { notes: [...state.notes, ...notes].slice(-4) } : {}) });
    return notes;
  }
  // One saved record into the list, with the revision of the next save.
  function put({ data, revision }) {
    set({ revision, items: state.items.some(i => i.id === data.id) ? state.items.map(i => (i.id === data.id ? data : i)) : [...state.items, data] });
  }
  const load = async code => take(await calls.loadInventory(code));

  // ── one thing at a time ──
  function dropQueue() {
    const dropped = state.queue;
    if (dropped.length) set({ queue: [] });
    for (const q of dropped) if (q.code) log("missed", { code: q.code, name: scanName(q) });
    return dropped.map(scanName);
  }
  // title: what the action was about, for the words of a failure.
  async function run(action, title = "Not done") {
    if (state.busy) return false;
    set({ busy: true });
    let ok = false;
    try { await action(); ok = true; }
    catch (e) { if (alive) result(say.failed(e.about || title, e, dropQueue(), !!e.code)); }
    finally { set({ busy: false }); if (alive) drain(); hooks.onIdle?.(); }
    return ok;
  }
  function drain() {
    if (state.busy || !state.queue.length) return;
    const [next, ...rest] = state.queue;
    set({ queue: rest });
    process(next);
  }
  // The number of a scan's characters is not limited here: a place label may be longer than a barcode.
  function submit(next) {
    if (state.busy || state.queue.length) { set({ queue: [...state.queue, next] }); drain(); return; }
    process(next);
  }
  function process(next) {
    const title = scanName(next);
    return run(async () => {
      if (!state.ready) await load();
      if (next.place) return choosePlace(next.place, true);
      let place;
      try { place = parseLocationCode(next.code); } catch (e) { throw Object.assign(e, { about: "Place label not read" }); }
      if (place) return choosePlace(place);
      if (Array.from(next.code).length > BARCODE_MAX) throw Object.assign(new Error(`This barcode is too long. A unit's barcode has at most ${BARCODE_MAX} characters.`), { code: true });
      return find(next.code);
    }, title);
  }

  // ── a place ──
  // tapped: chosen by hand on the map. A unit picked from a list goes to a tapped place, but never to one that is
  // scanned later for something else.
  async function choosePlace(place, tapped = false) {
    if (!state.racks.includes(place.rack)) throw Object.assign(new Error("This rack is not in the inventory. Add it on the Equipment page first."), { about: placeName(place) });
    const clean = { rack: place.rack, u: Number(place.u) || 0, position: String(place.position || "").trim() };
    const { unknown, shown, takes } = state;
    set({ place: clean });
    if (unknown && role && state.auto) return find(unknown);          // it was waiting for its place
    if (unknown) { result(role ? say.placeForNew(clean, short(unknown)) : say.place(clean, false)); return undefined; }
    const item = role && (takes === "next" || (takes === "tap" && tapped)) ? itemOf(shown) : null;
    if (item) { wait(item, clean); return undefined; }
    set({ shown: null, takes: "", choices: null });
    result(say.place(clean, role));
    return undefined;
  }

  // ── a unit ──
  function wait(item, to, words = null) {
    const twice = state.waiting.some(w => w.id === item.id && samePlace(w.to, to));
    set({ shown: item.id, takes: "", unknown: "", choices: null, waiting: [{ id: item.id, name: item.name, was: placeOf(item), to }, ...state.waiting.filter(w => w.id !== item.id)],
      log: state.log.filter(e => !(OPEN_KINDS.includes(e.kind) && e.id === item.id)) });
    const near = state.items.filter(i => i.id !== item.id && i.rack === to.rack && (Number(i.u) || 0) === to.u);
    result(words || say.waits(item, to, { twice, near }), { id: item.id });
  }
  function found(item, code = "") {
    if (role && state.place) { wait(item, state.place); return; }
    set({ shown: item.id, takes: role && !state.place ? "next" : "", unknown: "", choices: null });
    log("found", { id: item.id, name: item.name, code, place: placeOf(item) });
    result(say.found(item, role), { id: item.id });
  }
  async function register(body, revision, auto) {
    const target = state.place;
    const saved = await hooks.during(() => calls.updateInventory("", { ...body, ...target }, revision));
    put(saved);
    const item = saved.data, n = log("new", { id: item.id, name: item.name, code: body.code, place: placeOf(item), undo: { action: "created", item, before: null, after: storedPlace(item), filled: {} } });
    set({ shown: item.id, takes: "", unknown: "", choices: null });
    result(say.registered(item, auto), { id: item.id, undo: [n] });
  }
  async function find(code) {
    const answerOf = await calls.loadInventory(code), matches = answerOf.data.matches || [];
    take(answerOf);
    set({ shown: null, takes: "", unknown: "", choices: null });
    if (matches.length === 1) { found(matches[0], code); return; }
    if (matches.length > 1) {
      log("several", { code, name: short(code) });
      set({ choices: { code, ids: matches.map(m => m.id) } });
      result(say.several(code, matches.length, dropQueue()));
      return;
    }
    if (role && state.auto && validPlace(state.place, state.racks)) {
      try { await register({ code, name: firstChars(code, NAME_MAX), type: autoType(code) }, answerOf.revision, true); }
      catch (e) { set({ unknown: code }); log("fresh", { code, name: short(code) }); throw Object.assign(e, { code: true }); }
      return;
    }
    set({ unknown: code });
    log("fresh", { code, name: short(code) });
    result(say.fresh(code, { operate: role, auto: state.auto }));
  }

  // ── saving ──
  // One unit's place. A list that somebody changed meanwhile is read again once; the unit must still be where it was.
  async function savePlace(entry) {
    let saved, seen;          // seen: when it was confirmed before this ("" = never); Undo gives that back
    const post = () => { seen = itemOf(entry.id)?.last_seen_at || ""; return calls.updateInventory(`/${encodeURIComponent(entry.id)}/location`, entry.to, state.revision); };
    try { saved = await post(); }
    catch (e) {
      if (e.status !== 409) throw e;
      const notes = take(await calls.loadInventory(), { quiet: true }), item = itemOf(entry.id);
      if (!item || !samePlace(placeOf(item), entry.was)) throw Object.assign(new Error(notes.join(" ") || `${entry.name} has changed meanwhile. Check it, then save again.`), { about: entry.name });
      saved = await post();
    }
    put(saved);
    const item = saved.data, moved = !samePlace(entry.was, placeOf(item));
    const undo = { action: "moved", item, before: entry.before, seen, after: storedPlace(item), filled: {} };
    const n = log(moved ? "moved" : "confirmed", { id: item.id, name: item.name, code: item.barcode || "", place: placeOf(item), from: moved ? entry.was : null, undo: moved && canUndo(undo) ? undo : null });
    set({ waiting: state.waiting.filter(w => w.id !== entry.id) });
    return { item, moved, from: entry.was, n, undoable: moved && canUndo(undo) };
  }
  // Every row is checked against a fresh list first: when one of them was moved or removed elsewhere, nothing is saved
  // and the list says which. A failure half way keeps the rest waiting and says what was saved.
  function saveAll(entries) {
    return run(() => hooks.during(async () => {
      take(await calls.loadInventory(), { quiet: true });
      const notes = entries.map(w => { const item = itemOf(w.id); return !item ? `${w.name} was removed meanwhile.` : samePlace(placeOf(item), w.was) ? "" : `${item.name} was moved to ${placeName(placeOf(item))} meanwhile.`; }).filter(Boolean);
      if (notes.length) throw Object.assign(new Error(`${notes.join(" ")} Nothing was saved. Check the list, then save again.`), { about: "Not saved" });
      set({ notes: [] });
      const done = [];
      for (const w of entries) {
        try { done.push(await savePlace({ ...w, before: storedPlace(itemOf(w.id)) })); }
        catch (e) {
          if (!done.length) throw e;
          const rest = entries.length - done.length;
          throw Object.assign(new Error(`${errorText(e)} ${many(done.length, "unit is", "units are")} saved, ${many(rest, "still waits", "still wait")}.`), { about: e.about || w.name });
        }
      }
      const undo = done.filter(d => d.undoable).map(d => d.n), one = done.length === 1 ? done[0] : null;
      if (one) { set({ shown: one.item.id, takes: "" }); result(one.moved ? say.moved(one.item, one.from) : say.confirmed(one.item), { id: one.item.id, undo }); }
      else { const at = placeOf(done[0].item); set({ shown: null, takes: "" }); result(say.savedMany(done, done.every(d => samePlace(placeOf(d.item), at)) ? at : null), { undo }); }
    }), "Not saved");
  }

  const session = {
    get: () => state,
    subscribe: tell => { listeners.add(tell); return () => listeners.delete(tell); },
    connect: next => { hooks = { ...hooks, ...next }; },
    setRole: next => { if (next === role) return; role = next; if (!role && state.waiting.length) set({ waiting: [] }); else set({}); },
    start() { alive = true; if (!state.ready && !state.busy) run(() => load(), "The equipment list could not be read"); },
    stop() { alive = false; },

    // A finished code from the scanner or the keyboard; a place tapped on the map.
    scan(value) { const code = String(value ?? "").trim(); if (code) submit({ code }); return !!code; },
    choose: place => submit({ place }),
    // Clearing the place also ends what was started with it: the shown unit and the open barcode.
    clearPlace: () => set({ place: null, shown: null, takes: "", unknown: "", choices: null, result: null }),
    setAuto: auto => set({ auto }),

    // A unit picked by hand: from the several a code fits (that is the scan's answer), or from a list, to look at it.
    pick(id) {
      const item = itemOf(id), several = state.choices;
      if (!item || state.busy) return;
      if (several?.ids.includes(id)) { set({ log: state.log.filter(e => !(e.kind === "several" && e.code === several.code)) }); found(item, several.code); return; }
      set({ shown: id, takes: !role ? "" : state.place ? "tap" : "next", unknown: "", choices: null });
      result(say.looked(item), { id });
    },
    // The open barcode of an earlier scan, from the session's list.
    reopen(code) { if (!state.busy) { set({ unknown: code, shown: null, takes: "", choices: null }); result(say.fresh(code, { operate: role, auto: state.auto })); } },
    putHere(id) { const item = itemOf(id); if (role && item && state.place && !state.busy) wait(item, state.place); },
    confirm(id) { const item = itemOf(id); return role && item ? saveAll([{ id, name: item.name, was: placeOf(item), to: placeOf(item) }]) : false; },
    drop(id) {
      const row = state.waiting.find(w => w.id === id);
      if (!row || state.busy) return;
      set({ waiting: state.waiting.filter(w => w.id !== id) });
      log("found", { id, name: row.name, place: row.was });
      if (state.shown === id) { const item = itemOf(id); if (item) result(say.looked(item), { id }); }
    },
    save: () => (role && state.waiting.length ? saveAll([...state.waiting].reverse()) : false),

    link: id => run(async () => {
      const code = state.unknown, saved = await hooks.during(() => calls.updateInventory(`/${encodeURIComponent(id)}/barcode`, { code }, state.revision));
      put(saved);
      log("linked", { id: saved.data.id, name: saved.data.name, code, place: placeOf(saved.data) });
      if (state.place) wait(saved.data, state.place, say.linked(saved.data, state.place));
      else { set({ shown: saved.data.id, takes: "next", unknown: "" }); result(say.linked(saved.data, null), { id: saved.data.id }); }
    }, short(state.unknown)),
    registerHere: () => run(() => find(state.unknown), short(state.unknown)),
    register: ({ name, type }) => run(() => register({ code: state.unknown, name: name.trim(), type }, state.revision, false), name.trim()),

    // Takes back what a scan or a Save of this session did, the last one first; anything changed since is left alone.
    undo: numbers => run(() => hooks.during(async () => {
      let last = null;
      try {
        for (const n of [...numbers].sort((a, b) => b - a)) {
          const entry = state.log.find(e => e.n === n);
          if (!entry?.undo || entry.undone) continue;
          try { await calls.undoScannedUnit(entry.undo); } catch (e) { throw Object.assign(e, { about: entry.name }); }
          last = entry;
          set({ log: state.log.map(e => (e.n === n ? { ...e, undone: true, undo: null } : e)) });
        }
      } finally {
        if (last) try { take(await calls.loadInventory(), { quiet: true }); } catch { /* undone; the next scan reads the list again */ }
      }
      if (!last) return;
      const made = last.kind === "new";
      set({ shown: made ? null : last.id, takes: "" });
      result(say.undone(last.name, made ? null : last.from), { id: made ? null : last.id });
    }), "Not undone"),
    clearLog: () => set({ log: [] }),
    clearNotes: () => set({ notes: [] }),

    refresh: () => run(async () => { const notes = take(await calls.loadInventory(), { quiet: true }); set({ notes: [] }); if (state.shown && !itemOf(state.shown)) set({ shown: null, takes: "" }); result(say.refreshed(notes), { id: state.shown }); }, "The equipment list could not be read"),
    // Equipment saved elsewhere (another browser, the Lab page, an import, the webpe tool) shows here at once. The chosen
    // place and the waiting list stay; what changed about the shown or a waiting unit is said before anything is saved.
    // Never while a scan or a save runs: it reads the list itself, and the change is read right after it.
    async elsewhere() {
      if (state.busy || !alive) return;
      try {
        const answerOf = await calls.loadInventory();
        if (state.busy || !alive || (answerOf.revision && answerOf.revision === state.revision)) return;
        const before = state.shown ? itemOf(state.shown) : null;
        take(answerOf);
        if (!before) return;
        const after = itemOf(before.id);
        if (!after) { set({ shown: null, takes: "" }); result(say.gone(before.name)); }
        else if (JSON.stringify(after) !== JSON.stringify(before)) result(say.changed(after), { id: after.id });
      } catch { /* the next change, scan or Refresh reads it again */ }
    },
  };
  return session;
}
