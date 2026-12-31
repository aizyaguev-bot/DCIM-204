// Move a unit or a cooling unit: the small map with where it is now, the new place, and Move. Nothing else is moved.
//   name     what moves; tag: its S/N, which tells it from another one of that name; at { rack, u, position }: where it is
//            now, or null; cooling: the map shows the cooling units
//   others   [{ label, action, place }]: other choices, and what the button then says ("No rack", "Take off the floor")
//   onMove(place)   saves, and throws the error to show; the dialog then stays with the choice
import { useRef, useState } from "react";
import Dialog from "../devices/Dialog.jsx";
import { samePlace } from "../scan/places.js";
import { Btn } from "../ui/kit.jsx";
import PlacePicker from "./PlacePicker.jsx";
import { placeWords } from "./unitText.js";

const touch = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

export default function MoveDialog({ name, tag = "", at, data, cooling = false, others = [], onMove, onClose, dialog = "unit-move" }) {
  const [place, setPlace] = useState(null);
  const [state, setState] = useState({ busy: false, error: "" });
  const busy = useRef(false), field = useRef(null);
  const same = !!place && samePlace(place, at || {}), other = others.find(o => o.place === place);
  const words = !place || same ? "Move" : other ? other.action : `Move to ${placeWords(place.rack, place.u, place.position)}`;
  async function move() {
    if (busy.current || !place || same) return;
    busy.current = true; setState({ busy: true, error: "" });
    try { await onMove(place); busy.current = false; onClose(); }
    catch (e) { busy.current = false; setState({ busy: false, error: e.message || String(e) }); }
  }
  return <Dialog name={dialog} wide title={<>Move <bdi>{name}</bdi></>} sub={at?.rack ? <>{tag ? `${tag}, now in ` : "Now in "}<bdi>{placeWords(at.rack, at.u, at.position)}</bdi></> : `${tag ? `${tag}, in` : "It is in"} no rack now`} busyRef={busy} initialRef={touch() ? null : field} onClose={onClose}
    foot={<>{others.map(o => <Btn key={o.label} kind="quiet" aria-pressed={place === o.place} disabled={state.busy} onClick={() => { setPlace(o.place); setState({ busy: false, error: "" }); }}>{o.label}</Btn>)}
      <p role="status">{same ? "It is there already" : ""}</p><Btn disabled={state.busy} onClick={onClose}>Cancel</Btn>
      <Btn kind="go" data-action="confirm-move" disabled={state.busy || !place || same} onClick={move}>{state.busy ? "Moving" : words}</Btn></>}>
    <PlacePicker data={data} cooling={cooling} place={other ? null : place} at={at} busy={state.busy} inputRef={field} onEnter={move} onChoose={next => { setPlace(next); setState({ busy: false, error: "" }); }}/>
    {state.error && <p role="alert" className="dlg-note" data-tone="bad" dir="auto">{state.error}</p>}
  </Dialog>;
}
