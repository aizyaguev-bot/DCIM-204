// The list of Equipment: one dense line per record. On a phone, and in any window too narrow for the columns, the same
// rows have two lines (LineList). Which rows and columns there are is equipmentModel.js; this file only draws them.
import { useRef, useState, useSyncExternalStore } from "react";
import { useAccounts } from "../accounts.jsx";
import { sshAvailability, sshStatusStore, terminalPageUrl } from "../api/ssh.js";
import SshButton from "../components/SshButton.jsx";
import { TWIN_ENABLED } from "../twinLinks.js";
import { sameWindow, windowHref } from "../window/windowUrl.js";
import { cx, Icon, IconBtn, Mark, MenuBtn } from "../ui/kit.jsx";
import { kw, many, shortKvm } from "../map/mapModel.js";
import { rackLabel } from "../scan/places.js";
import { AddressCell, AddressForm, First, mayAddress, mayOwn, OwnerCell, OwnerMenu, perFeed } from "./EditCells.jsx";
import { canSelect, consoleShort, dayText, mapTarget, rowLines } from "./equipmentModel.js";

const NEEDS = "Needs the Operator role";
const own = target => target.closest("[data-own], a, button, input, label");
const toneClass = tone => ({ bad: "k-bad", warn: "k-warn" }[tone]);
// A list of what to check holds nothing but problems, so only the other lists tint them.
const tint = (row, view) => (!view.show && row.look && ["bad", "warn"].includes(row.status?.tone) ? row.status.tone : undefined);
const hrefOf = row => windowHref(window.location.href, row.open);
// A plain click opens the window here; with Ctrl, Shift or the middle button the browser opens a new tab.
const openHere = (e, open) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); open(); };

// ── a row's menu ──
const nothing = () => () => {};
// edit(what): on a phone, where a value has no cell to click.
export function useRowMenu({ act, can, data }, onOpen) {
  const { mode } = useAccounts();
  const ssh = useSyncExternalStore(can.operate && mode === "accounts" ? sshStatusStore.subscribe : nothing, sshStatusStore.getSnapshot);
  return (row, edit = null) => {
    const s = row.server, place = mapTarget(row);
    const reach = s && (can.operate ? sshAvailability({ status: ssh.data, error: ssh.error, loading: ssh.loading, name: s.name, accountMode: mode, protocol: window.location.protocol }) : { enabled: false, reason: NEEDS });
    return [
      { id: "open", label: "Open", icon: "expand", href: hrefOf(row), onSelect: () => onOpen(row) },
      place && { id: "map", label: "Show on the map", icon: "map", href: windowHref(`${window.location.origin}/?tab=lab`, place), onSelect: () => act.goTo("lab", { target: place }) },
      TWIN_ENABLED && row.in3d && { id: "3d", label: "Show in 3D", icon: "box", onSelect: () => act.showIn3d(row.in3d) },
      s && "-",
      ...(s ? s.ports.map(p => ({ id: `console:${p.kvmId}:${p.n}`, label: "Open console", icon: "console", hint: `${shortKvm(p.kvmName)} port ${p.n}`, note: can.operate ? (p.inUse ? "Marked IN USE" : undefined) : NEEDS, disabled: !can.operate, onSelect: () => act.app.openConsole(p.kvmId, p.n) })) : []),
      s && !s.ports.length && { id: "console", label: "Open console", icon: "console", note: "No console port carries its name", disabled: true },
      s && { id: "ssh", label: "SSH", icon: "ssh", note: reach.enabled ? undefined : reach.reason, disabled: !reach.enabled, href: reach.enabled ? terminalPageUrl(reach.server.key) : undefined, newTab: true },
      s && edit && can.operate && { id: "owner", label: "Change owner", icon: "user", disabled: !mayOwn(data), onSelect: () => edit("owner") },
      s && edit && can.operate && { id: "address", label: s.address ? "Change address" : "Set address", icon: "edit", disabled: !mayAddress(can, data), onSelect: () => edit("address") },
      "-",
      { id: "delete", label: "Delete", icon: "trash", tone: "danger", disabled: !canSelect(row), note: canSelect(row) ? undefined : row.blocked || "Cannot be deleted", onSelect: () => act.openDelete([row.target]) },
    ];
  };
}
const RowMenu = ({ row, menu, edit = null, btnRef, size = "xs" }) => <MenuBtn ref={btnRef} square size={size} kind="quiet" icon="more" caret={false} label={`Actions for ${row.name}`} items={() => menu(row, edit)}/>;

