// The line under the bar: what needs a look (each count is a filter), how the map is drawn, and Add server. On a phone,
// where the band is not in sight while a server is being moved, it says what to do instead.
import { useState } from "react";
import { useLabWindow } from "../window/labWindowContext.js";
import { floorName } from "../components/racks/floors.js";
import { Btn, Icon, Mark, MenuBtn, Seg, Toggle, Updated } from "../ui/kit.jsx";
import ShelfLabels from "./ShelfLabels.jsx";

export default function StatusLine({ map, state, patch, mover, filling = null, onCancelMove, lastUpdated, onRefresh, onAddServer, onExport, phone }) {
  const { can, act } = useLabWindow();
  const [labels, setLabels] = useState(false);
  const [busy, setBusy] = useState(false);
  if (phone && mover) return <div className="lab-line" data-moving="">
    <p className="lab-ask" role="status">Move <b dir="auto">{mover.name}</b>: choose a free floor, or a server to swap with</p>
    <Btn size="sm" onClick={onCancelMove}>Cancel</Btn>
  </div>;
  if (phone && filling) return <div className="lab-line" data-moving="">
    <p className="lab-ask" role="status">Choose the server that moves to <b>{floorName(filling.rack, filling.n)}</b></p>
    <Btn size="sm" onClick={onCancelMove}>Cancel</Btn>
  </div>;
  const flip = key => patch({ show: state.show === key ? "" : key });
  const chip = f => <Toggle key={f.key} on={state.show === f.key} tone={f.tone} data-filter={f.key} disabled={!f.n && state.show !== f.key} onClick={() => flip(f.key)}>
    {f.mark && <Mark kind={f.mark} size={13}/>}<span className={f.brief && "lab-whole"}><b>{f.n ?? "–"}</b> {f.word}</span>{f.brief && <span className="lab-brief"><b>{f.n ?? "–"}</b> {f.brief}</span>}</Toggle>;
  const first = map.filters.filter(f => f.main || (f.some && f.n > 0) || f.key === state.show);
  const more = () => map.filters.filter(f => !f.main || (phone && f.key === "noreading")).map(f => ({ id: f.key, label: f.word[0].toUpperCase() + f.word.slice(1), icon: "filter", checked: f.key === state.show || undefined, hint: f.n ?? "–", disabled: !f.n && f.key !== state.show, onSelect: () => flip(f.key) }));
  const refresh = async () => { setBusy(true); try { await onRefresh?.(); } finally { setBusy(false); } };
  const rest = () => [
    { id: "csv", label: "Save the list as a CSV file", icon: "download", onSelect: onExport },
    { id: "labels", label: "Print shelf labels", icon: "label", onSelect: () => setLabels(true) },
    { id: "cooling", label: "Cooling units", icon: "snow", href: "/?tab=inventory&type=cooling", hint: map.looseCooling.length ? `${map.looseCooling.length} not on a floor` : undefined, onSelect: () => act.goTo("inventory", { params: { type: "cooling" } }) },
    { id: "display", label: "Lab display (TV)", icon: "tv", href: "/?tab=display", newTab: true },
    "-",
    { id: "refresh", label: "Read the devices again", icon: "cycle", hint: lastUpdated ? lastUpdated.toLocaleTimeString("en-GB") : undefined, disabled: busy, onSelect: refresh },
  ];
  return <div className="lab-line" data-use={map.known.use ? "" : undefined}>
    <div className="lab-filters" role="group" aria-label="Show only">
      {first.map(chip)}
      <MenuBtn kind="quiet" className="lab-more" items={more} menuLabel="More filters">More</MenuBtn>
    </div>
    <div className="lab-views">
      {state.view === "map" && <Seg label="Under each server show" value={state.under} onChange={under => patch({ under })} options={[["units", "Units"], ["connections", "Connections"]]}/>}
      <Seg label="Show the lab as" value={state.view} onChange={view => patch({ view })} options={[{ value: "map", label: <><Icon name="map" size={14}/>Map</> }, { value: "table", label: <><Icon name="table" size={14}/>Table</> }]}/>
      {!phone && map.pdus.length + map.kvms.length > 0 && <Updated at={lastUpdated} className="lab-updated"/>}
    </div>
    <div className="lab-tools">
      {can.operate && <Btn size="sm" icon="plus" data-action="add-server" onClick={onAddServer}>Add server</Btn>}
      <MenuBtn size="sm" icon="more" square label="Shelf labels, cooling units and more" items={rest}/>
    </div>
    {labels && <ShelfLabels onClose={() => setLabels(false)}/>}
  </div>;
}
