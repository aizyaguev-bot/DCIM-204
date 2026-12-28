// Location labels: one label per floor, shelf, whole rack or Main storage, with a barcode and a QR code of the same
// value. What is printed is a second copy of the cards, a direct child of <body>, so the print style can hide the page.
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import JsBarcode from "jsbarcode";
import { labelCode, MAIN_STORAGE } from "../api/inventory.js";
import { floorsFor, isStorageRack, placeWord, placesWord } from "../components/racks/floors.js";
import { qrSvgPath } from "../qr";
import { Btn, Field, Seg } from "../ui/kit.jsx";
import { placeName } from "./places.js";

const MAX_LEVEL = 42;

export default function LocationLabels({ racks }) {
  const own = useMemo(() => racks.filter(r => r !== MAIN_STORAGE), [racks]);
  const [kind, setKind] = useState("shelf"), [chosen, setChosen] = useState(""), [first, setFirst] = useState("1"), [last, setLast] = useState(""), [position, setPosition] = useState("");
  const rack = own.includes(chosen) ? chosen : own[0] || "", word = placeWord(rack);
  const from = Number(first), to = last === "" ? floorsFor(rack) : Number(last);
  const levels = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to <= MAX_LEVEL && to >= from;
  const labels = kind === "storage" ? [{ rack: MAIN_STORAGE, u: 0, position: "" }] : !rack ? [] : kind === "rack" ? [{ rack, u: 0, position: "" }]
    : levels ? Array.from({ length: to - from + 1 }, (_, i) => ({ rack, u: from + i, position: position.trim() })) : [];
  const cards = labels.map(label => <Card key={`${label.rack}.${label.u}`} label={label} text={kind === "shelf" ? `${isStorageRack(label.rack) ? "Shelf" : "Floor"} 1 is the top ${word}` : "Whole place, no floor or shelf"}/>);
  return <div className="sc-labels">
    <div className="sc-labelhead">
      <Seg label="Label for" value={kind} onChange={setKind} options={[["shelf", "Floors or shelves"], ["rack", "Whole rack"], ["storage", "Main storage"]]}/>
      <Btn icon="print" disabled={!labels.length} onClick={() => window.print()}>{labels.length > 1 ? `Print ${labels.length} labels` : "Print the label"}</Btn>
    </div>
    {kind !== "storage" && <div className="sc-labelform">
      <Field label="Rack or storage"><select className="k-in" value={rack} onChange={e => { setChosen(e.target.value); setFirst("1"); setLast(""); }}>{own.map(r => <option key={r}>{r}</option>)}</select></Field>
      {kind === "shelf" && <><Field label={`First ${word}`}><input className="k-in" type="number" min="1" max={MAX_LEVEL} value={first} onChange={e => setFirst(e.target.value)}/></Field>
        <Field label={`Last ${word}`}><input className="k-in" type="number" min="1" max={MAX_LEVEL} value={last === "" ? String(floorsFor(rack)) : last} onChange={e => setLast(e.target.value)}/></Field>
        <Field label="Position, if any"><input className="k-in" maxLength={80} value={position} placeholder="left, slot A" onChange={e => setPosition(e.target.value)}/></Field></>}
    </div>}
    <p className="sc-hint">Each label has a barcode and a square QR code with the same value; scan either one.{kind === "storage" ? " Main storage has one label for the whole unit, none for its shelves." : ""}</p>
    {!labels.length && <p className="k-note" data-tone="warn" role="alert">{rack ? `Give a first and a last ${word} between 1 and ${MAX_LEVEL}.` : "There is no rack in the inventory yet."}</p>}
    <div className="sc-cards" aria-label={`Preview of the ${placesWord(rack)}`} role="group">{cards}</div>
    {createPortal(<div className="scan-label-print">{cards}</div>, document.body)}
  </div>;
}

function Card({ label, text }) {
  const code = labelCode(label);
  return <div className="scan-label-card">
    <div className="scan-label-head"><Qr value={code}/><div className="scan-label-text"><strong>{placeName(label)}</strong><small>{text}</small><small>Lab Manager</small></div></div>
    <Barcode value={code}/>
  </div>;
}

function Barcode({ value }) {
  const ref = useRef(null);
  useEffect(() => { JsBarcode(ref.current, value, { format: "CODE128", width: 1.5, height: 58, margin: 12, fontSize: 11 }); }, [value]);
  return <svg ref={ref} role="img" aria-label={`Barcode ${value}`} className="scan-label-barcode"/>;
}

// The same value as the barcode, drawn in the browser.
function Qr({ value }) {
  const qr = useMemo(() => { try { return qrSvgPath(value); } catch { return null; } }, [value]);
  if (!qr) return <span className="scan-label-qr is-none">No QR code: the value is too long</span>;
  return <svg role="img" aria-label={`QR code ${value}`} viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" className="scan-label-qr"><rect width={qr.size} height={qr.size} fill="#fff"/><path d={qr.path} fill="#000"/></svg>;
}
