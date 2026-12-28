// Scan units into a floor, a shelf or a whole rack. The field always has the focus: a hand scanner types into it and ends
// with Enter or Tab. Each code is looked up and joins the list with what it is and what saving will do (units/scanList.js);
// Save, or Enter in the empty field, saves them all, and every one can be undone, here or from the message.
//   target          { rack, u, position, label }   label: the server there, or ""
//   floorChoices    [n]: the floors or shelves to choose from (0: the whole rack); null: the place is fixed
//   onItemsChanged(list | null)   the equipment list changed (a saved list, or null to read it again)
//   onToast(text, tone, undo)     the message that outlives this dialog
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Dialog from "../../devices/Dialog.jsx";
import { useWebpeStatus } from "../../api/useWebpeStatus.js";
import { webpeStatusText, willFill } from "../../api/webpeStatus.js";
import { Btn, cx, Icon, IconBtn, Mark, MenuBtn, Seg } from "../../ui/kit.jsx";
import { createScanList, rowWords, savedWords } from "../../units/scanList.js";
import { TYPE_CHOICES, placeWords, typeWords } from "../../units/unitText.js";
import { useLabWindow } from "../../window/labWindowContext.js";
import { isStorageRack } from "./floors.js";
import "../../units/units.css";

const CAMERA_FORMATS = ["code_128", "qr_code", "data_matrix", "ean_13", "code_39"];
const cameraAvailable = () => "BarcodeDetector" in window && !!window.isSecureContext && !!window.navigator?.mediaDevices?.getUserMedia;
const touch = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
const units = n => `${n} ${n === 1 ? "unit" : "units"}`;

function CameraScanner({ onCode, onStop }) {
  const videoRef = useRef(null), onCodeRef = useRef(onCode);
  const [error, setError] = useState("");
  onCodeRef.current = onCode;
  useEffect(() => {
    let stream = null, timer = null, stopped = false;
    const last = { value: "", at: 0 };
    (async () => {
      try {
        const supported = typeof window.BarcodeDetector.getSupportedFormats === "function" ? await window.BarcodeDetector.getSupportedFormats() : CAMERA_FORMATS;
        const formats = CAMERA_FORMATS.filter(f => supported.includes(f));
        if (!formats.length) throw Object.assign(new Error(), { name: "NoFormats" });
        const detector = new window.BarcodeDetector({ formats });
        const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        // Closed while the browser was still opening the camera: the cleanup below found no stream, so turn it off here.
        if (stopped) { opened.getTracks().forEach(t => t.stop()); return; }
        stream = opened;
        const video = videoRef.current;
        video.srcObject = stream;
        await video.play().catch(() => {});
        const tick = async () => {
          if (stopped) return;
          try {
            const codes = await detector.detect(video), value = codes?.find(c => c?.rawValue)?.rawValue;
            // The same code stays in view for a while: it counts once until another code, or 3 s, has passed.
            if (value && !stopped && (value !== last.value || Date.now() - last.at > 3000)) { last.value = value; last.at = Date.now(); onCodeRef.current(value); }
          } catch { /* a frame that cannot be read yet */ }
          if (!stopped) timer = setTimeout(tick, 150);
        };
        tick();
      } catch (e) {
        if (stopped) return;
        setError(e?.name === "NotAllowedError" || e?.name === "SecurityError" ? "The camera is blocked. Allow it for this site, or use a hand scanner."
          : e?.name === "NotFoundError" ? "No camera was found. Use a hand scanner or type the barcode."
          : e?.name === "NoFormats" ? "This browser cannot read these barcodes with the camera. Use a hand scanner or type the barcode."
          : "The camera could not start. Use a hand scanner or type the barcode.");
      }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); };
  }, []);
  return <div className="un-camera" data-scan-camera="">
    <video ref={videoRef} muted playsInline aria-label="Camera view: hold the unit's barcode in the frame"/>
    {error && <p role="alert" className="k-bad">{error}</p>}
    <Btn size="sm" onClick={onStop}>Stop the camera</Btn>
  </div>;
}

