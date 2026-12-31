// The window of a KVM (devices/KvmWindow.jsx passes its data and what is done with it): how it is, who is on it, its ports
// as rows (number, name, in use, Open), and the names that the KVM keeps itself. A name is edited in its row, or all of
// them together (devices/usePortNames.js). Opening a console marks its port; a port that is marked asks first (App).
import { useEffect, useMemo, useRef } from "react";
import DeviceNamesPanel from "../components/DeviceNamesPanel";
import NameSyncBadge, { useNameSync } from "../components/NameSyncBadge";
import { rackLabel } from "../components/racks/floors.js";
import { deviceWords, inUseText, markFreeWhy, NEEDS_ADMIN, plainNotes, portRows, portsSentence } from "../devices/deviceModel.js";
import { NamesBar, PortColumns, PortField, PortName, PortRow, useFirstField } from "../devices/PortRows.jsx";
import { serverMark } from "../devices/rackModel.js";
import usePortNames from "../devices/usePortNames.js";
import { many } from "../map/mapModel.js";
import { Btn, cx, MenuBtn } from "../ui/kit.jsx";
import WindowShell, { WindowSection } from "../window/WindowShell.jsx";

// device, status: as shown (a removed server's name reads as the port's default name); saved: the device with its names
// as they are saved; kvm, map: map/mapModel.js.
export default function KvmDetail({ device, status, saved, kvm, map, port, devices, can, act, deleteTarget, deleteRole,
  onPortClick, onMarkFree, onServer, onRack, onMap, onEdit, onCopyLink, onClose }) {
  const rootRef = useRef(null);
  const nameSync = useNameSync(device.id, device.labels_revision);
  const names = usePortNames({ device: saved, ports: status?.ports || [], word: "port", devices, act, sync: nameSync, rootRef });
  useFirstField(names, rootRef);
  const rows = useMemo(() => portRows(kvm, map), [kvm, map]);
  const words = deviceWords({ kind: "kvm", name: device.name, status, enabled: device.enabled !== false });
  const notes = plainNotes(device.notes), held = rows.filter(p => p.inUse), whyNotFree = markFreeWhy(rows, kvm.reach);
  // "Mark free" goes away with its note: the focus goes to the first port that was marked.
  const freed = useRef(0);
  useEffect(() => {
    if (held.length) { freed.current = held[0].n; return; }
    if (freed.current && document.activeElement === document.body) rootRef.current?.querySelector(`[data-n="${freed.current}"] [data-action="open-console"]`)?.focus({ preventScroll: true });
    freed.current = 0;
  }, [held.length]);   // eslint-disable-line react-hooks/exhaustive-deps

  const menu = p => () => [p.name ? `${p.name}, port ${p.n}` : `Port ${p.n}`,
    { id: "tab", label: "Open in a new tab", icon: "external", onSelect: () => onPortClick(p.n, { newTab: true }) },
    { id: "rename", label: p.name ? "Rename" : "Name", icon: "edit", onSelect: () => names.start(p.n) },
    p.server && { id: "server", label: `Show ${p.server.name}`, icon: "server", onSelect: () => onServer(p.server) },
    { id: "link", label: "Copy link", icon: "link", onSelect: () => onCopyLink(p.n) }];
  const row = p => <PortRow key={p.n} n={p.n} at={p.n === port} names={names} data-kind={p.label ? "server" : "free"}>
    {names.isOpen(p.n) ? <PortField n={p.n} names={names} device={device}/> : <>
      <PortName n={p.n} name={p.name} empty="Free" names={names} device={device} can={can} server={p.server} onServer={onServer}
        mark={serverMark(p.server)}/>
      <NameSyncBadge row={nameSync.ports[String(p.n)]}/>
      {p.inUse ? <span className="dv-now">In use</span> : p.active && <span className="dv-now k-dim" title="The KVM reports a signal on this port">Active</span>}
      {can.operate && <>
        <Btn size="xs" kind="quiet" icon="console" className="dv-open" data-action="open-console" aria-label={`Open the console of ${p.name || `port ${p.n}`}${p.inUse ? ", in use now" : ""}`} onClick={() => onPortClick(p.n)}>Open</Btn>
        <MenuBtn icon="more" square size="xs" kind="quiet" className="dv-more" label={`More for port ${p.n}${p.name ? `, ${p.name}` : ""}`} items={menu(p)}/>
      </>}
    </>}
  </PortRow>;

  return <><WindowShell kind="kvm" name={device.name} state={words} can={can} busyRef={names.busyRef} onClose={onClose} deleteTarget={deleteTarget} deleteRole={deleteRole}
    readOnlyText="Read only. Opening a console and changing a name need the Operator role."
    facts={[device.rack && <button type="button" className="k-lk" onClick={() => onRack(device.rack)}>{rackLabel(device.rack)}</button>, device.model, device.ip && <span className="k-mono">{device.ip}</span>]}
    tools={device.ip && <Btn kind="quiet" icon="external" data-tool="native" href={`https://${device.ip}/`} target="_blank" rel="noopener noreferrer" title={`Open the web page of ${device.name} in a new tab`}>Web page</Btn>}
    bar={<>
      <Btn icon="edit" data-action="edit-names" aria-pressed={names.all} disabled={!rows.length || names.all} title={rows.length ? undefined : "It has no list of ports yet"} onClick={names.startAll}>Edit names</Btn>
      <Btn icon="map" className="dv-roomy" data-action="show-on-map" onClick={() => onMap(port)}>Show on the map</Btn>
    </>}
    more={[
      { id: "free", label: "Mark all free", icon: "check", disabled: !!whyNotFree, title: whyNotFree || undefined, onSelect: onMarkFree },
      { id: "edit-device", label: "Edit details", icon: "settings", disabled: !can.admin, title: can.admin ? undefined : NEEDS_ADMIN, onSelect: onEdit },
      { id: "map", label: "Show on the map", icon: "map", anyone: true, onSelect: () => onMap(port) },
      { id: "link", label: "Copy link", icon: "link", anyone: true, onSelect: () => onCopyLink(port) },
    ]}>
    <div ref={rootRef} className="dv">
      {words.say && <p role={words.tone === "bad" ? "alert" : "status"} className="k-note dv-top" data-tone={words.state === "offline" || words.state === "error" ? "bad" : undefined} dir="auto">{words.say}</p>}
      {held.length > 0 && <div className="k-note dv-top dv-line" data-tone="warn" data-in-use={held.length}><p dir="auto">In use now: {inUseText(rows)}. Somebody may be working on {held.length === 1 ? "it" : "them"}.</p>
        {can.operate && <Btn size="sm" data-action="mark-free" title={`Clear the In use mark of ${held.length === 1 ? "this port" : "these ports"}`} onClick={onMarkFree}>Mark free</Btn>}</div>}
      <WindowSection stacked id="ports" title={<>Ports <span className="dv-say">{rows.length ? portsSentence(rows) : ""}</span></>}>
        {rows.length ? <PortColumns rows={rows} columns={rows.length > 6 ? 2 : 1} label={`${many(rows.length, "port")} of ${device.name}`}>{row}</PortColumns>
          : <p className={cx(words.state !== "unknown" && "k-dim")}>{words.state === "unknown" ? "Reading the ports" : "The port list is not available, and no name is saved for a port."}</p>}
        <NamesBar names={names}/>
      </WindowSection>
      {notes && <WindowSection title="Notes" id="notes"><p dir="auto">{notes}</p></WindowSection>}
      <DeviceNamesPanel key={device.id} device={device} kind="kvm" sync={nameSync} can={can}/>
    </div>
  </WindowShell>{names.dialog}</>;
}
