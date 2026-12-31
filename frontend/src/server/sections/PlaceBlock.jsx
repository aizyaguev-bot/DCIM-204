// Place (v1 §1.3): the rack and floor or shelf. A click on it opens the Move dialog; a place the map only numbered itself
// can be pinned; who shares the floor, and a name that stands on two floors, are said here. Every role reads it.
// Props: { record, floor, can, act }.
import { Links, Lk } from "../../map/dockParts.jsx";
import { placeWord } from "../../components/racks/floors.js";
import { Btn } from "../../ui/kit.jsx";
import { conflictWords, placeWords } from "../serverText.js";
import { Section, Value } from "./parts.jsx";

export default function PlaceBlock({ record, floor, can, act }) {
  const drawn = record.drawn, rack = drawn?.rack || record.rack;
  const others = floor ? [floor.server, ...floor.more].filter(s => s && s.key !== record.key) : [];
  return <Section title="Place" id="place" data-place="">
    <div className="sv-line">
      <Value text={placeWords(record)} action={`Move ${record.name}`} data-place-text="" data-action="move-to" onEdit={can.operate ? () => act.openMove({ mode: "move" }) : null}/>
      {rack && !record.removed?.active && <Btn size="sm" icon="map" className="sv-end sv-map" data-action="show-on-racks" onClick={() => act.showOnRacks(rack)}>Show on the map</Btn>}
    </div>
    {drawn?.auto && <p>It stands there only because that is the next free {placeWord(drawn.rack)}.{can.operate && <> <Lk data-action="pin" onClick={() => act.openMove({ mode: "pin" })}>Pin it there</Lk></>}</p>}
    {others.length > 0 && <p data-place-shared="">Shares the {placeWord(rack)} with <Links items={others.map(s => ({ id: s.key, name: s.name }))} onPick={s => act.openServer(s.id)}/></p>}
    {!record.pdu.length && !record.removed?.active && <p className="k-dim">Without a PDU outlet it is not drawn on the map.</p>}
    {record.placeConflict && <p className="k-warn" dir="auto">{conflictWords(record.placeConflict)}</p>}
  </Section>;
}
