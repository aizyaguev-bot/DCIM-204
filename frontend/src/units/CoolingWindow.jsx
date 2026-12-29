// open=cooling:<id>: the window of a cooling unit: where it is, its name, and what stands on that floor. Operators move and
// rename it; every save (PUT /api/chillers with If-Match) is made on a list read now, changes this one unit and never
// drops another one, and has an Undo that is refused once the unit was changed again. Admins delete and restore it.
// Props: { target: { kind: "cooling", id, sec? }, onClose }
import { useEffect, useRef, useState } from "react";
import { saveLayout } from "../api/layout.js";
import { assertKeepsUnits, coolingChange, normalizeChillers, undoCoolingChange, updateChiller, validShelf } from "../components/racks/chillers.js";
import { isStorageRack, placeWord, rackLabel, validFloor } from "../components/racks/floors.js";
import { hasRack } from "../lab/labIndex.js";
import { Lk, useCopyLink } from "../map/dockParts.jsx";
import { ownerOf } from "../server/ownerKey.js";
import { InlineEdit, Section, Value } from "../server/sections/parts.jsx";
import { Btn } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import WindowShell from "../window/WindowShell.jsx";
import DeletedNotice from "./DeletedNotice.jsx";
import { useDeletedEntry } from "./deletedList.js";
import MoveDialog from "./MoveDialog.jsx";
import { floorServer } from "./unitModel.js";
import { mapTarget, placeWords } from "./unitText.js";
import "./units.css";

const asArray = value => (Array.isArray(value) ? value : []);
const NAME_MAX = 40;
// "Rack-04, floor 3", "Rack-04, whole rack", "Rack-04, U 17" (an old number), "No rack".
const coolingPlace = unit => (unit?.rack ? placeWords(unit.rack, validShelf(unit.u) ? unit.u : 0) : "No rack");

