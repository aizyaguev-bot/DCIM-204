// More › Clear location (v1 §1.7): the server's dry run of POST /api/devices/clear-server lists every PDU outlet and
// KVM port that gets its default name back; Apply sends that plan's revision in ONE request (no per-port writes). Its
// saved rack place is kept, so a later move or Choose ports puts it back. Other servers keep their floors: when
// freeing an automatic U would shift them, their U numbers are pinned (the plan's "pins"). A change elsewhere
// meanwhile is refused (409) and previewed again.
import { useEffect, useMemo, useRef, useState } from "react";
import { clearServer, normalizeClearResult, previewClear } from "../api/locations.js";
import { Btn } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import DialogFrame from "./DialogFrame.jsx";
import { undoMove } from "./MoveDialog.jsx";
import { moveDataKey, moveError, moveServers, moveSummary, resultLines, undoBody } from "./moveModel.js";
import { pinWords } from "./moveText.js";
import { ChangeTable, ReadAgain, useLastPlan } from "./placeParts.jsx";
import { windowKey } from "./serverKey.js";

export default function ClearLocationDialog({ record, act, close }) {
  const { data } = useLabWindow();
  const busyRef = useRef(false);
  const [plan, setPlan] = useState({ key: "", result: null, error: "" });
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const servers = useMemo(() => moveServers(data.locations, data.hidden), [data.locations, data.hidden]);
  const dataKey = moveDataKey(data.locations, data.etags?.rackItems, data.devices);
  const planKey = `${record.name}|${dataKey}|${again}`;

  useEffect(() => {
    let alive = true;
    previewClear(record.name)
      .then(raw => { if (alive) setPlan({ key: planKey, result: { raw, ...normalizeClearResult(raw) }, error: "" }); })
      .catch(e => { if (alive) setPlan({ key: planKey, result: null, error: moveError(e) }); });
    return () => { alive = false; };
  }, [planKey]);
  const current = plan.key === planKey ? plan : { result: null, error: "" };
  const planned = current.result, shown = useLastPlan(planned);
  const undoOf = plan => undoBody("clear", record, null, plan);

  async function confirm() {
    if (busyRef.current || !planned?.planRevision) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      const result = await act.during(() => clearServer(record.name, planned.planRevision));
      busyRef.current = false;
      const title = moveSummary("clear", record), undo = undoOf(result);
      act.showResult({ title, lines: resultLines(result) });
      act.toast(title, undo ? { undo: () => undoMove(act, undo, record.name, result, true) } : {});
      act.reload?.();
      close();
    } catch (e) {
      busyRef.current = false; setBusy(false);
      setError(moveError(e));
      setAgain(n => n + 1);
    }
  }

  const pins = pinWords((shown?.pins || []).map(p => servers.find(s => s.key === windowKey(p.id))?.name || p.id));
  const nothing = !!planned && !planned.changes.length;
  return <DialogFrame data-dialog="clear-location" title={<>Clear the location of <bdi>{record.name}</bdi></>} busyRef={busyRef} onClose={close} error={current.error ? <ReadAgain onAgain={() => setAgain(n => n + 1)}>{current.error}</ReadAgain> : error || null}
    sub="Its outlet and its console port get their default names back. It is no longer drawn on the map; its saved rack place is kept for a later move."
    note={!shown ? null : undoOf(shown.raw) ? "You can undo it right after." : "To put it back later, use Move or Choose ports."}
    actions={<><Btn disabled={busy} onClick={close}>Cancel</Btn><Btn kind="go" data-action="confirm-clear" disabled={busy || !planned?.planRevision || nothing} onClick={confirm}>{busy ? "Clearing" : "Clear location"}</Btn></>}>
    <div data-clear-preview="" aria-live="polite">
      {shown ? <ChangeTable plan={shown.raw} servers={servers} only={record.key} busy={!planned} notDrawn/>
        : !current.error && <p className="k-dim pl-line" role="status">Checking what changes</p>}
      {nothing && <p className="pl-line">No outlet and no console port names it, so there is nothing to clear.</p>}
      {pins && <p className="pl-line" data-list="pins" dir="auto">{pins}</p>}
    </div>
  </DialogFrame>;
}
