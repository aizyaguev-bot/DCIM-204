// The fields of a unit typed in its window (units/UnitForm.jsx): one field in its row, or all of them with Edit. The rules
// are in unitDraft.js, the save in unitSave.js:
//  - a field that is not touched follows the saved unit, also while another one is typed;
//  - a save that finds the same field changed by somebody else changes nothing and says what it is now;
//  - what another unit has (a barcode, a serial number, a MAC address) is refused at its field;
//  - Undo puts the fields back while nobody changed them again.
import { useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { otherModalOpen } from "../window/useWindowFocus.js";
import { editBefore, savedText, takenField, unitEdit, UNIT_FIELDS } from "./unitDraft.js";
import { editTask, undoEditTask } from "./unitSave.js";

const ALL = UNIT_FIELDS.map(([field]) => field);

// save(task): puts a task of unitSave.js through (UnitWindow.jsx). root: the element with the rows.
// who(field, value, said): names the unit that has a refused value.
export default function useUnitEdit({ item, busyRef, root, save, toast, who = (field, value, said) => said }) {
  const confirm = useConfirm();
  const unit = item || {};
  const [draft, setDraft] = useState({});
  const [open, setOpen] = useState([]);                       // the fields whose editors are open
  const [state, setState] = useState({ busy: false, error: "" });
  const [taken, setTaken] = useState(null);                   // { field, value, text }: another unit has this value
  const from = useRef({});                                    // the saved text of a field when its first letter was typed
  const focus = useRef(null);                                 // { field, value: true } the row to go back to, { field } the field to go to
  const all = open.length === ALL.length;
  const edit = useMemo(() => unitEdit(unit, draft, { from: from.current, taken }), [unit, draft, taken]);
  const say = next => setState(s => ({ ...s, ...next }));

  useEffect(() => {
    const to = focus.current;
    focus.current = null;
    if (!to || !root.current) return;
    const field = root.current.querySelector(`[data-field="${to.field}"]`), el = to.value ? field?.querySelector("button") : field?.querySelector("input, textarea, select");
    el?.focus({ preventScroll: true });
    if (!to.value) el?.select?.();
  });

  function start(field) {
    if (busyRef.current) return;
    focus.current = { field };
    say({ error: "" });
    setOpen(o => (o.includes(field) ? [...o] : [...o, field]));
  }
  function startAll(first = "name") { if (!busyRef.current) { focus.current = { field: first }; say({ error: "" }); setOpen([...ALL]); } }
  function type(field, value) {
    if (!(field in draft)) from.current[field] = savedText(unit, field);
    setDraft(d => ({ ...d, [field]: value }));
    if (state.error) say({ error: "" });
  }
  function forget(fields) {
    for (const field of fields) delete from.current[field];
    setDraft(d => Object.fromEntries(Object.entries(d).filter(([field]) => !fields.includes(field))));
    setOpen(o => o.filter(field => !fields.includes(field)));
    if (taken && fields.includes(taken.field)) setTaken(null);
    say({ error: "" });
  }
  // One field is left as it was; with everything open Cancel leaves all of them, and asks when something was typed.
  function cancel(field) { if (!busyRef.current) { focus.current = { field, value: true }; forget([field]); } }
  async function cancelAll() {
    if (busyRef.current) return;
    if (edit.dirty && open.length > 1 && !(await confirm({ title: "Discard what you typed?", action: "Discard", impact: `${unit.name || "The unit"} keeps the details it has now.` }))) return;
    focus.current = { field: open[0] === "name" ? "type" : open[0], value: true };
    forget(ALL);
  }

  // only: { field: value } saved by itself (a choice from a menu); the typed fields stay as they are.
  async function submit(only = null) {
    if (busyRef.current) return;
    const { changes, errors } = only ? unitEdit(unit, only) : edit, wrong = Object.keys(errors)[0], first = open[0];
    if (wrong) { focus.current = { field: wrong }; setOpen(o => [...o]); return; }
    if (!Object.keys(changes).length) { if (!only) { focus.current = { field: first === "name" ? "type" : first, value: true }; forget(ALL); } return; }
    busyRef.current = true; say({ busy: true, error: "" });
    const before = editBefore(unit, changes), name = changes.name || unit.name || unit.id;
    try {
      await save(editTask(unit, changes));
      busyRef.current = false;
      focus.current = { field: only ? Object.keys(only)[0] : first === "name" ? "type" : first, value: true };
      if (!only) forget(ALL);
      say({ busy: false });
      toast(`Saved ${name}.`, before ? { undo: async () => {
        try { await save(undoEditTask({ ...unit, name }, changes, before), false); toast(`${unit.name || name} is as it was before.`); }
        catch (e) { toast(e.refused ? e.message : `Not undone: ${e.message || e}`, { tone: "error" }); }
      } } : {});
    } catch (e) {
      busyRef.current = false;
      const field = takenField(e, changes);
      if (field) { setTaken({ field, value: draft[field] ?? changes[field], text: who(field, changes[field], e.message) }); focus.current = { field }; setOpen(o => (o.includes(field) ? [...o] : [...o, field])); }
      // What it is now has been read and said: saving again replaces it.
      if (e.refused) for (const f of Object.keys(changes)) delete from.current[f];
      say({ busy: false, error: field ? "" : e.message || String(e) });
    }
  }

  // Escape leaves the editor, not the window under it: window capture runs before the window's own listener.
  const onEscape = useRef(null);
  onEscape.current = () => { const at = document.activeElement?.closest?.("[data-field]")?.dataset.field; if (all) cancelAll(); else cancel(open.includes(at) ? at : open[open.length - 1]); };
  const editing = open.length > 0;
  useEffect(() => {
    if (!editing) return undefined;
    const onKey = e => {
      if (e.key !== "Escape" || otherModalOpen(root.current?.closest('[aria-modal="true"]')) || document.querySelector(".k-pop")) return;
      e.preventDefault(); e.stopPropagation();
      if (!busyRef.current) onEscape.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing]);   // eslint-disable-line react-hooks/exhaustive-deps

  return { ...edit, ...state, draft, all, open: open.length, isOpen: field => open.includes(field), start, startAll, type, cancel, cancelAll, submit };
}
