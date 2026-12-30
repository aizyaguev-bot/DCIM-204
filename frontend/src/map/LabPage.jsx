// The Lab page: the whole lab on one screen. A line of filters, the map of the racks with their power and consoles (or
// the same servers as a table), and at the bottom the details band of what is selected. What is selected is the open
// window of the address (srv=, open=: window/windowUrl.js), so a link opens it and Back clears it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLabData } from "../window/labWindowContext.js";
import { otherModalOpen } from "../window/useWindowFocus.js";
import { useMediaQuery, useStoredState } from "../components/racks/hooks.js";
import { isStorageRack } from "../components/racks/floors.js";
import { leavesFor } from "../shell/nav.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn } from "../ui/kit.jsx";
import { buildMap, findInMap, foundRows, leftBy } from "./mapModel.js";
import { labSearch, parseLabState } from "./mapState.js";
import { csvTable, sortRows } from "./tableModel.js";
import { saveText } from "../ui/saveText.js";
import { LISTS, unreadText } from "../window/unreadText.js";
import { floorAt, floorOf, floorTarget, freeFloors, selectedThing, stepFloor, targetOf } from "./selection.js";
import StatusLine from "./StatusLine.jsx";
import RackMap from "./RackMap.jsx";
import TableView from "./TableView.jsx";
import Dock from "./Dock.jsx";
import "./map.css";

const typing = el => !!el?.closest?.("input, textarea, select, [contenteditable=true]");
// A floor's own button. A storage shelf is that button itself.
const floorButton = key => { const at = `[data-floor="${CSS.escape(key)}"]`; return document.querySelector(`${at}[data-focus], ${at} [data-focus]`); };
function focusFloor(key) {
  const el = floorButton(key);
  if (!el) return false;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  return true;
}
// Where a selection stands on the page: its floor, its line in the table, its device or its rack.
function buttonOf(map, { floor, server, device, rack }) {
  const at = floor || floorOf(map, server), one = selector => document.querySelector(selector);
  if (device) return one(`[data-device="${CSS.escape(device.id)}"]`);
  if (rack) return one(`.map-rack[data-rack="${CSS.escape(rack.name)}"] h2 button`);
  return (at && floorButton(at.key)) || (server && one(`.lab-table [data-row="${CSS.escape(server.key)}"] [data-focus]`)) || null;
}