export default function ScanUnitDialog({ target, floorChoices = null, onClose, onItemsChanged, onToast }) {
  const { act } = useLabWindow();
  const during = useRef(null);
  during.current = act?.during || (work => work());
  const ref = useRef(null);
  if (!ref.current) ref.current = createScanList({ place: { rack: target.rack, u: target.u, position: target.position || "" }, floors: floorChoices, during: work => during.current(work) });
  const session = ref.current, { place, rows, busy, waiting, note } = useSyncExternalStore(session.subscribe, session.get);
  const input = useRef(null), busyRef = useRef(false), alive = useRef(true);
  const [camera, setCamera] = useState(false), [typing, setTyping] = useState(() => !touch());
  const lookup = useWebpeStatus(), lookupState = webpeStatusText(lookup)?.state;
  const storage = isStorageRack(place.rack), here = placeWords(place.rack, place.u, place.position), open = session.open(), saving = busy === "saving" || busy === "undoing";
  busyRef.current = saving;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const back = () => { if (alive.current) input.current?.focus({ preventScroll: true }); };

  async function undo(numbers) {
    const answer = await session.undo(numbers);
    if (!answer) { onToast("Wait until the scan is read, then undo it.", "error"); return; }
    onItemsChanged(answer.error ? null : answer.saved);
    onToast(answer.error || (!answer.undone ? "It was undone already." : answer.undone === 1 ? "The scan was undone." : `${answer.undone} scans were undone.`), answer.error ? "error" : "ok");
    back();
  }
  async function save() {
    const answer = await session.save();
    if (!answer) return;
    if (answer.done.length) {
      onItemsChanged(null);
      const numbers = answer.done.filter(d => session.canUndo({ status: "saved", result: d.result })).map(d => d.n);
      onToast(savedWords(answer.done.map(d => d.result)), "ok", numbers.length ? () => undo(numbers) : null);
    }
    back();
  }
  // The scanner types faster than the page renders, so the code is read from the field itself. Enter in the empty field
  // saves what is in the list.
  function onKeyDown(e) {
    if (e.nativeEvent.isComposing || !(e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.currentTarget.value.trim()))) return;
    e.preventDefault();
    const field = e.currentTarget, code = field.value;
    field.value = "";
    if (!session.scan(code) && open.length && !busy) save();
  }
  // A scan that arrives while a button has the focus still lands in the field.
  function catchKeys(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === " " || e.target.closest?.("input, select, textarea, .k-pop")) return;
    input.current?.focus({ preventScroll: true });
  }
  const choose = u => { session.setPlace({ rack: target.rack, u, position: u === target.u ? target.position || "" : "" }); back(); };

  return <Dialog name="scan-unit" wide title="Scan units" busyRef={busyRef} initialRef={input} onKeyDown={catchKeys} onClose={onClose}
    sub={<>They go to <b>{here}</b>{target.label && <>, where <bdi>{target.label}</bdi> is</>}</>}
    typed={open.length ? `${units(open.length)} you scanned ${open.length === 1 ? "is" : "are"} not saved yet.` : ""}
    onEscape={() => { if (camera) { setCamera(false); back(); return true; } if (input.current?.value) { input.current.value = ""; return true; } return false; }}
    foot={leave => <><p role="status">{open.length ? `${units(open.length)} not saved yet` : rows.some(r => r.status === "saved") ? "Everything is saved" : ""}</p>
      <Btn disabled={saving} onClick={leave}>{open.length ? "Cancel" : "Done"}</Btn>
      <Btn kind="go" data-action="save-scans" disabled={!!busy || !open.length} onClick={save}>{busy === "saving" ? "Saving" : open.length ? `Save ${units(open.length)}` : "Save"}</Btn></>}>
    {floorChoices && (storage || floorChoices.length > 6
      ? <label className="k-field un-floor"><span>{storage ? "Shelf" : "Floor"}</span><select className="k-in" value={place.u} disabled={saving} onChange={e => choose(Number(e.target.value))}>{floorChoices.map(n => <option key={n} value={n}>{n ? `${storage ? "Shelf" : "Floor"} ${n}` : storage ? "The whole storage" : "The whole rack"}</option>)}</select></label>
      : <Seg label="Floor" value={place.u} options={floorChoices.map(n => [n, n ? `Floor ${n}` : "Whole rack"])} onChange={choose}/>)}
    <label className="un-scan is-large"><Icon name="scan" size={24}/><span className="k-sr">Barcode</span>
      <input ref={input} name="unit-barcode" type="text" placeholder="Scan or type a barcode" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={4000}
        inputMode={typing ? "text" : "none"} onPointerDown={() => setTyping(true)} onKeyDown={onKeyDown} aria-describedby="un-scan-note"/></label>
    <div className="dv-line"><p id="un-scan-note" role={note?.tone === "bad" ? "alert" : "status"} className={note?.tone === "bad" ? "k-bad" : "k-dim"} dir="auto">
      {note?.text || (waiting ? `${waiting === 1 ? "1 more scan waits" : `${waiting} more scans wait`}. Keep scanning.` : rows.length ? "Scan the next one, or press Enter to save" : "Scan the serial number of each unit. What it is shows here before it is saved.")}</p>
      {!camera && cameraAvailable() && <Btn size="sm" onClick={() => setCamera(true)}>Use the camera</Btn>}</div>
    {camera && <CameraScanner onCode={code => session.scan(code)} onStop={() => { setCamera(false); back(); }}/>}
    {rows.length > 0 && <ol className="un-found" aria-label="Scanned units">{rows.map(row => <Row key={row.n} row={row} session={session} busy={busy} lookup={lookup} onUndo={() => undo([row.n])} after={back}/>)}</ol>}
    {lookupState && lookupState !== "active" && rows.some(r => ["new", "saved"].includes(r.status)) && <p className="k-dim" data-webpe-status={lookupState}>{lookupState === "signin" ? "Part numbers are not looked up now: the lookup on the lab laptop needs a sign-in." : "Part numbers may be missing: the lookup on the lab laptop does not run."}</p>}
  </Dialog>;
}

