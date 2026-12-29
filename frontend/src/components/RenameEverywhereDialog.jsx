import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../api/client";
import { describeRename, serverName } from "../api/renameEverywhere.js";
import Dialog from "../devices/Dialog.jsx";
import { many } from "../map/mapModel.js";
import { Btn } from "../ui/kit.jsx";
import { placeWords } from "../units/unitText.js";
import { rackLabel } from "./racks/floors.js";

// "Rename OPTN45 to OPTN46?" Lists what the dry run would change: every outlet and port, then what follows the server.
// Rename everywhere is the default; Only this port changes just the one that was typed; Cancel and Escape save nothing.
// onChoose("everywhere" | "only" | null).
export default function RenameEverywhereDialog({ group, preview, error, portWord = "port", onChoose }) {
  const primaryRef = useRef(null), onlyRef = useRef(null);
  const from = serverName(group.old_name), to = serverName(group.new_name);
  const d = describeRename(preview);
  // Its floor or shelf, in the words of the windows (describeRename says "Rack-07, U1").
  const at = preview?.position, place = !at?.rack ? "" : Number(at.slot) >= 1 ? placeWords(at.rack, Number(at.slot)) : rackLabel(at.rack);
  const saved = [d.layoutCount && `${many(d.layoutCount, "place")} renamed`, d.pinCount && `${many(d.pinCount, "automatic floor")} saved, so no server moves`].filter(Boolean).join(", ");
  const only = <Btn ref={onlyRef} data-choice="only" onClick={() => onChoose("only")}>Only this {portWord}</Btn>;
  return <Dialog name="rename-everywhere" wide={!!preview} initialRef={preview ? primaryRef : onlyRef} onClose={() => onChoose(null)}
    title={<>Rename <bdi>{from}</bdi> to <bdi>{to}</bdi>?</>}
    sub={preview ? <>Everything that belongs to <bdi>{from}</bdi> changes together. "Only this {portWord}" leaves the rest with the old name.</> : null}
    foot={<><Btn data-choice="cancel" onClick={() => onChoose(null)}>Cancel</Btn>{only}{preview && <Btn ref={primaryRef} kind="go" data-choice="everywhere" onClick={() => onChoose("everywhere")}>Rename everywhere</Btn>}</>}>
    {preview ? <table className="dv-diff dv-rename">
      <thead><tr><th scope="col">Where</th><th scope="col">Now</th><th scope="col">Then</th></tr></thead>
      <tbody>
        {[...d.pdu, ...d.kvm].map(l => <tr key={l.key}><td>{l.where}</td><td dir="auto" className="k-dim">{l.before}</td><td dir="auto"><b>{l.after}</b></td></tr>)}
        <tr data-rename="monitor"><td>Ping monitor</td>{d.monitor ? <><td dir="auto" className="k-dim">{d.monitor.before}</td><td dir="auto"><b>{d.monitor.after}</b></td></> : <td colSpan={2} className="k-dim">None</td>}</tr>
        <tr data-rename="position"><td>Place</td><td colSpan={2}>{place ? <><bdi>{place}</bdi>, stays{saved && <span className="k-dim"> ({saved})</span>}</> : <span className="k-dim">On no rack</span>}</td></tr>
        <tr data-rename="owner"><td>Owner</td><td colSpan={2}>{d.owner ? <><bdi>{d.owner}</bdi>, stays</> : <span className="k-dim">None</span>}</td></tr>
      </tbody>
    </table> : <p role="alert" dir="auto" className="dlg-note" data-tone="bad">What else has this name could not be read: {errorMessage(error)}. You can still change only this {portWord}.</p>}
  </Dialog>;
}

// ask({ group, preview, error }) opens the dialog and resolves to the choice; `dialog` is the element to render.
// A dialog still open when the page goes away resolves to null (nothing is saved).
export function useRenameEverywhere(portWord) {
  const [request, setRequest] = useState(null);
  const pending = useRef(null);
  const ask = useCallback(req => new Promise(resolve => {
    pending.current?.(null);
    pending.current = resolve;
    setRequest(req);
  }), []);
  useEffect(() => () => { pending.current?.(null); pending.current = null; }, []);
  const choose = useCallback(choice => {
    const resolve = pending.current;
    pending.current = null;
    setRequest(null);
    resolve?.(choice);
  }, []);
  const dialog = request ? <RenameEverywhereDialog {...request} portWord={portWord} onChoose={choose} /> : null;
  return { ask, dialog };
}
