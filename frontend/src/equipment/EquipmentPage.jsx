// Equipment (?tab=inventory): every record of the lab in one list. The rail at the left holds the lists with their
// counts (on a phone the page's title is their menu), one line says what is shown and has its tools, and one table has
// the columns that fit it. The bar's search filters the list; a line opens its window; an owner and an address are
// changed right in the line. Which rows and columns there are is equipmentModel.js, on top of the Lab page's own model.
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, errorMessage } from "../api/client.js";
import { patchDevice } from "../api/devices.js";
import { csvText, outletCountCandidates } from "../api/serversList.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { useMediaQuery } from "../components/racks/hooks.js";
import AddDeviceDialog from "../devices/AddDeviceDialog.jsx";
import { mismatchShown, mismatchText, rackNames } from "../lab/labIndex.js";
import { buildMap } from "../map/mapModel.js";
import { sortText } from "../map/mapState.js";
import { rackLabel } from "../components/racks/floors.js";
import { pageOfTab } from "../shell/nav.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import AddUnitDialog from "../units/AddUnitDialog.jsx";
import { Btn, Menu, MenuBtn, Page } from "../ui/kit.jsx";
import { saveText } from "../ui/saveText.js";
import { useLabData } from "../window/labWindowContext.js";
import { unreadText } from "../window/unreadText.js";
import { AddCoolingDialog } from "./AddDialogs.jsx";
import CoolingHistory from "./CoolingHistory.jsx";
import DeletedItems from "./DeletedItems.jsx";
import EquipmentTable, { LineList } from "./EquipmentTable.jsx";
import { ListMenu, Rail, railGroups } from "./EquipmentRail.jsx";
import FreePorts from "./FreePorts.jsx";
import { BULK_MAX, byPower, canSelect, columnsFor, drawnRows, emptyText, equipmentRows, fileColumns, fileName, filterRows, FREE_FILE, freeDevices, groupRows, knownParts, listNote, listParams, listRows, listTitle, listType, nextSort, noneText, POWERS, railCounts,
  readView, sortRows, toggleAll, toggleRow, TYPES, unreadIn, withParams } from "./equipmentModel.js";
import { outletCountsQuestion, outletCountsText } from "./pastModel.js";
import "./equipment.css";

const ADMIN = "Needs the Admin role";
const NO_SORT = { key: "", dir: 1 };
// The order of each list is remembered for this browser tab; the one that is shown is in the address too (sort=).
const SORT_KEY = "dcim.equipment.sort";
const readSorts = () => { try { return JSON.parse(sessionStorage.getItem(SORT_KEY)) || {}; } catch { return {}; } };
const writeSorts = value => { try { sessionStorage.setItem(SORT_KEY, JSON.stringify(value)); } catch { /* storage unavailable */ } };

