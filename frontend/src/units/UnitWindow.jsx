// open=unit:<id>: the window of a unit (one record of the equipment list): where it is, whose it is, what it is, and what
// happened to it. Its rows are the server window's: a subject at the left, its value beside it, a pencil opens the editor.
//   place    Move opens the small map of the lab (units/MoveDialog.jsx); sec=move in the address opens it at once
//   owner    on a floor or shelf with a server the owner of that server (the lab owner's rule, unitOwner.js), said and
//            linked, never edited here; else its own owner, chosen from a menu
//   details  units/UnitForm.jsx with units/useUnitEdit.js
// Every save names the revision of the list it was made on (units/unitSave.js) and has an Undo.
// Props: { target: { kind: "unit", id, sec? }, onClose }
import { useCallback, useEffect, useRef, useState } from "react";
import { accountRequest } from "../accounts.jsx";
import { loadLayout } from "../api/layout.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import ScanUnitDialog from "../components/racks/ScanUnitDialog.jsx";
import { floorsFor, isStorageRack, rackHasFloors, validFloor } from "../components/racks/floors.js";
import { useEngineers } from "../engineers.jsx";
import { Lk, useCopyLink } from "../map/dockParts.jsx";
import { Section, Value } from "../server/sections/parts.jsx";
import { TWIN_ENABLED, itemRef } from "../twinLinks.js";
import { Btn, MenuBtn } from "../ui/kit.jsx";
import { itemOwnerKey } from "../unitOwner.js";
import { useLabWindow } from "../window/labWindowContext.js";
import WindowShell from "../window/WindowShell.jsx";
import DeletedNotice from "./DeletedNotice.jsx";
import { useDeletedEntry } from "./deletedList.js";
import History from "./History.jsx";
import MoveDialog from "./MoveDialog.jsx";
import UnitForm, { putRackItems } from "./UnitForm.jsx";
import { findUnit, unitOwner, unitU } from "./unitModel.js";
import { moveTask, saveList, undoMoveTask } from "./unitSave.js";
import { mapTarget, placeWords, seenWords, typeWords, unitEvents, unitWhere } from "./unitText.js";
import { takenText } from "./unitDraft.js";
import useUnitEdit from "./useUnitEdit.js";
import "./units.css";

export { findUnit };

function OwnerBlock({ item, rack, owner, server, known, can, act, dirtyRef }) {
  const confirm = useConfirm();
  const serverRef = useRef(server);   // the floor's server now (live sync), for a question that is still open
  serverRef.current = server;
  const { engineers, error: listError, refresh } = useEngineers() || {};
  const [state, setState] = useState({ busy: false, error: "" });
  const word = rackHasFloors(rack) ? "floor" : "shelf", name = item.name || item.id;
  async function openServer() {
    if (dirtyRef?.current && !(await confirm({ title: `Discard your unsaved changes to ${name} and open ${server.name}?`,
      action: "Discard and open", targets: [`${name}: unsaved changes`, `Opens ${server.name}`],
      impact: `Your unsaved changes to ${name} are lost.`,
      revalidate: () => (serverRef.current?.key === server.key ? null
        : `The server on this ${word} changed meanwhile. Nothing was discarded; close this and look at the unit again.`) }))) return;
    act.openServer(server.key);
  }
  if (server && known === true) return <Section title="Owner" id="owner" data-unit-owner="derived">
    <div className="sv-line"><span className={owner ? "sv-value" : "sv-value k-dim"} dir="auto" data-owner-value="">{owner || "No owner"}</span></div>
    <p className="k-dim">{owner ? "The owner of" : "Like"} <Lk dir="auto" data-action="open-owner-server" onClick={openServer}>{server.name}</Lk>, the server on this {word}.{can.operate && " It is changed there."}</p>
  </Section>;
  // Before the servers and the owners are read nobody can say whose it is.
  if (known !== true) return <Section title="Owner" id="owner" data-unit-owner="unknown">
    <div className="sv-line"><span role={known ? "alert" : "status"} className={known ? "k-warn" : "k-dim"}>{known ? `The ${known} could not be read, so its owner is not known.` : "Reading the owner"}</span></div>
  </Section>;
  const people = (engineers || []).filter(e => e.active);
  async function choose(person) {
    const key = itemOwnerKey(item.id), was = (engineers || []).find(e => e.name === owner) || null;
    const put = id => act.during(() => accountRequest(`/opt-owners/${encodeURIComponent(key)}`, "PUT", { engineer_id: id }));
    setState({ busy: true, error: "" });
    try {
      await put(person?.id ?? null);
      await act.reload(["owners"]);
      setState({ busy: false, error: "" });
      act.toast(person ? `The owner of ${name} is ${person.name} now.` : `${name} has no owner now.`, owner && !was ? {} : { undo: async () => {
        try {
          const now = await accountRequest("/opt-owners");
          if ((now?.[key] || "") !== (person?.name || "")) { act.toast(`Not undone: the owner of ${name} was changed again meanwhile.`, { tone: "error" }); return; }
          await put(was?.id ?? null); await act.reload(["owners"]);
          act.toast(was ? `The owner of ${name} is ${was.name} again.` : `${name} has no owner again.`);
        } catch (e) { act.toast(`Not undone: ${e.message || e}`, { tone: "error" }); }
      } });
    } catch (e) { setState({ busy: false, error: `Not saved: ${e.message || e}` }); }
  }
  // While it saves, the button keeps the keyboard's place and opens nothing.
  const wait = e => { if (state.busy && !["Tab", "Escape"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); } };
  const items = () => [...people.map(e => ({ id: e.id, label: e.name, icon: "user", checked: e.name === owner || undefined, onSelect: () => choose(e) })),
    "-", { id: "none", label: "No owner", icon: "close", disabled: !owner, note: owner ? undefined : "It has none now", onSelect: () => choose(null) }];
  return <Section title="Owner" id="owner" data-unit-owner="own">
    <div className="sv-line">{can.operate && !listError
      ? <MenuBtn kind="quiet" className={owner ? "sv-own" : "sv-own k-dim"} data-action="owner" data-owner-value="" items={items} disabled={!people.length} aria-busy={state.busy || undefined} aria-disabled={state.busy || undefined} onClickCapture={wait} onKeyDownCapture={wait} menuLabel={`Owner of ${name}`} aria-label={`${state.busy ? "Saving" : owner || "No owner"}. Change the owner of ${name}`}><span dir="auto">{state.busy ? "Saving" : owner || "No owner"}</span></MenuBtn>
      : <span className={owner ? "sv-value" : "sv-value k-dim"} dir="auto" data-owner-value="">{owner || "No owner"}</span>}</div>
    {can.operate && <p className="k-dim">Its own, because no server is on {unitU(item) ? `this ${word}` : "its place"}</p>}
    {can.operate && listError && <p role="alert" className="k-warn">The engineer list did not load. <Lk onClick={() => refresh?.().catch(() => {})}>Try again</Lk></p>}
    {state.error && <p role="alert" className="k-bad" dir="auto">{state.error}</p>}
  </Section>;
}