// ── choosing several ──
const Check = ({ row, on, onToggle }) => <label title={canSelect(row) ? undefined : row.blocked || "Cannot be deleted"}>
  <input type="checkbox" data-select={row.uid} aria-label={`Select ${row.name}`} checked={on} disabled={!canSelect(row)} onChange={e => onToggle(row.uid, !!e.nativeEvent.shiftKey)}/></label>;

// ── one value ──
const NONE = <span className="k-dim">–</span>;
const said = (value, className) => (value ? { title: value, body: <span className={className} dir="auto">{value}</span> } : { body: NONE });

function PlaceText({ row }) {
  return row.place || (["server", "unit", "cooling"].includes(row.type) ? <span className="k-dim">Not on a rack</span> : row.type === "rack" ? null : NONE);
}

// { title, body, className } of a cell. A value that is missing says so; one that the kind of record does not have is empty.
function cellOf(key, row, ctx) {
  const { act, can, data, edit, onEdit, onOpen } = ctx, s = row.server, d = row.device;
  switch (key) {
    case "type": return { title: row.typeText, body: <span className="k-dim">{row.typeText}</span> };
    case "kind": return { body: row.kindText };
    case "status": return row.status ? { title: row.status.detail, body: <span className="eq-st"><Mark kind={row.status.mark}/><span className={cx("k-cut", row.look && toneClass(row.status.tone))}>{row.status.word}</span></span> } : { body: null };
    case "why": return { title: row.why, body: row.why };
    case "gone": return { title: row.gone, body: row.gone };
    case "place": return { title: [row.place, s?.auto && "its floor was chosen automatically"].filter(Boolean).join(", ") || undefined, body: <PlaceText row={row}/> };
    case "racks": return { title: row.racks.join(", ") || undefined, body: row.place || <span className="k-dim">No rack</span> };
    case "owner":
      if (s) return { body: <OwnerCell server={s} owners={row.owners} act={act} data={data} can={can} open={edit?.uid === row.uid && edit.what === "owner"} onOpen={on => onEdit(on ? { uid: row.uid, what: "owner" } : null)}/> };
      if (row.type === "unit") return { title: row.owner ? `${row.owner}${row.serverName ? `, the owner of ${row.serverName} on its floor` : ""}` : undefined, body: row.owner ? <span dir="auto">{row.owner}</span> : data.owners ? <span className="k-dim">No owner</span> : NONE };
      return { body: null };
    case "power":
      if (s) return { title: s.feeds.length ? s.feeds.map(f => `${f.pduName} outlet ${f.n}: ${f.state === "unknown" ? "no reading" : f.state}${f.state === "on" && f.watts != null ? `, ${Math.round(f.watts)} W` : ""}`).join("\n") : "No PDU outlet carries its name", body: s.power.off ? <span className="k-warn">{s.power.off} of {s.feeds.length} off</span> : <span className={s.power.state === "on" && s.power.watts != null ? undefined : "k-dim"}>{row.powerText}</span> };
      if (row.watts == null) return { body: row.powerText ? <span className="k-dim">{row.powerText}</span> : null };
      return { title: (d?.partial ?? row.partial) ? "At least: some outlets gave no reading" : undefined, body: <>{kw(row.watts)}{(d?.partial ?? row.partial) && <span className="eq-plus">+</span>}</> };
    case "outlet": return s.feeds.length ? { title: s.feeds.map(f => `${f.pduName} outlet ${f.n}${f.away ? `, a PDU that does not serve ${rackLabel(s.rack)}` : ""}`).join("\n"), body: row.outlets, className: row.away ? "k-warn" : undefined } : { title: "No PDU outlet carries its name", body: NONE };
    case "console": { const busy = s.ports.find(p => p.inUse);
      return s.ports.length ? { title: s.ports.map(p => `${p.kvmName} port ${p.n}${p.inUse ? ", marked IN USE" : ""}`).join("\n"), body: busy ? <>Port {busy.n} <span className="k-warn">in use</span></> : <First list={[consoleShort(s), ...s.ports.slice(1)]}/> } : { title: "No console port carries its name", body: NONE }; }
    case "switch": { const feeds = perFeed(s.record, s.record.switch, v => [v.switch, v.port && `port ${v.port}`].filter(Boolean).join(" "));
      return !row.switches.length ? { body: NONE } : { title: feeds ? `Its feeds have different switch ports. ${feeds}` : row.switches[0], body: <First list={row.switches}/> }; }
    case "address":
      if (s) return { className: edit?.uid === row.uid && edit.what === "address" ? "eq-open" : undefined, body: <AddressCell server={s} note={row.addressNote} act={act} data={data} can={can} editing={edit?.uid === row.uid && edit.what === "address"} onEdit={on => onEdit(on ? { uid: row.uid, what: "address" } : null)}/> };
      return d ? said(row.address, "k-mono") : { body: null };
    case "unit": return s.units.length ? { title: s.units.map(u => [u.name, u.pn && `P/N ${u.pn}`, u.sn && `S/N ${u.sn}`].filter(Boolean).join(", ")).join("\n"), body: <First list={s.units.map(u => u.name)}/> } : { body: NONE };
    case "server": return row.serverKey ? { title: `${row.serverName}, on the same floor`, body: <a className="eq-lk" dir="auto" href={windowHref(window.location.href, { kind: "server", id: row.serverKey })} onClick={e => openHere(e, () => act.openServer(row.serverKey))}>{row.serverName}</a> } : { body: row.rack ? NONE : null };
    case "details": { const ip = d && !can.operate ? d.ip : "", full = [ip, row.details].filter(Boolean).join(", ");   // a Viewer's mixed list has no address column
      return full ? { title: full, body: <span dir="auto">{[ip, row.brief || row.details].filter(Boolean).join(", ")}</span> } : { body: NONE }; }
    case "pn": case "sn": case "mac": return said(row[key], "k-mono");
    case "seen": return { title: row.seen ? new Date(row.seen).toLocaleString("en-GB") : undefined, body: dayText(row.seen) || <span className="k-dim">Never</span> };
    case "on": return d.reach === "online" ? { body: <>{row.used} <span className="k-dim">of {row.total}</span></> } : { body: <span className="k-dim">No reading</span> };
    case "used": return d.reach === "online" ? { body: row.used || <span className="k-dim">0</span> } : { body: <span className="k-dim">No reading</span> };
    case "load": return d.load == null ? { body: NONE } : { title: `${d.amps.toFixed(1)} A${d.ampsEstimated ? " (estimate)" : ""} of ${d.ratedAmps} A`, body: `${Math.round(d.load * 100)}%` };
    case "floors": return row.floors == null ? { body: NONE } : { body: <>{row.floors} <span className="k-dim">of {row.thing.floors.length}</span></> };
    case "free": return row.unread ? { body: <span className="k-dim">No reading</span> } : { title: d.unknown ? `${many(d.unknown, "outlet")} without a reading ${d.unknown === 1 ? "is" : "are"} not counted` : undefined, body: row.free || <span className="k-dim">0</span> };
    case "total": return { body: row.total || <span className="k-dim">Not known</span> };
    case "servers": case "units": case "cooling": return { body: row[key] == null ? NONE : row[key] || <span className="k-dim">0</span> };
    case "pdus": case "kvms": return said(row[key].join(", "));
    default: return said(row[key]);
  }
}