export default function CoolingWindow({ target, onClose }) {
  const { data, act, can, open } = useLabWindow();
  const copyLink = useCopyLink();
  const busyRef = useRef(false), seen = useRef(null);
  const [dialog, setDialog] = useState(""), [renaming, setRenaming] = useState(false);
  const unit = asArray(data.chillers?.units).find(u => u && String(u.id) === String(target.id)) || null;
  if (unit) seen.current = unit;
  // Gone (a fresh list without it): its entry in the deleted items, so the window names it and offers Restore (Admin).
  const deleted = useDeletedEntry("cooling", target.id, !unit && data.chillers ? "gone" : null);
  // sec=move and sec=delete (a link) open their dialog once; nothing is applied by itself.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !unit) return;
    asked.current = true;
    if (target.sec === "move" && can.operate) setDialog("move");
    if (target.sec === "delete" && can.admin) act.openDelete([{ kind: "cooling", id: String(unit.id) }]);
  }, [!!unit]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!unit) {
    const [entry] = deleted, choices = asArray(data.chillers?.units).filter(u => u && u.id != null).map(u => ({ id: u.id, name: u.name, place: coolingPlace(u) }));
    return <WindowShell kind="cooling" name={entry?.entry?.name || seen.current?.name || target.id} onClose={onClose} can={{ operate: false, admin: false }} readOnlyText=""
      state={{ word: !data.chillers ? "Reading the cooling unit" : entry ? "Deleted" : "Not found", tone: "unknown" }}>
      {data.chillers && <DeletedNotice deleted={deleted} canRestore={can.admin} act={act} noun="cooling unit" choices={choices} onOpen={id => open({ kind: "cooling", id }, { replace: true })}
        fallback={seen.current ? "It is no longer in the list of cooling units." : `There is no cooling unit with the id ${target.id}.`}/>}
    </WindowShell>;
  }

  const name = unit.name || unit.id, place = coolingPlace(unit), onFloor = !!unit.rack && validShelf(unit.u), word = placeWord(unit.rack);
  const lost = !!unit.rack && !hasRack(data, unit.rack);      // its rack was deleted or renamed: nothing to show on the map
  const server = unit.rack && validFloor(unit.u, unit.rack) ? floorServer(data.locations, unit.rack, unit.u, data.hidden, data.rackOrder) : null;
  const saveOn = change => act.during(() => saveLayout("/api/chillers", doc => { const next = change(doc); assertKeepsUnits(doc, next); return next; }));

  // One change to this unit, on the list as it is saved now. said: what the message says.
  async function save(after, said) {
    let change = null;
    busyRef.current = true;
    try {
      await saveOn(doc => {
        const base = normalizeChillers(doc), now = base.units.find(x => x && typeof x === "object" && x.id === unit.id);
        if (!now) throw new Error("This cooling unit was deleted in another session, so nothing was saved.");
        change = coolingChange(now, { name: now.name, rack: now.rack ?? null, u: now.u ?? null, ...after });
        return updateChiller(base, unit.id, change.after);
      });
    } finally { busyRef.current = false; }
    await act.reload(["inventory"]);
    act.toast(said, { undo: async () => {
      try {
        await saveOn(doc => undoCoolingChange(doc, change));
        await act.reload(["inventory"]);
        act.toast("name" in after ? `It is called ${change.before.name} again.` : `${change.before.name} is ${change.before.rack ? `in ${coolingPlace(change.before)}` : "in no rack"} again.`);
      } catch (e) { act.toast(/was changed in another session/.test(e.message) ? `Not undone: ${change.name} was changed again meanwhile.` : `Not undone: ${e.message || e}`, { tone: "error" }); }
    } });
  }
  const showOnMap = () => act.showOnRacks(unit.rack, mapTarget(unit.rack, unit.u, `cooling:${unit.id}`));
  const move = to => save({ rack: to.rack || null, u: to.rack && to.u ? to.u : null }, to.rack ? `Moved ${name} to ${placeWords(to.rack, to.u)}.` : `${name} is in no rack now.`);
  const takeOff = () => save({ u: null }, `${name} is in ${rackLabel(unit.rack)} now, on no ${word}.`).catch(e => act.toast(`Not saved: ${e.message || e}`, { tone: "error" }));
  async function rename({ name: typed }) {
    const next = typed.trim();
    if (!next) throw new Error("A cooling unit needs a name.");
    if (next.length > NAME_MAX) throw new Error(`The name can have at most ${NAME_MAX} characters.`);
    if (next !== unit.name) await save({ name: next }, `Renamed ${name} to ${next}.`);
  }

  return <WindowShell kind="cooling" name={name} can={can} busyRef={busyRef} onClose={onClose} mark="none" state={{ word: "Cooling unit", tone: "off" }} facts={[place]}
    bar={<>
      <Btn icon="move" data-action="move-cooling" onClick={() => setDialog("move")}>Move</Btn>
      <Btn icon="edit" data-action="rename-cooling" aria-pressed={renaming} disabled={renaming} onClick={() => setRenaming(true)}>Rename</Btn>
    </>}
    more={[
      unit.rack && unit.u != null && unit.u !== "" && { id: "off", label: `Take off the ${word}`, icon: "blank", onSelect: takeOff },
      unit.rack && !lost && { id: "map", label: "Show on the map", icon: "map", anyone: true, onSelect: showOnMap },
      { id: "link", label: "Copy link", icon: "link", anyone: true, onSelect: () => copyLink(`open=cooling:${encodeURIComponent(unit.id)}`, name) },
    ]}
    deleteTarget={{ kind: "cooling", id: String(unit.id) }} deleteRole="admin">
    {renaming && can.operate && <Section title="Name" id="name">
      <InlineEdit what="the name" fields={[{ name: "name", label: "Name", value: unit.name || "", maxLength: 60 }]} saved={unit.name || ""} busyRef={busyRef} onSave={rename} onClose={() => setRenaming(false)}/>
    </Section>}
    <Section title="Place" id="place">
      <div className="sv-line">
        <Value text={place} action={`Move ${name}`} className={unit.rack ? "" : "k-dim"} data-action="place" onEdit={can.operate ? () => setDialog("move") : null}/>
        {unit.rack && !lost && <Btn size="sm" icon="map" className="sv-end sv-map" data-action="show-on-map" onClick={showOnMap}>Show on the map</Btn>}
      </div>
      {lost && <p className="k-warn">{rackLabel(unit.rack)} is not in the lab any more. Move the cooling unit to where it stands now.</p>}
      {onFloor && !lost && !validFloor(unit.u, unit.rack) && <p className="k-dim">{rackLabel(unit.rack)} has no {isStorageRack(unit.rack) ? "shelf" : "floor"} {unit.u}. The old number is kept until it is moved.</p>}
    </Section>
    {server && <Section title={word === "floor" ? "On this floor" : "On this shelf"} id="floor">
      <div className="sv-line"><Lk dir="auto" onClick={() => act.openServer(server.key)}>{server.name}</Lk><span className="k-dim" dir="auto">{ownerOf(server, data.owners).value || (data.owners ? "No owner" : "")}</span></div>
      <p className="k-dim">The cooling unit stays here when the server moves</p>
    </Section>}
    <Section title="Id" id="id"><div className="sv-line"><span className="sv-value k-mono">{unit.id}</span></div></Section>
    {dialog === "move" && can.operate && <MoveDialog name={name} dialog="cooling-move" cooling at={unit.rack ? { rack: unit.rack, u: validShelf(unit.u) ? unit.u : 0, position: "" } : null} data={data}
      others={unit.rack ? [NO_RACK] : []} onMove={move} onClose={() => setDialog("")}/>}
  </WindowShell>;
}
const NO_RACK = { label: "No rack", action: "Take out of the rack", place: { rack: "", u: 0, position: "" } };
