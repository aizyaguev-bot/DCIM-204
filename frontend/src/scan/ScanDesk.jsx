// The scanning desk: what to do next in one sentence, the field that every scan lands in, and the last answer under it
// in large letters (what, where, saved or not, Undo). Then what that answer needs: a choice between units, the forms of
// a new barcode, or the facts and the history of the unit.
import { useState } from "react";
import { UNIT_DETAILS, detailText } from "../api/inventory.js";
import { useMediaQuery } from "../components/racks/hooks.js";
import { fullStamp, stamp } from "../monitor/time.js";
import { Btn, Field, Icon, Mark, cx } from "../ui/kit.jsx";
import { NAME_MAX, READ_ONLY, nextStep } from "./scanSession.js";
import { placeName, placeOf, samePlace } from "./places.js";
import { UNIT_TYPES, typeLabel } from "./unitList.js";

const FIELD_MAX = 600;                                  // a place label may be longer than a barcode
const HISTORY_SHORT = 4;
const PHONE = "(max-width: 1000px)";                    // there the map comes right after the field: help and facts on demand

export default function ScanDesk({ state, session, operate, act, fieldRef, fieldProps, focusField }) {
  const [filled, setFilled] = useState(false);
  const [help, setHelp] = useState(false);
  const phone = useMediaQuery(PHONE);
  const step = nextStep(state, operate);
  // The scanner types faster than the page renders, so the code is read from the field itself.
  function submit(event) {
    event?.preventDefault();
    const field = fieldRef.current;
    if (!session.scan(field.value)) return;
    field.value = "";
    setFilled(false);
    focusField();
  }
  // A scanner ends each code with Enter or Tab: both submit, and the focus stays.
  function onKeyDown(e) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.currentTarget.value.trim())) submit(e);
    else if (e.key === "Escape" && e.currentTarget.value) { e.preventDefault(); e.currentTarget.value = ""; setFilled(false); }
  }
  const { result, queue, busy } = state, unit = state.shown ? state.items.find(i => i.id === state.shown) : null;
  const begun = !!(result || state.place || state.log.length || state.waiting.length);      // also after a reload of the page
  const guide = help || (!begun && !phone);
  return <section className="sc-desk" aria-label="Scan">
    <p className="sc-step" id="sc-step">{step.text}{step.place && <> <b dir="auto">{placeName(step.place)}</b></>}</p>
    <form className="sc-field" onSubmit={submit}>
      <Icon name="scan" size={24}/>
      <input ref={fieldRef} aria-label="Scan barcode" aria-describedby="sc-step" type="text" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={FIELD_MAX}
        placeholder="Scan or type a barcode" onInput={e => setFilled(!!e.currentTarget.value.trim())} onKeyDown={onKeyDown} {...fieldProps}/>
      <Btn type="submit" className="sc-find" aria-label="Find barcode" disabled={!filled}>Find</Btn>
    </form>
    <div className="sc-opts">
      {operate ? <label className="k-check"><input type="checkbox" checked={state.auto} onChange={e => { session.setAuto(e.target.checked); focusField(); }}/><span>Register new barcodes automatically
        {(!phone || help) && <small>{state.auto ? "A new barcode is saved at once in the chosen place, with the barcode as its name. A serial number becomes a switch, unless the code names another product." : "A new barcode is linked to a unit or registered by hand."}</small>}</span></label>
        : <p className="sc-role" role="note">{READ_ONLY}</p>}
      {(begun || phone) && <Btn kind="quiet" size="sm" icon="help" square={phone} aria-label="How it works" title="How it works" aria-expanded={guide} onClick={() => { setHelp(h => !h); focusField(); }}>{phone ? null : "How it works"}</Btn>}
    </div>
    <p className="sc-queue" aria-live="polite">{queue.length > 0 ? `${queue.length} ${queue.length === 1 ? "scan waits" : "scans wait"}. Keep scanning, they are read in order.` : busy && state.ready ? <span className="k-sr">Working</span> : null}</p>
    {result && <Result result={result} state={state} session={session} busy={busy}/>}
    {guide && <Guide operate={operate}/>}
    {state.choices && <Choices state={state} session={session}/>}
    {state.unknown && operate && <NewBarcode key={state.unknown} state={state} session={session}/>}
    {unit && <Unit unit={unit} state={state} session={session} operate={operate} act={act} phone={phone}/>}
  </section>;
}

