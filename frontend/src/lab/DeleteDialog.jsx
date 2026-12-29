// The one delete dialog (v2 spec §D.2) for one item or many: servers, PDUs, KVMs, racks, units, cooling units and 3D-only
// records. The provider mounts it for act.openDelete(targets, { options, onDone }).
// Props: { targets: [{ kind, id }], options?: {}, onClose(), onDone(result) }   z-[60], data-dialog="delete"
//
// It opens with the question, then the signs of life of what is deleted, then what changes with it, read from a dry run
// (POST /api/lab/delete); what only gets cleaned up behind the scenes is one click further. In a bulk delete the items
// with signs of life start unticked. Blockers keep Delete disabled. One item without signs of life is a red button that
// names it; one with signs of life asks for its name, several ask for their number, typed beside the buttons. A 409 for
// a changed plan runs the preview again and keeps the options. After the delete the open window closes and the
// provider's toast offers Undo (the batch is restored when nothing blocks it).
//
// Kinds on the wire: server (identity key), device (PDU / KVM id), rack (rack name), unit (rack item id), cooling
// (cooling unit id), twin (lab-data.json id). A window's "dev" target is a device here. Words: deleteText.js.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyDelete, previewDelete, undoDelete } from "../api/labDelete.js";
import { assignedOf } from "../api/assignments.js";
import { restoredResult } from "../equipment/pastModel.js";
import DialogFrame from "../server/DialogFrame.jsx";
import { notRead } from "../server/sshWords.js";
import { TWIN_ENABLED } from "../twinLinks.js";
import { Btn, Icon } from "../ui/kit.jsx";
import { findUnit } from "../units/unitModel.js";
import { unitWhere } from "../units/unitText.js";
import { useLabWindow } from "../window/labWindowContext.js";
import { otherModalOpen } from "../window/useWindowFocus.js";
import { parseWindow } from "../window/windowUrl.js";
import { MAX_REASON, applyOrRepreview, confirmRule, confirmed, defaultOptions, groupPlan, hasEvidence, initialSelection,
  optionsFor, targetKey, undoText } from "./deletePlan.js";
import { changeRows, deleteTitle, deleteWords, kindWord, offered, optionWords, refusedWords, restoreWords, screenWords } from "./deleteText.js";
import "./deleteDialog.css";

const KIND = { dev: "device" };
const normalize = targets => (Array.isArray(targets) ? targets : [targets]).filter(t => t && t.kind && t.id != null)
  .map(t => ({ kind: KIND[t.kind] || t.kind, id: String(t.id) }));
// What tells an item from another one of its name, from the lists the page has: a unit's S/N and place, who has a server.
function aboutItem(item, data) {
  if (item.kind === "server") { const has = assignedOf(data?.assigned, item.id); return has ? [has.brief] : []; }
  const found = item.kind === "unit" ? findUnit(data?.rackItems, item.id) : null;
  return found ? [found.item.serial_number && `S/N ${found.item.serial_number}`, unitWhere(found.item, found.rack)].filter(Boolean) : [];
}
// While the 3D view is switched off, what a delete does to its records is a detail.
const DETAIL_OPTIONS = TWIN_ENABLED ? [] : ["twin_records", "twin_frame"];