// visit: App counts every way to this page (the bar's Lab, Show on the map), also while it is open already.
export default function LabPage({ lastUpdated = null, onRefresh = null, remoteInstall = false, visit = 0 }) {
  const lab = useLabData("all");
  const { data, can, act, current, docked, errors, open, close } = lab;
  const phone = useMediaQuery("(max-width: 1180px)");       // tiles and a sheet: phones and tablets (map.css)
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);

  // ── how the page is looked at: kept in the address ──
  const [state, setState] = useState(() => parseLabState(window.location.search));
  const [folded, setFolded] = useStoredState("lab.dock.folded", false);
  const [listed, setListed] = useState(false);      // the table's own band (what needs a look) was opened
  const [at, setAt] = useState(0);                  // the result the keyboard is on
  const { q: text, setQ } = useSearch();
  const found = useMemo(() => (map.ready ? findInMap(map, { q: text, show: state.show }) : null), [map, text, state.show]);
  const results = useMemo(() => foundRows(found), [found]);        // in the order the band lists them

  // ── the selection ──
  const [moving, setMoving] = useState(null);       // the key of the server that is being moved
  const [filling, setFilling] = useState(null);     // the free floor a server is being chosen for
  const [held, setHeld] = useState("");             // the free floor whose form holds typed text: it stays what it is
  const last = useRef(null);
  if (docked) last.current = current; else if (!current) last.current = null;
  const target = last.current;                      // a window over the page (a unit's) keeps the selection under it
  const thing = useMemo(() => selectedThing(map, target, held), [map, target, held]);
  const [addAt, setAddAt] = useState({ key: "", n: 0 });     // the free floor whose form takes the focus (Add server)
  const [seat, setSeat] = useState({});             // a free floor's chosen outlet and port, lit on the map: { outlet, port }
  const [peek, setPeek] = useState(null);           // the server the pointer is on
  const draft = useRef(null);                       // what is typed for a new server: it goes along to another free floor
  useEffect(() => { setPeek(null); if (thing.kind !== "free") draft.current = null; }, [thing.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (moving && !map.byKey.has(moving)) setMoving(null); }, [map, moving]);
  // The page was asked for again (Lab in the bar, Show on the map): it is what the address says now.
  const [seen, setSeen] = useState(visit);
  if (seen !== visit) { setSeen(visit); setState(parseLabState(window.location.search)); setMoving(null); setFilling(null); }

  // ── a Back of the page itself ──
  // Closing the selection goes back to the address before it, which may name another view, another filter or an older
  // text. What is on the screen stays, and is written into that address: the view and the filter always, the text when
  // it was typed (or cleared) while the selection was open.
  const back = useRef(false);                       // such a Back is under way
  const keepText = useRef(false);                   // … and the text on the screen counts (shell/searchContext.js hold)
  const look = useRef(state), words = useRef(text);
  look.current = state; words.current = text;
  const write = useCallback((own, q) => {
    if (leavesFor("lab")) return;
    const next = labSearch(window.location.search, { ...own, q });
    if (next !== window.location.search) window.history.replaceState(window.history.state, "", `${window.location.pathname}${next}${window.location.hash}`);
  }, []);
  const leave = useCallback((withText = false) => {
    if (close() !== "back") return;
    back.current = true;
    if (withText) keepText.current = true;
  }, [close]);
  const patch = useCallback(next => setState(old => ({ ...old, ...next })), []);
  // Each writes its own part of the address: another Back brings the text first (shell/searchContext.js), and the view and
  // the filter of that address must still be in it when this page reads it.
  useEffect(() => { write(state, parseLabState(window.location.search).q); }, [state, write]);
  useEffect(() => { write(parseLabState(window.location.search), text); }, [text, write]);
  useEffect(() => {
    const onPop = () => {
      if (!back.current) { setState(parseLabState(window.location.search)); setMoving(null); setFilling(null); return; }
      write(look.current, keepText.current ? words.current : parseLabState(window.location.search).q);
      setTimeout(() => { back.current = false; keepText.current = false; }, 0);      // after every other listener of this Back
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [write]);

  usePageSearch({ id: "lab", placeholder: "Find server, owner, P/N, S/N", found: text.trim() && found ? results.length : null, onKey: onSearchKey, hold: keepText });
  const typed = useRef(text);
  useEffect(() => {
    if (text === typed.current) return;
    typed.current = text;
    setAt(0);
    if (!text.trim()) return;
    if (state.show) patch({ show: "" });
    if (docked && !moving && !filling) leave(true);
  }, [text]);                                       // eslint-disable-line react-hooks/exhaustive-deps
  // A filter that has nothing left to show ends by itself (not one that was not read yet: null).
  const left = leftBy(map, state.show);
  useEffect(() => { if (left === 0) patch({ show: "" }); }, [left, patch]);

  // Enter in the search selects and goes on in the band: its first button is the console.
  const toBand = useRef(false);
  const select = useCallback((next, { band = false } = {}) => {
    if (!next) return;
    if (["unit", "cooling"].includes(next.kind)) { act.open(next); return; }
    if (back.current) keepText.current = true;      // the address behind it must not bring its text back
    toBand.current = band;
    typed.current = "";
    setQ("");
    open(next);
  }, [act, open, setQ]);
  useEffect(() => {
    if (!toBand.current || !thing.kind) return;
    toBand.current = false;
    if (thing.kind !== "free") document.querySelector(".dock .d-who .d-rail .k-btn, .dock .d-strip .d-rail .k-btn")?.focus({ preventScroll: true });
  }, [thing.id, target]);                           // eslint-disable-line react-hooks/exhaustive-deps

  // ── moving a server: pick a floor on the map; the move is previewed and saved by the move dialog ──
  const mover = moving ? map.byKey.get(moving) || null : null;
  // Every floor can be chosen then, so a filter that dims the others ends, like it does when something is typed.
  const whole = () => { if (state.show) patch({ show: "" }); };
  const drag = key => { if (key) whole(); setMoving(key); };
  // In the table there is no floor to point at, so its Move opens the dialog with the list of places.
  function startMove(key) {
    if (state.view === "table") { act.openDialog("move", { key, mode: "move" }); return; }
    whole(); setFilling(null); setMoving(key);
    if (phone) window.scrollTo(0, 0);
    // The arrows walk from its floor; without one, from the first.
    const from = floorOf(map, map.byKey.get(key))?.key || map.racks[0]?.floors[0]?.key;
    if (from && !phone) requestAnimationFrame(() => focusFloor(from));
  }
  // other: the server to swap with; on a floor two servers share, the one that was named.
  function moveTo(floor, other = floor.server) {
    if (!mover) return;
    if ([floor.server, ...floor.more].some(s => s?.key === mover.key)) { setMoving(null); return; }    // its own place: nothing to do
    const key = mover.key;
    setMoving(null);
    if (target?.kind !== "server" || target.id !== key) select({ kind: "server", id: key }); else { typed.current = ""; setQ(""); }
    act.openDialog("move", other ? { key, mode: "swap", swapWith: other.key, fixed: true } : { key, mode: "move", moveTo: { rack: floor.rack, u: floor.n }, fixed: true });
  }
  // "Move a server here": the next server chosen, on the map, in the table or in the list, is moved to that floor.
  function fill(key) {
    const floor = filling;
    setFilling(null);
    select({ kind: "server", id: key });
    act.openDialog("move", { key, mode: "move", moveTo: { rack: floor.rack, u: floor.n }, fixed: true });
  }
  // Everything that is chosen, on the map, in the table, in a list or in the search.
  function choose(next, options) {
    if (!next) return;
    if (filling) { if (next.kind === "server") fill(next.id); return; }
    if (moving) {
      const other = next.kind === "server" ? map.byKey.get(next.id) : null, floor = other ? floorOf(map, other) : null;
      if (floor) moveTo(floor, other);
      else if (other && other.key !== moving) act.toast(`${other.name} is on no floor, so there is no place to swap with.`, { tone: "info", timeout: 6000 });
      return;
    }
    select(next, options);
  }
  function onFloor(floor, extra) {
    if (moving) { moveTo(floor); return; }
    // Of two servers on one floor the search found the second: a click there means that one.
    const second = !extra && found ? floor.more.find(s => found.servers.includes(s) && !found.servers.includes(floor.server)) : null;
    // … and of several units there the one that was found.
    const row = !extra && !second && found ? results.find(r => (r.server ? r.server === floor.server : r.floor === floor)) : null;
    choose(extra || (second ? { kind: "server", id: second.key } : row?.target.unit ? { ...targetOf(floor), unit: row.target.unit } : targetOf(floor)));
  }
  const stopMove = useCallback(() => { setMoving(null); setFilling(null); }, []);
  useEffect(() => { if (filling && thing.floor?.key !== filling.key) setFilling(null); }, [thing.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  // The band's button that had the focus went away with what the band showed (×, Escape, a row of its list, Cancel of a
  // move): the focus goes on at the selected thing, or at the one that was selected, and the arrows walk from there.
  const inBand = useRef(false), before = useRef(thing);
  useEffect(() => {
    const was = before.current;
    before.current = thing;
    if (!inBand.current || document.activeElement !== document.body) return;
    inBand.current = false;
    buttonOf(map, thing.kind ? thing : was)?.focus({ preventScroll: true });
  }, [thing.id, moving, filling]);                  // eslint-disable-line react-hooks/exhaustive-deps

  // ── the keyboard: the arrows walk the floors, Enter opens the selected server's console, Escape goes back one step ──
  function onSearchKey(e) {
    if (e.key === "Escape") { e.preventDefault(); if (text) setQ(""); else e.currentTarget.blur(); return true; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && results.length) { e.preventDefault(); setAt(i => Math.max(0, Math.min(results.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))); return true; }
    if (e.key === "Enter" && results.length) { e.preventDefault(); e.currentTarget.blur(); choose(results[Math.min(at, results.length - 1)].target, { band: true }); return true; }
    return false;
  }
  const keys = useRef(null);
  keys.current = e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || otherModalOpen(null) || document.querySelector(".k-pop")) return;
    const onMap = e.target === document.body || !!e.target.closest?.("[data-map]");
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step && onMap && state.view === "map" && !phone) {
      // They start at the selected floor. While a server is moved they only point at one, and after Escape none is
      // selected: then they start at the one that has the focus.
      const here = moving || filling || !thing.kind ? e.target.closest?.("[data-floor]")?.dataset.floor : null;
      const next = stepFloor(map, here ? { floor: floorAt(map, here) } : thing, ...step);
      if (next) { e.preventDefault(); if (!moving && !filling) select(targetOf(next)); requestAnimationFrame(() => focusFloor(next.key)); }
    } else if (e.key === "Escape") {
      if (moving || filling) stopMove(); else if (docked) leave(); else if (state.show) patch({ show: "" }); else return;
      e.preventDefault();
    } else if (e.key === "Enter" && can.operate && thing.kind === "server" && !moving && !filling && (e.target === document.body || e.target.closest?.('.is-sel [data-focus], .is-sel[data-focus], [aria-selected="true"] [data-focus]'))) {
      const port = thing.server.ports[0];
      if (port) { e.preventDefault(); act.app.openConsole(port.kvmId, port.n); }
    }
  };
  useEffect(() => {
    const onKey = e => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── Add server ── on a free floor: its form in the band, the name first. From the line above: the first free floor of a
  // rack with a PDU of its own; a phone and a full lab get the dialog.
  const addHere = useCallback(floor => {
    stopMove();
    setFolded(false);
    setAddAt(old => ({ key: floor.key, n: old.n + 1 }));
    select(floorTarget(floor));
  }, [select, setFolded, stopMove]);
  const addServer = () => {
    const [free] = freeFloors(map);
    if (!free || phone) { act.openAddServer({}); return; }
    patch({ view: "map", show: "" });
    addHere(free);
  };

  if (!map.ready) return <main className="lab lab-wait" data-page-lab=""><h1 className="k-sr">Lab 204</h1>
    {errors.locations ? <div role="alert" className="k-note" data-tone="bad">The lab could not be read: {errors.locations} <Btn size="sm" onClick={() => lab.reload()}>Try again</Btn></div>
      : <p role="status">Reading the lab…</p>}
  </main>;

  const rows = found ? found.servers : map.servers;
  const hits = found ? new Set([...found.servers.map(s => s.key), ...found.floors.map(f => f.floor.key), ...found.others.filter(o => o.target.kind === "dev").map(o => (o.target.port ? `${o.target.id}:${o.target.port}` : o.target.id))]) : null;
  const missed = unreadText(errors, Object.keys(LISTS));
  const table = state.view === "table", asking = !!(mover || filling);
  // The table says itself what is wrong with every server, so its band is one line until something is selected.
  const idle = table && !thing.kind, strip = !phone && (idle ? !listed : folded);
  const fold = () => (idle ? setListed(open => !open) : setFolded(f => !f));
  const shared = { map, lab, thing, hits, moving: mover, filling, peek, seat, phone };
  const setLook = next => {
    if (next.show) { setQ(""); typed.current = ""; if (docked) leave(true); }
    patch(next);
  };
  return <main className="lab" data-page-lab="" data-view={state.view} data-fold={strip ? "" : undefined} data-open={thing.kind && !asking ? "" : undefined} data-moving={asking ? "" : undefined} data-note={missed ? "" : undefined}>
    <h1 className="k-sr">Lab 204</h1>
    <StatusLine map={map} state={state} patch={setLook} mover={mover} filling={filling} onCancelMove={stopMove}
      lastUpdated={lastUpdated} onRefresh={onRefresh} onAddServer={addServer} phone={phone}
      onExport={() => saveText(`lab-204-servers-${new Date().toISOString().slice(0, 10)}.csv`, csvTable(sortRows(rows, state.sort), can.operate, map.known.use))}/>
    {missed && <div role="alert" className="k-note lab-note" data-tone="warn"><p>{missed}</p>
      <Btn size="xs" onClick={() => lab.reload()}>Try again</Btn></div>}
    {table ? <TableView {...shared} rows={rows} sort={state.sort} onSort={sort => patch({ sort })} filtered={!!found} units={found?.units} onSelect={next => choose(results.find(r => r.server?.key === next.id)?.target || next)}/>
      : <RackMap {...shared} under={state.under} onFloor={onFloor} onDevice={choose} onRack={rack => choose({ kind: "rack", id: rack })} onShow={show => setLook({ show })} onAddServer={addHere} onPeek={setPeek} onDragServer={can.operate ? drag : null}/>}
    <Dock {...shared} found={found} results={results} q={text} show={state.show} at={at} folded={strip} view={state.view} remoteInstall={remoteInstall} focusForm={thing.kind === "free" && addAt.key === thing.floor.key ? addAt.n : 0} onFold={fold} onClose={() => leave()} onSelect={choose} onAddServer={addHere}
      onMove={startMove} onCancelMove={stopMove} onFill={floor => { whole(); setMoving(null); setFilling(floor); }} onSeat={setSeat} onHold={setHeld} onInside={inside => { inBand.current = inside; }} draft={draft} onShow={show => setLook({ show })} isStorage={isStorageRack}/>
  </main>;
}