const MARK = { bad: "down", ask: "error", info: "none" };
function Result({ result, state, session, busy }) {
  const undo = (result.undo || []).filter(n => state.log.some(e => e.n === n && e.undo));
  return <div className="sc-result" data-tone={result.tone} role={result.tone === "bad" ? "alert" : "status"} aria-live={result.tone === "bad" ? undefined : "polite"} aria-atomic="true">
    <span className="sc-mark">{result.tone === "ok" ? <Icon name="check" size={22}/> : result.tone === "wait" ? <Icon name="history" size={20}/> : MARK[result.tone] !== "none" ? <Mark kind={MARK[result.tone]} size={18}/> : null}</span>
    <div><h2 className={cx(result.code && "is-code")} dir="auto">{result.title}</h2>
      {result.place && <p className="sc-where" dir="auto">{placeName(result.place)}</p>}
      <p className="sc-said">{result.text}</p></div>
    {undo.length > 0 && <Btn icon="restore" disabled={busy} onClick={() => session.undo(undo)}>{undo.length > 1 ? `Undo ${undo.length} moves` : "Undo"}</Btn>}
  </div>;
}

function Guide({ operate }) {
  return <div className="sc-guide">
    <ol>
      <li><b>Scan the label of a place</b> (a floor, a shelf, a whole rack or Main storage), or tap it on the map. It stays chosen until you choose another one.</li>
      <li><b>Scan every unit that lies there.</b> {operate ? "A new barcode is registered at once. A known unit waits in the list, so nothing moves by accident." : "You see where each unit is recorded."}</li>
      {operate && <li><b>Save the list.</b> The place and the time are recorded for every unit in it.</li>}
    </ol>
    <p>You can also scan a unit first to see where it is recorded.</p>
    <p>A USB or Bluetooth scanner works like a keyboard: set it to English, with Enter or Tab after each code. The square QR labels need a 2D scanner. Floor 1 is the top floor.</p>
  </div>;
}

function Choices({ state, session }) {
  const units = state.choices.ids.map(id => state.items.find(i => i.id === id)).filter(Boolean);
  return <ul className="sc-choices" aria-label="Units with this code">{units.map(u => <li key={u.id}><button type="button" disabled={state.busy} onClick={() => session.pick(u.id)}>
    <b dir="auto">{u.name}</b><span dir="auto">{placeName(placeOf(u))}</span><code>{u.id}</code></button></li>)}</ul>;
}

