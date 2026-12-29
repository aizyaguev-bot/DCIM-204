// The small map: the racks with their four floors and the storage shelves, so a place can be tapped instead of scanned.
// Filled: a unit is recorded there. Hollow: nothing is. Green: the chosen place. White edge: where the shown unit is
// recorded now. The arrow keys walk the places; Enter or Space chooses.
import { useMemo, useRef, useState } from "react";
import { MAIN_STORAGE } from "../api/inventory.js";
import { STORAGE_SHELVES, floorsFor, isStorageRack, placeWord, rackLabel } from "../components/racks/floors.js";
import { Btn, Field, cx } from "../ui/kit.jsx";
import { atPlace, placeName, samePlace, unitNames, validPlace } from "./places.js";

const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
// A name in a tile: its first word. On a phone it may break before its number, whose last digit tells two servers apart.
const TileName = ({ name, none }) => { const [, letters, rest] = /^(\D*)(\S*)/.exec(String(name || "").trim().split(/\s+/)[0] || none); return <b>{letters}{rest && <><wbr/>{rest}</>}</b>; };

export default function PlaceMap({ groups, racks, place, at, onChoose, onClear, busy }) {
  const [other, setOther] = useState(false);
  const here = atPlace(groups, place);
  return <div className="sc-place">
    <header>
      <div><h2 dir="auto">{place ? placeName(place, { whole: true }) : "Choose a place"}</h2>
        <p>{!place ? "Scan its label or tap it here." : here.server ? <><b dir="auto">{here.server.name}</b>, <span dir="auto">{here.server.owner || "no owner"}</span>. </> : here.rack?.storage || !place.u ? null : groups.known ? "No server here. " : "The servers are not read yet. "}
          {place && (here.units.length ? <>Recorded here: <span dir="auto">{unitNames(here.units)}</span>.</> : "No unit is recorded here.")}</p></div>
      {place && <Btn size="sm" onClick={onClear}>Clear</Btn>}
    </header>
    <Map groups={groups} place={place} at={at} onChoose={onChoose}/>
    <div className="sc-key" aria-hidden="true"><span><i data-has=""/>A unit is recorded</span><span><i/>Empty</span>{at && <span><i data-at=""/>This unit now</span>}<span>A heading is the whole rack.</span></div>
    <Btn kind="quiet" size="sm" className="sc-other" icon={other ? "up" : "down"} aria-expanded={other} onClick={() => setOther(o => !o)}>Another place or a position</Btn>
    {other && <OtherPlace key={place ? placeName(place) : ""} racks={racks} place={place} busy={busy} onUse={value => { setOther(false); onChoose(value); }}/>}
  </div>;
}

