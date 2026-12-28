// Add a unit by hand: its name, what is known about it, and its place. The place is the one it was opened for, or is
// chosen on the small map; "Scan it instead" opens the scan dialog there. A serial number or MAC address that another
// unit has is refused at its field, and the message about the new unit has an Undo.
// Props: { rack?: string, u?: number, onClose(), onAdded(unit) }   data-dialog="add-unit"
import { useId, useRef, useState } from "react";
import { UNIT_DETAILS } from "../api/inventory.js";
import { loadLayout } from "../api/layout.js";
import ScanUnitDialog from "../components/racks/ScanUnitDialog.jsx";
import Dialog, { DialogField } from "../devices/Dialog.jsx";
import { Btn } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import PlacePicker from "./PlacePicker.jsx";
import { FIELD_MAX, NEW_NOTES_MAX, newUnit, newUnitForm, takenField, takenText } from "./unitDraft.js";
import { putRackItems } from "./UnitForm.jsx";
import { newUnitId } from "./unitModel.js";
import { addTask, saveList, undoAddTask } from "./unitSave.js";
import { TYPE_CHOICES, placeWords } from "./unitText.js";
import "./units.css";

const HOLD = { mac: "00:1A:2B:3C:4D:5E" };

export default function AddUnitDialog({ rack = null, u = null, onClose, onAdded }) {
  const { data, act } = useLabData("all");
  const id = useRef(newUnitId());                            // made once, so a save that is sent twice cannot add it twice
  const [form, setForm] = useState(newUnitForm);
  const [place, setPlace] = useState(() => (rack ? { rack, u: Number.isInteger(u) && u > 0 ? u : 0, position: "" } : null));
  const [choosing, setChoosing] = useState(!rack || !(u > 0));   // the map is open: no place yet, or only the rack
  const [tried, setTried] = useState(false);                 // Add was pressed: what is missing is said from then on
  const [taken, setTaken] = useState(null);
  const [state, setState] = useState({ busy: false, error: "" });
  const [scan, setScan] = useState(false);
  const busy = useRef(false), root = useRef(null), first = useRef(null), formId = useId();
  const { unit, errors } = newUnit(id.current, form, place || { u: 0 });
  if (taken && form[taken.field] === taken.value) errors[taken.field] ||= taken.text;
  const shown = field => (tried || (field !== "name" && errors[field]) ? errors[field] : "");
  const typed = Object.entries(form).some(([field, value]) => (field === "type" ? value !== "other" : value.trim()));
  const save = (task, message) => act.during(() => saveList(task, { load: () => loadLayout("/api/rack-items"), put: putRackItems })).then(async () => { await act.reload(["inventory"]); act.toast(...message); });

  function set(field, value) {
    setForm(f => ({ ...f, [field]: value }));
    if (state.error) setState({ busy: false, error: "" });
  }
  // The map, in sight: on a phone it is under the fields.
  const showMap = () => { setChoosing(true); requestAnimationFrame(() => root.current?.parentElement?.querySelector(".un-place")?.scrollIntoView({ block: "start" })); };
  const goTo = field => requestAnimationFrame(() => root.current?.querySelector(`[data-field="${field}"]`)?.focus());
  async function add(e) {
    e.preventDefault();
    if (busy.current) return;
    setTried(true);
    const wrong = Object.keys(errors)[0];
    if (wrong) { goTo(wrong); return; }
    if (!place) { showMap(); setState({ busy: false, error: "Choose where it is: tap its floor or shelf on the map." }); return; }
    busy.current = true; setState({ busy: true, error: "" });
    const at = place;
    try {
      await save(addTask(at.rack, unit), [`Added ${unit.name} to ${placeWords(at.rack, at.u, at.position)}.`, { undo: () => save(undoAddTask(at.rack, unit), [`${unit.name} was taken out again.`])
        .catch(err => act.toast(err.refused ? err.message : `Not undone: ${err.message || err}`, { tone: "error" })) }]);
      busy.current = false;
      onAdded?.(unit);
    } catch (err) {
      busy.current = false;
      const field = takenField(err);
      if (field) { setTaken({ field, value: form[field], text: takenText(data.rackItems, id.current, field, form[field], err.message) }); goTo(field); }
      setState({ busy: false, error: field ? "" : `The unit was not added: ${err.message || err}` });
    }
  }

  if (scan) return <ScanUnitDialog target={{ rack: place.rack, u: place.u, position: place.position || "", label: "" }} onClose={onClose} onByHand={() => setScan(false)} onItemsChanged={() => { act.reload(["inventory"]); }}
    onToast={(text, tone, undo) => act.toast(text, { tone: tone === "error" ? "error" : "ok", undo: undo || null })}/>;
  const field = (name, label, control) => <DialogField key={name} label={label} error={shown(name)} hint={name === "serial_number" ? "Part number and name can be looked up from it" : null}>{control}</DialogField>;
  const props = name => ({ className: "k-in", value: form[name], disabled: state.busy, dir: "auto", autoComplete: "off", spellCheck: false, "data-field": name, "aria-invalid": shown(name) ? true : undefined, placeholder: HOLD[name], onChange: e => set(name, e.target.value) });
  return <Dialog name="add-unit" wide title="Add a unit" busyRef={busy} initialRef={first} typed={typed ? "The new unit is not added yet." : ""} onClose={onClose}
    foot={<><Btn kind="quiet" icon="scan" disabled={state.busy || !place || typed} title={typed ? "Clear what you typed first" : !place ? "Choose the place first" : undefined} onClick={() => setScan(true)}>Scan it instead</Btn><p/>
      <Btn disabled={state.busy} onClick={onClose}>Cancel</Btn><Btn type="submit" form={formId} kind="go" data-action="confirm-add-unit" disabled={state.busy}>{state.busy ? "Adding" : place ? `Add to ${placeWords(place.rack, place.u, place.position)}` : "Add"}</Btn></>}>
    <form id={formId} ref={root} noValidate autoComplete="off" className="dv-form" onSubmit={add}>
      {field("name", "Name", <input {...props("name")} ref={first} maxLength={FIELD_MAX.name} spellCheck placeholder="SW-Lab-01"/>)}
      {field("type", "Type", <select className="k-in" value={form.type} disabled={state.busy} data-field="type" onChange={e => set("type", e.target.value)}>{TYPE_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>)}
      {UNIT_DETAILS.map(([name, label]) => field(name, label, <input {...props(name)}/>))}
      <DialogField label="Notes" wide><input {...props("notes")} maxLength={NEW_NOTES_MAX} spellCheck/></DialogField>
    </form>
    {place && !choosing ? <div className="dv-line un-at"><p><span className="k-dim">Its place</span> <b dir="auto">{placeWords(place.rack, place.u, place.position)}</b></p>
        <Btn size="sm" data-action="change-place" disabled={state.busy} onClick={showMap}>Change</Btn></div>
      : <PlacePicker data={data} place={place} busy={state.busy} onChoose={next => { setPlace(next); setState({ busy: false, error: "" }); }}/>}
    {state.error && <p role="alert" className="dlg-note" data-tone="bad" dir="auto">{state.error}</p>}
  </Dialog>;
}
