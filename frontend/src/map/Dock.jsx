// The details band of the Lab page (dock.css): what is selected and everything that can be done with it, without leaving
// the map. With nothing selected: what needs a look, or what the search found. While a server is being moved: what to do
// now. On a phone it is a sheet right under the grid of racks, so the racks stay in sight. It also holds the two dialogs
// that put a unit on a floor.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { floorName, rackLabel } from "../components/racks/floors.js";
import ScanUnitDialog from "../components/racks/ScanUnitDialog.jsx";
import AddUnitDialog from "../units/AddUnitDialog.jsx";
import { Btn, IconBtn } from "../ui/kit.jsx";
import { Who } from "./dockParts.jsx";
import { freeText, portsText, unitAway, unitFirst } from "./mapModel.js";
import DockList from "./DockList.jsx";
import DockServer from "./DockServer.jsx";
import { DockKvm, DockPdu } from "./DockDevice.jsx";
import { DockFree, DockMissing, DockRack, DockShelf } from "./DockPlace.jsx";
import ShelfLabels from "./ShelfLabels.jsx";
import "./dock.css";

const NAMES = { server: "server", pdu: "PDU", kvm: "KVM", free: "free floor", shelf: "shelf", rack: "rack", missing: "selection" };

export default function Dock(props) {
  const { map, lab, thing, moving, filling, phone, folded, q, onFold, onClose, onInside } = props;
  const { act, can, dialog, closeDialog } = lab;
  const root = useRef(null);
  const [labels, setLabels] = useState(null);      // the shelf labels asked for: { rack } | { rack, u }
  const asking = !!(moving || filling), finding = !!q.trim();
  const sheet = phone && !!thing.kind && !asking;

  // The sheet starts right under the racks (or under the line, in the table), and the page behind it keeps its place.
  useLayoutEffect(() => {
    const page = root.current?.closest(".lab");
    if (!sheet || !page) return undefined;
    const back = window.scrollY;
    window.scrollTo(0, 0);
    const place = () => {
      const above = page.querySelector(".map-racks") || page.querySelector(".lab-line");
      page.style.setProperty("--at", `${Math.round(above.getBoundingClientRect().bottom + 10)}px`);
    };
    place();
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("resize", place); window.scrollTo(0, back); };
  }, [sheet]);
  useLayoutEffect(() => { if (sheet) root.current.scrollTop = 0; }, [sheet, thing.id]);

  // The scan dialog lists its results itself, so its message (with the Undo) comes when it is closed, also by Back, not over it.
  const scanning = dialog?.type === "scan-unit" && can.operate, scanOpen = useRef(false), said = useRef(null);
  scanOpen.current = scanning;
  const sayScan = (text, tone, undo) => {
    const message = [text, { tone: tone === "error" ? "error" : "ok", undo: undo || null }];
    if (scanOpen.current && tone !== "error") said.current = message; else act.toast(...message);
  };
  useEffect(() => {
    if (!scanning) return undefined;
    return () => { const last = said.current; said.current = null; if (last) act.toast(...last); };
  }, [scanning]);                                   // eslint-disable-line react-hooks/exhaustive-deps

  const shared = { ...props, onLabels: setLabels };
  const device = thing.device, key = thing.id;
  const strip = (name, text = "") => <div className="d-strip"><h2><span className="k-cut" dir="auto">{name}</span></h2><p>{text}</p></div>;
  const body = () => {
    if (asking) return finding ? <DockList {...shared}/> : <DockAsk {...shared}/>;
    switch (thing.kind) {
      case "server": return <DockServer key={key} {...shared} server={thing.server}/>;
      case "pdu": return folded ? strip(device.name, freeText(device)) : <DockPdu key={key} {...shared} device={device} n={thing.n}/>;
      case "kvm": return folded ? strip(device.name, portsText(device)) : <DockKvm key={key} {...shared} device={device} n={thing.n}/>;
      case "free": return folded ? strip(floorName(thing.floor.rack, thing.floor.n), "Free") : <DockFree key={key} {...shared} floor={thing.floor}/>;
      case "shelf": return folded ? strip(floorName(thing.floor.rack, thing.floor.n), (unitAway(map, thing.floor.slot, thing.unit) && map.known.units ? "The unit you chose is not here any more" : unitFirst(thing.floor.slot, thing.unit)[0]?.name) || (map.known.units ? "Free" : "The units are not read yet")) : <DockShelf key={key} {...shared} floor={thing.floor}/>;
      case "rack": return folded ? strip(rackLabel(thing.rack.name)) : <DockRack key={key} {...shared} rack={thing.rack}/>;
      case "missing": return folded ? strip(thing.name, "Not found") : <DockMissing key={key} {...shared}/>;
      default: return <DockList {...shared}/>;
    }
  };
  // onInside: the focus is in the band. React tells no blur of a button that is taken away, so it stays true then.
  return <section ref={root} className="dock" data-dock={asking ? "ask" : thing.kind || "list"} data-finding={finding ? "" : undefined} aria-label={asking ? "Moving a server" : thing.kind ? `Details of the ${NAMES[thing.kind]}` : "What needs a look"}
    onFocus={() => onInside(true)} onBlur={() => onInside(false)}>
    <div className="d-ctl">
      {/* the second click of a double click on × must not fold the band that is left */}
      <Btn size="xs" className="d-fold" icon={folded ? "up" : "down"} aria-expanded={!folded} onClick={e => { if (e.detail < 2) onFold(); }}>{folded ? "Unfold" : "Fold"}</Btn>
      {thing.kind && !asking && <IconBtn size="sm" icon="close" label="Close the details" onClick={() => onClose()}/>}
    </div>
    {body()}
    {scanning && <ScanUnitDialog target={dialog.target} floorChoices={dialog.floors || null} onClose={closeDialog} onItemsChanged={() => { act.reload(["inventory"]); }} onToast={sayScan} onByHand={at => act.openDialog("add-unit", { rack: at.rack, u: at.u })}/>}
    {dialog?.type === "add-unit" && can.operate && <AddUnitDialog rack={dialog.rack} u={dialog.u} onClose={closeDialog} onAdded={() => closeDialog()}/>}
    {labels && <ShelfLabels scope={labels} onClose={() => setLabels(null)}/>}
  </section>;
}

// A server is being moved, or one is being chosen for a free floor: the question stands where the button was pressed.
function DockAsk({ lab, moving, filling, view, folded, onCancelMove }) {
  const name = moving ? `Move ${moving.name}` : `Move a server to ${floorName(filling.rack, filling.n)}`;
  const say = moving ? "Choose a free floor on the map, or a server to swap with. You can also type its name in the search."
    : `Choose the server ${view === "table" ? "in the table" : "on the map"}, or type its name in the search.`;
  const rail = <>
    {moving && <Btn icon="table" data-action="move-list" onClick={() => { const key = moving.key; onCancelMove(); lab.act.openDialog("move", { key, mode: "move" }); }}>Choose from a list</Btn>}
    <Btn data-action="cancel-move" onClick={onCancelMove}>Cancel</Btn>
  </>;
  return folded ? <div className="d-strip"><h2><span className="k-cut" dir="auto">{name}</span></h2><p role="status">{say}</p><div className="d-rail">{rail}</div></div>
    : <Who name={name} rail={rail}><p role="status">{say}</p></Who>;
}
