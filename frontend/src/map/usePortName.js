// One outlet or console port named in its place. The typed name is saved for this one port together with the name it had
// when the form opened (api.setDirectLabel), so a name that somebody else saves meanwhile is said and never replaced
// unseen. What the name does to the lab is said before it is saved (portName.js). A server that gets a name nobody has is
// asked about first, as in the device's window: everywhere, or only here.
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api/client.js";
import { chooseRenames, knownIdentities, renameCandidates, serverName } from "../api/renameEverywhere.js";
import { useRenameEverywhere } from "../components/RenameEverywhereDialog.jsx";
import { saveNotice } from "../deviceNames.js";
import { useLabWindow } from "../window/labWindowContext.js";
import { nowNamed, portNameEffect, undoPortName } from "./portName.js";

// device: { id, kind, name, device } (mapModel.js); n: its outlet or port; what: "outlet" | "port"; label: the name shown.
export default function usePortName({ device, n, what, label, byKey }) {
  const { act, data } = useLabWindow();
  const { ask, dialog } = useRenameEverywhere(what);
  const [edit, setEdit] = useState(null);           // { draft, label, saved, over }: the typed name, the names it started from; over: that it replaces a newer one was said
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef(null), button = useRef(null);
  const known = (data.devices || []).find(d => d.id === device.id) || device.device;
  const saved = String(known?.labels?.[String(n)] ?? ""), where = `${device.name} ${what} ${n}`;
  const newest = useRef(null);
  newest.current = { saved, label };
  const open = !!edit;
  useEffect(() => { if (open) { input.current?.focus({ preventScroll: true }); input.current?.select(); } }, [open]);
  // Nothing typed yet: a name saved elsewhere simply appears. Typed text stays, and a line says what changed.
  const moved = open && saved !== edit.saved;
  useEffect(() => { if (open && !busy && edit.draft === edit.label && (moved || label !== edit.label)) setEdit({ draft: label, label, saved, over: false }); }, [open, moved, label]);   // eslint-disable-line react-hooks/exhaustive-deps
  const effect = open ? portNameEffect({ byKey, device: { id: device.id, kind: what === "outlet" ? "pdu" : "kvm" }, n, now: label, next: edit.draft, removed: data.removed?.servers }) : null;

  const refresh = () => Promise.all([act.app.refresh(), act.reload(["devices", "layout"])]);
  async function put(name, expected) {
    const answer = await act.during(() => api.setDirectLabel(device.id, n, name, expected));
    await refresh();
    return answer;
  }
  const start = () => { setError(""); setEdit({ draft: label, label, saved, over: false }); };
  const stop = () => { if (!busy) { setError(""); setEdit(null); } };
  const again = () => input.current?.focus({ preventScroll: true });
  async function save(e) {
    e?.preventDefault?.();
    const next = edit.draft.trim();
    if (busy || effect?.refused) return;
    if (next === label.trim()) { stop(); return; }
    // The name changed elsewhere after the form opened: this press only says so, the next one replaces it.
    if (moved) { setEdit(old => ({ ...old, label, saved, over: true })); again(); return; }
    setBusy(true); setError("");
    try {
      const groups = renameCandidates([{ port: String(n), before: label, after: next }], knownIdentities(data.devices));
      const chosen = await chooseRenames(groups, g => api.renameOpt(g.old_name, g.new_name, { dryRun: true }), ask);
      if (!chosen) { setBusy(false); again(); return; }          // Cancel: nothing is saved and the text stays
      if (chosen.length) {
        const [{ group, preview }] = chosen;
        await act.during(() => api.renameOpt(group.old_name, group.new_name, { planRevision: preview.plan_revision }));
        await refresh();
        act.toast(`${serverName(group.old_name)} is named ${serverName(group.new_name)} everywhere.`);
      } else {
        const sent = notSent(await put(next, edit.saved)), old = undoPortName({ what, n, saved: edit.saved, shown: edit.label, next });
        const undo = async () => {
          try { await put(old.label, old.expected); act.toast(`${where} ${edit.label ? "has its old name" : "has no name"} again.`); }
          catch (err) { act.toast(`Not undone: ${errorMessage(err)}`, { tone: "error" }); }
        };
        act.toast(`${next ? `${where} is named ${next}.` : `The name of ${where} is cleared.`}${sent}`, { undo });
      }
      setBusy(false); setEdit(null);
    } catch (err) {
      if (err?.status === 409) {
        await refresh().catch(() => {});
        await new Promise(done => { setTimeout(done, 0); });    // the newest names are drawn, so newest.current has them
        const now = newest.current;
        if (now.saved !== edit.saved) setEdit(old => old && { ...old, label: now.label, saved: now.saved, over: true });
        else setError(`Nothing was saved: ${errorMessage(err)}`);
      } else setError(`Nothing was saved: ${errorMessage(err)}`);
      setBusy(false); again();
    }
  }

  const changed = moved || edit?.over ? `${what === "outlet" ? "Outlet" : "Port"} ${n} ${nowNamed(saved || label)} now; it was changed in another session.${edit.over && !moved ? " Save again to replace that." : ""}` : "";
  const note = !open ? "" : error || [changed, effect?.text].filter(Boolean).join(" ");
  return {
    open, busy, start, stop, dialog, where, note, tone: error || effect?.refused ? "bad" : changed || effect ? "warn" : null, alert: !!error, refused: !!effect?.refused, button: busy ? "Saving" : effect?.button || "Save",
    form: { onSubmit: save, onKeyDown: e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); stop(); } } },
    // Read only, not disabled, while it is saved: a disabled field loses the focus. Enter does not save what needs a second look.
    field: { ref: input, value: edit?.draft ?? "", readOnly: busy, dir: "auto", maxLength: 200, autoComplete: "off", spellCheck: false, "aria-invalid": error || effect?.refused ? true : undefined,
      onChange: e => { setError(""); setEdit(old => old && { ...old, draft: e.target.value }); }, onKeyDown: e => { if (e.key === "Enter" && effect?.sure && !e.nativeEvent.isComposing) { e.preventDefault(); button.current?.focus(); } } },
    save: { ref: button, type: "submit", disabled: busy || !!effect?.refused },
  };
}

// Only a name that did not reach the device itself is worth a word; where names are not sent at all, nothing is said.
function notSent(answer) {
  const sent = saveNotice(answer?.device_names, answer?.device_names_reason);
  return sent?.tone === "warn" ? ` ${sent.text}.` : "";
}