const MARKS = { bad: "down", several: "error", conflict: "error" };
function Row({ row, session, busy, lookup, onUndo, after }) {
  const { name, serial, text, tone } = rowWords(row), type = row.status === "new" ? row.parsed.type : "", saved = row.status === "saved" || row.status === "undone";
  return <li data-status={row.status} data-tone={tone || undefined}>
    <span className="un-mark" aria-hidden="true">{row.status === "saved" && !row.error ? <Icon name="check" size={16}/> : row.error || MARKS[row.status] ? <Mark kind={MARKS[row.status] || "down"} size={14}/> : null}</span>
    <div><b dir="auto">{name}</b>{serial && <code dir="auto">{serial}</code>}
      <p dir="auto" role={tone === "bad" ? "alert" : undefined}>{text}{row.status === "saved" && row.result.action === "created" && willFill(row.result.item, lookup) && ". Its part number and name follow within a minute"}</p>
      {row.matches && <ul>{row.matches.map(m => <li key={m.id}><span dir="auto">{m.name}</span> <span className="k-dim" dir="auto">{m.place}</span></li>)}</ul>}</div>
    {type && <MenuBtn kind="quiet" size="sm" disabled={!!busy} menuLabel={`Type of ${serial || name}`} aria-label={`${typeWords(type)}. Change the type of ${serial || name}`}
      items={TYPE_CHOICES.map(([id, label]) => ({ id, label, icon: "blank", checked: id === type || undefined, onSelect: () => { session.setType(row.n, id); after(); } }))}>{typeWords(type)}</MenuBtn>}
    {session.canUndo(row) && <Btn size="sm" disabled={!!busy} onClick={onUndo}>Undo</Btn>}
    {!saved && row.status !== "saving" && row.status !== "reading" && <IconBtn icon="close" kind="quiet" size="sm" label={`Take ${name} off the list`} disabled={!!busy} onClick={() => { session.drop(row.n); after(); }}/>}
  </li>;
}
