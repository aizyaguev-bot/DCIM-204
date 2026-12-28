// What a window shows once its thing is gone: who deleted it and when, with Restore; or that there is no such thing, with a
// search over the ones there are. The window reads the Deleted list itself (units/deletedList.js), so its head can name the
// thing: deleted = [found, refresh, read] of useDeletedEntry.
//   noun, role   "unit" and the role that may restore it ("Operator" | "Admin"); canRestore: this account may
//   fallback     the sentence when the Deleted list does not have it
//   choices      [{ id, name, place, text }]; onOpen(id)
import { useState } from "react";
import { Btn } from "../ui/kit.jsx";
import { Lk } from "../map/dockParts.jsx";
import { restoreEntry } from "./deletedList.js";
import { whenWords } from "./unitText.js";
import "./units.css";

const FEW = 12;                                              // that many are listed at once, without a search

export default function DeletedNotice({ deleted, canRestore, role = "Admin", act, fallback, noun, choices = [], onOpen }) {
  const [found, refresh, read] = deleted;
  const [state, setState] = useState({ busy: false, error: "" });
  const [q, setQ] = useState("");
  if (!found && !read) return <p role="status" className="k-dim">Looking for it in the deleted items</p>;
  if (!found) {
    const words = q.trim().toLowerCase(), few = choices.length <= FEW;
    const hits = few ? choices : words ? choices.filter(c => `${c.name || ""} ${c.id} ${c.text || ""}`.toLowerCase().includes(words)).slice(0, 8) : [];
    return <div className="un-gone">
      <p role="status" dir="auto">{fallback}</p>
      {few && hits.length > 0 && <h3>Open another {noun}</h3>}
      {!few && <label className="k-field"><span>Find another {noun}</span><input className="k-in" value={q} dir="auto" autoComplete="off" spellCheck={false} placeholder={noun === "unit" ? "Name, serial number or barcode" : "Name"} onChange={e => setQ(e.target.value)}/></label>}
      {hits.length > 0 && <ul>{hits.map(c => <li key={c.id}><Lk dir="auto" onClick={() => onOpen(String(c.id))}>{c.name || c.id}</Lk>{c.place && <span className="k-dim" dir="auto">{c.place}</span>}</li>)}</ul>}
      {words && !hits.length && <p className="k-dim">No {noun} matches.</p>}
    </div>;
  }
  const { batch, entry } = found, name = entry.name || entry.id, when = whenWords(batch.at);
  async function restore() {
    setState({ busy: true, error: "" });
    try {
      const result = await act.during(() => restoreEntry(found));
      if (!result.done) { setState({ busy: false, error: result.blockers.join(" ") }); refresh(); return; }
      act.app.refresh?.();
      await act.reload();
      act.toast(`${name} is back.`);
      setState({ busy: false, error: "" });
    } catch (e) { setState({ busy: false, error: e.message || String(e) }); refresh(); }
  }
  return <div className="un-gone" role="status" data-deleted-banner="">
    <p dir="auto">Deleted{batch.by && ` by ${batch.by}`}{when && `, ${when}`}</p>
    {batch.reason && <p dir="auto">Reason: {batch.reason}</p>}
    {canRestore ? <Btn icon="restore" kind="go" data-action="restore-deleted" disabled={state.busy} onClick={restore}>{state.busy ? "Restoring" : "Restore"}</Btn> : <p className="k-dim">{role === "Admin" ? "An Admin" : "An Operator"} can restore it.</p>}
    {state.error && <p role="alert" className="k-bad" dir="auto">{state.error}</p>}
  </div>;
}
