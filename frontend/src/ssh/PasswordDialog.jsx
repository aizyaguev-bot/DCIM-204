// The question before an SSH action that needs the Admin's password again: make or replace the Lab Manager key, accept or
// confirm a server's host key, end all sessions. The password lives only in its field, which is emptied before the request
// goes out; it never becomes page state.
import { useEffect, useRef, useState } from "react";
import { httpErrorText, sshApi, sshStatusStore } from "../api/ssh";
import { passwordLabel } from "../components/MaintenanceDialog";
import useDialogFocus from "../components/racks/useDialogFocus.js";
import { cx, IconBtn } from "../ui/kit.jsx";
import { Code } from "./parts.jsx";
import { HOST_KEY_CHECK } from "./settingsModel.js";

// dialog: { kind: "generate" | "rotate" | "accept" | "end-sessions", server?, pinned?, fingerprint? }, as it was when the
// dialog opened: a later refresh cannot change which key the Admin agrees to. said: what stands on the page afterwards.
function questionOf({ kind, server, pinned = "", fingerprint = "" }) {
  if (kind === "end-sessions") return {
    title: "End all SSH sessions", danger: true, confirm: "End sessions", working: "Ending",
    text: <p>Every open SSH terminal closes within about 30 seconds. People can reconnect afterwards.</p>,
    send: password => sshApi.endSessions(password), said: "All open SSH sessions were told to end.",
  };
  if (kind === "accept") {
    const changed = !!pinned && pinned !== fingerprint;
    return {
      title: changed ? `Accept the new host key of ${server.name}` : `Confirm the host key of ${server.name}`, danger: changed, confirm: changed ? "Accept new key" : "Confirm key", working: "Saving",
      check: `The fingerprint matches what ${server.name}'s own console shows`,
      text: <>
        {changed ? <p>{server.name} now presents a different host key. Accept it only if the server was legitimately reinstalled <b>and</b> the new fingerprint matches its console. Otherwise someone may be intercepting the connection.</p>
          : <p>This key was pinned on the first connection and has not been checked yet.</p>}
        <dl className="ss-prints">{changed && <><dt>Pinned key (old)</dt><dd className="k-mono k-dim">{pinned}</dd></>}<dt>{changed ? "Key the server offers now (new)" : "Pinned key"}</dt><dd className="k-mono">{fingerprint}</dd></dl>
        <p>Compare it on the server's console (KVM), not over SSH:</p>
        <Code text={HOST_KEY_CHECK} label="Command that prints the server's host key fingerprints"/></>,
      send: password => sshApi.acceptHostKey(server.key, password, fingerprint, pinned), said: changed ? `The new host key of ${server.name} is now trusted.` : `The host key of ${server.name} is confirmed.`,
    };
  }
  if (kind === "rotate") return {
    title: "Replace the SSH key", danger: true, confirm: "Replace key", working: "Generating", check: <>Replace the key <span className="k-mono">{fingerprint || "shown on this page"}</span></>, option: "Also end all open SSH sessions now",
    text: <p>The current key stops working on <b>every</b> server. Install the new public key on each server, then remove the old one with the revoke commands this page shows.</p>,
    send: (password, endSessions) => sshApi.generateKey(password, { rotate: true, expectedFingerprint: fingerprint, endSessions }), said: "A new key was generated. Install it on every server and remove the old key with the revoke commands.",
  };
  return {
    title: "Generate the SSH key", danger: false, confirm: "Generate key", working: "Generating",
    text: <p>Lab Manager creates an ed25519 key pair on the VM. The private key stays on the VM; you then install the public key on each allowed server.</p>,
    send: password => sshApi.generateKey(password, {}), said: "The SSH key was generated. Install the public key on each allowed server.",
  };
}

// onDone(said, answer) runs before the dialog closes.
export default function PasswordDialog({ dialog, accountMode, onDone, onClose }) {
  const { title, danger, confirm, working, check, option, text, send, said } = useRef(questionOf(dialog)).current;
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [checked, setChecked] = useState(false), [optionOn, setOptionOn] = useState(false);
  const panelRef = useRef(null), passwordRef = useRef(null), busyRef = useRef(false), mounted = useRef(true);
  const clearPassword = () => { if (passwordRef.current) passwordRef.current.value = ""; };
  const close = () => { if (busyRef.current) return; clearPassword(); onClose(); };
  useDialogFocus(panelRef, { initialRef: passwordRef, busyRef, onEscape: close });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (!busy && error) passwordRef.current?.focus(); }, [busy, error]);

  async function submit(e) {
    e.preventDefault();
    if (busyRef.current) return;
    if (check && !checked) { setError("Tick the confirmation first."); return; }
    const password = passwordRef.current?.value || "";
    if (!password) { setError("Enter the password to confirm."); passwordRef.current?.focus(); return; }
    clearPassword();
    if (password.length > 256) { setError("The password is too long."); return; }
    busyRef.current = true; setBusy(true); setError("");
    try {
      const answer = await send(password, optionOn);
      busyRef.current = false;
      await onDone(said, answer);
      if (mounted.current) onClose();
    } catch (err) {
      if (err.status === 409 || err.status === 412) sshStatusStore.refresh({ force: true });
      if (mounted.current) setError(err.status === 403 && !err.detail ? "Password is incorrect" : httpErrorText(err, { accountMode }));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
    <section ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="ssh-dialog-title" aria-describedby="ssh-dialog-desc" aria-busy={busy || undefined} tabIndex={-1} className="racks-dialog dlg ss-dlg" data-dialog={dialog.kind}>
      <div className="dlg-head"><h2 id="ssh-dialog-title" className="racks-dialog-title">{title}</h2><IconBtn kind="quiet" icon="close" label="Close" className="dlg-x" disabled={busy} onClick={close}/></div>
      <form onSubmit={submit} noValidate>
        <div className="dlg-body">
          <div id="ssh-dialog-desc" className="ss-text">{text}</div>
          {check && <label className="dlg-check"><input type="checkbox" checked={checked} disabled={busy} onChange={e => { setChecked(e.target.checked); setError(""); }}/><span>{check}</span></label>}
          {option && <label className="dlg-check"><input type="checkbox" checked={optionOn} disabled={busy} onChange={e => setOptionOn(e.target.checked)}/><span>{option}</span></label>}
          <label className="k-field ss-pass"><span>{passwordLabel(accountMode === "accounts" ? "account" : "shared")}</span>
            <input ref={passwordRef} className="k-in" type="password" name="ssh-confirm-password" autoComplete="current-password" required maxLength={256} disabled={busy} aria-invalid={error ? "true" : undefined} aria-describedby={error ? "ssh-dialog-error" : undefined}/></label>
          {error && <p id="ssh-dialog-error" role="alert" className="racks-dialog-error">{error}</p>}
        </div>
        <div className="dlg-foot"><button type="button" className="racks-btn" disabled={busy} onClick={close}>Cancel</button>
          <button type="submit" className={cx("racks-btn", danger ? "racks-btn-danger" : "racks-btn-primary")} disabled={busy || (!!check && !checked)}>{busy ? working : confirm}</button></div>
      </form>
    </section>
  </div>;
}
