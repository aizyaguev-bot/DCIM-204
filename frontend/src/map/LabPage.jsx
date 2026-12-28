// The Lab page: the whole lab on one screen. A line of filters, the map of the racks with their power and consoles (or
// the same servers as a table), and at the bottom the details band of what is selected. What is selected is the open
// window of the address (srv=, open=: window/windowUrl.js), so a link opens it and Back clears it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLabData } from "../window/labWindowContext.js";
import { otherModalOpen } from "../window/useWindowFocus.js";
import { useMediaQuery, useStoredState } from "../components/racks/hooks.js";
import { isStorageRack, placeWord } from "../components/racks/floors.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn } from "../ui/kit.jsx";
import { buildMap, findInMap } from "./mapModel.js";
import { labSearch, parseLabState } from "./mapState.js";
import { csvTable, sortRows } from "./tableModel.js";
import { saveText } from "../ui/saveText.js";
import { floorTarget, selectedThing, stepFloor, targetOf } from "./selection.js";
import StatusLine from "./StatusLine.jsx";
import RackMap from "./RackMap.jsx";
import TableView from "./TableView.jsx";
import Dock from "./Dock.jsx";
import "./map.css";

// What the page reads beside the devices, as a person calls it: for the note when one of them could not be read.
const LISTS = { monitoring: "ping monitors", owners: "owners", rackItems: "units", switches: "switch ports", chillers: "cooling units", shelves: "storage shelves" };
const placeName = (rack, n) => `${rack}, ${placeWord(rack)} ${n}`;
const typing = el => !!el?.closest?.("input, textarea, select, [contenteditable=true]");

