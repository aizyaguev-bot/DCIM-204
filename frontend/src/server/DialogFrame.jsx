// The frame of every dialog about a server: the decision as its title, the details under it, and the buttons always in
// sight (only the middle scrolls). Styles: index.css (.racks-dialog.dlg, .dlg-*). Its top stays in its place
// while the content grows, so what one is choosing from does not move away. It sits above a window (z-[60]) and
// has its own focus (useDialogFocus): Tab stays inside, Escape and a click on the dark area close it unless
// busyRef.current is set (a save is running), and the focus returns to what opened it. The second press of a double
// click on the button that opened it does not count.
//
//   data-dialog  its name, for tests and for the page; any other attribute goes to the panel as well
//   title      the decision ("Move Opt94"); sub: one line about it
//   role       "alertdialog" for a question that switches something off or deletes: Cancel has the focus then
//   onSubmit   makes the dialog a form; its main button is type="submit"
//   error      why it was refused, read out at once and always in sight, just above the buttons
//   note       a few words beside the buttons; actions: Cancel first, then the one main button
import { useId, useRef } from "react";
import useDialogFocus from "../components/racks/useDialogFocus.js";
import { cx } from "../ui/kit.jsx";

export default function DialogFrame({ title, sub = null, wide = false, role = "dialog", initialRef = null, busyRef = null, onClose, onSubmit = null, error = null, note = null, actions, className = "", children, ...rest }) {
  const panelRef = useRef(null);
  const titleId = useId(), bodyId = useId();
  useDialogFocus(panelRef, { initialRef, busyRef, onEscape: onClose });
  const inside = <>
    <div id={bodyId} className="dlg-body">{children}</div>
    {error && <div role="alert" dir="auto" className="dlg-note dlg-error" data-tone="bad" data-dialog-error="">{error}</div>}
    <footer className="dlg-foot">{note && <p>{note}</p>}{actions}</footer>
  </>;
  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" onMouseDown={e => { if (e.target === e.currentTarget && e.detail < 2 && !busyRef?.current) onClose(); }}>
    <section ref={panelRef} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={role === "alertdialog" ? bodyId : undefined} tabIndex={-1}
      className={cx("racks-dialog dlg", wide && "racks-dialog-wide", className)} {...rest}>
      <header className="dlg-head"><h2 id={titleId} dir="auto" className="racks-dialog-title">{title}</h2>{sub && <p className="dlg-sub">{sub}</p>}</header>
      {onSubmit ? <form noValidate onSubmit={e => { e.preventDefault(); onSubmit(e); }}>{inside}</form> : inside}
    </section>
  </div>;
}