// ── the table ──
// ctx: { act, can, data, view, edit, onEdit, onOpen, current }; edit: { uid, what: "owner" | "address" } | null.
// byRack: the whole list in the lab's own order, where the servers of one rack stand together.
export default function EquipmentTable({ groups, columns, type, sort, onSort, ctx, pick, byRack = false, selected, onToggle, onToggleAll, onTop }) {
  const { view, can, act, current, onOpen } = ctx;
  const menu = useRowMenu(ctx, onOpen);
  const root = useRef(null);
  const [folded, setFolded] = useState(() => new Set());
  const fold = key => setFolded(old => { const next = new Set(old); if (!next.delete(key)) next.add(key); return next; });
  const rows = groups.flatMap(g => g.rows), pickable = pick ? rows.filter(canSelect) : [], picked = pickable.filter(r => selected.has(r.uid)).length;
  const span = columns.length + 1 + (pick ? 1 : 0);
  // A clearer line where the servers of the next rack start.
  const newRack = (rows, i) => byRack && !sort.key && i > 0 && rows[i].type === "server" && rows[i - 1].type === "server" && rows[i - 1].rack !== rows[i].rack;

  // The arrows walk the lines, from the first one back up to the search box.
  const onKeyDown = e => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.target.matches("input") || e.defaultPrevented) return;
    const lines = [...root.current.querySelectorAll("tr[data-uid]")], i = lines.findIndex(el => el.contains(document.activeElement));
    const next = lines[i + (e.key === "ArrowDown" ? 1 : -1)];
    if (next || i === 0) e.preventDefault();
    if (next) next.querySelector("[data-focus]").focus(); else if (i === 0 && e.key === "ArrowUp") onTop();
  };
  return <table ref={root} className="eq-t" data-kind={type || undefined} data-list={type === "server" && !view.show ? "servers" : "manage"} onKeyDown={onKeyDown}>
    <colgroup>{pick && <col className="c-ck"/>}{columns.map(c => <col key={c.key} data-c={c.key}/>)}<col className="c-do"/></colgroup>
    <thead><tr>
      {pick && <th scope="col" className="eq-ck"><label title="Select everything that is shown, at most 50">
        <input type="checkbox" data-action="select-all" aria-label="Select everything that is shown" ref={el => { if (el) el.indeterminate = picked > 0 && picked < pickable.length; }} checked={picked > 0 && picked === pickable.length} disabled={!pickable.length} onChange={onToggleAll}/></label></th>}
      {columns.map(c => <th key={c.key} scope="col" className={c.num ? "eq-n" : undefined} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
        <button type="button" onClick={() => onSort(c.key)}>{c.label}{sort.key === c.key && <Icon name={sort.dir === 1 ? "up" : "down"} size={13}/>}</button></th>)}
      <th scope="col"><span className="k-sr">Actions</span></th>
    </tr></thead>
    {groups.map(g => <tbody key={g.key}>
      {g.label && <tr className="eq-g" data-pick={pick ? "" : undefined}><th scope="rowgroup" colSpan={span}><button type="button" aria-expanded={!folded.has(g.key)} onClick={() => fold(g.key)}><Icon name="down" size={14}/><span><b>{g.label}</b>{g.rows.length}</span></button></th></tr>}
      {!folded.has(g.key) && g.rows.map((row, i) => {
        const port = row.server?.ports[0], on = selected.has(row.uid);
        // Text that is being marked (to copy a serial number) is no click on the row.
        return <tr key={row.uid} data-uid={row.uid} data-server={row.type === "server" ? row.id : undefined} data-tone={tint(row, view)} data-open={sameWindow(current, row.open) ? "" : undefined} data-rack={newRack(g.rows, i) ? "" : undefined} aria-selected={pick ? on : undefined}
          onClick={e => { if (!own(e.target) && !String(window.getSelection() || "")) onOpen(row); }}>
          {pick && <td className="eq-ck"><Check row={row} on={on} onToggle={onToggle}/></td>}
          <th scope="row"><a className="eq-name" data-focus="" href={hrefOf(row)} title={[row.name, ...row.marks].join(", ")} onClick={e => openHere(e, () => onOpen(row))}
            onKeyDown={e => { if (e.key === " " && pick && canSelect(row)) { e.preventDefault(); onToggle(row.uid, e.shiftKey); } }}>
            <b className="k-cut" dir="auto">{row.name}</b>{row.mark && <small>{row.mark}</small>}</a></th>
          {columns.slice(1).map(c => { const cell = cellOf(c.key, row, ctx); return <td key={c.key} data-c={c.key} className={cx(c.num && "eq-n", cell.className) || undefined} title={cell.title || undefined}>{cell.body}</td>; })}
          <td className="eq-do" data-own="">{can.operate && row.server && <div>
            {port && <IconBtn size="xs" kind="quiet" icon="console" label={`Console of ${row.name}`} title={`Console, ${shortKvm(port.kvmName)} port ${port.n}${port.inUse ? ", marked IN USE" : ""}`} onClick={() => act.app.openConsole(port.kvmId, port.n)}/>}
            <SshButton name={row.server.name} look="k" className="xs quiet"/></div>}
            <RowMenu row={row} menu={menu}/></td>
        </tr>;
      })}
    </tbody>)}
  </table>;
}

