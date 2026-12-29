// Remove / Delete and Restore (one-place spec v1 WP-2, v2 §W.1 and §D): Delete itself is placed by WindowShell from
// ServerWindow's deleteTarget ({ kind: "server", id: key }, Admin) and calls act.openDelete, the one DeleteDialog
// (lab/DeleteDialog.jsx). This package shows the notice of a removed or deleted server ("Deleted … by …", read only) and
// its Restore (Admin):
//   - an entry of the Deleted list (GET /api/lab/deleted): POST /api/lab/restore, a dry run first, then the apply with
//     its plan_revision (If-Match: the list's ETag);
//   - a server removed before the Deleted list existed: POST /api/removed-servers/restore (If-Match: the ETag of the
//     removed servers list this page shows).
// Export shape: window/CONTRACT.md.
import { useEffect, useRef, useState } from "react";
import { restoreServer } from "../api/removedServers.js";
import { restoredText } from "../lab/deletePlan.js";
import { useRemovedServers } from "../removedServers.jsx";
import { Btn } from "../ui/kit.jsx";
import { callJson, useDeletedEntry as useDeletedItem } from "../units/deletedList.js";
import { useLabWindow } from "../window/labWindowContext.js";
import DialogFrame from "./DialogFrame.jsx";
import { momentWords, plain } from "./serverText.js";

// The server's Deleted-list entry, read while the window shows a removed server (again when it is removed again):
// [{ batch, entry, etag } | null, refresh].
const useDeletedEntry = record => useDeletedItem("server", record?.key,
  record?.removed ? String(record.removed.record?.removed_at ?? "removed") : null);

function more() {
  return [];
}

function Banner({ record, can, act }) {
  const [deleted, , listRead] = useDeletedEntry(record);
  if (!record?.removed) return null;
  const { record: removed, active } = record.removed;
  // The time and who are unknown until the removal list has loaded (the /locations flag came first).
  const when = momentWords(deleted?.batch?.at ?? removed?.removed_at);
  const at = when ? ` ${when}` : "";
  const by = deleted?.batch?.by || removed?.removed_by;
  const restore = can.admin && <Btn icon="restore" size="sm" data-action="restore-server" onClick={() => act.openDialog("restore", { key: record.key })}>Restore</Btn>;
  const note = (state, tone, text) => <div className="lab-window-banner sv-note" data-tone={tone} role="status" data-removed-banner={state}><span dir="auto">{text}</span>{restore}</div>;
  if (!active) return note("shown-again", "warn", `Removed${at}, but its name is on new ports now, so it shows again.`);
  // Deleted (in the Deleted list) or removed before that list existed is known once the list was read: until then the
  // notice says neither, so it never names one and then the other.
  if (!deleted && !listRead) return note("checking", "warn", "Read only.");
  return note(deleted ? "deleted" : "removed", "warn", `${deleted ? "Deleted" : "Removed from the lab"}${at}${by ? ` by ${by}` : ""}. Read only.`);
}