export default function EquipmentPage() {
  const lab = useLabData("all");
  const { data, index, can, act, current, errors } = lab;
  const phone = useMediaQuery("(max-width: 1000px)"), lines = useMediaQuery("(max-width: 1180px)"), tight = useMediaQuery("(max-width: 1279px)"), narrow = useMediaQuery("(max-width: 640px)");
  const confirm = useConfirm();
  const { q, setQ } = useSearch();
  const [, redraw] = useReducer(n => n + 1, 0);

  // ── which list: the address says it (App draws the page again on every step to another list, and on Back) ──
  const asked = readView(window.location.search, { operate: can.operate });
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);
  const rows = useMemo(() => equipmentRows(index, map, data), [index, map, data]);
  const racks = useMemo(() => rackNames(data), [data]);
  // The list waits for the units, the owners and the monitors too, so no number on it is a 0 that is only not read yet; a
  // part that cannot be read is said above the list, and one that hangs holds it up for four seconds at most.
  const [late, setLate] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setLate(true), 4000); return () => clearTimeout(timer); }, []);
  const ready = map.ready && !!index && (late || ["rackItems", "chillers", "owners", "monitoring"].every(name => data[name] != null || errors?.[name]));
  const rack = racks.includes(asked.rack) ? asked.rack : "";       // a rack that is gone filters nothing
  const { show } = asked, listKey = `${show || ""}|${asked.type}`;
  const view = useMemo(() => ({ show, type: asked.type, types: asked.type ? asked.type.split(",") : [], rack }), [show, asked.type, rack]);
  const replace = changes => {
    const next = withParams(window.location.search, changes);
    if (next === window.location.search) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${next}${window.location.hash}`);
    redraw();
  };
  useEffect(() => { replace({ q: q.trim() }); }, [q]);              // eslint-disable-line react-hooks/exhaustive-deps
  const keep = { rack, q: q.trim() };
  const go = params => act.goTo("inventory", { params: listParams(params) });

  // ── its rows ──
  const [power, setPower] = useState("");                           // server lists: by what their outlets say
  const [kindOf, setKindOf] = useState("");                         // lists of several kinds: one of them
  const [sorts, setSorts] = useState(readSorts);
  const [edit, setEdit] = useState(null);                           // the value being edited: { uid, what }
  useEffect(() => { setPower(""); setKindOf(""); }, [listKey]);
  useEffect(() => { setEdit(null); }, [listKey, q, rack, power, kindOf]);
  const whole = useMemo(() => listRows(rows, view), [rows, view]);
  const listKinds = TYPES.filter(t => whole.some(r => r.type === t.type));
  const mixed = !!show && show !== "free-ports" && show !== "deleted" && listKinds.length > 1;
  const kinds = mixed && kindOf ? whole.filter(r => r.type === kindOf) : whole;
  const type = listType(kinds, view);
  const columns = useMemo(() => columnsFor(kinds, view, { operate: can.operate, tight }), [kinds, view, can.operate, tight]);
  const { key, dir } = asked.sort.key ? asked.sort : sorts[listKey] || NO_SORT;
  const sort = useMemo(() => (columns.some(c => c.key === key) ? { key, dir } : NO_SORT), [columns, key, dir]);
  // A Back to another page: for a moment this page is drawn with that page's address, which gets no order from here.
  const ours = pageOfTab(new URLSearchParams(window.location.search).get("tab"), { fallback: "inventory" }) === "inventory";
  useEffect(() => { if (ours && sort.key) replace({ sort: sortText(sort) }); }, [ours, sort, listKey]);      // eslint-disable-line react-hooks/exhaustive-deps
  const found = useMemo(() => filterRows(kinds, { q, rack }), [kinds, q, rack]);
  const sorted = useMemo(() => sortRows(type === "server" ? byPower(found, power) : found, sort), [found, type, power, sort]);
  // While a value is being edited every line stays where it is, whatever arrives from the lab meanwhile.
  const byUid = useMemo(() => new Map(rows.map(r => [r.uid, r])), [rows]);
  const kept = useRef([]);
  const editing = edit && byUid.has(edit.uid) ? edit : null;
  const list = editing ? kept.current.map(uid => byUid.get(uid)).filter(Boolean) : sorted;
  if (!editing) kept.current = sorted.map(r => r.uid);
  const groups = groupRows(list, { sort, types: view.types, show });
  // What is drawn of them: all but the lines of a folded group (only the table folds), and nothing on the Deleted list.
  const [folded, setFolded] = useState(() => new Set());
  const fold = key => setFolded(old => { const next = new Set(old); if (!next.delete(key)) next.add(key); return next; });
  const drawn = show === "deleted" ? [] : lines ? list : drawnRows(groups, folded);
  const known = knownParts(map, data), counts = railCounts(rows, { q, rack }, known);
  const devices = show === "free-ports" ? freeDevices(filterRows(listRows(rows, { types: view.types }), { q, rack }), map) : [];
  const none = show === "free-ports" ? !devices.length : !list.length;
  const [deleted, setDeleted] = useState(null);                     // { shown, total } of the Deleted list
  const filtered = !!(q.trim() || rack || power || kindOf);
  const [shownN, totalN] = show === "deleted" ? [deleted?.shown ?? null, deleted?.total ?? null] : unreadIn(view, known) ? [null, null] : show === "free-ports" ? [list.reduce((n, r) => n + r.free, 0), whole.reduce((n, r) => n + r.free, 0)] : [list.length, whole.length];
  const clear = () => { setQ(""); setPower(""); setKindOf(""); replace({ rack: "", q: "" }); };

  // ── its order ── A click on a heading; rows of two lines have no headings, so the same orders are in a menu then: a
  // button of its own, and on a phone the menu "Sort this list" opens.
  const setOrder = next => { setSorts(old => { const all = { ...old, [listKey]: next }; writeSorts(all); return all; }); replace({ sort: sortText(next) }); };
  const sortable = lines && whole.length > 1 && show !== "deleted" && show !== "free-ports";
  const by = columns.find(c => c.key === sort.key) || null, turned = !!by && sort.dir !== (by.num ? -1 : 1), sortedBy = by ? `Sorted by ${by.label}` : "";
  const orders = () => ["Sort by", { id: "own", label: "Rack by rack", checked: !by, onSelect: () => setOrder(NO_SORT) },
    ...columns.map(c => ({ id: c.key, label: c.label, checked: c === by, hint: c === by && turned ? "reversed" : undefined, note: c === by && !turned ? "Choose it again to reverse it" : undefined, onSelect: () => setOrder(nextSort(sort, c.key)) }))];
  const [ordering, setOrdering] = useState(false), moreButton = useRef(null);

  // ── choosing several ──
  const [selected, setSelected] = useState(() => new Set());
  const [picking, setPicking] = useState(false);                    // two-line rows show their boxes
  const from = useRef(null);
  const picked = rows.filter(r => selected.has(r.uid) && canSelect(r));
  const hidden = picked.filter(r => !drawn.includes(r)).length;
  const pick = can.operate && kinds.some(canSelect);
  const stop = () => { setSelected(new Set()); setPicking(false); };
  const toggle = (uid, range) => { const start = range ? from.current : null; from.current = uid; setSelected(old => toggleRow(old, drawn, uid, start)); };
  const toggleShown = () => {
    const next = toggleAll(selected, drawn);
    if (next.size >= BULK_MAX && drawn.some(r => canSelect(r) && !next.has(r.uid))) act.toast(hidden ? `${BULK_MAX} are chosen, ${hidden} of them not shown. No more can be deleted at once.` : `The first ${BULK_MAX} are chosen: that many can be deleted at once.`);
    setSelected(next);
  };

  // ── the keyboard's place ── A line that leaves the list while the focus is on it (it has an owner now, it was deleted)
  // hands it on to the line that takes its place, to the same button, so a list can be worked through with the keyboard.
  const area = useRef(null), focused = useRef(null);
  const onFocus = e => { const line = e.target.closest("[data-uid]"); focused.current = line && { uid: line.dataset.uid, at: [...area.current.querySelectorAll("[data-uid]")].indexOf(line), what: e.target.dataset.action }; };
  const order = list.map(r => r.uid).join();
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was || document.activeElement !== document.body) return;
    const all = [...area.current.querySelectorAll("[data-uid]")], line = all.find(el => el.dataset.uid === was.uid) || all[Math.min(was.at, all.length - 1)];
    (line ? line.querySelector(`[data-action="${was.what}"]`) || line.querySelector("[data-focus]") : document.querySelector('.eq-rail [aria-current="page"], [data-action="lists"]'))?.focus({ preventScroll: true });
  }, [order]);

  // ── the bar's search ──
  const links = () => [...document.querySelectorAll(".eq-body [data-focus]")];
  const search = usePageSearch({ id: "equipment", placeholder: "Filter by name, owner, P/N, S/N", found: q.trim() && shownN != null ? shownN : null, onKey: e => {
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else e.currentTarget.blur(); return true; }
    if (e.key === "ArrowDown") { e.preventDefault(); links()[0]?.focus(); return true; }
    if (e.key === "Enter") { e.preventDefault(); if (q.trim() && list.length === 1) { e.currentTarget.blur(); act.open(list[0].open); } else links()[0]?.focus(); return true; }
    return false;
  } });

  // ── its files ──
  const exportList = () => saveText(fileName(view), show === "free-ports" ? csvText(FREE_FILE, devices) : csvText(fileColumns(type), list));
  async function exportServers() {
    try {
      const { blob, filename } = await api.downloadConnectionsCsv();
      const url = URL.createObjectURL(blob), link = Object.assign(document.createElement("a"), { href: url, download: filename });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { act.toast(`The file was not made: ${errorMessage(e)}`, { tone: "error" }); }
  }

  // ── what is added, and the rare settings ──
  const [dialog, setDialog] = useState("");                         // unit | cooling | pdu | kvm | rack | history
  const close = () => setDialog("");
  const added = target => { close(); act.open(target); };
  // A new PDU, KVM or rack opens as soon as the lab's list has it: its first reading may take a while.
  const [fresh, setFresh] = useState(null);
  const deviceAdded = device => { close(); setFresh(device); act.app.refresh().catch(() => {}); };
  useEffect(() => {
    if (!fresh || !(data.devices || []).some(d => d.id === fresh.id)) return;
    setFresh(null);
    act.open(fresh.kind === "rack" ? { kind: "rack", id: fresh.rack || fresh.name } : { kind: "dev", id: fresh.id });
  }, [fresh, data.devices]);                                        // eslint-disable-line react-hooks/exhaustive-deps
  const outletFixes = can.admin ? outletCountCandidates(data.devices, data.pduStatuses) : [];
  const [note, setNote] = useState(null);                           // the result of the outlet counts: { tone, text }
  const [saving, setSaving] = useState(false);
  async function setOutletCounts() {
    if (!(await confirm(outletCountsQuestion(outletFixes)))) return;
    setSaving(true); setNote(null);
    const said = [];
    for (const pdu of outletFixes) {
      try {
        const body = { port_count: pdu.count }, plan = await patchDevice(pdu.id, body, { dryRun: true });
        if (plan?.blockers?.length) throw new Error(plan.blockers.map(b => (typeof b === "string" ? b : b?.text)).join(" "));
        await act.during(() => patchDevice(pdu.id, body, { planRevision: plan?.plan_revision }));
        said.push({ name: pdu.name, count: pdu.count });
      } catch (e) { said.push({ name: pdu.name, error: e.message }); }
    }
    try { await act.app.refresh(); } catch { /* the change feed reads them again too */ }
    setSaving(false); setNote(outletCountsText(said));
  }

  // ── the heading line ──
  const groupsOfLists = railGroups(ready ? counts : null, { operate: can.operate });
  const title = listTitle(view, phone), count = !ready || totalN == null ? "" : filtered && shownN !== totalN ? `${shownN} of ${totalN}` : String(totalN);
  const heading = <>{title}{count && <span className="eq-count"> {count}</span>}</>;
  const rackWord = rack ? rackLabel(rack) : "All racks", powerWord = power ? POWERS.find(p => p[0] === power)[1] : "Any power", typeWord = kindOf ? TYPES.find(t => t.type === kindOf).label : "All types";
  const inRack = r => filterRows(kinds, { q, rack: r }).length;
  const filters = show === "deleted" ? null : <>
    <MenuBtn kind="quiet" className="eq-find" data-on={rack ? "" : undefined} menuLabel="Rack" data-action="rack" aria-label={`${rackWord}. ${rack ? "Choose another rack" : "Show one rack only"}`}
      items={() => [{ id: "all", label: "All racks", checked: !rack, onSelect: () => replace({ rack: "" }) }, ...racks.map(r => ({ id: r, label: rackLabel(r), hint: inRack(r) || undefined, checked: r === rack, onSelect: () => replace({ rack: r }) }))]}>{rackWord}</MenuBtn>
    {type === "server" && <MenuBtn kind="quiet" className="eq-find" data-on={power ? "" : undefined} menuLabel="Power" data-action="power" aria-label={`${powerWord}. Show by power state`}
      items={() => [{ id: "any", label: "Any power", checked: !power, onSelect: () => setPower("") }, ...POWERS.map(([key, label]) => ({ id: key, label, hint: byPower(found, key).length, checked: key === power, onSelect: () => setPower(key) }))]}>{powerWord}</MenuBtn>}
    {mixed && <MenuBtn kind="quiet" className="eq-find" data-on={kindOf ? "" : undefined} menuLabel="Type" data-action="type" aria-label={`${typeWord}. Show one type only`}
      items={() => [{ id: "all", label: "All types", checked: !kindOf, onSelect: () => setKindOf("") }, ...listKinds.map(t => ({ id: t.type, label: t.label, hint: whole.filter(r => r.type === t.type).length, checked: t.type === kindOf, onSelect: () => setKindOf(t.type) }))]}>{typeWord}</MenuBtn>}
    {sortable && !narrow && <MenuBtn kind="quiet" className="eq-find" icon={by ? (sort.dir === 1 ? "up" : "down") : undefined} data-on={by ? "" : undefined} menuLabel="Sort by" data-action="sort" aria-label={`${sortedBy || "Sort"}. Choose another order`} items={orders}>{sortedBy || "Sort"}</MenuBtn>}
    {filtered && <Btn kind="quiet" className="eq-clear" data-action="clear" onClick={clear}>Clear filters</Btn>}
  </>;
  const more = () => [
    narrow && sortable && { id: "sort", label: "Sort this list", icon: "swap", note: by ? `${sortedBy}${turned ? ", reversed" : ""}` : undefined, onSelect: () => setOrdering(true) },
    lines && show !== "deleted" && { id: "csv", label: "Export this list (CSV)", icon: "download", disabled: none, onSelect: exportList },
    { id: "csv-servers", label: "Export all servers with every feed (CSV)", icon: "download", note: "Every server of the lab, whatever is shown here", onSelect: exportServers },
    lines && show !== "deleted" && { id: "pick", label: "Select several", icon: "check", disabled: !pick, note: pick ? undefined : "Nothing here can be deleted with your role", onSelect: () => setPicking(true) },
    "-",
    { id: "history", label: "Earlier places of the cooling units", icon: "history", onSelect: () => setDialog("history") },
    { id: "outlet-counts", label: "Set outlet counts from the PDUs", icon: "plug", hint: outletFixes.length || undefined, disabled: !outletFixes.length || saving, note: !can.admin ? ADMIN : outletFixes.length ? undefined : "Every PDU has its count, or gives no reading", onSelect: setOutletCounts },
  ];
  const admin = { disabled: !can.admin, note: can.admin ? undefined : ADMIN };
  const adds = () => [
    { id: "server", label: "Server", icon: "server", onSelect: () => act.openAddServer({}) },
    { id: "unit", label: "Unit", icon: "box", onSelect: () => setDialog("unit") },
    { id: "cooling", label: "Cooling unit", icon: "snow", onSelect: () => setDialog("cooling") },
    "-",
    { id: "pdu", label: "PDU", icon: "plug", ...admin, onSelect: () => setDialog("pdu") },
    { id: "kvm", label: "KVM", icon: "console", ...admin, onSelect: () => setDialog("kvm") },
    { id: "rack", label: "Rack", icon: "racks", ...admin, onSelect: () => setDialog("rack") },
  ];
  const choosing = picked.length > 0 || (lines && picking);
  const chosen = <div className="eq-picked" role="region" aria-label="Chosen lines" data-bulk="">
    <span role="status"><b>{picked.length}</b> selected{hidden > 0 && `, ${hidden} not shown`}</span>
    <Btn icon="trash" data-action="bulk-delete" disabled={!picked.length} onClick={() => act.openDelete(picked.map(r => r.target), { onDone: stop })}>Delete</Btn>
    <Btn kind="quiet" onClick={stop}>Cancel</Btn></div>;
  const tools = <>
    {filters}
    {!can.operate ? <span className="k-dim eq-tail" title="Your account sees everything here and changes nothing">Read only</span> : choosing && !phone ? chosen : <span className="eq-acts eq-tail">
      {!lines && show !== "deleted" && <Btn data-action="export" icon="download" disabled={none} onClick={exportList}>Export CSV</Btn>}
      <MenuBtn ref={moreButton} square icon="more" label={`${narrow ? "Order, files" : "Files"}, cooling history and outlet counts`} data-action="more" items={more}/>
      {ordering && sortable && <Menu anchor={moreButton.current} items={orders()} label="Sort by" onClose={back => { setOrdering(false); if (back) moreButton.current?.focus({ preventScroll: true }); }}/>}
      <MenuBtn kind="go" icon="plus" menuLabel="Add" data-action="add" items={adds}>Add</MenuBtn></span>}
  </>;

  // ── the list ──
  const about = ready ? [listNote(view, list, type, { edit: can.operate && !lines }), narrow && sortable && sortedBy].filter(Boolean).join(". ") : "";
  const unread = unreadText(errors);
  const ctx = { act, can, data, view, edit: editing, onEdit: setEdit, onOpen: row => act.open(row.open), current };
  const shared = { groups, type, ctx, selected, onToggle: toggle };
  const elsewhere = filtered && none && (show || view.types.length) ? filterRows(rows, { q, rack }).length : 0;
  const body = show === "deleted" ? <DeletedItems lab={lab} q={q} lines={lines} onCount={setDeleted}/>
    : none ? <div className="eq-none"><p>{whole.length && filtered ? noneText({ q, rack, more: !!(power || kindOf) }) : emptyText(view, known)}</p>
      {(elsewhere > 0 || (filtered && whole.length > 0)) && <div>{elsewhere > 0 && <Btn onClick={() => go(keep)}>{`Show ${elsewhere} in all equipment`}</Btn>}{filtered && whole.length > 0 && <Btn onClick={clear}>Clear filters</Btn>}</div>}</div>
    : show === "free-ports" ? <FreePorts devices={devices} act={act} lines={lines}/>
    : lines ? <LineList {...shared} picking={picking}/>
    : <EquipmentTable {...shared} drawn={drawn} folded={folded} onFold={fold} columns={columns} sort={sort} pick={pick} byRack={!show && !filtered} onSort={key => setOrder(nextSort(sort, key))} onToggleAll={toggleShown} onTop={search.focus}/>;

  return <>
    <Page name="equipment" className={phone && choosing && can.operate ? "eq is-picking" : "eq"} title={phone ? <ListMenu groups={groupsOfLists} view={view} keep={keep} go={go} title={[title, count].filter(Boolean).join(" ")}><span className="eq-now">{heading}</span></ListMenu> : heading} note={about ? <span title={about}>{about}</span> : null} tools={ready ? tools : null}>
      {!phone && <Rail groups={groupsOfLists} view={view} keep={keep} go={go}/>}
      <div ref={area} className="eq-body" data-view={show || "list"} aria-busy={!ready} onFocus={onFocus} onBlur={() => { focused.current = null; }}>
        {index && mismatchShown(index.mismatch) && <p className="k-note" role="note" data-banner="mismatch">{mismatchText(index.mismatch)}</p>}
        {ready && unread && <div className="k-note" data-tone="warn" role="alert"><div>{unread}</div><Btn size="sm" onClick={() => lab.reload()}>Try again</Btn></div>}
        {note && <div className="k-note" data-tone={note.tone} role="status"><div>{note.text}.</div><Btn size="sm" onClick={() => setNote(null)}>Close</Btn></div>}
        {saving && <p className="k-note" role="status">Saving the outlet counts</p>}
        {ready ? body : errors?.locations ? <div className="k-note" data-tone="bad" role="alert"><div>The lab could not be read: {errors.locations}</div><Btn size="sm" onClick={() => lab.reload()}>Try again</Btn></div>
          : <p className="eq-none" role="status">Reading the lab</p>}
      </div>
      {phone && choosing && can.operate && chosen}
    </Page>
    {dialog === "unit" && <AddUnitDialog onClose={close} onAdded={unit => (unit?.id != null ? added({ kind: "unit", id: String(unit.id) }) : close())}/>}
    {dialog === "cooling" && <AddCoolingDialog act={act} onClose={close} onAdded={unit => added({ kind: "cooling", id: unit.id })}/>}
    {["pdu", "kvm", "rack"].includes(dialog) && <AddDeviceDialog kind={dialog} rack={rack} racks={racks} onClose={close} onAdded={deviceAdded}/>}
    {dialog === "history" && <CoolingHistory data={data} act={act} big={phone} onClose={close}/>}
  </>;
}
