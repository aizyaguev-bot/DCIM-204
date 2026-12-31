// Shutting a PDU down for maintenance and restoring it: one dialog for the Power page, the Lab page and the PDU window
// (App.jsx mounts it, act.app.openMaintenance opens it). It says what will be switched and what will not before it asks,
// stays open while the outlets are switched one after the other, and says what failed. Its rules: maintenanceModel.js.
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { useLabWindow } from "../window/labWindowContext.js";
import { isServerLabel } from "../server/serverKey.js";
import { SshNotices, StartNotices } from "../server/SshNotice.jsx";
import { cx, IconBtn } from "../ui/kit.jsx";
import { rackLabel } from "./racks/floors.js";
import useDialogFocus from "./racks/useDialogFocus.js";
import { shortTime } from "./MaintenanceColumn";
import { doneSoFar, maintenanceOutcome, maintenancePlan, planGroups, planSentence } from "./maintenanceModel.js";
import "./maintenanceDialog.css";

const FALLBACK_ERRORS = {
  400: "The request was rejected. Check the reason and password.",
  401: "Your session has expired. Sign in again.",
  403: "Password is incorrect",
  404: "This PDU no longer exists.",
  409: "The maintenance state changed. It has been read again.",
  422: "The request was rejected. Check the reason and password.",
  429: "Too many attempts. Wait a few minutes and try again.",
  502: "The PDU does not answer. No outlets were switched.",
};

export const isNamedOutlet = o => !!o?.label && !/^Outlet \d+$/.test(o.label);

export function uncertainOutletText(outlets) {
  const n = outlets.length;
  const list = outlets.map(o => `${isNamedOutlet(o) ? `${o.number} ${o.label}` : `Outlet ${o.number}`} (${o.state || "unknown"})`).join(", ");
  return n === 1
    ? `1 outlet is in an unknown or cycling state and will not be switched off. It may still carry power: ${list}.`
    : `${n} outlets are in an unknown or cycling state and will not be switched off. They may still carry power: ${list}.`;
}

export function passwordLabel(mode) {
  return mode === "account" ? "Your account password" : "Lab Manager password";
}

// The password is read from an uncontrolled input and never kept in React state.
const count = n => `${n} outlet${n === 1 ? "" : "s"}`;
const outletText = o => (isNamedOutlet(o) ? `${o.number} ${o.label}` : String(o.number));

