// The details band of the Lab page (dock.css): what is selected and everything that can be done with it, without leaving
// the map. With nothing selected: what needs a look, or what the search found. On a phone it is a sheet right under the
// grid of racks, so the racks stay in sight. It also holds the two dialogs that put a unit on a floor.
import { useLayoutEffect, useRef, useState } from "react";
import ScanUnitDialog from "../components/racks/ScanUnitDialog.jsx";
import AddUnitDialog from "../units/AddUnitDialog.jsx";
import { Btn, IconBtn } from "../ui/kit.jsx";
import { freeText } from "./mapModel.js";
import DockList from "./DockList.jsx";
import DockServer from "./DockServer.jsx";
import { DockKvm, DockPdu } from "./DockDevice.jsx";
import { DockFree, DockMissing, DockRack, DockShelf } from "./DockPlace.jsx";
import ShelfLabels from "./ShelfLabels.jsx";
import "./dock.css";

const NAMES = { server: "server", pdu: "PDU", kvm: "KVM", free: "free floor", shelf: "shelf", rack: "rack", missing: "selection" };

export default function Dock(props) {
  const { lab, thing, moving, phone, folded, placeName, onFold, onClose } = props;
  const { act, can, dialog, closeDialog } = lab;
  const root = useRef(null);
  const [labels, setLabels] = useState(null);      // the shelf labels asked for: { rack } | { rack, u }
  const sheet = phone && !!thing.kind && !moving;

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

  const shared = { ...props, onLabels: setLabels };
  const device = thing.device, key = thing.id;
  const strip = (name, text = "") => <div className="d-strip"><h2><span className="k-cut" dir="auto">{name}</span></h2><p>{text}</p></div>;
  const body = () => {
    switch (thing.kind) {
      case "server": return <DockServer key={key} {...shared} server={thing.server}/>;
      case "pdu": return folded ? strip(device.name, freeText(device)) : <DockPdu key={key} {...shared} device={device} n={thing.n}/>;
      case "kvm": return folded ? strip(device.name, `${device.ports.length - device.free} of ${device.ports.length} ports used`) : <DockKvm key={key} {...shared} device={device} n={thing.n}/>;
      case "free": return folded ? strip(placeName(thing.floor.rack, thing.floor.n), "Free") : <DockFree key={key} {...shared} floor={thing.floor}/>;
      case "shelf": return folded ? strip(placeName(thing.floor.rack, thing.floor.n), thing.floor.slot[0]?.name || "Free") : <DockShelf key={key} {...shared} floor={thing.floor}/>;
      case "rack": return folded ? strip(thing.rack.name) : <DockRack key={key} {...shared} rack={thing.rack}/>;
      case "missing": return folded ? strip(thing.name, "Not found") : <DockMissing key={key} {...shared}/>;
      default: return <DockList {...shared}/>;
    }
  };
  return <section ref={root} className="dock" data-dock={thing.kind || "list"} aria-label={thing.kind ? `Details of the ${NAMES[thing.kind]}` : "What needs a look"}>
    <div className="d-ctl">
      <Btn size="xs" className="d-fold" icon={folded ? "up" : "down"} aria-expanded={!folded} onClick={onFold}>{folded ? "Unfold" : "Fold"}</Btn>
      {thing.kind && <IconBtn size="sm" icon="close" label="Close the details" onClick={() => onClose()}/>}
    </div>
    {body()}
    {dialog?.type === "scan-unit" && can.operate && <ScanUnitDialog target={dialog.target} floorChoices={dialog.floors || null} onClose={closeDialog} onItemsChanged={() => { act.reload(["inventory"]); }}
      onToast={(text, tone, undo) => act.toast(text, { tone: tone === "error" ? "error" : "ok", undo: undo || null })}/>}
    {dialog?.type === "add-unit" && can.operate && <AddUnitDialog rack={dialog.rack} u={dialog.u} onClose={closeDialog} onAdded={() => closeDialog()}/>}
    {labels && <ShelfLabels scope={labels} onClose={() => setLabels(null)}/>}
  </section>;
}
