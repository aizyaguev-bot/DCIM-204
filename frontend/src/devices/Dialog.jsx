// The frame of the dialogs about devices, racks and units: a head, a body that scrolls, a foot that stays in sight
// (index.css .dlg). The focus starts on initialRef and stays inside. Escape, Close and a click beside it close it, but not
// while something is being saved, and over something typed it asks first. The second press of a double click on the button
// that opened it does not count.
//   title, sub    the heading, and a sentence under it
//   name          data-dialog, for the tests
//   typed         what would be lost, as a sentence ("The new unit is not added yet."), "" while nothing was typed
//   onSubmit      makes it a form
//   onEscape      what Escape does first; true: that was all (the scan dialog stops its camera)
//   foot          its buttons; as a function it gets the way out that asks first: leave => buttons
import { useEffect, useId, useRef } from "react";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import useDialogFocus from "../components/racks/useDialogFocus.js";
import { cx, IconBtn } from "../ui/kit.jsx";
import "./devices.css";

export default function Dialog({ title, sub = null, name, wide = false, busyRef = null, initialRef = null, typed = "", onSubmit = null, onEscape = null, onClose, foot, className, children, ...rest }) {
  const panel = useRef(null), id = useId(), asking = useRef(false), now = useRef({});
  const confirm = useConfirm();
  now.current = { typed, onEscape, onClose };
  async function leave() {
    if (busyRef?.current || asking.current) return;
    if (now.current.typed) {
      asking.current = true;
      const agreed = await confirm({ title: "Close without saving?", action: "Close without saving", impact: now.current.typed });
      asking.current = false;
      if (!agreed) return;
    }
    now.current.onClose();
  }
  useDialogFocus(panel, { initialRef, busyRef, onEscape: () => { if (!now.current.onEscape?.()) leave(); } });
  // What had the focus is switched off while it is saved and loses it; when nothing was saved, it gets it back.
  const held = useRef(null), saving = useRef(false);
  useEffect(() => {
    if (saving.current && !busyRef?.current && document.activeElement === document.body) held.current?.focus();
    saving.current = !!busyRef?.current;
  });
  const inside = <>
    <div className="dlg-head">
      <h2 id={id} className="racks-dialog-title" dir="auto">{title}</h2>
      <IconBtn icon="close" kind="quiet" size="sm" className="dlg-x" label="Close" onClick={leave}/>
      {sub && <p className="dlg-sub" dir="auto">{sub}</p>}
    </div>
    <div className="dlg-body">{children}</div>
    <footer className="dlg-foot">{typeof foot === "function" ? foot(leave) : foot}</footer>
  </>;
  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" onMouseDown={e => { if (e.target === e.currentTarget && e.detail < 2) leave(); }}>
    <section ref={panel} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={cx("racks-dialog dlg dv-dlg", wide && "racks-dialog-wide", className)} data-dialog={name} onFocus={e => { held.current = e.target; }} {...rest}>
      {onSubmit ? <form noValidate autoComplete="off" onSubmit={e => { e.preventDefault(); onSubmit(); }}>{inside}</form> : inside}
    </section>
  </div>;
}

// A labelled field of a form in a dialog. error: what is wrong with it, and warn: what to know before it is saved, both in
// place of the hint. as "div": the label of a control that is not one input (a row of choices).
export function DialogField({ label, error = "", warn = "", hint = null, wide = false, as: Tag = "label", children, ...rest }) {
  return <Tag className={cx("k-field", wide && "dv-wide")} {...rest}><span>{label}</span>{children}
    {error ? <small role="alert" className="k-bad" dir="auto">{error}</small> : warn ? <small role="status" className="k-warn" dir="auto">{warn}</small> : hint && <small>{hint}</small>}</Tag>;
}