export default function MaintenanceDialog({ mode, device, status, state, passwordMode, onClose, onChanged }) {
  const shutdown = mode === "shutdown";
  const lab = useLabWindow(), { data, act } = lab;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState(null);     // maintenanceOutcome(): what failed
  const [held, setHeld] = useState(null);           // the plan of the request that runs; the readings change meanwhile
  const [seconds, setSeconds] = useState(0);
  const panelRef = useRef(null), passwordRef = useRef(null), reasonRef = useRef(null), cancelRef = useRef(null);
  const mounted = useRef(true);
  const busyRef = useRef(false);

  const name = device?.name || "This PDU";
  const plan = held || maintenancePlan({ mode, status, state, keep: (shutdown && data?.maintenance?.protected?.[device?.id]) || [] });
  const { named, drawing, quiet } = planGroups(plan.switching);
  const unnamed = shutdown ? quiet : [...drawing, ...quiet];
  const cut = shutdown ? named.map(o => o.label).filter(isServerLabel) : [];
  const unavailable = passwordMode === "unavailable";
  // Without a reading nothing can be switched off, and the server would refuse anyway.
  const unreachable = shutdown && status?.reachable === false && !busy;
  const unprotected = shutdown && data?.maintenance?.protection === "invalid";
  // Somebody else shut it down or restored it while this was open.
  const late = !busy && !outcome && (shutdown ? !!state : !state);
  const disabled = shutdown && device?.enabled === false && !busy;      // an Admin disabled it meanwhile; Restore still works
  const blocked = unavailable || unreachable || unprotected || late || disabled;
  const wrong = late ? "" : error;                  // the last try's error means nothing once somebody else did it

  function clearPassword() {
    if (passwordRef.current) passwordRef.current.value = "";
  }

  function close() {
    if (busyRef.current) return;
    clearPassword();
    onClose();
  }

  useDialogFocus(panelRef, { initialRef: blocked ? cancelRef : shutdown ? reasonRef : passwordRef, busyRef, onEscape: close });
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!busy) return undefined;
    setSeconds(0);
    const timer = setInterval(() => setSeconds(s => s + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  // After a refusal the cursor is where the correction goes.
  useEffect(() => {
    if (busy || !error || outcome) return;
    (blocked ? cancelRef : passwordRef).current?.focus();
  }, [busy]);                                       // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e) {
    e.preventDefault();
    if (busyRef.current || blocked || !device) return;
    const trimmed = reason.trim();
    if (shutdown && (trimmed.length < 1 || trimmed.length > 200)) {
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
    setHeld(plan);
    setBusy(true);
    setError("");
    try {
      const result = shutdown
        ? await api.maintenanceShutdown(device.id, password, trimmed)
        : await api.maintenanceRestore(device.id, password);
      onChanged?.();
      if (!mounted.current) return;
      const failed = maintenanceOutcome(result), n = (result?.results || []).length;
      if (failed) { setOutcome(failed); return; }
      act?.toast?.(shutdown ? `${name} is in maintenance. ${n ? `${count(n)} switched off.` : "No outlet was on."}` : `${name} is restored. ${n ? `${count(n)} switched on.` : "Nothing had to be switched on."}`);
      busyRef.current = false;
      onClose();
    } catch (err) {
      if ([403, 409, 502].includes(err.status)) onChanged?.();
      if (!mounted.current) return;
      setHeld(null);
      setError(err.detail || FALLBACK_ERRORS[err.status] || "The request failed. Check the connection and try again.");
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const title = shutdown ? "Shut down all outlets" : "Restore power";
  const done = busy ? doneSoFar(status, plan.switching, mode) : 0;
  const labels = new Map([...(status?.outlets || []), ...plan.switching].map(o => [o.number, o]));

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="maint-dialog-title" aria-describedby="maint-dialog-desc" aria-busy={busy || undefined}
        tabIndex={-1} className="racks-dialog racks-dialog-wide dlg" data-dialog="maintenance">
        <div className="dlg-head">
          <h2 id="maint-dialog-title" className="racks-dialog-title">{title}</h2>
          <IconBtn kind="quiet" icon="close" label="Close" className="dlg-x" disabled={busy} onClick={close}/>
          <p className="dlg-sub"><b className="md-pdu" dir="auto">{device?.name || "Unknown PDU"}</b>{[rackLabel(device?.rack), device?.model].filter(Boolean).map(text => `, ${text}`).join("")}</p>
        </div>

        {outcome ? <>
          <div id="maint-dialog-desc" className="dlg-body">
            <p role="status" className="dlg-note" data-tone="warn">
              {outcome.unchecked ? `${name} did not answer when its outlets were read again, so nothing is confirmed.` : `${count(outcome.ok)} switched.`}
              {outcome.failed.length > 0 && ` ${outcome.failed.length} ${outcome.unchecked ? "not confirmed" : "failed"}: ${outcome.failed.map(n => outletText(labels.get(n) || { number: n })).join(", ")}.`}
            </p>
            <p className="racks-dialog-note">
              {shutdown ? "The failed outlets may still be powered. The PDU is in maintenance now; each outlet can still be switched off by itself."
                : "The PDU stays in maintenance until every outlet is restored. Try Restore power again."}
            </p>
          </div>
          <footer className="dlg-foot">
            <button type="button" autoFocus={shutdown} className={cx("racks-btn", shutdown && "racks-btn-primary")} onClick={onClose}>Close</button>
            {!shutdown && <button type="button" autoFocus className="racks-btn racks-btn-primary" onClick={() => { setOutcome(null); setHeld(null); setError(""); requestAnimationFrame(() => passwordRef.current?.focus()); }}>Try again</button>}
          </footer>
        </> : <form onSubmit={submit} noValidate>
          <div className="dlg-body">
            <div id="maint-dialog-desc">
              {late ? <p role="alert" className="dlg-note" data-tone="warn">{shutdown
                ? `${name} is in maintenance already, since ${shortTime(state.started_at)}${state.started_by ? ` by ${state.started_by}` : ""}. Close this and use Restore power.`
                : `${name} is not in maintenance any more: its outlets were restored.`}</p>
              : disabled ? <p role="alert" className="dlg-note" data-tone="warn">{name} is disabled in Lab Manager, so its outlets are not switched off. An Admin can enable it in its window.</p>
              : unreachable ? <p role="alert" className="dlg-note" data-tone="warn">This PDU does not answer, so its outlet states are unknown and no outlet can be switched off. Try again when it answers.</p>
              : unprotected ? <p role="alert" className="dlg-note" data-tone="warn">The server's list of protected outlets has an error in it, so no outlet can be switched off. Ask an administrator to correct it (POWER_PROTECTED_OUTLETS).</p>
              : shutdown && plan.total === 0 ? <p className="dlg-note" data-tone="warn">Outlet states are not loaded. The server reads them live and switches off only the outlets that are on.</p>
              : <p className="md-now">{planSentence(plan, mode, outletText)}</p>}
              {!late && !shutdown && state && <p className="racks-dialog-note" dir="auto">In maintenance since {shortTime(state.started_at)}{state.started_by ? ` by ${state.started_by}` : ""}{state.reason ? `: ${state.reason}` : ""}</p>}
              {!blocked && plan.switching.length > 1 && <p className="racks-dialog-note">One after the other, the lowest number first; a slow PDU needs up to a minute.{shutdown && " Restore power switches exactly these outlets on again."}</p>}
              {!late && !unreachable && plan.uncertain.length > 0 && <p role="alert" className="dlg-note" data-tone="warn">{uncertainOutletText(plan.uncertain)}</p>}
              {!late && !unreachable && named.length > 0 && <>
                <h3 className="dlg-h">{shutdown ? "These lose power" : "These get power again"}</h3>
                <ul className="md-list">{named.map(o => <li key={o.number}><i>{o.number}</i><b dir="auto" className="k-cut" title={o.label}>{o.label}</b><span>{shutdown && o.watts != null ? `${Math.round(o.watts)} W` : ""}</span></li>)}</ul>
              </>}
              {!late && !unreachable && cut.length > 0 && <SshNotices lab={lab} names={cut}/>}
              {!late && !shutdown && <StartNotices lab={lab} names={named.map(o => o.label).filter(isServerLabel)}/>}
              {!late && !unreachable && shutdown && drawing.length > 0 && <p className="racks-dialog-note k-warn">{drawing.length === 1 ? "1 outlet without a name draws power and loses it too" : `${drawing.length} outlets without a name draw power and lose it too`}: {drawing.map(o => `${o.number} (${Math.round(o.watts)} W)`).join(", ")}.</p>}
              {!late && !unreachable && unnamed.length > 0 && <p className="racks-dialog-note k-dim">{count(unnamed.length)} without a name{shutdown ? " and without load" : ""} {unnamed.length === 1 ? "is" : "are"} switched as well.</p>}
            </div>

            {unavailable && <p role="alert" className="dlg-note" data-tone="warn">Maintenance actions require a configured password. Ask a lab administrator to enable accounts or set the Lab Manager password.</p>}

            <div className="md-fields">
              {shutdown && <label className="k-field"><span>Reason</span>
                <input ref={reasonRef} className="k-in" dir="auto" value={reason} onChange={e => setReason(e.target.value)} required maxLength={200} disabled={busy || blocked} placeholder="e.g. Rack rewiring" autoComplete="off"/>
              </label>}
              <label className="k-field"><span>{passwordLabel(passwordMode)}</span>
                <input ref={passwordRef} className="k-in" type="password" name="maintenance-password" autoComplete="current-password" required maxLength={256} disabled={busy || blocked}
                  aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? "maint-dialog-error" : undefined}/>
              </label>
            </div>

            {wrong && <p id="maint-dialog-error" role="alert" className="racks-dialog-error">{wrong}</p>}
            {busy && <p role="status" className="dlg-note md-run">Switching {count(plan.switching.length)} {shutdown ? "off" : "on"}, one after the other. Leave this open until it is done.
              <span aria-hidden="true">{done > 0 && `${done} of ${plan.switching.length} ${shutdown ? "off" : "on"}, `}{seconds} s</span></p>}
          </div>
          <footer className="dlg-foot">
            <button ref={cancelRef} type="button" className="racks-btn" disabled={busy} onClick={close}>Cancel</button>
            <button type="submit" className={cx("racks-btn", shutdown ? "racks-btn-danger" : "racks-btn-primary")} disabled={busy || blocked}>{busy ? (shutdown ? "Switching off" : "Restoring") : title}</button>
          </footer>
        </form>}
      </section>
    </div>
  );
}
