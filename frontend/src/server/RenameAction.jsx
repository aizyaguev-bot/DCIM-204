// Rename (one-place spec v1 §1.6, WP-2; Operator): in the window's More and in the details band. The dialog asks for the
// new name; what it changes is read while it is typed (POST /api/devices/rename-opt, dry_run: every PDU outlet and KVM
// port of the server, its rack layout, ping monitor and owner) and shown under it, and Rename saves exactly that
// (the preview's plan_revision). A name that is already a server (409 "… already exists") offers "Swap with <name>"
// (act.openMove({ mode: "swap", swapWith })). After the rename the window reloads the lab data and moves to the new key
// (act.rekey) in the same render, so it never shows "No longer in the lab". Export shape: window/CONTRACT.md.
import { useEffect, useId, useRef, useState } from "react";
import { api, errorMessage } from "../api/client.js";
import { Btn } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import DialogFrame from "./DialogFrame.jsx";
import { pinWords, renameRows } from "./moveText.js";
import { NowAfter, ReadAgain, useLastPlan } from "./placeParts.jsx";
import { checkRename, existingServer, renameFrom, renameResult } from "./serverIdentity.js";
import { windowKey } from "./serverKey.js";

function RenameDialog({ record, act, close }) {
  const lab = useLabWindow();
  const from = renameFrom(record);
  const [name, setName] = useState(from);
  const [answer, setAnswer] = useState({ name: "", plan: null });   // the preview, and the name it is of
  const [refusal, setRefusal] = useState({ text: "", exists: null });   // why it was refused; exists: { key, name } of the server that has the name; unread: what it changes could not be read
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const inputRef = useRef(null), nameId = useId();
  useEffect(() => { inputRef.current?.select(); }, []);
  const typed = name.trim(), checked = checkRename(record, name);
  const plan = typed && answer.name === typed ? answer.plan : null, shown = useLastPlan(plan);

  // ── what the name typed now would change ──
  useEffect(() => {
    if (checked.error || busyRef.current) return;
    let alive = true;
    const timer = setTimeout(() => {
      api.renameOpt(from, checked.name, { dryRun: true })
        .then(next => { if (alive) setAnswer({ name: checked.name, plan: next }); })
        .catch(err => {
          if (!alive) return;
          const exists = existingServer(err, checked.name);
          setAnswer({ name: "", plan: null });
          setRefusal({ exists, unread: !exists, text: exists ? `${exists.name} already exists. Swap the two servers instead, or choose another name.` : errorMessage(err) });
        });
    }, 300);
    return () => { alive = false; clearTimeout(timer); };
  }, [typed, again]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function apply() {
    if (busyRef.current || checked.error || !plan) return;
    busyRef.current = true; setBusy(true); setRefusal({ text: "", exists: null });
    try {
      // The live reload waits until the window has moved to the new key. What the window reads is shown together with the
      // new key, in one render, so it never shows "No longer in the lab" in between.
      await act.during(async () => {
        await api.renameOpt(from, checked.name, { planRevision: plan.plan_revision });
        await lab.reload(["devices", "use"], { together: true });
        lab.act.showResult(checked.key, renameResult(plan, from, checked.name));
        act.toast(`Renamed ${from} to ${checked.name}.`);
        close();
        act.rekey(checked.key);
      });
    } catch (err) {
      busyRef.current = false; setBusy(false);
      const exists = existingServer(err, checked.name);
      const stale = err?.status === 409 && !/already exists/.test(String(err.detail || ""));
      setRefusal({ exists, text: exists ? `${exists.name} already exists now. Swap the two servers instead, or choose another name.`
        : stale ? `${errorMessage(err)} What changes is read again below.` : errorMessage(err) });
      // The labels, layout, monitor or owner changed since the preview (plan_revision): preview again, the name kept.
      if (stale) { setAnswer({ name: "", plan: null }); setAgain(n => n + 1); }
      return;
    }
    busyRef.current = false;
    lab.reload();   // owners, switch ports and the monitor under the new name
  }

  const same = typed === from, problem = same ? "" : checked.error || "";
  const pinned = (shown?.layout || []).filter(e => e?.before == null).map(e => ({ key: windowKey(e?.after), id: String(e?.after ?? "") })).filter(e => e.key !== checked.key);
  const pins = pinWords(pinned.map(e => lab.servers.find(s => s.key === e.key)?.name || e.id));
  return <DialogFrame data-dialog="rename" title={<>Rename <bdi>{from}</bdi></>} busyRef={busyRef} initialRef={inputRef} onClose={close} onSubmit={apply}
    sub="Its outlets, its console port, its place, its ping monitor and its owner follow the new name."
    error={refusal.unread ? <ReadAgain onAgain={() => { inputRef.current?.focus(); setRefusal({ text: "", exists: null }); setAgain(n => n + 1); }}>{refusal.text}</ReadAgain> : refusal.text ? <>{refusal.text}{refusal.exists && <p><Btn size="sm" icon="swap" data-action="swap-with" onClick={() => act.openMove({ mode: "swap", swapWith: refusal.exists.key })}>Swap with {refusal.exists.name}</Btn></p>}</> : null}
    actions={<><Btn disabled={busy} onClick={close}>Cancel</Btn><Btn type="submit" kind="go" data-action="apply-rename" disabled={busy || !plan}>{busy ? "Renaming" : "Rename"}</Btn></>}>
    <div className="k-field"><label htmlFor={nameId}>New name</label>
      <input id={nameId} ref={inputRef} className="k-in" dir="auto" value={name} maxLength={200} autoComplete="off" spellCheck={false} disabled={busy}
        aria-invalid={problem || refusal.exists ? true : undefined} aria-describedby={problem ? `${nameId}-says` : undefined} onChange={e => { setName(e.target.value); setRefusal({ text: "", exists: null }); }}/>
      {problem && <small id={`${nameId}-says`} className="k-bad" role="alert" dir="auto">{problem}</small>}</div>
    <div data-rename-preview="" aria-live="polite">
      {!same && !problem && (shown ? <NowAfter wide busy={!plan} only={record.key} groups={[{ key: record.key, name: from, rows: renameRows(shown) }]}/>
        : !refusal.text && <p className="k-dim pl-line" role="status">Checking what changes</p>)}
      {!same && !problem && plan && pins && <p className="pl-line" dir="auto">{pins}</p>}
    </div>
  </DialogFrame>;
}

function Dialogs({ dialog, record, can, act, close }) {
  if (dialog?.type !== "rename" || !can.operate) return null;
  return <RenameDialog record={record} act={act} close={close}/>;
}

export default { more: () => [], Dialogs, dialogTypes: ["rename"] };
