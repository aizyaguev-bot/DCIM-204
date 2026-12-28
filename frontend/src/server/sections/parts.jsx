// The server window's building blocks: a titled row, a value that opens its editor, and the editor that takes its place.
// Styles: server/server-ops.css (prefix sv-).
import { forwardRef, useEffect, useRef, useState } from "react";
import { Btn, cx, Icon } from "../../ui/kit.jsx";
import { useWindowDraft } from "../../window/windowDraft.js";

// A titled row of the window: the title at the left, its facts beside it.
export function Section({ title, id, className = "", children, ...rest }) {
  return <section className={cx("lab-window-section sv-sec", className)} data-section={id} {...rest}>
    <h3>{title}</h3>
    <div className="lab-window-section-body">{children}</div>
  </section>;
}

// A value. onEdit: a click opens its editor (the pencil says so); without it (a Viewer) it is plain text.
// action: what the click does, for the tooltip and the accessible name ("Rack-04, floor 3. Move Opt94").
export const Value = forwardRef(function Value({ onEdit = null, action = "", text, className = "", children, ...rest }, ref) {
  const inside = children ?? text;
  if (!onEdit) return <span className={cx("sv-value", className)} dir="auto" {...rest}>{inside}</span>;
  return <button ref={ref} type="button" className={cx("sv-value sv-edit", className)} title={action} aria-label={`${text}. ${action}`} onClick={onEdit} {...rest}>
    <span dir="auto">{inside}</span><Icon name="edit" size={14}/></button>;
});

// One or two fields in the place of a value: Enter or Save, Escape or Cancel. A save that fails keeps the typed text and
// says why; a value changed elsewhere meanwhile is shown before it is replaced; the window asks before it closes over it.
//   what    "the address of Opt94": what is not saved
//   fields  [{ name, label, value, maxLength, mono, narrow }]
//   saved   the saved value as text, live
//   onSave(draft)   throws the error to show
//   can     false: the server was deleted elsewhere meanwhile (or the role changed), so what is typed cannot be saved
export function InlineEdit({ what, fields, saved = "", hint = null, can = true, busyRef = null, onSave, onClose, ...rest }) {
  const [start] = useState(() => Object.fromEntries(fields.map(f => [f.name, f.value || ""])));
  const [draft, setDraft] = useState(start);
  const [state, setState] = useState({ busy: false, error: "" });
  const [before] = useState(saved);
  const root = useRef(null), first = useRef(null), field = useRef(null), close = useRef(onClose), saving = useRef(false);
  close.current = onClose;
  useWindowDraft(what, fields.some(f => draft[f.name] !== start[f.name]));
  useEffect(() => { first.current?.focus(); first.current?.select(); }, []);
  // The fields are off while a save runs; a refused one gives the focus back to the field that had it.
  useEffect(() => { if (state.error) (field.current || first.current)?.focus(); }, [state.error]);
  // Escape belongs to the editor while the focus is in it: it runs before the window's own listener.
  useEffect(() => {
    const onKey = e => {
      if (e.key !== "Escape" || !root.current?.contains(document.activeElement)) return;
      e.preventDefault(); e.stopPropagation();
      if (!saving.current) close.current?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  async function save(e) {
    e.preventDefault();
    if (saving.current || !can) return;
    const running = on => { saving.current = on; if (busyRef) busyRef.current = on; };
    running(true);
    setState({ busy: true, error: "" });
    try {
      await onSave(draft);
      running(false);
      close.current?.();
    } catch (err) {
      running(false);
      setState({ busy: false, error: err.message || String(err) });
    }
  }
  return <form ref={root} className="sv-form" noValidate onSubmit={save} {...rest}>
    {fields.map((f, i) => <label key={f.name} className={cx("k-field", f.narrow && "is-narrow")}><span>{f.label}</span>
      <input ref={i ? undefined : first} className={cx("k-in", f.mono && "k-mono")} value={draft[f.name]} dir="auto" maxLength={f.maxLength} disabled={state.busy} aria-invalid={state.error ? true : undefined}
        autoComplete="off" spellCheck={false} onFocus={e => { field.current = e.target; }} onChange={e => { const value = e.target.value; setDraft(d => ({ ...d, [f.name]: value })); setState(s => (s.error ? { ...s, error: "" } : s)); }}/></label>)}
    <span className="sv-form-end"><Btn type="submit" kind="go" disabled={state.busy || !can}>{state.busy ? "Saving" : "Save"}</Btn><Btn disabled={state.busy} onClick={() => close.current?.()}>Cancel</Btn></span>
    {!can ? <p role="alert" className="k-warn">This server is read only now, so nothing can be saved here.</p>
      : saved !== before && !state.busy && !state.error && <p role="status" className="k-warn" dir="auto">It was changed meanwhile: {saved || "nothing is set"} now. Saving replaces it.</p>}
    {state.error ? <p role="alert" className="k-bad" dir="auto" data-edit-error="">{state.error}</p> : can && hint && <p className="k-dim">{hint}</p>}
  </form>;
}

// The part of the window an address asked for (sec=units, sec=activity) comes into view once, when it is first shown.
// The answer is a ref for an element inside that part.
export function useWanted(wanted) {
  const ref = useRef(null);
  useEffect(() => {
    if (!wanted) return undefined;
    const frame = requestAnimationFrame(() => ref.current?.closest("[data-section]")?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}
