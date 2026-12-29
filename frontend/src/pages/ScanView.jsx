// Scan & Track (?tab=scan): a person stands at a rack with a hand scanner. The field at the left takes every scan and
// says the answer in large letters; the small map at the right takes a tap instead of a place label, holds what waits
// to be saved and what this session did. Under the field: the equipment, the serial numbers and the location labels.
//   ?tab=scan[&view=serials|labels][&q=<text>]     the rules of scanning: scan/scanSession.js
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccounts } from "../accounts";
import { useLiveReload } from "../api/useLiveReload";
import SerialNumbersPanel from "../components/SerialNumbersPanel";
import { prefersReducedMotion } from "../components/racks/hooks.js";
import { buildMap } from "../map/mapModel.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn, IconBtn, Page, Seg } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import LocationLabels from "../scan/LocationLabels.jsx";
import PlaceMap from "../scan/PlaceMap.jsx";
import ScanDesk from "../scan/ScanDesk.jsx";
import { SessionLog, Waiting } from "../scan/SessionList.jsx";
import UnitTable from "../scan/UnitTable.jsx";
import { placeGroups, placeOf } from "../scan/places.js";
import { findUnits } from "../scan/unitList.js";
import { useStick } from "../monitor/useStick.js";
import { useScan } from "../scan/useScan.js";
import { useScanField } from "../scan/useScanField.js";
import "../scan/scan.css";

const VIEWS = ["units", "serials", "labels"];
const fromAddress = () => { const v = new URLSearchParams(window.location.search).get("view"); return VIEWS.includes(v) ? v : "units"; };

// visit: App counts every way to this page, also while it is open already: it is what the address says then.
export default function ScanView({ visit = 0 }) {
  const { user } = useAccounts();
  const { data, can, act } = useLabData("all");
  const { session, state } = useScan({ operate: can.operate, user: user?.id ?? user?.username, during: act.during });
  const live = useLiveReload(["inventory", "devices"], session.elsewhere, { blocked: () => session.get().busy });
  useEffect(() => { session.connect({ onIdle: live.flush }); }, [session, live]);

  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);
  const groups = useMemo(() => placeGroups({ racks: state.racks, items: state.items, map }), [state.racks, state.items, map]);
  const shown = state.shown ? state.items.find(i => i.id === state.shown) : null;

  // ── the field keeps the focus: after an answer, a tap on the map, a change of the list ──
  const fieldRef = useRef(null);
  const { focus, props } = useScanField(fieldRef, `${state.busy}.${state.result?.n || 0}`);
  const sideRef = useRef(null);
  useStick(sideRef);
  const choose = place => { session.choose(place); requestAnimationFrame(focus); };

  // ── the lists under it ──
  const [view, setView] = useState(fromAddress), [seen, setSeen] = useState(visit);
  if (seen !== visit) { setSeen(visit); setView(fromAddress()); }
  const [show, setShow] = useState("all"), [sort, setSort] = useState({ key: "place", dir: 1 }), [serials, setSerials] = useState(null);
  const { q, setQ } = useSearch();
  const rows = useMemo(() => findUnits(state.items, { q, show, sort }), [state.items, q, show, sort]);
  usePageSearch({ id: "scan", placeholder: "Find equipment, barcode, S/N, place", found: !q.trim() || view === "labels" ? null : view === "serials" ? serials : state.ready ? rows.length : null, onKey: onSearchKey });
  useEffect(() => { if (q.trim() && view === "labels") setView("units"); }, [q]);           // eslint-disable-line react-hooks/exhaustive-deps
  // Each writes its own part of the address: a Back brings the text first, and must not lose the list that address names.
  const write = (name, value) => {
    const url = new URL(window.location.href), before = url.search;
    if (value) url.searchParams.set(name, value); else url.searchParams.delete(name);
    if (url.search !== before) window.history.replaceState(window.history.state, "", url);
  };
  useEffect(() => { write("view", view === "units" ? "" : view); }, [view]);
  useEffect(() => { write("q", q.trim()); }, [q]);
  useEffect(() => { const onPop = () => setView(fromAddress()); window.addEventListener("popstate", onPop); return () => window.removeEventListener("popstate", onPop); }, []);
  // A unit of the list is shown at the top, beside the map.
  const pick = useCallback(id => {
    session.pick(id);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    requestAnimationFrame(focus);
  }, [session, focus]);
  function onSearchKey(e) {
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else { e.currentTarget.blur(); focus(); } return true; }
    if (e.key === "Enter" && view === "units" && q.trim() && rows.length) { e.preventDefault(); e.currentTarget.blur(); pick(rows[0].id); return true; }
    return false;
  }

  return <Page name="scan" title="Scan & Track" note={state.ready ? `${state.items.length} ${state.items.length === 1 ? "unit" : "units"} recorded` : null}
    tools={<IconBtn icon="cycle" label="Refresh" disabled={state.busy} onClick={() => session.refresh()}/>}>
    <div className="sc">
      <div className="sc-main">
        <ScanDesk state={state} session={session} operate={can.operate} act={act} fieldRef={fieldRef} fieldProps={props} focusField={focus}/>
        <div className="sc-lists">
          <div className="sc-tabs"><Seg label="Lists" value={view} onChange={setView} options={[["units", "Equipment"], ["serials", "Serial numbers"], ["labels", "Location labels"]]}/></div>
          {view === "labels" ? <LocationLabels racks={state.racks}/> : view === "serials" ? <SerialNumbersPanel onChanged={session.elsewhere} filter={q} onFound={setSerials}/>
            : <UnitTable items={state.items} rows={rows} show={show} onShow={setShow} sort={sort} onSort={setSort} q={q} shown={state.shown} ready={state.ready} onPick={pick} onOpen={id => act.open({ kind: "unit", id })} onClear={() => setQ("")}/>}
        </div>
      </div>
      <aside ref={sideRef} className="k-card sc-side" aria-label="Places and what was scanned">
        {state.ready ? <PlaceMap groups={groups} racks={state.racks} place={state.place} at={shown ? placeOf(shown) : null} busy={state.busy} onChoose={choose} onClear={() => { session.clearPlace(); focus(); }}/>
          : state.busy ? <p role="status">Reading the equipment list</p> : <p>The equipment list could not be read. <Btn size="sm" onClick={() => session.refresh()}>Try again</Btn></p>}
        <Waiting state={state} session={session}/>
        <SessionLog state={state} session={session} operate={can.operate}/>
      </aside>
    </div>
  </Page>;
}
