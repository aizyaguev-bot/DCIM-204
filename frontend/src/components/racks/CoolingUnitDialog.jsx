// Add a cooling unit: its name and its place on the small map of the lab, or no place yet. The window of a cooling unit
// (units/CoolingWindow.jsx) moves and renames one; nothing here deletes one.
//   onSave({ name, rack, u })   saves; an Error it throws is shown here and what was typed stays
import { useId, useRef, useState } from "react";
import Dialog, { DialogField } from "../../devices/Dialog.jsx";
import { Btn } from "../../ui/kit.jsx";
import PlacePicker from "../../units/PlacePicker.jsx";
import { placeWords } from "../../units/unitText.js";
import { useLabWindow } from "../../window/labWindowContext.js";

const NAME_MAX = 40;

export default function CoolingUnitDialog({ onSave, onClose }) {
  const { data } = useLabWindow();
  const [name, setName] = useState(""), [place, setPlace] = useState(null);
  const [state, setState] = useState({ busy: false, error: "", wrong: "" });
  const busy = useRef(false), input = useRef(null), form = useId();
  async function save(e) {
    e.preventDefault();
    const typed = name.trim(), wrong = !typed ? "Type a name for the cooling unit." : typed.length > NAME_MAX ? `The name can have at most ${NAME_MAX} characters.` : "";
    if (busy.current) return;
    if (wrong) { setState({ busy: false, error: "", wrong }); input.current?.focus(); return; }
    busy.current = true; setState({ busy: true, error: "", wrong: "" });
    try { await onSave({ name: typed, rack: place?.rack || null, u: place?.u || null }); busy.current = false; }
    catch (err) { busy.current = false; setState({ busy: false, error: `The cooling unit was not added: ${err?.message || err}`, wrong: "" }); }
  }
  return <Dialog name="cooling" wide title="Add a cooling unit" busyRef={busy} initialRef={input} typed={name.trim() || place ? "The cooling unit is not added yet." : ""} onClose={onClose}
    foot={<><p/><Btn disabled={state.busy} onClick={onClose}>Cancel</Btn>
      <Btn type="submit" form={form} kind="go" data-action="confirm-add-cooling" disabled={state.busy}>{state.busy ? "Adding" : place ? `Add to ${placeWords(place.rack, place.u)}` : "Add without a place"}</Btn></>}>
    <form id={form} noValidate autoComplete="off" onSubmit={save}>
      <DialogField label="Name" error={state.wrong}><input ref={input} className="k-in" dir="auto" value={name} maxLength={60} disabled={state.busy} autoComplete="off" spellCheck={false} placeholder="Cooling 9" aria-invalid={state.wrong ? true : undefined}
        onChange={e => { setName(e.target.value); if (state.wrong || state.error) setState({ busy: false, error: "", wrong: "" }); }}/></DialogField>
    </form>
    <PlacePicker data={data} cooling place={place} busy={state.busy} onChoose={next => { setPlace(next && { ...next, position: "" }); setState({ busy: false, error: "", wrong: "" }); }}/>
    {state.error && <p role="alert" className="dlg-note" data-tone="bad" dir="auto">{state.error}</p>}
  </Dialog>;
}
