// Move, swap, take over and pin: where a server stands (v1 §1.7). The place is chosen at the top (a rack and a floor with
// who is on it, or another server by name); under it stand what goes along and what changes for every server it involves,
// now and after. Built only from the provider's GET /api/devices/locations (floors from each row's `drawn`) and the
// server's own dry run of POST /api/devices/move-server, so it works for KVM-only, unplaced and two-feed servers.
//   swap      pick a server (search): each takes the other's ports, place and the units of its floor
//   move      pick a rack and floor: a floor with one server is a swap with it; a floor with several offers one
//             "Swap with" button each and saves nothing; an empty floor asks which outlet feeds it (per feed: keep,
//             a free outlet or drop it) and which console port serves it; before the PDUs and KVMs were read nothing is
//             asked, kept or saved there. It starts on the first free floor of the rack; in a full rack no floor is
//             chosen, because a taken one means a swap. When somebody else puts a server on the chosen floor meanwhile
//             (or takes it away), that is said and chosen again: a move never becomes a swap unseen
//   takeover  pick a server: this one takes its ports and place, the other becomes unplaced
//   pin       an auto-placed server keeps the floor it shows now (rack_slots)
// The units on the floor it leaves move with it unless "Move the units on this floor with the server" is cleared.
// The preview is read again whenever the lab data changes (moveDataKey) and after a refused save (409), with every
// choice kept. A PDU/KVM whose own port names are unknown is read once and then named as not checked.
//
// dialog: { type: "move", key, mode, swapWith?, moveTo?: { rack, u }, fixed? } (act.openMove); fixed: the target was
// decided elsewhere (a click or a drag on the map) and cannot be changed here.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client.js";
import { floorName, placeWord, placesWord, rackLabel } from "../components/racks/floors.js";
import { freeOutlets, rackPdus } from "../components/racks/serverMove.js";
import { focusableIn } from "../components/racks/useDialogFocus.js";
import { Btn, Field } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import DialogFrame from "./DialogFrame.jsx";
import { windowKey } from "./serverKey.js";
import SwapWithPicker from "./SwapWithPicker.jsx";
import {
  defaultFloor, devicesUnread, feedDefaults, floorPorts, kvmDefault, moveBody, moveDataKey, moveError,
  moveRacks, moveServers, moveSummary, occupants, outletValue, resultLines, undoBody, undoes, unitNamesOf,
} from "./moveModel.js";
import { consoleChoices, floorChanged, floorRows, freeFloors, kvmWords, listWords, lostWords, outletHint, outletWords, portWords, standsWords, staysNote, takenParts, unitMoves } from "./moveText.js";
import { ChangeTable, FloorChoice, ReadAgain, Unchecked, useLastPlan } from "./placeParts.jsx";
import { plain } from "./serverText.js";
import "./place.css";

// The toast's Undo of a swap, a move, a change of ports or a clear (body: undoBody; moved: the answer it got): the reverse
// move, previewed and applied with that preview's plan revision (the Undo click is the confirmation). When one of these
// ports or places was changed again meanwhile, or the server refuses it, nothing moves and the toast says so.
export async function undoMove(act, body, name, moved, cleared = false) {
  try {
    const plan = await api.moveServer({ ...body, dry_run: true });
    if (!undoes(plan, moved, cleared)) { act.toast(`Undo failed: ${name} or one of its ports was changed since then, so nothing was moved back.`, { tone: "error" }); return; }
    const result = await act.during(() => api.moveServer({ ...body, dry_run: false, plan_revision: plan.plan_revision }));
    act.showResult({ title: `Undone: ${name} is back where it was.`, lines: resultLines(result) });
    act.toast(`Undone: ${name} is back where it was.`);
    act.reload?.();
  } catch (e) {
    act.toast(`Undo failed: ${moveError(e)}`, { tone: "error" });
  }
}