function RestoreDialog({ record, act, close }) {
  const lab = useLabWindow();
  const removedList = useRemovedServers();
  const [deleted, refreshDeleted, listRead] = useDeletedEntry(record);
  const [plan, setPlan] = useState(null);          // the Deleted-list restore's dry run
  const [turn, setTurn] = useState(0);             // a refused restore previews again (the list's ETag may be the same)
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const cancelRef = useRef(null);
  const name = record.name;
  const restoreBody = deleted ? { batch: deleted.batch.id, entries: [{ kind: "server", id: record.key }] } : null;

  // A Deleted-list entry: preview the restore (blockers, ports that now say something else).
  useEffect(() => {
    if (!deleted) { setPlan(null); return undefined; }
    let live = true;
    callJson("POST", "/api/lab/restore", { ...restoreBody, dry_run: true }, deleted.etag ? { "If-Match": deleted.etag } : {})
      .then(answer => { if (live) setPlan(answer.data); })
      .catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [deleted?.batch?.id, deleted?.etag, turn]);   // eslint-disable-line react-hooks/exhaustive-deps

  const blockers = Array.isArray(plan?.blockers) ? plan.blockers : [];
  // What does not come back (the restore plan: a port that says something else now, notes).
  const notes = ["ports_not_restored", "notes"].flatMap(k => (Array.isArray(plan?.consequences?.[k]) ? plan.consequences[k] : []))
    .map(x => (typeof x === "string" ? x : x?.text)).filter(Boolean);

  async function confirm() {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      let restored = null;   // the Deleted-list restore's answer: its items and consequences.servers_restored
      await act.during(async () => {
        if (deleted) {
          restored = (await callJson("POST", "/api/lab/restore", { ...restoreBody, dry_run: false, plan_revision: plan?.plan_revision },
            deleted.etag ? { "If-Match": deleted.etag } : {})).data;
        } else {
          await restoreServer(record.key, removedList.etag);
        }
      });
      window.dispatchEvent(new Event("dcim-removed-servers"));
      await Promise.all([removedList.refresh?.().catch(() => {}), lab.reload()]);
      // A server that was removed from the lab before it was deleted comes back still removed, and the toast says so
      // (restoredText), so nobody looks for it on the map. The old removal list's restore brings it back to the lab.
      act.toast(deleted ? restoredText(Array.isArray(restored?.items) && restored.items.length ? restored
        : { items: [{ kind: "server", id: record.key, name }], consequences: restored?.consequences }) : `${name} is back in the lab.`);
      close();
    } catch (e) {
      busyRef.current = false; setBusy(false);
      if (e.status === 409 || e.status === 428) {
        // The list or the lab changed in another session since the preview: read the list and preview the restore
        // again (a changed plan keeps the list's ETag), so the next Restore uses what is true now.
        await Promise.all([removedList.refresh?.().catch(() => {}), Promise.resolve(refreshDeleted())]);
        setPlan(null); setTurn(t => t + 1);
        setError(`${e.message} It was checked again; look at it and restore again.`);
      } else setError(e.message || "The server was not restored.");
    }
  }

  // Restore waits until the Deleted list was read: a server in it comes back through its batch, never the old route.
  const ready = !listRead ? false : deleted ? !!plan && !blockers.length : true;
  return <DialogFrame data-dialog="restore-server" title={<>Restore <bdi>{name}</bdi>?</>} initialRef={cancelRef} busyRef={busyRef} onClose={close}
    sub={deleted ? "Its outlet and console port get its name back where they are still free, and its ping monitor starts again if it was running."
      : "It shows again from its outlet and console port names, and its ping monitor starts again if it was running."}
    error={error || null}
    actions={<><Btn ref={cancelRef} disabled={busy} onClick={close}>Cancel</Btn><Btn kind="go" data-action="confirm-restore" disabled={busy || !ready} onClick={confirm}>{busy ? "Restoring" : "Restore"}</Btn></>}>
    <p>Its place on the map, its switch port, its owner and its assignment do not come back.</p>
    {deleted && !plan && !error && <p className="k-dim" role="status">Checking what comes back</p>}
    {blockers.length > 0 && <div className="dlg-note" data-tone="bad" data-list="blockers">{blockers.map((b, i) => <p key={i} dir="auto">{plain(b?.text || b)}</p>)}</div>}
    {notes.length > 0 && <><h3 className="dlg-h">Does not come back</h3><ul data-list="not-restored">{notes.map((t, i) => <li key={i} dir="auto">{plain(t)}</li>)}</ul></>}
  </DialogFrame>;
}

function Dialogs({ dialog, record, can, act, close }) {
  if (dialog?.type !== "restore" || !can.admin || !record?.removed) return null;
  return <RestoreDialog record={record} act={act} close={close}/>;
}

export default { more, Banner, Dialogs, dialogTypes: ["restore"] };
