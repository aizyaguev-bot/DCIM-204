// The details of a unit as rows (units/UnitWindow.jsx): the name of the fact at the left, its value beside it. A value with
// a pencil opens its editor in its place; Edit opens all of them (units/useUnitEdit.js). A Viewer reads what is recorded.
// Also the one save of the list of units: putRackItems.
import { Btn, cx, MenuBtn } from "../ui/kit.jsx";
import { Value } from "../server/sections/parts.jsx";
import { useWebpeStatus } from "../api/useWebpeStatus.js";
import { willFill } from "../api/webpeStatus.js";
import { useWindowDraft } from "../window/windowDraft.js";
import { FIELD_LABEL, FIELD_MAX, UNIT_FIELDS, editedWords, fieldWord, isLinked, savedText } from "./unitDraft.js";
import { TYPE_CHOICES, typeWords } from "./unitText.js";
import "../devices/devices.css";
import "./units.css";

// The server's refusal of a barcode, serial number or MAC address that already names another unit (inventory_store.py).
const DUPLICATE_IDENTITY = /already belongs to another item\.$/;

// PUT /api/rack-items with If-Match. Resolves to { data, etag }; a refusal throws Error with status, and duplicate
// (a serial number, barcode or MAC address another unit has) or stale (another session saved the list since).
export async function putRackItems(doc, etag) {
  const response = await fetch("/api/rack-items", {
    method: "PUT", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(etag ? { "If-Match": etag } : {}) },
    body: JSON.stringify(doc),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof body.detail === "string" ? body.detail
      : Array.isArray(body.detail) ? body.detail.map(e => e?.msg).filter(Boolean).join("; ") : "";
    const error = new Error(detail || `The equipment list was not saved (HTTP ${response.status}).`);
    error.status = response.status;
    error.duplicate = response.status === 409 && DUPLICATE_IDENTITY.test(detail);
    error.stale = (response.status === 409 && !error.duplicate) || response.status === 428;
    throw error;
  }
  return { data: body, etag: response.headers.get("ETag") };
}

const MONO = new Set(["part_number", "serial_number", "mac", "barcode"]);
const EMPTY = { barcode: "Not linked", notes: "None", shelf_position: "Not recorded" };
const HOLD = { mac: "00:1A:2B:3C:4D:5E", barcode: "Scan or type it", shelf_position: "left, slot A" };

// The part number and the name of a unit that has only a serial number come from the lab laptop's lookup.
function FillNote({ item }) {
  const status = useWebpeStatus();
  return willFill(item, status) ? <p className="k-dim" data-webpe-fill="">It is looked up from the serial number within a minute</p> : null;
}

export default function UnitForm({ item, edit, can }) {
  useWindowDraft(editedWords(edit.changes), edit.dirty && edit.open > 0);
  const inputId = field => `unit-${field}`;
  const input = field => {
    const wrong = edit.errors[field], moved = edit.moved[field], id = inputId(field);
    const props = { id, "aria-label": FIELD_LABEL[field], value: edit.value(field), disabled: edit.busy, dir: "auto", autoComplete: "off", spellCheck: field === "notes",
      "aria-invalid": wrong ? true : undefined, "aria-describedby": wrong || moved ? `${id}-note` : undefined, "data-detail": field, onChange: e => edit.type(field, e.target.value) };
    return <>
      <div className="un-field">
        {field === "type" ? <select {...props} className="k-in">{TYPE_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          : field === "notes" ? <textarea {...props} className="k-in" rows={2}/>
          : <input {...props} className={cx("k-in", MONO.has(field) && "k-mono")} maxLength={FIELD_MAX[field]} placeholder={HOLD[field]}/>}
        {edit.open === 1 && <span className="un-end"><Btn type="submit" kind="go" data-action="save-unit" disabled={edit.busy}>{edit.busy ? "Saving" : "Save"}</Btn><Btn disabled={edit.busy} onClick={() => edit.cancel(field)}>Cancel</Btn></span>}
      </div>
      {wrong ? <p id={`${id}-note`} role="alert" className="k-bad" dir="auto">{wrong}</p>
        : moved != null && <p id={`${id}-note`} role="status" className="k-warn" dir="auto">It was changed meanwhile: {field === "type" ? typeWords(moved) : moved || "empty"} now. Saving replaces it.</p>}
      {edit.auto && field === "serial_number" && <p className="k-dim" data-auto-switch="">It becomes a switch: with a serial number and no other product it most likely is one. <button type="button" className="k-lk" onClick={() => edit.type("type", savedText(item, "type"))}>Keep it as {typeWords(savedText(item, "type"))}</button></p>}
    </>;
  };
  const value = field => {
    const saved = savedText(item, field).trim(), empty = EMPTY[field] || "Not recorded";
    if (field === "type") {
      if (!can.operate) return <Value text={typeWords(saved)}/>;
      return <MenuBtn kind="quiet" className="sv-own" data-action="unit-type" disabled={edit.busy} menuLabel={`Type of ${item.name}`} aria-label={`${typeWords(saved)}. Change the type`}
        items={TYPE_CHOICES.map(([id, label]) => ({ id, label, icon: "blank", checked: id === (item.type || "other") || undefined, onSelect: () => edit.submit({ type: id }) }))}><span>{typeWords(saved)}</span></MenuBtn>;
    }
    if (field === "barcode" && isLinked(item)) return <Value text={saved} className="k-mono" title="A linked barcode does not change" data-barcode-linked=""/>;
    return <Value text={saved || empty} action={saved ? `Change the ${fieldWord(field)}` : `Add the ${fieldWord(field)}`} className={cx(!saved ? "k-dim" : MONO.has(field) && "k-mono", field === "notes" && "un-notes")}
      data-edit={field} onEdit={can.operate ? () => edit.start(field) : null}/>;
  };
  // A Viewer sees what is recorded; everybody else also what is missing. The name stands in the head until it is edited.
  const rows = UNIT_FIELDS.filter(([field]) => (field === "name" ? edit.isOpen(field) : can.operate || field === "type" || savedText(item, field).trim()));
  const many = edit.open > 1, stays = field => field === "barcode" && isLinked(item);
  return <form className="lab-window-section sv-sec un-rows" noValidate autoComplete="off" data-section="details" data-unit-form="" aria-label="Details" onSubmit={e => { e.preventDefault(); edit.submit(); }}>
    {rows.map(([field, name]) => <div key={field} className="un-row" data-field={field}>
      <h3>{edit.isOpen(field) && !stays(field) ? <label htmlFor={inputId(field)}>{name}</label> : name}</h3>
      <div className="sv-cell">{edit.isOpen(field) && !stays(field) ? input(field) : value(field)}
        {field === "part_number" && !edit.isOpen(field) && !savedText(item, field).trim() && savedText(item, "serial_number").trim() && <FillNote item={item}/>}</div>
    </div>)}
    {edit.error && !many && <p role="alert" className="k-bad un-error" dir="auto" data-unit-error="">{edit.error}</p>}
    {many && <div className="dv-save" role="group" aria-label="Details">
      {edit.error && <p role="alert" className="k-bad dv-hint" dir="auto" data-unit-error="">{edit.error}</p>}
      <p className="k-dim">{Object.keys(edit.changes).length ? "Not saved yet" : ""}</p>
      <Btn data-action="cancel-unit" disabled={edit.busy} onClick={edit.cancelAll}>Cancel</Btn>
      <Btn type="submit" kind="go" data-action="save-unit" disabled={edit.busy}>{edit.busy ? "Saving" : "Save"}</Btn>
    </div>}
  </form>;
}