// ── two lines per row ──
export function LineList({ groups, type, ctx, picking, selected, onToggle }) {
  const { act, data, view, edit, onEdit, onOpen, current } = ctx;
  const menu = useRowMenu(ctx, onOpen);
  return <div data-list={type === "server" && !view.show ? "servers" : "manage"}>{groups.map(g => <section key={g.key} aria-label={g.label || undefined}>
    {g.label && <h2 className="eq-gh">{g.label}<span>{g.rows.length}</span></h2>}
    <ul className="eq-list">{g.rows.map(row => <Line key={row.uid} {...{ row, menu, act, data, view, onOpen, picking, onToggle }} on={selected.has(row.uid)} open={sameWindow(current, row.open)}
      edit={edit?.uid === row.uid ? edit.what : ""} onEdit={what => onEdit(what ? { uid: row.uid, what } : null)}/>)}</ul>
  </section>)}</div>;
}

function Line({ row, menu, act, data, view, onOpen, picking, on, open, onToggle, edit, onEdit }) {
  const button = useRef(null);
  const { under, right, more } = rowLines(row, view), st = row.status;
  const pickable = picking && canSelect(row);
  return <li data-uid={row.uid} data-server={row.type === "server" ? row.id : undefined} data-tone={tint(row, view)} data-open={open ? "" : undefined} data-picked={picking && on ? "" : undefined}>
    {edit === "address" ? <AddressForm server={row.server} act={act} onClose={() => { onEdit(""); requestAnimationFrame(() => button.current?.focus({ preventScroll: true })); }}/> : <>
      {picking && <span className="eq-ck"><Check row={row} on={on} onToggle={onToggle}/></span>}
      <a className="eq-main" data-focus="" href={hrefOf(row)} onClick={e => openHere(e, () => { if (!picking) onOpen(row); else if (pickable) onToggle(row.uid, false); })}>
        <span>{st && <Mark kind={st.mark} size={13}/>}<b className="k-cut" dir="auto">{row.name}</b>{right && <em className={row.server?.power.off ? "k-warn" : undefined}>{right}</em>}</span>
        <span><span className="k-cut" dir="auto">{under || row.typeText}</span>{st && <em className={row.look ? toneClass(st.tone) : undefined}>{st.word}</em>}</span>
        {(more || row.marks.length > 0) && <span className="eq-wrap" dir="auto">{more || row.marks[0]}</span>}</a>
      <RowMenu btnRef={button} size="" row={row} menu={menu} edit={onEdit}/>
      {edit === "owner" && <OwnerMenu server={row.server} act={act} data={data} anchor={button.current} onClose={back => { onEdit(""); if (back) button.current?.focus({ preventScroll: true }); }}/>}
    </>}
  </li>;
}