// A barcode no unit has: link it to a unit that has none, or register it in the chosen place.
function NewBarcode({ state, session }) {
  const [link, setLink] = useState(""), [name, setName] = useState(""), [type, setType] = useState("switch");
  const { busy, place } = state, free = state.items.filter(i => !i.barcode);
  const why = !place ? "Choose its place first: scan the label or tap the map." : null;
  // Two of one name in one place: what tells them apart goes with it, because a barcode that was linked stays.
  const which = i => free.some(o => o.id !== i.id && o.name === i.name && samePlace(placeOf(o), placeOf(i))) && (i.serial_number ? `, S/N ${i.serial_number}` : `, ${i.id}`);
  return <div className="sc-new">
    <form onSubmit={e => { e.preventDefault(); if (link) session.link(link); }}>
      <h3 className="k-h2">Link it to a unit</h3>
      <p>{free.length ? "The units that have no barcode yet." : "Every listed unit has a barcode already."}</p>
      <Field label="Existing equipment"><select className="k-in" value={link} disabled={busy || !free.length} onChange={e => setLink(e.target.value)}>
        <option value="">Choose a unit</option>{free.map(i => <option key={i.id} value={i.id}>{i.name}, {placeName(placeOf(i))}{which(i)}</option>)}</select></Field>
      <Btn type="submit" disabled={busy || !link}>Link barcode</Btn>
    </form>
    <form onSubmit={e => { e.preventDefault(); if (name.trim() && place) session.register({ name, type }); }}>
      <h3 className="k-h2">Register it as new</h3>
      <p>{place ? <>It is saved in <b dir="auto">{placeName(place)}</b>.</> : why}</p>
      <div className="sc-two"><Field label="Equipment name"><input className="k-in" required maxLength={NAME_MAX} value={name} disabled={busy} onChange={e => setName(e.target.value)}/></Field>
        <Field label="Type"><select className="k-in" value={type} disabled={busy} onChange={e => setType(e.target.value)}>{UNIT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field></div>
      <div className="sc-row"><Btn type="submit" disabled={busy || !name.trim() || !place} title={why || undefined}>Register equipment</Btn>
        {state.auto && place && <Btn disabled={busy} title="With the barcode as its name" onClick={() => session.registerHere()}>Register barcode here</Btn>}</div>
    </form>
  </div>;
}

function Unit({ unit, state, session, operate, act, phone }) {
  const [all, setAll] = useState(false), [more, setMore] = useState(false);
  const { place, busy } = state, at = placeOf(unit), waits = state.waiting.some(w => w.id === unit.id);
  const history = [...(unit.tracking_history || [])].reverse(), shown = all ? history : history.slice(0, HISTORY_SHORT);
  const seen = stamp(unit.last_seen_at), justSaved = state.result?.tone === "ok" && state.result.id === unit.id;
  const facts = [["Barcode", unit.barcode, "Not linked"], ...UNIT_DETAILS.map(([field, label]) => [label, detailText(unit, field), field === "serial_number" ? "Not recorded" : ""])].filter(([, value, none]) => value || none);
  return <div className="sc-unit">
    <div className="sc-row">
      {operate && !waits && !justSaved && (place && !samePlace(at, place) ? <Btn icon="move" disabled={busy} onClick={() => session.putHere(unit.id)}>Put it in {placeName(place)}</Btn>
        : <Btn icon="check" disabled={busy} onClick={() => session.confirm(unit.id)}>Confirm it is in {placeName(at)}</Btn>)}
      <Btn kind={operate && !waits && !justSaved ? "quiet" : ""} icon="edit" onClick={() => act.open({ kind: "unit", id: unit.id })}>{operate ? "Open and edit" : "Open"}</Btn>
      <Btn kind="quiet" icon="map" onClick={() => act.showOnRacks(unit.rack, at.u ? { kind: "floor", id: `${unit.rack}.${at.u}`, unit: String(unit.id) } : null)}>Show on the map</Btn>
      {phone && <Btn kind="quiet" icon={more ? "up" : "down"} aria-expanded={more} onClick={() => setMore(m => !m)}>Details and history</Btn>}
    </div>
    {(!phone || more) && <><dl className="sc-facts">
      <div><dt>Recorded in</dt><dd dir="auto">{placeName(at, { whole: true })}</dd></div>
      <div><dt>Last confirmed</dt><dd title={fullStamp(unit.last_seen_at)}>{seen || "Never by a scan"}</dd></div>
      <div><dt>Type</dt><dd>{typeLabel(unit.type)}</dd></div>
      {facts.map(([label, value, none]) => <div key={label}><dt>{label}</dt><dd dir="auto" className={value ? "k-mono" : "k-dim"}>{value || none}</dd></div>)}
      <div className="is-wide"><dt>ID</dt><dd className="k-mono">{unit.id}</dd></div>
    </dl>
    <div className="sc-hist" aria-label={`History of ${unit.name}`} role="group">
      <h3 className="k-h3">History</h3>
      {!history.length ? <p>No scan recorded yet.{operate && " Confirm the unit at its place to start."}</p>
        : <ol>{shown.map((e, i) => <li key={`${e.at}-${i}`}><time dateTime={e.at || undefined} title={fullStamp(e.at)}>{stamp(e.at) || "No time"}</time>
          <span dir="auto"><b>{e.action ? e.action[0].toUpperCase() + e.action.slice(1) : "Changed"}</b> {e.action === "moved" && e.from ? `from ${placeName({ ...e.from, position: e.from.position })} to ` : "in "}{placeName(e.to)}{e.note ? `. ${e.note}` : ""}</span></li>)}</ol>}
      {history.length > HISTORY_SHORT && <Btn kind="quiet" size="sm" onClick={() => setAll(a => !a)}>{all ? "Show the last ones" : `Show all ${history.length}`}</Btn>}
      {all && history.length >= state.historyLimit && <p>The latest {state.historyLimit} entries are kept.</p>}
    </div></>}
  </div>;
}