function Map({ groups, place, at, onChoose }) {
  const ref = useRef(null);
  // Main storage without any unit is one place, like its one label; with units its shelves are drawn.
  const { racks, storages } = useMemo(() => ({ racks: groups.racks, storages: groups.storages }), [groups]);
  const wide = storages.filter(s => s.name !== MAIN_STORAGE || s.units.length), main = storages.find(s => s.name === MAIN_STORAGE && !s.units.length);
  function onKeyDown(e) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const from = e.target.closest?.("[data-place]");
    if (!step || !from) return;
    e.preventDefault();
    const a = from.getBoundingClientRect(), x = a.left + a.width / 2, y = a.top + a.height / 2;
    let best = null, near = Infinity;
    for (const el of ref.current.querySelectorAll("[data-place]")) {
      if (el === from) continue;
      const b = el.getBoundingClientRect(), dx = b.left + b.width / 2 - x, dy = b.top + b.height / 2 - y;
      const along = dx * step[0] + dy * step[1], across = Math.abs(dx * step[1]) + Math.abs(dy * step[0]);
      if (along <= 4 || along + across * 3 >= near) continue;
      near = along + across * 3; best = el;
    }
    best?.focus();
  }
  // One stop for Tab: the chosen place, else the first one.
  const is = (rack, u) => !!place && place.rack === rack && Number(place.u) === u;
  const known = place && [...racks, ...storages].some(r => r.name === place.rack && (Number(place.u) || 0) <= r.floors.length);
  let first = true;
  const stop = (rack, u) => { const on = known ? is(rack, u) : first; first = false; return on ? 0 : -1; };
  const cell = (r, f) => {
    const chosen = is(r.name, f.n), now = !!at && samePlace({ ...at, position: "" }, { rack: r.name, u: f.n });
    // What stands on the button comes first: "OPT12 1 unit, Rack-01, floor 2", "15, Storage shelf, shelf 15, empty".
    const units = f.units.length ? many(f.units.length, "unit") : "", where = placeName({ rack: r.name, u: f.n });
    const said = (r.storage ? [f.n, where, f.server?.name, units || "empty"] : [[f.server?.name || (groups.known ? "Free" : "Server not read yet"), units].filter(Boolean).join(" "), where, groups.known && !units && "empty"]).filter(Boolean).join(", ");
    return <button key={f.key} type="button" data-place={f.key} className={cx("sc-cell", r.storage && "is-shelf")} data-has={f.units.length ? "" : undefined} data-at={now ? "" : undefined} aria-pressed={chosen}
      tabIndex={stop(r.name, f.n)} aria-label={said} title={[f.server?.name, ...f.units.map(u => u.name)].filter(Boolean).join("\n") || undefined} onClick={() => onChoose({ rack: r.name, u: f.n, position: "" })}>
      {r.storage ? f.n : <><TileName name={f.server?.name} none={groups.known ? "Free" : "–"}/>{" "}<small>{f.units.length ? many(f.units.length, "unit") : ""}</small></>}</button>;
  };
  const head = r => <button type="button" data-place={`${r.name}.0`} className="sc-rk" aria-pressed={is(r.name, 0)} data-at={at && at.rack === r.name && !at.u ? "" : undefined} tabIndex={stop(r.name, 0)}
    aria-label={`${rackLabel(r.name)}, ${r.storage ? "whole storage" : "whole rack"}`} title={r.storage ? "The whole storage, no shelf" : "The whole rack, no floor"} onClick={() => onChoose({ rack: r.name, u: 0, position: "" })}>{rackLabel(r.name)}</button>;
  return <div className="sc-map" ref={ref} role="group" aria-label="Places in the lab" onKeyDown={onKeyDown}>
    {racks.length > 0 && <div className="sc-racks" data-many={racks.length > 8 ? "" : undefined} style={{ "--n": racks.length }}>
      <div className="sc-nums" aria-hidden="true"><i/>{racks[0].floors.map(f => <i key={f.n}>{f.n}</i>)}</div>
      {racks.map(r => <div key={r.name} className="sc-rack">{head(r)}{r.floors.map(f => cell(r, f))}</div>)}
    </div>}
    {wide.map(s => <div key={s.name} className="sc-store">{head(s)}<div>{s.floors.map(f => cell(s, f))}</div></div>)}
    {main && <button type="button" data-place={`${main.name}.0`} className="sc-cell is-shelf" aria-pressed={is(main.name, 0)} data-at={at?.rack === main.name ? "" : undefined} tabIndex={stop(main.name, 0)} aria-label="Main storage, empty"
      onClick={() => onChoose({ rack: main.name, u: 0, position: "" })}>Main storage</button>}
  </div>;
}

// Any place by its numbers: a rack that is not drawn, an old U number, a position on the shelf. It is taken only by its
// button, because a new barcode that waits is registered in the place that is chosen.
function OtherPlace({ racks, place, onUse, busy }) {
  const [rack, setRack] = useState(place?.rack || ""), [u, setU] = useState(place ? String(place.u) : "0"), [position, setPosition] = useState(place?.position || "");
  const main = rack === MAIN_STORAGE, most = main ? STORAGE_SHELVES : 42, word = isStorageRack(rack) ? "shelf" : placeWord(rack);
  const value = { rack, u: u.trim() === "" ? NaN : Number(u), position: main ? "" : position.trim() }, ok = validPlace(value, racks);
  const wrong = rack && u.trim() !== "" && !(Number.isInteger(value.u) && value.u >= 0 && value.u <= most);
  return <form className="sc-otherform" onSubmit={e => { e.preventDefault(); if (ok) onUse(value); }}>
    <Field label="Rack or storage"><select className="k-in" value={rack} onChange={e => { setRack(e.target.value); setU("0"); setPosition(""); }}><option value="">Choose</option>{racks.map(r => <option key={r} value={r}>{rackLabel(r)}</option>)}</select></Field>
    <Field label={word === "shelf" ? "Shelf (0: all)" : "Floor (0: all)"}><input className="k-in" type="number" min="0" max={most} value={u} onChange={e => setU(e.target.value)}/></Field>
    <Field label="Position"><input className="k-in" maxLength={80} value={position} disabled={main} placeholder="left, slot A" onChange={e => setPosition(e.target.value)}/></Field>
    <Btn type="submit" disabled={!ok || busy}>Use this place</Btn>
    {wrong && <p role="alert" className="k-bad">Type a whole number from 0 to {most}.</p>}
    {rack && !main && ok && value.u > floorsFor(rack) && <p>{rack} has {floorsFor(rack)} {word === "shelf" ? "shelves" : "floors"}. A higher number is kept as an old U number.</p>}
  </form>;
}
