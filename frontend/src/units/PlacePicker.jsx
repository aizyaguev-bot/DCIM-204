// A place for a unit or a cooling unit, chosen on the small map of the racks and the storage shelves (scan/PlaceMap.jsx, the
// one of Scan & Track): a tap on a floor, a shelf or a whole rack; or the label of the place, scanned into the field.
// "Another place or a position" under the map takes any number and a position on the shelf.
import { useId, useMemo, useState } from "react";
import { parseLocationCode } from "../api/inventory.js";
import { rackLabel } from "../components/racks/floors.js";
import { buildMap } from "../map/mapModel.js";
import PlaceMap from "../scan/PlaceMap.jsx";
import { placeGroups } from "../scan/places.js";
import "../scan/scan.css";
import { Icon } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import { rackChoices } from "./unitModel.js";
import "./units.css";

const list = value => (Array.isArray(value) ? value : []);

// What the map shows: every rack, the server on each floor and what is recorded there: the units, or the cooling units.
function places(data, cooling) {
  const map = data.locations ? buildMap(data) : null, racks = rackChoices(data);   // buildMap first: it says which racks are storage
  const items = cooling ? list(data.chillers?.units).filter(unit => unit?.rack) : Object.entries(data.rackItems || {}).flatMap(([rack, units]) => list(units).filter(Boolean).map(unit => ({ ...unit, rack })));
  return { racks, groups: placeGroups({ racks, items, map }) };
}

// place: the chosen { rack, u, position } or null; at: where the thing is now. onEnter: Enter in the empty field.
export default function PlacePicker({ data, place, at = null, cooling = false, busy = false, inputRef = null, onChoose, onEnter = null }) {
  const { errors } = useLabWindow();
  const { racks, groups } = useMemo(() => places(data, cooling), [data, cooling]);
  const [error, setError] = useState("");
  const id = useId();
  // Until the servers and the racks are read, a floor would look free that is not.
  const read = !!data.locations && (list(data.devices).length > 0 || !list(data.locations.racks).length), failed = !data.locations && errors?.locations;
  function scan(field) {
    const code = field.value.trim();
    field.value = "";
    if (!code) { onEnter?.(); return; }
    let found = null;
    try { found = parseLocationCode(code); } catch { /* said below */ }
    if (!found) setError("This is not the label of a place. Scan the label of a floor or a shelf, or tap it on the map.");
    else if (!racks.includes(found.rack)) setError(`${rackLabel(found.rack)} is not in the lab.`);
    else { setError(""); onChoose(found); }
  }
  return <div className="un-place" data-none={place ? undefined : ""} data-cooling={cooling ? "" : undefined}>
    <label className="un-scan"><Icon name="scan" size={18}/><span className="k-sr">Place label</span>
      <input ref={inputRef} type="text" placeholder="Scan the label of the place, or tap it" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} disabled={busy} maxLength={600}
        aria-invalid={error ? true : undefined} aria-describedby={error ? id : undefined} onChange={() => setError("")}
        onKeyDown={e => { if (e.key !== "Enter" || e.nativeEvent.isComposing) return; e.preventDefault(); scan(e.currentTarget); }}/></label>
    {error && <p id={id} role="alert" className="k-bad">{error}</p>}
    {failed && <p role="alert" className="k-warn">The servers could not be read, so this does not show which floors are free.</p>}
    {read || failed ? <PlaceMap groups={groups} racks={racks} place={place} at={at} busy={busy} onChoose={next => { setError(""); onChoose(next); }} onClear={() => onChoose(null)}/>
      : <p role="status" className="k-dim">Reading the racks</p>}
  </div>;
}