export default function LabPage({ lastUpdated = null, onRefresh = null, remoteInstall = false }) {
  const lab = useLabData("all");
  const { data, can, act, current, docked, errors, open, close } = lab;
  const phone = useMediaQuery("(max-width: 1180px)");       // tiles and a sheet: phones and tablets (map.css)
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);

  // ── how the page is looked at: kept in the address ──
  const [state, setState] = useState(() => parseLabState(window.location.search));
  const [sort, setSort] = useState({ key: "", dir: 1 });      // the table's order; "": the lab's own
  const [folded, setFolded] = useStoredState("lab.dock.folded", false);
  const [at, setAt] = useState(0);                  // the result the keyboard is on
  const { q: text, setQ } = useSearch();
  const found = useMemo(() => (map.ready ? findInMap(map, { q: text, show: state.show }) : null), [map, text, state.show]);
  const results = useMemo(() => (found ? [...found.servers.map(s => ({ kind: "server", id: s.key })), ...found.floors.map(f => floorTarget(f.floor))] : []), [found]);

  // ── the selection ──
  const target = docked ? current : null;
  const thing = useMemo(() => selectedThing(map, target), [map, target]);
  const [moving, setMoving] = useState(null);       // the key of the server that is being moved
  const [filling, setFilling] = useState(null);     // the free floor a server is being chosen for
  const [addAt, setAddAt] = useState("");           // the free floor whose form takes the focus (Add server)
  const [seat, setSeat] = useState({});             // a free floor's chosen outlet and port, lit on the map: { outlet, port }
  const [peek, setPeek] = useState(null);           // the server the pointer is on
  useEffect(() => { setSeat({}); setPeek(null); }, [thing.id]);
  useEffect(() => { if (moving && !map.byKey.has(moving)) setMoving(null); }, [map, moving]);

  // Leaving the selection for a filter or a search: going back over its history step must not bring the old filter back.
  const holding = useRef(false);
  const clearSelection = useCallback(() => { if (close() === "back") holding.current = true; }, [close]);
  const patch = useCallback(next => setState(old => ({ ...old, ...next })), []);
  usePageSearch({ id: "lab", placeholder: "Find server, owner, P/N, S/N", found: text.trim() && found ? found.servers.length + found.floors.length : null, onKey: onSearchKey, hold: holding });
  const typed = useRef(text);
  useEffect(() => {
    if (text === typed.current) return;
    typed.current = text;
    setAt(0);
    if (!text.trim()) return;
    if (state.show) patch({ show: "" });
    if (docked) clearSelection();
  }, [text]);                                       // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const next = labSearch(window.location.search, { ...state, q: text });
    if (next !== window.location.search) window.history.replaceState(window.history.state, "", `${window.location.pathname}${next}${window.location.hash}`);
  }, [state, text]);
  useEffect(() => {
    const onPop = () => { if (holding.current) holding.current = false; else setState(parseLabState(window.location.search)); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const select = useCallback(next => {
    if (!next) return;
    typed.current = "";
    setQ("");
    open(next);
  }, [open, setQ]);

  // ── moving a server: pick a floor on the map; the move is previewed and saved by the move dialog ──
  const mover = moving ? map.byKey.get(moving) : null;
  // In the table there is no floor to point at, so its Move opens the dialog with the list of places.
  function startMove(key) {
    if (state.view === "table") { act.openDialog("move", { key, mode: "move" }); return; }
    setFilling(null); setMoving(key);
    if (phone) window.scrollTo(0, 0);
  }
  function moveTo(floor) {
    if (!mover || floor.server?.key === mover.key) return;
    const key = mover.key;
    setMoving(null);
    if (target?.kind !== "server" || target.id !== key) open({ kind: "server", id: key });
    act.openDialog("move", floor.server ? { key, mode: "swap", swapWith: floor.server.key, fixed: true } : { key, mode: "move", moveTo: { rack: floor.rack, u: floor.n }, fixed: true });
  }
  // "Move a server here": the next server chosen, on the map, in the table or in the list, is moved to that floor.
  function fill(key) {
    const floor = filling;
    setFilling(null);
    open({ kind: "server", id: key });
    act.openDialog("move", { key, mode: "move", moveTo: { rack: floor.rack, u: floor.n }, fixed: true });
  }
  const choose = next => { if (filling) { if (next.kind === "server") fill(next.id); return; } select(next); };
  function onFloor(floor, extra) {
    if (moving) moveTo(floor); else choose(extra || targetOf(floor));
  }
  useEffect(() => { if (filling && thing.floor?.key !== filling.key) setFilling(null); }, [thing.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── the keyboard: the arrows walk the floors, Enter opens the selected server's console, Escape goes back one step ──
  function onSearchKey(e) {
    if (e.key === "Escape") { e.preventDefault(); if (text) setQ(""); else e.currentTarget.blur(); return true; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && results.length) { e.preventDefault(); setAt(i => Math.max(0, Math.min(results.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))); return true; }
    if (e.key === "Enter" && results.length) { e.preventDefault(); e.currentTarget.blur(); choose(results[Math.min(at, results.length - 1)]); return true; }
    return false;
  }
  const keys = useRef(null);
  keys.current = e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || otherModalOpen(null) || document.querySelector(".k-pop")) return;
    const onMap = e.target === document.body || !!e.target.closest?.("[data-map]");
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step && onMap && state.view === "map" && !phone) {
      const next = stepFloor(map, thing, ...step);
      if (next) { e.preventDefault(); if (!moving) choose(targetOf(next)); requestAnimationFrame(() => document.querySelector(`[data-floor="${CSS.escape(next.key)}"] [data-focus]`)?.focus({ preventScroll: true })); }
    } else if (e.key === "Escape") {
      if (moving) setMoving(null); else if (filling) setFilling(null); else if (docked) close(); else if (state.show) patch({ show: "" }); else return;
      e.preventDefault();
    } else if (e.key === "Enter" && can.operate && thing.kind === "server" && !moving && (e.target === document.body || e.target.closest?.(".is-sel [data-focus]"))) {
      const port = thing.server.ports[0];
      if (port) { e.preventDefault(); act.app.openConsole(port.kvmId, port.n); }
    }
  };
  useEffect(() => {
    const onKey = e => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Add server: the first free floor of a rack with a PDU of its own, ready to fill in; without one the dialog explains.
  const addServer = () => {
    const own = new Set(map.pdus.map(p => p.device.rack));
    const free = map.racks.filter(r => own.has(r.name)).flatMap(r => r.floors).find(f => !f.server);
    if (!free || phone) { act.openAddServer({}); return; }
    setMoving(null); setFilling(null); patch({ view: "map", show: "" });
    if (folded) setFolded(false);
    setAddAt(free.key); select(floorTarget(free));
  };

  if (!map.ready) return <main className="lab lab-wait" data-page-lab=""><h1 className="k-sr">Lab 204</h1>
    {errors.locations ? <div role="alert" className="k-note" data-tone="bad">The lab could not be read: {errors.locations} <Btn size="sm" onClick={() => lab.reload()}>Try again</Btn></div>
      : <p role="status">Reading the lab…</p>}
  </main>;

  const rows = found ? found.servers : map.servers;
  const hits = found ? new Set([...found.servers.map(s => s.key), ...found.floors.map(f => f.floor.key)]) : null;
  const missed = Object.keys(LISTS).filter(name => errors[name]);
  const shared = { map, lab, thing, hits, moving: mover, filling, peek, seat, phone };
  return <main className="lab" data-page-lab="" data-view={state.view} data-fold={folded && !phone ? "" : undefined} data-open={thing.kind && !moving && !filling ? "" : undefined} data-moving={moving || filling ? "" : undefined} data-note={missed.length ? "" : undefined}>
    <h1 className="k-sr">Lab 204</h1>
    <StatusLine map={map} state={state} patch={next => { if (next.show && docked) clearSelection(); if (next.show) setQ(""); patch(next); }} mover={mover} filling={filling} onCancelMove={() => { setMoving(null); setFilling(null); }}
      lastUpdated={lastUpdated} onRefresh={onRefresh} onAddServer={addServer} phone={phone}
      onExport={() => saveText(`lab-204-servers-${new Date().toISOString().slice(0, 10)}.csv`, csvTable(sortRows(rows, sort), can.operate))}/>
    {missed.length > 0 && <div role="alert" className="k-note lab-note" data-tone="warn"><p>Could not be read: {missed.map(name => LISTS[name]).join(", ")} ({errors[missed[0]]}). What is shown of them may be old or missing.</p>
      <Btn size="xs" onClick={() => lab.reload()}>Try again</Btn></div>}
    {state.view === "table" ? <TableView {...shared} rows={rows} sort={sort} onSort={setSort} filtered={!!found} onSelect={choose}/>
      : <RackMap {...shared} under={state.under} onFloor={onFloor} onDevice={choose} onRack={rack => choose({ kind: "rack", id: rack })} onPeek={setPeek} onDragServer={can.operate ? setMoving : null}/>}
    <Dock {...shared} found={found} q={text} show={state.show} at={at} folded={folded && !phone} remoteInstall={remoteInstall} focusForm={!!addAt && thing.floor?.key === addAt} onFold={() => setFolded(f => !f)} onClose={close} onSelect={choose}
      onMove={startMove} onFill={floor => { setMoving(null); setFilling(floor); }} onSeat={setSeat} placeName={placeName} isStorage={isStorageRack}/>
  </main>;
}