export default function DeleteDialog({ targets = [], options: given = null, onClose, onDone }) {
  const lab = useLabWindow();
  const { act, can } = lab;
  const all = useMemo(() => normalize(targets), [targets]);
  const bulk = all.length > 1;
  const [options, setOptions] = useState(() => defaultOptions(all, given));
  const [selected, setSelected] = useState(null);        // Set of target keys, or null until the first preview
  const [first, setFirst] = useState(null);              // the first preview: every target's name and evidence
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const cancelRef = useRef(null);
  const seq = useRef(0);

  const chosen = useMemo(() => (selected ? all.filter(t => selected.has(targetKey(t))) : all), [all, selected]);
  const preview = useCallback(async (list, opts) => {
    const turn = ++seq.current;
    setLoading(true);
    try {
      const fresh = list.length ? await previewDelete(list, opts) : null;
      if (turn !== seq.current) return null;
      setPlan(fresh);
      setError("");
      return fresh;
    } catch (e) {
      if (turn === seq.current) { setPlan(null); setError(deleteWords(e.message || "What this deletes could not be read.")); }
      return null;
    } finally {
      if (turn === seq.current) setLoading(false);
    }
  }, []);

  // The first preview covers every target (their names and evidence); a bulk preview then unticks the ones with evidence.
  const start = useCallback(async () => {
    const fresh = await preview(all, options);
    if (!fresh) return;
    setFirst(fresh);
    const ticked = initialSelection(fresh.items);
    setSelected(ticked);
    if (ticked.size !== all.length) await preview(all.filter(t => ticked.has(targetKey(t))), options);
  }, [all, options, preview]);
  useEffect(() => { start(); return () => { seq.current++; }; }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const repreview = (nextSelected, nextOptions) => {
    setTyped("");
    preview(all.filter(t => nextSelected.has(targetKey(t))), nextOptions);
  };
  const toggle = key => {
    if (busyRef.current) return;
    const next = new Set(selected || []);
    if (next.has(key)) next.delete(key); else next.add(key);
    setSelected(next);
    repreview(next, options);
  };
  const setOption = (name, value) => {
    if (busyRef.current) return;
    const next = { ...options, [name]: value };
    setOptions(next);
    repreview(selected || new Set(all.map(targetKey)), next);
  };

  const shown = groupPlan(plan), servers = lab.data?.locations?.servers;
  const changes = useMemo(() => changeRows(plan, id => (servers || []).find(s => String(s.name).toLowerCase() === id)?.name || id), [plan, servers]);
  const deleting = shown.items;
  // One item is shown as the newest preview knows it; in a list the first preview has every row, ticked or not.
  const rows = ((!bulk && deleting.length ? deleting : first?.items) || []).map(item => ({ ...item, key: targetKey(item), info: [...aboutItem(item, lab.data), ...(item.info || [])] }));
  const rule = deleting.length ? confirmRule(deleting) : null;
  const blocked = shown.blockers.length > 0;
  const ready = !!plan && !loading && !blocked && deleting.length > 0 && confirmed(rule, typed);
  const optionList = plan ? optionsFor(chosen, plan, can, options).filter(o => offered(o, plan)) : [];
  const plainOptions = optionList.filter(o => !DETAIL_OPTIONS.includes(o.name)), detailOptions = optionList.filter(o => DETAIL_OPTIONS.includes(o.name));
  const screens = screenWords(shown.screens.filter(s => TWIN_ENABLED || s !== "3D twin"));
  const alive = rows.some(hasEvidence), laterCount = changes.later.reduce((n, g) => n + g.lines.length, 0);
  // Whether somebody has them is part of the question: when that list was not read, it says so.
  const unread = rows.some(item => item.kind === "server") ? notRead({ data: { assigned: lab.data?.assigned }, errors: lab.errors }, bulk) : "";
  const deviceOf = item => (lab.data?.devices || []).find(d => d.id === item.id);

  async function confirm() {
    if (!ready || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    const outcome = await applyOrRepreview({ applyDelete, previewDelete }, { targets: chosen, options, plan, reason: reason.trim() });
    busyRef.current = false; setBusy(false);
    if (outcome.plan) { setPlan(outcome.plan); setTyped(""); }
    if (outcome.error) { setError(outcome.plan ? refusedWords(outcome.plan) : deleteWords(outcome.error)); return; }
    const result = outcome.result;
    const batch = result?.batch?.id;
    const was = lab.current, tab = () => new URLSearchParams(window.location.search).get("tab"), here = tab();
    if (was) lab.close();
    act.showResult?.(`delete:${batch}`, { title: undoText(result), lines: groupPlan(result).also.flatMap(g => g.rows).slice(0, 12) });
    act.toast(undoText(result), {
      about: `delete:${batch}`,
      undo: batch ? async () => {
        try {
          const undone = await undoDelete(batch);
          if (undone.restored) {
            const { text, lost } = restoredResult(undone.plan);
            act.toast(deleteWords([text, ...lost].join(" ")), lost.length ? { timeout: 15000 } : {});
            window.dispatchEvent(new Event("dcim-removed-servers"));
            await act.reload?.();
            // What was open shows it again, so its place and its owner can be given back at once: not on another page, nor over
            // what was opened since. Of several units on a floor it is the one that came back.
            const only = chosen.length === 1 ? chosen[0] : null, unit = only?.kind === "unit" ? only.id : only?.kind === "cooling" ? `cooling:${only.id}` : was?.unit;
            if (was && here === tab() && !parseWindow(window.location.search) && !otherModalOpen(null)) act.open({ kind: was.kind, id: was.id, unit });
            return;
          }
          act.toast(`Nothing was restored: ${deleteWords(undone.plan.blockers[0]?.text || "something blocks it.")} The delete stays in Equipment, Deleted.`, { tone: "error" });
        } catch (e) {
          act.toast(`Nothing was restored: ${deleteWords(e.message)}`, { tone: "error" });
        }
        act.reload?.();
      } : null,
    });
    onDone?.(result);
  }

  const option = o => (o.type === "radio"
    ? <div key={o.name} role="radiogroup" aria-label={o.label} className="dl-choice" data-option={o.name}><span>{o.label}</span>
        {o.choices.map(([value, text]) => <label key={value} className="dlg-check"><input type="radio" name={`lab-delete-${o.name}`} value={value} checked={o.value === value} onChange={() => setOption(o.name, value)}/>{text}</label>)}</div>
    : <label key={o.name} className="dlg-check" data-option={o.name}><input type="checkbox" checked={o.value} onChange={e => setOption(o.name, e.target.checked)}/><span>{optionWords(o, bulk)}</span></label>);
  const table = (groups, extra = null) => (groups.length > 0 || extra) && <dl className="dl-rows" data-list="also" data-old={loading || undefined}>
    {groups.map(g => <div key={g.key} data-group={g.key}><dt>{g.what}</dt><dd>{g.lines.map((text, i) => <p key={i} dir="auto">{text}</p>)}</dd></div>)}{extra}</dl>;

  return <DialogFrame data-dialog="delete" role="alertdialog" wide className="lab-delete" aria-busy={loading || busy} initialRef={cancelRef} busyRef={busyRef} onClose={onClose}
    title={deleteTitle(all.length, selected ? chosen.length : all.length, rows[0]?.name)} sub={restoreWords(selected ? chosen : all, plan)}
    error={error || null} actions={<>
      {rule && rule.mode !== "button" && !blocked && <div className="k-field">
        <label htmlFor="lab-delete-confirm" dir="auto">{rule.prompt}</label>
        <input id="lab-delete-confirm" className="k-in" value={typed} disabled={busy || loading} dir="auto" autoComplete="off" autoCapitalize="off" spellCheck={false} data-confirm={rule.mode}
          onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === "Enter") confirm(); }}/>
      </div>}
      <Btn ref={cancelRef} disabled={busy} onClick={onClose}>Cancel</Btn>
      {error && !plan && !loading && <Btn data-action="read-again" onClick={() => { cancelRef.current?.focus(); if (first) repreview(selected, options); else start(); }}>Try again</Btn>}
      <Btn kind="danger" data-action="delete" disabled={!ready || busy} title={blocked ? "First take care of what blocks it" : undefined} onClick={e => { if (e.detail < 2) confirm(); }}>
        {busy ? "Deleting" : rule && rule.label.length <= 36 ? rule.label : "Delete"}</Btn></>}>
    {!first && loading && <p className="k-dim" role="status">Checking what this deletes</p>}
    {first && <>
      {unread && <p className="k-warn">{unread}</p>}
      {bulk && alive && <p className="k-dim">What still shows signs of life is not ticked.</p>}
      {bulk ? <ul className="dl-items" data-list="items">{rows.map(item => {
        const on = !selected || selected.has(item.key);
        return <li key={item.key} data-item={item.key} data-selected={on ? "true" : "false"}>
          <label><input type="checkbox" checked={on} disabled={busy} onChange={() => toggle(item.key)}/><b dir="auto">{item.name}</b><span>{kindWord(item, deviceOf(item))}</span></label>
          {hasEvidence(item) && <ul className="k-bad" data-evidence="">{item.evidence.map(text => <li key={text} dir="auto">{deleteWords(text)}</li>)}</ul>}
          {item.info?.length > 0 && <p className="k-dim" dir="auto">{item.info.map(deleteWords).join(", ")}</p>}
        </li>;
      })}</ul> : rows.map(item => <div key={item.key} data-list="items" data-item={item.key} data-selected="true">
        {hasEvidence(item) && <div className="dlg-note dl-note" data-tone="bad" data-evidence=""><b><bdi>{item.name}</bdi> is still in use</b><ul>{item.evidence.map(text => <li key={text} dir="auto">{deleteWords(text)}</li>)}</ul></div>}
        {item.info?.length > 0 && <p className="k-dim" dir="auto">{item.info.map(deleteWords).join(", ")}</p>}
      </div>)}
      {bulk && !chosen.length && !loading && <p className="k-warn" role="status">Tick at least one item to delete.</p>}
      {blocked && <div className="dlg-note dl-note" data-tone="bad" data-list="blockers" role="alert"><b>This cannot be deleted now</b><ul>{shown.blockers.map(text => <li key={text} dir="auto">{deleteWords(text)}</li>)}</ul></div>}
      {table(changes.main, screens && <div data-list="screens"><dt>Disappears from</dt><dd>{screens}</dd></div>)}
      {plainOptions.length > 0 && <fieldset className="dl-options" disabled={busy}><legend className="k-sr">Options</legend>{plainOptions.map(option)}</fieldset>}
      {(laterCount > 0 || detailOptions.length > 0) && <>
        <Btn kind="quiet" size="sm" className="dl-more" aria-expanded={more} data-action="delete-details" onClick={() => setMore(m => !m)}>{more ? "Hide the smaller changes" : `Show ${laterCount ? `${laterCount} smaller change${laterCount > 1 ? "s" : ""}` : "the smaller changes"}`}<Icon name="down" size={14}/></Btn>
        {more && <>{table(changes.later)}
          {detailOptions.length > 0 && <fieldset className="dl-options" disabled={busy}><legend className="k-sr">Options for the 3D records</legend>{detailOptions.map(option)}</fieldset>}</>}
      </>}
      <div className="k-field dl-why"><label htmlFor="lab-delete-reason">Reason, optional</label>
        <input id="lab-delete-reason" className="k-in" value={reason} maxLength={MAX_REASON} disabled={busy} dir="auto" placeholder="For example: returned to the vendor" onChange={e => setReason(e.target.value)}/></div>
      <p className="k-sr" role="status">{loading ? "Checking again" : ""}</p>
    </>}
  </DialogFrame>;
}
