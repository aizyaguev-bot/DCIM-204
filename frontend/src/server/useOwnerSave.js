// Saving a server's owner (Operator): written under every key of ownerWriteKeys(record), in order, stopping at the first
// failure, with a guarded Undo in the toast. Used by the server window's owner field and by the Lab page's details band.
//   const saveOwner = useOwnerSave(record, act);  await saveOwner(engineerId | null)   throws the error to show
import { useCallback } from "react";
import { accountRequest } from "../accounts.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import { ownerWriteKeys } from "./ownerKey.js";
import { ownerChangedSince, ownerSummary, ownerUndoPlan, partialOwnerText, writeEveryKey } from "./serverIdentity.js";

// One owner key (Operator). Never the unkeyed PUT /api/opt-owners: it is Admin only and replaces every owner.
export const putOwner = (key, engineerId) => accountRequest(`/opt-owners/${encodeURIComponent(key)}`, "PUT", { engineer_id: engineerId });

export function useOwnerSave(record, act) {
  const { data } = useLabWindow();
  return useCallback(async engineerId => {
    const owner = record.owner;
    const keys = ownerWriteKeys(record);
    const person = (data.engineers || []).find(e => e.id === engineerId) || null;
    const written = person ? person.name : "";
    const before = { ...owner.perKey };
    const result = await act.during(() => writeEveryKey(keys, key => putOwner(key, engineerId)));
    await act.reload(["owners"]);
    if (result.failed) throw new Error(partialOwnerText(result, keys));
    const undo = ownerUndoPlan(keys, before, data.engineers);
    const what = written ? `Owner of ${record.name} set to ${written}.` : `Owner of ${record.name} cleared.`;

    // Guarded Undo: it reverts only when every key still holds what was written here (PUT /api/opt-owners/{key} is
    // last-write-wins, so a change another session made meanwhile is never overwritten).
    async function undoOwner() {
      try {
        const live = await accountRequest("/opt-owners");
        const changed = ownerChangedSince(keys, written, live);
        if (changed.length) {
          act.toast(`Not undone: the owner of ${record.name} was changed in another session.`, { tone: "error" });
          await act.reload(["owners"]);
          return;
        }
        const byKey = new Map(undo.writes.map(w => [w.key, w.engineer_id]));
        const back = await act.during(() => writeEveryKey(keys, key => putOwner(key, byKey.get(key) ?? null)));
        await act.reload(["owners"]);
        if (back.failed) act.toast(`Not fully undone. ${partialOwnerText(back, keys)}`, { tone: "error" });
        else act.toast(`Owner of ${record.name} is back to ${ownerSummary(record, before)}.`);
      } catch (e) {
        act.toast(`Not undone: ${e.message || e}`, { tone: "error" });
      }
    }
    act.toast(undo.ok ? what : `${what} ${undo.why}`, { undo: undo.ok ? undoOwner : null });
  }, [record, act, data.engineers]);
}
