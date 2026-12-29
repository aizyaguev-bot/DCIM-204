// The Deleted list (show=deleted, Operator and up): what was deleted in the last 90 days, by whom and why, Restore, and
// Delete for good (Admin). Every restore is checked first; what it did not bring back is said at its own line, with a
// way to open what is back. Below it: servers that are removed without a delete in this list (removed before it existed,
// or their delete was deleted for good), and the log of removals (Admin).
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { listDeleted, purgeDeleted, restoreDeleted } from "../api/labDelete.js";
import { restoreServer } from "../api/removedServers.js";
import { legacyRemoved, mayRestore, openEntries } from "../api/serversList.js";
import { useLiveReload } from "../api/useLiveReload.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { windowHref } from "../window/windowUrl.js";
import { Btn, MenuBtn } from "../ui/kit.jsx";
import { many } from "../map/mapModel.js";
import { entryNote, entryTarget, filterDeleted, filterLegacy, keptUntil, nameOf, purgeQuestion, removedNote, restoredResult, timeText, typeWord } from "./pastModel.js";

const LIVE = ["devices", "power", "layout", "inventory", "owners", "removed", "monitoring", "twin"];
const ADMIN = "Only an Admin can restore servers, PDUs, KVMs, racks and cooling units";
const uidOf = e => `${e.kind}:${e.id}`;
const said = b => (typeof b === "string" ? b : b?.text || "");

