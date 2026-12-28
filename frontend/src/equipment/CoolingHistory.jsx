// Earlier places of the cooling units (Operator): every save of their list is kept, and any of the last 20 can be put
// back. A restore moves units only: one that was added since stays where it is, and nothing is ever deleted by it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadLayout, saveLayout } from "../api/layout.js";
import { addChiller, assertKeepsUnits, sameDocument, validShelf } from "../components/racks/chillers.js";
import { many } from "../map/mapModel.js";
import { Btn } from "../ui/kit.jsx";
import Dialog from "../devices/Dialog.jsx";
import { coolingVersions } from "./pastModel.js";

const CHANGED = "The cooling units were changed in another session. The list shows them as they are now; nothing was restored.";

// big: a phone, where every button is as high as a finger needs it.
export default function CoolingHistory({ data, act, big = false, onClose }) {
  const [state, setState] = useState({ versions: null, error: "" });
  const [asking, setAsking] = useState(null);        // the revision whose Restore asks
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null);
  const busyRef = useRef(false), turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const response = await fetch("/api/chillers/history", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      if (mine === turn.current) setState({ versions: Array.isArray(body?.versions) ? body.versions : [], error: "" });
    } catch (e) { if (mine === turn.current) setState(s => ({ ...s, error: `The earlier places could not be read: ${e.message}` })); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const list = useMemo(() => coolingVersions(state.versions, data.chillers?.units), [state.versions, data.chillers]);

  async function run(id, work) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(id); setNote(null);
    try { setNote({ tone: "ok", text: await work() }); setAsking(null); }
    catch (e) { setNote({ tone: "bad", text: e.message || "Nothing was changed." }); }
    finally { busyRef.current = false; setBusy(""); await act.reload(["inventory"]); await load(); }
  }
  // Sent with the revision of the list that is shown: when it is not the saved one any more, nothing is restored.
  const restore = v => run(`r${v.revision}`, () => act.during(async () => {
    const { data: saved, etag } = await loadLayout("/api/chillers");
    if (!sameDocument(saved, data.chillers)) throw new Error(CHANGED);
    const response = await fetch("/api/chillers/restore", { method: "POST", headers: { "Content-Type": "application/json", ...(etag ? { "If-Match": etag } : {}) }, body: JSON.stringify({ revision: v.revision }) });
    if (response.status === 409) throw new Error(CHANGED);
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || `Not restored (HTTP ${response.status}).`);
    return `The cooling units are where they were on ${v.when}.`;
  }));
  const bringBack = unit => run(`b${unit.id}`, async () => {
    await act.during(() => saveLayout("/api/chillers", doc => {
      const next = addChiller(doc, { id: unit.id, name: unit.name || unit.id, rack: unit.rack ?? null, u: validShelf(unit.u) ? unit.u : null });
      assertKeepsUnits(doc, next);
      return next;
    }));
    return `${unit.name || unit.id} is back.`;
  });

  return <Dialog title="Earlier places of the cooling units" name="cooling-history" wide className="eq-pastdlg" busyRef={busyRef} onClose={onClose} foot={<Btn disabled={!!busy} onClick={onClose}>Close</Btn>}>
    {note && <p className="k-note" data-tone={note.tone} role={note.tone === "bad" ? "alert" : "status"} dir="auto">{note.text}</p>}
    {state.error && <p className="k-note" data-tone="bad" role="alert">{state.error} <button type="button" className="k-lk" onClick={load}>Try again</button></p>}
    {!state.versions && !state.error && <p role="status">Reading the earlier places</p>}
    {state.versions && !list.length && <p>Nothing was changed yet. From now on every change is kept here.</p>}
    {list.length > 0 && <ol className="eq-past">{list.map(v => <li key={v.revision} data-revision={v.revision}>
      <div><p dir="auto"><b>{v.when}</b> {[v.by && `saved by ${v.by}`, many(v.units, "unit")].filter(Boolean).join(", ")}</p>
        {asking !== v.revision && <Btn size={big ? "" : "xs"} disabled={!!busy} aria-label={`Restore the places of ${v.when}`} onClick={() => { setNote(null); setAsking(v.revision); }}>Restore</Btn>}</div>
      {v.changes && <p dir="auto">{v.changes.length ? `${v.head} changed: ${v.changes.slice(0, 3).join("; ")}${v.changes.length > 3 ? ` and ${v.changes.length - 3} more` : ""}.` : `${v.head} moved nothing.`}</p>}
      {v.missing.map(unit => <p key={unit.id}>The next save left out <span dir="auto">{unit.name || unit.id}</span>. <button type="button" className="k-lk" disabled={!!busy} onClick={() => bringBack(unit)}>{busy === `b${unit.id}` ? "Bringing it back" : "Bring it back"}</button></p>)}
      {asking === v.revision && <div className="eq-ask" role="group" aria-label={`Restore the places of ${v.when}`}>
        <p>Put every cooling unit back where it was then?{v.kept > 0 ? ` ${many(v.kept, "unit")} added since ${v.kept === 1 ? "stays" : "stay"} where ${v.kept === 1 ? "it is" : "they are"}.` : ""} The places of now are kept in this list.</p>
        <Btn size={big ? "" : "sm"} disabled={!!busy} onClick={() => setAsking(null)}>Cancel</Btn><Btn size={big ? "" : "sm"} kind="go" autoFocus disabled={!!busy} onClick={() => restore(v)}>{busy ? "Restoring" : "Restore"}</Btn></div>}
    </li>)}</ol>}
  </Dialog>;
}
