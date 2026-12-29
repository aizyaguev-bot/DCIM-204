// Units on this floor (one-place spec v1 §1.4, WP-2): what lies on the server's floor, the cooling units too, each with
// its type, P/N and S/N; a click opens it. Its owner is the server's (the lab owner's rule), so it is named only when the
// units show another server's (a shared floor). Scan barcode and Add unit (Operator) are fixed to this floor; without a
// floor the text says why there are none. Props: { record, floor, can, act, wanted (the address asked for it) }.
import { useState } from "react";
import ScanUnitDialog from "../../components/racks/ScanUnitDialog.jsx";
import { Lk } from "../../map/dockParts.jsx";
import { Btn } from "../../ui/kit.jsx";
import AddUnitDialog from "../../units/AddUnitDialog.jsx";
import { useRackOrder } from "../../units/rackOrder.js";
import { unitOwner, unitTypeText } from "../../units/unitModel.js";
import { useLabWindow } from "../../window/labWindowContext.js";
import { scanTarget } from "../serverIdentity.js";
import { Section, useWanted } from "./parts.jsx";

export default function UnitsSection({ record, floor, can, act, wanted = false }) {
  const { data, errors } = useLabWindow();
  const rackOrder = useRackOrder();   // a shared floor: the server whose owner its units show, as the map picks it
  const [dialog, setDialog] = useState(null);   // "scan" | "add" | null
  const place = scanTarget(record);
  const listRef = useWanted(wanted);
  const entries = floor ? floor.slot : (record.units || []).map(item => ({ kind: "unit", id: String(item.id), name: item.name || String(item.id), pn: item.part_number, sn: item.serial_number, item }));
  // The units and the cooling units are two lists: "None" is said when both were read.
  const unread = !record.drawn ? "" : data.rackItems == null ? "rackItems" : data.chillers == null && !entries.length ? "chillers" : "";
  return <Section title={entries.length === 1 ? "Unit on this floor" : "Units on this floor"} id="units" data-units-section="">
    <div ref={listRef}/>
    {unread ? <p className="k-dim" data-units-why="">{errors?.[unread] ? `The units could not load: ${errors[unread]}` : "Reading"}</p>
      : !entries.length ? <p className="k-dim" data-units-why="">{place.target ? "None" : place.why}</p>
      : <ul className="sv-units" aria-label={`Units on ${record.name}'s floor`}>
        {entries.map(entry => {
          const { owner, server } = entry.kind === "unit" ? unitOwner(entry.item, record.drawn.rack, { ...data, rackOrder }) : {};
          return <li key={`${entry.kind}:${entry.id}`} data-unit-id={entry.id}>
            <span className="sv-facts"><Lk className="k-lk sv-value" dir="auto" onClick={() => act.open({ kind: entry.kind, id: entry.id })}>{entry.name}</Lk>
              <span className="k-dim">{entry.kind === "cooling" ? "Cooling unit" : unitTypeText(entry.item.type)}{entry.item?.model && <>, <bdi>{entry.item.model}</bdi></>}</span></span>
            {(entry.pn || entry.sn) && <span className="sv-facts">{entry.pn && <span>P/N <span className="k-mono">{entry.pn}</span></span>}{entry.sn && <span>S/N <span className="k-mono">{entry.sn}</span></span>}</span>}
            {server && server.key !== record.key && <span className="k-dim" dir="auto">{owner ? `Owner ${owner}, from ${server.name}` : `No owner, as ${server.name}`}</span>}
          </li>;
        })}
      </ul>}
    {record.drawn && !place.target && entries.length > 0 && <p className="k-dim">{place.why}</p>}
    {can.operate && place.target && <div className="sv-acts">
      <Btn icon="scan" size="sm" data-action="scan-unit" onClick={() => setDialog("scan")}>Scan barcode</Btn>
      <Btn icon="plus" size="sm" data-action="add-unit" onClick={() => setDialog("add")}>Add unit</Btn>
    </div>}
    {dialog === "scan" && place.target && <ScanUnitDialog target={place.target} onClose={() => setDialog(null)}
      onItemsChanged={() => { act.reload(["inventory"]); }}
      onToast={(text, tone, undo) => act.toast(text, { tone: tone === "error" ? "error" : "ok", undo: undo || null })}/>}
    {dialog === "add" && place.target && <AddUnitDialog rack={place.target.rack} u={place.target.u} onClose={() => setDialog(null)}
      onAdded={unit => { setDialog(null); act.open({ kind: "unit", id: String(unit.id) }); }}/>}
  </Section>;
}