export default function MoveDialog({ dialog, record, act, close }) {
  const { data } = useLabWindow();
  const pickerRef = useRef(null);
  const busyRef = useRef(false);
  const openRef = useRef(true);
  useEffect(() => { openRef.current = true; return () => { openRef.current = false; }; }, []);
  const fixed = !!dialog.fixed;

  const servers = useMemo(() => moveServers(data.locations, data.hidden), [data.locations, data.hidden]);
  const keyOf = value => (value ? windowKey(value) || String(value).trim().toLowerCase() : null);
  const [mode, setMode] = useState(["swap", "takeover", "pin", "move"].includes(dialog.mode) ? dialog.mode : "move");
  const [otherKey, setOtherKey] = useState(() => keyOf(dialog.swapWith));
  const other = otherKey ? servers.find(s => s.key === otherKey && !s.removed && s.key !== record.key) || null : null;
  const picked = useRef(other);                   // the one that was picked, also after it was renamed or deleted elsewhere
  if (other) picked.current = other;
  const racks = useMemo(() => moveRacks(data.locations), [data.locations]);
  const [rack, setRack] = useState(() => dialog.moveTo?.rack || record.drawn?.rack || record.rack || racks[0] || "");
  const freeFloor = where => { const u = defaultFloor(servers, where, record, data.rackItems); return occupants(servers, where, u, record.key).length ? null : u; };
  const standing = (where, u) => (u == null ? [] : occupants(servers, where, u, record.key));
  const [floor, setFloor] = useState(() => (Number.isInteger(dialog.moveTo?.u) ? dialog.moveTo.u : freeFloor(rack)));   // null: none chosen
  const [seen, setSeen] = useState(() => standing(rack, floor));   // who stood there when it was chosen
  const [feeds, setFeeds] = useState(null);       // null: the defaults of this floor (feedDefaults)
  const [kvm, setKvm] = useState(null);           // null: kvmDefault
  const [unitsFollow, setUnitsFollow] = useState(true);
  const [plan, setPlan] = useState({ key: null, result: null, error: "" });
  const [ticked, setTicked] = useState({ key: "", units: [] });   // the units of the last preview with the box ticked
  const [again, setAgain] = useState(0);          // a refused save (or a status read) previews again
  const [statusRead, setStatusRead] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // ── what this choice means ──
  const word = placeWord(rack);
  const moving = mode === "move";
  const chosen = moving && floor != null, here = chosen ? standing(rack, floor) : [];
  const already = chosen && record.drawn?.rack === rack && record.drawn?.u === floor;
  const changed = chosen && !already ? floorChanged(seen, here, { name: record.name, rack, floor }) : null;
  const floorSwap = !already && !changed && here.length === 1 ? here[0] : null;
  const crowded = !already && here.length > 1;
  const empty = chosen && !already && !changed && here.length === 0;
  const room = moving && !chosen ? freeFloors(servers, record, racks) : [];     // a full rack: where there is room
  const devices = data.devices || [], unread = empty && devicesUnread(devices, data.locations);
  const pdus = useMemo(() => devices.filter(d => d?.kind === "pdu"), [devices]);
  const free = useMemo(() => (empty ? freeOutlets(pdus, rack, data.locations?.empty_ports?.pdu, data.pduStatuses) : []), [empty, pdus, rack, data.locations, data.pduStatuses]);
  const consoles = useMemo(() => consoleChoices({ devices: empty ? devices : [], servers, rack, empty: data.locations?.empty_ports?.kvm }), [empty, devices, servers, rack, data.locations]);
  // The choices on screen. A port that was picked and is taken elsewhere meanwhile is said and has to be chosen again
  // ("" until then), so nothing is sent that nobody chose. Keep and Drop fall back to this floor's default when the
  // server's own feeds changed.
  const ownFeeds = record.pdu || [];
  const validFeed = (value, i) => (value === "keep" || value === "drop" ? !!ownFeeds[i]
    : value === "none" ? i === 0 && !ownFeeds.length : free.some(o => outletValue(o) === value));
  const validKvm = value => (value === "keep" ? record.kvm.length > 0 : value === "none" || consoles.all.some(p => p.value === value));
  const asPicked = (pick, valid, usual) => (pick == null ? usual : valid ? pick : pick.includes(":") ? "" : usual);
  const feedValues = feedDefaults(record, free, floor).map((d, i) => asPicked(feeds?.[i], validFeed(feeds?.[i], i), d));
  const kvmChoice = asPicked(kvm, validKvm(kvm), kvmDefault(record, consoles.own, floor));
  const lost = empty && (feedValues.includes("") || !kvmChoice);
  const onFloor = empty ? floorPorts(record, feedValues, kvmChoice) : null;
  const effective = floorSwap ? "swap" : mode;               // a move onto one server's floor is a swap with it
  const target = floorSwap ? servers.find(s => s.key === floorSwap.key) || floorSwap : other;   // the other server of a swap or take-over
  const body = mode === "pin" ? moveBody({ mode, record, unitsFollow })
    : mode === "swap" || mode === "takeover" ? (other ? moveBody({ mode, record, other: other.name, unitsFollow }) : null)
    : floorSwap ? moveBody({ mode: "swap", record, other: floorSwap.name, unitsFollow })
    : empty && !unread && !lost && !onFloor.error ? moveBody({ mode: "move", record, rack, u: floor, ports: onFloor.ports, unitsFollow })
    : null;
  const bodyKey = body ? JSON.stringify(body) : "";
  const choiceKey = body ? JSON.stringify({ ...body, units_follow: true }) : "";
  const dataKey = moveDataKey(data.locations, data.etags?.rackItems, devices, data.etags?.switches);
  // A preview counts only for this body, this state of the lab data and this attempt: anything newer reads it again.
  const planKey = bodyKey ? `${bodyKey}|${dataKey}|${again}` : "";

  useEffect(() => {
    if (!planKey) return;
    let alive = true;
    const timer = setTimeout(() => {
      api.moveServer({ ...JSON.parse(bodyKey), dry_run: true })
        .then(result => { if (alive) setPlan({ key: planKey, result, error: "" }); })
        .catch(e => { if (alive) setPlan({ key: planKey, result: null, error: moveError(e) }); });
    }, 150);
    return () => { alive = false; clearTimeout(timer); };
  }, [planKey]);
  const current = planKey && plan.key === planKey ? plan : { result: null, error: "" };
  const planned = current.result;
  const shown = useLastPlan(planned);                        // while the next preview is read, the last one stays, dimmed
  const unchecked = Array.isArray(planned?.unchecked) ? planned.unchecked : [];
  const plannedUnits = Array.isArray(planned?.units) ? planned.units : [];
  // The units the ticked box would move, kept so that clearing the box can name the ones that stay.
  useEffect(() => {
    if (planned && unitsFollow && choiceKey && ticked.key !== `${choiceKey}|${dataKey}`) setTicked({ key: `${choiceKey}|${dataKey}`, units: plannedUnits });
  }, [planned]);
  const staying = !unitsFollow && ticked.key.startsWith(`${choiceKey}|`) ? ticked.units : null;

  // A PDU/KVM whose own port names the server does not know now: read its status once (that fills the server's status
  // cache when it answers) and preview again; whatever the reads answer, the next preview counts.
  useEffect(() => {
    if (!unchecked.length || statusRead) return;
    setStatusRead("reading");
    Promise.allSettled(unchecked.map(d => (d.kind === "kvm" ? api.getKvmStatus(d.device_id) : api.getPduStatus(d.device_id)))).then(() => {
      if (!openRef.current) return;
      setStatusRead("done");
      setAgain(n => n + 1);
    });
  }, [unchecked.length, statusRead]);
  const reading = statusRead === "reading" || (unchecked.length > 0 && !statusRead);
  const ready = !!body && !!planned?.plan_revision && !reading && !busy;

  // A place is chosen: this rack (its first free floor, unless one is named), this floor, and who stands there now.
  function choose(where, u = freeFloor(where)) {
    setRack(where); setFloor(u); setSeen(standing(where, u)); setFeeds(null); setKvm(null); setError("");
  }
  function swapWith(server) {
    setMode("swap"); setOtherKey(server.key); setError(""); refocus();
  }
  // A button that is gone once it was pressed hands the focus to the dialog's first control.
  const refocus = () => requestAnimationFrame(() => focusableIn(document.querySelector('[data-dialog="server-move"]'))[0]?.focus());

  async function confirm() {
    if (busyRef.current || !ready) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      const sent = { ...body, dry_run: false, plan_revision: planned.plan_revision };
      const result = await act.during(() => api.moveServer(sent));
      busyRef.current = false;
      const place = effective === "pin" ? { rack: record.drawn?.rack, slot: record.drawn?.u } : { rack, slot: floor };
      const title = plain(moveSummary(effective, record, target?.name, place));
      act.showResult({ title, lines: resultLines(result) });
      const undo = undoBody(effective, record, body, result);
      act.toast(title, undo ? { undo: () => undoMove(act, undo, record.name, result) } : {});
      act.reload?.();
      close();
    } catch (e) {
      busyRef.current = false; setBusy(false);
      setError(moveError(e));
      setAgain(n => n + 1);   // read the latest and preview again, every choice kept
    }
  }

  // ── the words ──
  const name = <bdi>{record.name}</bdi>, second = target ? <bdi>{target.name}</bdi> : null;
  const parts = takenParts(shown, target?.key, effective === "takeover"), taken = listWords(parts.map(part => `the ${part}`));
  const pinPlace = record.drawn ? floorName(record.drawn.rack, record.drawn.u) : "";
  const title = effective === "pin" ? <>Pin {name} to {pinPlace}</>
    : effective === "takeover" ? (second ? <>{name} takes over the place of {second}</> : <>Take over a place for {name}</>)
    : effective === "swap" ? (second ? <>Swap {name} and {second}</> : <>Swap {name} with another server</>)
    : fixed ? <>Move {name} to {floorName(rack, floor)}</> : <>Move {name}</>;
  const sub = effective === "pin" ? "It keeps this place when servers before it move or leave. No server moves."
    : effective === "takeover" ? `It takes ${taken} of the server you choose, and that server loses ${parts.length > 1 ? "them" : "it"}.`
    : effective === "swap" ? `Each takes over ${taken} of the other.`
    : record.drawn || record.rack ? <>It is on {standsWords(record)}.</> : "It has no place yet.";
  const verb = effective === "swap" ? "Swap" : effective === "takeover" ? "Take over" : effective === "pin" ? "Pin" : "Move";
  const doing = { Swap: "Swapping", "Take over": "Saving", Pin: "Saving", Move: "Moving" }[verb];
  // What the button cannot say itself: a take-over cannot be undone, a swap can, and a move when everything can be as before.
  const note = effective === "takeover" ? (target ? <>{second} loses its {listWords([...parts.slice(1), "place"])}. There is no Undo: to put it back, open it and use Move or Choose ports.</> : null)
    : body && undoBody(effective, record, body, shown) ? "You can undo it right after." : null;
  // A pin (any move-server) also pins the other automatically placed servers of the rack to the floors they show now.
  const pinAlso = effective === "pin" ? servers.filter(s => s.key !== record.key && !s.removed && s.drawn?.auto
    && s.drawn.rack === record.drawn?.rack).map(s => s.name) : [];
  const goAlong = unitMoves(planned || shown), stays = staysNote(record.drawn?.rack, data);
  const noUnits = unitsFollow && !!planned && !plannedUnits.length;
  // Without a unit the checkbox goes, and the focus with it when it was there.
  useEffect(() => { if (noUnits && document.activeElement === document.body) refocus(); }, [noUnits]);

  // ── the fields of an empty floor ──
  const ports = empty && (unread ? <p className="k-dim" role="status" data-ports-unread="">Reading the outlets and the console ports</p> : <>
    <div className="pl-col" data-floor-outlet="">
      {feedValues.map((value, i) => {
        const own = ownFeeds[i] || null;
        return <Field key={i} label={feedValues.length > 1 ? `Outlet for feed ${i + 1}` : `Outlet that feeds ${word} ${floor}`}
          hint={!value ? <span role="alert" className="k-bad" data-lost="outlet" dir="auto">{lostWords("Outlet", feeds[i], { locations: data.locations })}</span>
            : i ? null : <span data-outlet-hint="">{outletHint({ free, floor, rack, chosen: feedValues[0], own: !!own, read: rackPdus(pdus, rack).every(p => data.pduStatuses?.[p.id] != null) })}</span>}>
          <select className="k-in" data-feed={i + 1} value={value} disabled={busy} aria-invalid={!value || undefined} onChange={e => { const next = feedValues.map((v, k) => feeds?.[k] ?? v); next[i] = e.target.value; setFeeds(next); setError(""); }}>
            {!value && <option value="" disabled>Choose an outlet</option>}
            {own ? <option value="keep">{`Keep ${portWords(own, "pdu")}`}</option> : <option value="none">No outlet</option>}
            {free.map(o => <option key={outletValue(o)} value={outletValue(o)}>{outletWords(o, data.pduStatuses)}</option>)}
            {own && <option value="drop">Drop this feed</option>}
          </select>
        </Field>;
      })}
      {onFloor.noPdu && !lost && <p className="k-warn" role="note" data-no-pdu="">Without an outlet {name} is not drawn on the map.</p>}
    </div>
    <div className="pl-col" data-floor-kvm="">
      <Field label={`Console port of ${word} ${floor}`} hint={!kvmChoice ? <span role="alert" className="k-bad" data-lost="port" dir="auto">{lostWords("Port", kvm, { locations: data.locations, kind: "kvm" })}</span>
        : consoles.all.length ? null : `${rackLabel(rack)} has no free console port.`}>
        <select className="k-in" value={kvmChoice} disabled={busy} aria-invalid={!kvmChoice || undefined} onChange={e => { setKvm(e.target.value); setError(""); }}>
          {!kvmChoice && <option value="" disabled>Choose a console port</option>}
          {record.kvm.length > 0 && <option value="keep">{`Keep ${record.kvm.map(p => portWords(p, "kvm")).join(", ")}`}</option>}
          {consoles.all.map(p => <option key={p.value} value={p.value}>{kvmWords(p)}</option>)}
          <option value="none">No console port</option>
        </select>
      </Field>
      {onFloor.error && !lost && <p className="k-bad" role="alert">{onFloor.error}</p>}
    </div>
  </>);

  // What stands on the chosen floor, when it is not free.
  const notes = moving && <>
    {!chosen && <div data-choose-floor="">
      <p role="status">Every {word} of {rackLabel(rack)} has a server. Choose the one to swap places with{room.length ? ", or a free place:" : ". No other rack has a free floor."}</p>
      {room.length > 0 && <div className="pl-swaps">{room.slice(0, 8).map(p => <Btn key={p.words} size="sm" disabled={busy} onClick={() => { choose(p.rack, p.u); refocus(); }}>{p.words}</Btn>)}</div>}
    </div>}
    {changed && <div data-floor-changed="">
      <p className="k-warn" role="alert" dir="auto">{changed.text}</p>
      {changed.again && <div className="pl-swaps"><Btn size="sm" icon={here.length ? "swap" : "move"} disabled={busy} onClick={() => { choose(rack, floor); refocus(); }}>{changed.again}</Btn></div>}
    </div>}
    {floorSwap && <p data-floor-swap=""><bdi>{floorSwap.name}</bdi> is on {word} {floor}, so the two swap places.</p>}
    {already && <p role="status">It is already there. Choose another {word}.</p>}
    {crowded && <div role="group" aria-label={`Servers on ${word} ${floor}`} data-crowded="">
    <p className="k-warn" role="note"><bdi>{listWords(here.map(s => s.name))}</bdi> share this {word}. Swap with one of them, or choose another {word}.</p>
    <div className="pl-swaps">{here.map(s => <Btn key={s.key} size="sm" icon="swap" disabled={busy} onClick={() => swapWith(s)}>Swap with {s.name}</Btn>)}</div>
    </div>}
  </>;

  return <DialogFrame data-dialog="server-move" title={title} sub={sub} wide={effective !== "pin"} busyRef={busyRef} initialRef={mode === "swap" || mode === "takeover" ? pickerRef : null} onClose={close}
    data-mode={effective} error={current.error ? <ReadAgain onAgain={() => setAgain(n => n + 1)}>{current.error}</ReadAgain> : error || null} note={note}
    actions={<><Btn disabled={busy} onClick={close}>Cancel</Btn><Btn kind="go" data-action="confirm-move" disabled={!ready || crowded} onClick={confirm}>{busy ? doing : verb}</Btn></>}>
    {(mode === "swap" || mode === "takeover") && !fixed && <SwapWithPicker inputRef={pickerRef}
      label={mode === "swap" ? "Swap with" : "Take over the place of"} servers={servers} except={record.key} value={other}
      disabled={busy} onPick={key => { setOtherKey(key); setError(""); }}/>}
    {(mode === "swap" || mode === "takeover") && otherKey && !other && <p className="k-warn pl-line" role="alert" data-other-gone=""><bdi>{picked.current?.name || otherKey}</bdi> is not in the lab under this name any more.{!fixed && " Choose another server."}</p>}

    {moving && !fixed && <div className="pl-pick">
      <Field label="Rack">
        <select className="k-in" value={rack} disabled={busy} onChange={e => choose(e.target.value)}>
          {racks.map(r => <option key={r} value={r}>{rackLabel(r)}</option>)}
        </select>
      </Field>
      <FloorChoice rack={rack} rows={floorRows(servers, record, rack, data.rackItems)} value={floor} disabled={busy} onPick={u => choose(rack, u)}/>
      <div className="pl-col">{ports}{notes}</div>
    </div>}
    {moving && fixed && (empty ? <div className="pl-grid">{ports}</div> : notes)}
    {pinAlso.length > 0 && <p className="pl-line"><bdi>{listWords(pinAlso)}</bdi> {pinAlso.length > 1 ? `are pinned to the ${placesWord(record.drawn?.rack)} they show` : `is pinned to the ${placeWord(record.drawn?.rack)} it shows`} now as well.</p>}

    {effective !== "pin" && body && <div className="pl-units" role="group" aria-label="Units that move with the server" data-units-follow="">
      {!noUnits && <label className="dlg-check"><input type="checkbox" checked={unitsFollow} disabled={busy} onChange={e => { setUnitsFollow(e.target.checked); setError(""); }}/>
        <span>Move the units on this floor with the server
          {unitsFollow ? goAlong.map(m => <small key={m.server} data-moves-with={m.server} dir="auto">{m.text}</small>)
            : <small data-units-stay="" dir="auto">{staying?.length ? `${listWords(staying.flatMap(unitNamesOf))} ${staying.flatMap(unitNamesOf).length > 1 ? "stay" : "stays"} there.` : "They stay where they are."}</small>}
          {stays && <small>{stays}</small>}</span></label>}
      {noUnits && <p className="k-dim pl-line">{record.floorShared?.length ? <>No unit goes along: the ones on its {placeWord(record.drawn?.rack)} belong to <bdi>{listWords(record.floorShared)}</bdi> as well.</> : "No unit goes along."}{stays && ` ${stays}`}</p>}
    </div>}

    {body && <div data-move-preview="" aria-live="polite">
      {effective !== "pin" && (shown ? <ChangeTable plan={shown} servers={servers} only={record.key} busy={!planned}/>
        : !current.error && <p className="k-dim pl-line" role="status">Checking what changes</p>)}
      {planned && <Unchecked list={unchecked} reading={reading}/>}
    </div>}
  </DialogFrame>;
}