// onCount({ shown, total }): deletes in the list, for the page's heading and the search box.
export default function DeletedItems({ lab, q, lines, onCount }) {
  const { can, act, data } = lab;
  const confirm = useConfirm();
  const [list, setList] = useState({ batches: null, etag: null, error: "" });
  const [busy, setBusy] = useState("");
  const [results, setResults] = useState({});         // at each delete: { tone, text, lost, open }
  // The newest reading answers for every earlier one: who waits for the list waits for that, so no button works on an old list.
  const reading = useRef(null);
  const load = useCallback(() => {
    const mine = listDeleted().then(({ data: doc, etag }) => ({ batches: Array.isArray(doc?.batches) ? doc.batches : [], etag, error: "" }), e => ({ error: e.message || "The Deleted list could not be read." }))
      .then(read => { if (reading.current !== mine) return reading.current; setList(s => ({ ...s, ...read })); });
    reading.current = mine;
    return mine;
  }, []);
  useEffect(() => { load(); }, [load]);
  useLiveReload(LIVE, () => load());

  const all = list.batches || [], legacyAll = list.batches ? legacyRemoved(data.removed, all) : [];
  const batches = filterDeleted(all, q), legacy = filterLegacy(legacyAll, q);
  const log = can.admin && !q.trim() && Array.isArray(data.removed?.log) ? data.removed.log.slice(0, 20) : [];
  const shown = batches.length + legacy.length, total = all.length + legacyAll.length;
  useEffect(() => { onCount(list.batches ? { shown, total } : null); }, [shown, total, !!list.batches]);   // eslint-disable-line react-hooks/exhaustive-deps

  // A result stands at its own delete. Who has left the list before the answer came is told at the bottom of the page.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const say = (id, result) => { if (here.current) setResults(old => ({ ...old, [id]: result })); else if (result) act.toast([result.text, ...(result.lost || [])].join(" "), result.tone === "bad" ? { tone: "error" } : undefined); };
  // entries: null for everything of the delete that can still come back.
  async function restore(batch, entries) {
    setBusy(entries ? `${batch.id}:${uidOf(entries[0])}` : batch.id); say(batch.id, null);
    try {
      const plan = await restoreDeleted(batch.id, entries, { dryRun: true });
      if (plan?.blockers?.length) { say(batch.id, { tone: "bad", text: `Not restored. ${plan.blockers.map(said).join(" ")}` }); return; }
      const done = await act.during(() => restoreDeleted(batch.id, entries, { planRevision: plan.plan_revision, etag: list.etag }));
      const back = entries || openEntries(batch), outcome = restoredResult(done?.items?.length ? done : { ...plan, consequences: done?.consequences || plan.consequences });
      if (openEntries(batch).every(e => back.some(b => uidOf(b) === uidOf(e)))) act.dismissToast(`delete:${batch.id}`);      // its Undo has nothing left to do
      say(batch.id, { tone: "ok", ...outcome, open: back.map(e => ({ name: nameOf(e), target: entryTarget(e) })).filter(e => e.target) });
    } catch (e) { say(batch.id, { tone: "bad", text: `Not restored. ${e.message}` }); }
    finally { window.dispatchEvent(new Event("dcim-removed-servers")); await load(); setBusy(""); act.reload().catch(() => {}); }
  }
  async function purge(batch) {
    if (!(await confirm(purgeQuestion(batch)))) return;
    setBusy(batch.id);
    try { await act.during(() => purgeDeleted(batch.id)); act.dismissToast(`delete:${batch.id}`); act.toast("Deleted for good."); }
    catch (e) { say(batch.id, { tone: "bad", text: `Not deleted. ${e.message}` }); }
    finally { await load(); setBusy(""); }
  }
  async function restoreLegacy(server) {
    const id = `legacy:${server.key}`;
    setBusy(id); say(id, null);
    try { await act.during(() => restoreServer(server.key, data.etags?.removed || null)); act.toast(`${server.name} is back in the lab. Its rack place, switch port, owner and assignment did not come back.`); act.openServer(server.key); }
    catch (e) { say(id, { tone: "bad", text: `${server.name} was not restored. ${e.message}` }); }
    finally { setBusy(""); window.dispatchEvent(new Event("dcim-removed-servers")); }
  }

  const link = (target, label) => <a className="k-lk" href={windowHref(window.location.href, target)} onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); act.open(target); }}>{label}</a>;
  const size = lines ? "" : "xs";
  const restoreOne = (batch, entry) => <Btn size={size} disabled={!!busy || !mayRestore(entry.kind, can)} title={mayRestore(entry.kind, can) ? undefined : ADMIN} aria-label={`Restore ${nameOf(entry)}`} onClick={() => restore(batch, [{ kind: entry.kind, id: entry.id, name: entry.name }])}>{busy === `${batch.id}:${uidOf(entry)}` ? "Restoring" : "Restore"}</Btn>;
  const restoreAll = batch => {
    const left = openEntries(batch), may = left.every(e => mayRestore(e.kind, can));
    if (!left.length) return null;
    return <Btn size={size} data-action="restore-batch" disabled={!!busy || !may} title={may ? undefined : ADMIN} aria-label={left.length === 1 ? `Restore ${nameOf(left[0])}` : `Restore all ${left.length} items`} onClick={() => restore(batch, null)}>{busy === batch.id ? "Working" : left.length > 1 ? "Restore all" : "Restore"}</Btn>;
  };
  const more = batch => <MenuBtn square size={size} kind="quiet" icon="more" caret={false} label={`Actions for ${batch.entries.length === 1 ? nameOf(batch.entries[0]) : `these ${batch.entries.length} items`}`} disabled={!!busy}
    items={() => [{ id: "purge", label: "Delete for good", icon: "trash", tone: "danger", disabled: !can.admin, note: can.admin ? undefined : "Needs the Admin role", onSelect: () => purge(batch) }]}/>;
  const result = id => { const r = results[id]; return !r ? null : <div className="eq-said" data-tone={r.tone} role={r.tone === "bad" ? "alert" : "status"} dir="auto">
    {r.text}{r.lost?.map((line, i) => <span key={i}> {line}</span>)}{r.open?.length > 0 && <> Open {r.open.map((o, i) => <Fragment key={i}>{i > 0 && ", "}{link(o.target, o.name)}</Fragment>)}.</>}</div>; };
  const nameCell = e => (e.restored_at && entryTarget(e) ? link(entryTarget(e), <b dir="auto">{nameOf(e)}</b>) : <b dir="auto">{nameOf(e)}</b>);

  // One delete: a line, and when it took several things, a line for each under it.
  const rowsOf = batch => {
    const one = batch.entries.length === 1 ? batch.entries[0] : null, note = one ? entryNote(one) : "";
    const title = one ? nameCell(one) : <b>{many(batch.entries.length, "item")} deleted together</b>;
    const who = can.admin ? <td data-c="by" dir="auto" title={batch.by || undefined}>{batch.by || <span className="k-dim">Unknown</span>}</td> : null;
    return <tbody key={batch.id}>
      <tr data-batch={batch.id} data-entry={one ? uidOf(one) : undefined}><th scope="row" title={one ? nameOf(one) : undefined}>{title}</th><td>{one && typeWord(one)}</td><td title={keptUntil(batch) && `Kept until ${keptUntil(batch)}`}>{timeText(batch.at)}</td>{who}
        <td title={[batch.reason, note].filter(Boolean).join(". ") || undefined} dir="auto">{batch.reason}{batch.reason && note && ". "}{note && <span className={one.restored_at ? "k-dim" : "k-warn"}>{note}</span>}</td>
        <td className="eq-do"><span>{restoreAll(batch)}{more(batch)}</span></td></tr>
      {!one && batch.entries.map(e => <tr key={uidOf(e)} data-entry={uidOf(e)}><th scope="row" title={nameOf(e)}>{nameCell(e)}</th><td>{typeWord(e)}</td><td/>{who && <td/>}
        <td title={entryNote(e) || undefined}><span className={e.restored_at ? "k-dim" : "k-warn"} dir="auto">{entryNote(e)}</span></td>
        <td className="eq-do"><span>{!e.restored_at && e.restorable !== false && restoreOne(batch, e)}</span></td></tr>)}
      {results[batch.id] && <tr className="eq-said-row"><td colSpan={who ? 6 : 5}>{result(batch.id)}</td></tr>}
    </tbody>;
  };
  const lineOf = batch => {
    const one = batch.entries.length === 1 ? batch.entries[0] : null;
    return <li key={batch.id} data-batch={batch.id}>
      <div className="eq-gonerow"><div>
        <p>{one ? <>{nameCell(one)} <span className="k-dim">{typeWord(one)}</span></> : <b>{many(batch.entries.length, "item")} deleted together</b>}</p>
        <p className="k-dim" dir="auto">{timeText(batch.at)}{batch.by && ` by ${batch.by}`}{batch.reason && `. ${batch.reason}`}</p>
        {one && entryNote(one) && <p className={one.restored_at ? "k-dim" : "k-warn"} dir="auto">{entryNote(one)}</p>}</div>
        {restoreAll(batch)}{more(batch)}</div>
      {!one && <ul>{batch.entries.map(e => <li key={uidOf(e)} data-entry={uidOf(e)}><div><p>{nameCell(e)} <span className="k-dim">{typeWord(e)}</span></p>{entryNote(e) && <p className={e.restored_at ? "k-dim" : "k-warn"} dir="auto">{entryNote(e)}</p>}</div>{!e.restored_at && e.restorable !== false && restoreOne(batch, e)}</li>)}</ul>}
      {result(batch.id)}
    </li>;
  };
  const oldNote = s => removedNote(s, data.devices);
  const oldRestore = s => <Btn size={size} disabled={!!busy || !can.admin} title={can.admin ? undefined : "Needs the Admin role"} aria-label={`Restore ${s.name}`} onClick={() => restoreLegacy(s)}>{busy === `legacy:${s.key}` ? "Restoring" : "Restore"}</Btn>;

  return <section className="eq-gone" data-view="deleted" aria-label="Deleted items">
    {list.error && <p className="k-note" data-tone="bad" role="alert">The Deleted list could not be read: {list.error} <button type="button" className="k-lk" onClick={load}>Try again</button></p>}
    {!list.batches && !list.error && <p className="eq-none" role="status">Reading the Deleted list</p>}
    {list.batches && !batches.length && (q.trim() ? !legacy.length && <div className="eq-none"><p>No deleted item matches “{q.trim()}”.</p></div> : <div className="eq-none"><p>Nothing was deleted in the last 90 days.</p></div>)}
    {batches.length > 0 && (lines ? <ul className="eq-list" data-list="deleted">{batches.map(lineOf)}</ul> : <table className="eq-t" data-list="deleted">
      <colgroup><col data-c="name"/><col data-c="type"/><col data-c="when"/>{can.admin && <col data-c="by"/>}<col/><col data-c="do"/></colgroup>
      <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Deleted</th>{can.admin && <th scope="col">By</th>}<th scope="col">{can.admin ? "Reason" : "Now"}</th><th scope="col"><span className="k-sr">Actions</span></th></tr></thead>
      {batches.map(rowsOf)}</table>)}

    {legacy.length > 0 && <><h2 className="eq-h2">Other removed servers</h2>
      {lines ? <ul className="eq-list" data-list="removed-servers">{legacy.map(s => <li key={s.key} data-removed-server={s.key}><div className="eq-gonerow"><div><p>{link({ kind: "server", id: s.key }, <b dir="auto">{s.name}</b>)}</p><p className="k-dim" dir="auto">{timeText(s.removed_at)}{s.removed_by && ` by ${s.removed_by}`}{oldNote(s) && `. ${oldNote(s)}`}</p></div>{oldRestore(s)}</div>{result(`legacy:${s.key}`)}</li>)}</ul>
        : <table className="eq-t" data-list="removed-servers">
          <colgroup><col data-c="name"/><col data-c="type"/><col data-c="when"/>{can.admin && <col data-c="by"/>}<col/><col data-c="do"/></colgroup>
          <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Removed</th>{can.admin && <th scope="col">By</th>}<th scope="col">What is known</th><th scope="col"><span className="k-sr">Actions</span></th></tr></thead>
          <tbody>{legacy.map(s => <Fragment key={s.key}><tr data-batch={`legacy:${s.key}`} data-removed-server={s.key}><th scope="row" title={s.name}>{link({ kind: "server", id: s.key }, <b dir="auto">{s.name}</b>)}</th><td>Server</td><td>{timeText(s.removed_at)}</td>{can.admin && <td dir="auto">{s.removed_by}</td>}<td title={oldNote(s) || undefined} dir="auto">{oldNote(s)}</td><td className="eq-do"><span>{oldRestore(s)}</span></td></tr>
            {results[`legacy:${s.key}`] && <tr className="eq-said-row"><td colSpan={can.admin ? 6 : 5}>{result(`legacy:${s.key}`)}</td></tr>}</Fragment>)}</tbody></table>}</>}
    {log.length > 0 && <><h2 className="eq-h2">The last removals and restores</h2><ul className="eq-log" data-list="removed-servers-log">{log.map((e, i) => <li key={`${e.at}-${i}`} dir="auto">{timeText(e.at)}: {e.by} {e.action === "restored" ? "restored" : "removed"} {e.name}{e.reason && `. ${e.reason}`}</li>)}</ul></>}
  </section>;
}
