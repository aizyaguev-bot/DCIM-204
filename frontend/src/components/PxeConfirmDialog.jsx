// The question before Remote install reboots a computer, starts an install or marks it as completed: what happens, a
// reason (only for the reboot) and the password.
import { useEffect, useRef, useState } from "react";
import { passwordLabel } from "./MaintenanceDialog";
import useDialogFocus from "./racks/useDialogFocus.js";
import { errorText } from "../api/pxe";
import { cx, Field, IconBtn } from "../ui/kit.jsx";
import "../install/install.css";

// The password is read from an uncontrolled input and never kept in React state.
// onSubmit(password, reason) must throw an error carrying status/detail on failure.
// onClose(submitted) is called with true after a successful submit, false on cancel.
export default function PxeConfirmDialog({ title, children, confirmLabel, busyLabel, danger = false, requireReason = false,
  passwordMode, onSubmit, onClose }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const panelRef = useRef(null);
  const passwordRef = useRef(null);
  const reasonRef = useRef(null);
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const unavailable = passwordMode === "unavailable";

  function clearPassword() {
    if (passwordRef.current) passwordRef.current.value = "";
  }

  function close() {
    if (busyRef.current) return;
    clearPassword();
    onClose(false);
  }

  useDialogFocus(panelRef, { initialRef: unavailable ? undefined : requireReason ? reasonRef : passwordRef, busyRef, onEscape: close });

  useEffect(() => {
    mounted.current = true;
    const field = passwordRef.current;
    return () => {
      mounted.current = false;
      if (field) field.value = "";
    };
  }, []);

  useEffect(() => {
    if (!busy && error) (requireReason && !reason.trim() ? reasonRef.current : passwordRef.current)?.focus();
  }, [busy, error]);

  async function submit(e) {
    e.preventDefault();
    if (busyRef.current || unavailable) return;
    const trimmed = reason.trim();
    if (requireReason && (trimmed.length < 1 || trimmed.length > 200)) {
      setError("Enter a reason (1–200 characters).");
      reasonRef.current?.focus();
      return;
    }
    const password = passwordRef.current?.value || "";
    if (!password) {
      setError("Enter the password to confirm.");
      passwordRef.current?.focus();
      return;
    }
    if (password.length > 256) {
      clearPassword();
      setError("The password is too long.");
      return;
    }
    clearPassword();
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await onSubmit(password, trimmed);
      busyRef.current = false;
      if (mounted.current) onClose(true);
    } catch (err) {
      if (mounted.current) setError(errorText(err));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="pxe-dialog-title" aria-describedby="pxe-dialog-desc" aria-busy={busy || undefined} tabIndex={-1} className="racks-dialog dlg pi-dlg" data-dialog="pxe">
        <div className="dlg-head"><h2 id="pxe-dialog-title" className="racks-dialog-title">{title}</h2><IconBtn kind="quiet" icon="close" label="Close" className="dlg-x" onClick={close} disabled={busy}/></div>
        <form onSubmit={submit} noValidate>
          <div className="dlg-body">
            <div id="pxe-dialog-desc" className="pi-ask">{children}</div>
            {unavailable && <p role="alert" className="dlg-note" data-tone="warn">Remote install requires a configured password. Ask a lab administrator to enable accounts or set the Lab Manager password.</p>}
            {requireReason && <Field label="Reason (required)">
              <input ref={reasonRef} className="k-in" value={reason} onChange={e => setReason(e.target.value)} required maxLength={200} disabled={busy || unavailable} dir="auto" placeholder="For example: reinstall for a test cycle"/>
            </Field>}
            <Field label={passwordLabel(passwordMode)}>
              <input ref={passwordRef} className="k-in" type="password" name="pxe-password" autoComplete="current-password" required maxLength={256} disabled={busy || unavailable}
                aria-invalid={error ? "true" : undefined} aria-describedby={error ? "pxe-dialog-error" : undefined}/>
            </Field>
            {error && <p id="pxe-dialog-error" role="alert" dir="auto" className="racks-dialog-error">{error}</p>}
          </div>
          <div className="dlg-foot">
            <button type="button" className="racks-btn" onClick={close} disabled={busy}>Cancel</button>
            <button type="submit" className={cx("racks-btn", danger ? "racks-btn-danger" : "racks-btn-primary")} disabled={busy || unavailable}>{busy ? (busyLabel || "Working") : confirmLabel}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