// The search of a window whose unit is gone: every unit now, with its place.
const unitChoices = rackItems => Object.entries(rackItems && typeof rackItems === "object" ? rackItems : {})
  .flatMap(([rack, list]) => (Array.isArray(list) ? list : []).filter(item => item && item.id != null)
    .map(item => ({ id: item.id, name: item.name, place: unitWhere(item, rack), text: [item.serial_number, item.barcode, item.model].filter(Boolean).join(" ") })));

export default function UnitWindow({ target, onClose }) {
  const { data, errors, act, can, open } = useLabWindow();
  const confirm = useConfirm();
  const copyLink = useCopyLink();
  const busyRef = useRef(false), root = useRef(null), dirtyRef = useRef(false);
  const [dialog, setDialog] = useState("");                  // "move" | "scan"
  const found = findUnit(data.rackItems, target.id);
  const seen = useRef(null);                                 // the unit as it was shown last: its name when it is gone
  if (found) seen.current = found;
  const lab = useRef(data);
  lab.current = data;
  // Every change of the list goes through here. fresh: on a list read now (an Undo), not on the one that is shown.
  const save = useCallback(async (task, shown = true) => {
    const { rackItems, etags } = lab.current;
    try { return await act.during(() => saveList(task, { ...(shown ? { list: rackItems, etag: etags?.rackItems } : {}), load: () => loadLayout("/api/rack-items"), put: putRackItems })); }
    finally { await act.reload(["inventory"]); }
  }, [act]);
  const edit = useUnitEdit({ item: found?.item || null, busyRef, root, save, toast: act.toast, who: (field, value, said) => takenText(lab.current.rackItems, target.id, field, value, said) });
  dirtyRef.current = edit.dirty && edit.open > 0;
  // Gone (a fresh equipment list without it): its entry in the deleted items, so the window names it and offers Restore.
  const deleted = useDeletedEntry("unit", target.id, !found && data.rackItems ? "gone" : null);

  // sec=move and sec=delete (a link, the map) open their dialog once; nothing is applied by itself.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !found) return;
    asked.current = true;
    if (target.sec === "move" && can.operate) setDialog("move");
    if (target.sec === "delete" && can.operate) act.openDelete([{ kind: "unit", id: String(found.item.id) }]);
  }, [!!found]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!found) {
    const [entry] = deleted, name = entry?.entry?.name || seen.current?.item?.name || target.id;
    return <WindowShell kind="unit" name={name} onClose={onClose} can={{ operate: false, admin: false }} readOnlyText=""
      state={{ word: !data.rackItems ? "Reading the unit" : entry ? "Deleted" : "Not found", tone: "unknown" }}>
      {data.rackItems && <DeletedNotice deleted={deleted} canRestore={can.operate} role="Operator" act={act} noun="unit" choices={unitChoices(data.rackItems)} onOpen={id => open({ kind: "unit", id }, { replace: true })}
        fallback={seen.current ? "It is no longer in the equipment list." : `There is no unit with the id ${target.id}.`}/>}
    </WindowShell>;
  }

  const { item, rack } = found, name = item.name || item.id, u = unitU(item), where = unitWhere(item, rack), storage = isStorageRack(rack);
  const { owner, server } = unitOwner(item, rack, data);
  // true, or what could not be read ("servers", "owners"), or "" while it is read.
  const known = data.locations && data.owners ? true : errors?.locations && !data.locations ? "servers" : errors?.owners && !data.owners ? "owners" : "";
  const last = seenWords(item), type = typeWords(item.type), at = { rack, u, position: item.shelf_position || "" }, tag = item.serial_number ? `S/N ${item.serial_number}` : "";
  // More units are scanned onto its floor or shelf; from a place without one, onto floor 1 or into the whole storage.
  const scanU = validFloor(u, rack) ? u : storage ? 0 : 1;

  async function move(place) {
    await save(moveTask(item, at, place));
    act.toast(`Moved ${name}${tag && ` (${tag})`} to ${placeWords(place.rack, place.u, place.position)}.`, { undo: async () => {
      try { await save(undoMoveTask(item, at, place), false); act.toast(`${name} is in ${where} again.`); }
      catch (e) { act.toast(e.refused ? e.message : `Not undone: ${e.message || e}`, { tone: "error" }); }
    } });
  }
  async function showOnMap() {
    if (dirtyRef.current && !(await confirm({ title: `Discard your unsaved changes to ${name}?`, action: "Discard and show the map", impact: `Your unsaved changes to ${name} are lost.` }))) return;
    act.showOnRacks(rack, mapTarget(rack, u, item.id));
  }

  return <WindowShell kind="unit" name={name} can={can} busyRef={busyRef} onClose={onClose}
    mark={last.old ? "error" : "none"} state={last.old ? { word: last.text, tone: "warn" } : { word: type, tone: "off" }} facts={last.old ? [type] : [last.text]}
    tools={TWIN_ENABLED && <Btn kind="quiet" title={`Show ${name} in 3D`} onClick={() => act.showIn3d(itemRef(item.id))}>3D</Btn>}
    bar={<>
      <Btn icon="move" data-action="move-unit" onClick={() => setDialog("move")}>Move</Btn>
      <Btn icon="edit" data-action="edit-unit" aria-pressed={edit.all} disabled={edit.all} onClick={() => edit.startAll()}>Edit</Btn>
    </>}
    more={[
      { id: "rename", label: "Rename", icon: "edit", onSelect: () => edit.start("name") },
      { id: "scan-unit", label: `Scan more units into ${placeWords(rack, scanU)}`, icon: "scan", onSelect: () => setDialog("scan") },
      { id: "map", label: "Show on the map", icon: "map", anyone: true, onSelect: showOnMap },
      { id: "link", label: "Copy link", icon: "link", anyone: true, onSelect: () => copyLink(`open=unit:${encodeURIComponent(item.id)}`, name) },
    ]}
    deleteTarget={{ kind: "unit", id: String(item.id) }} deleteRole="operator" maybeGone={last.old}>
    <div ref={root}>
      <Section title="Place" id="place">
        <div className="sv-line">
          <Value text={where} action={`Move ${name}`} data-action="place" onEdit={can.operate ? () => setDialog("move") : null}/>
          <Btn size="sm" icon="map" className="sv-end sv-map" data-action="show-on-map" onClick={showOnMap}>Show on the map</Btn>
        </div>
      </Section>
      <OwnerBlock item={item} rack={rack} owner={owner} server={server} known={known} can={can} act={act} dirtyRef={dirtyRef}/>
      <UnitForm item={item} edit={edit} can={can}/>
      <History events={unitEvents(item)} noun="unit"/>
    </div>
    {dialog === "move" && can.operate && <MoveDialog name={name} tag={tag} at={at} data={data} onMove={move} onClose={() => setDialog("")}/>}
    {dialog === "scan" && can.operate && <ScanUnitDialog target={{ rack, u: scanU, position: "", label: "" }} floorChoices={[0, ...Array.from({ length: floorsFor(rack) }, (_, i) => i + 1)]}
      onClose={() => setDialog("")} onItemsChanged={() => { act.reload(["inventory"]); }} onToast={(text, tone, undo) => act.toast(text, { tone: tone === "error" ? "error" : "ok", undo: undo || null })}/>}
  </WindowShell>;
}
