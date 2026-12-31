// The window of a PDU (devices/PduWindow.jsx passes its data and what is done with it): how it is and what it carries in
// one line, its outlets as two columns of rows (number, name, watts, state with its menu), and the names that the PDU
// keeps itself. A name is edited in its row, or all of them together (devices/usePortNames.js).
// Every outlet switch asks first: onOutletAction and Turn on all outlets go through outletConfirm.js.
import { useMemo, useRef, useState } from "react";
import DeviceNamesPanel from "../components/DeviceNamesPanel";
import NameSyncBadge, { useNameSync } from "../components/NameSyncBadge";
import { formatMaintenanceTime } from "../components/MaintenanceColumn";
import { api } from "../api/client";
import { useConfirm } from "../components/ConfirmDialog";
import Notice from "../components/Notice";
import { rackLabel } from "../components/racks/floors.js";
import { turnOnAllQuestion, turnOnAllSummary } from "../outletConfirm.js";
import { deviceWords, maintenanceText, maintenanceWhy, NEEDS_ADMIN, OUTLET_STATE, outletBlank, outletRows, outletWhy, outletsSentence, outletsToTurnOn, pduFacts, plainNotes, turnOnAllWhy } from "../devices/deviceModel.js";
import { NamesBar, PortColumns, PortField, PortName, PortRow, useFirstField } from "../devices/PortRows.jsx";
import { serverMark } from "../devices/rackModel.js";
import usePortNames from "../devices/usePortNames.js";
import { many, pduAlarm } from "../map/mapModel.js";
import { loadTone } from "./powerModel.js";
import { Btn, cx, MenuBtn } from "../ui/kit.jsx";
import WindowShell, { WindowSection } from "../window/WindowShell.jsx";

const POWER = [["on", "Power on", "power"], ["off", "Power off", "power"], ["cycle", "Power cycle", "cycle"]];

// device, status: as shown (a removed server's name reads as the outlet's default name); saved: the device with its names
// as they are saved; pdu, map: map/mapModel.js.
export default function PduDetail({ device, status, saved, pdu, map, port, maintenance, maintenances, devices, can, act, deleteTarget, deleteRole,
  starts, onMaintenance, onOutletAction, onTurnOnAll, onServer, onRack, onMap, onEdit, onCopyLink, onClose }) {
  const rootRef = useRef(null);
  const confirm = useConfirm();
  const nameSync = useNameSync(device.id, device.labels_revision);
  const names = usePortNames({ device: saved, ports: status?.outlets || [], word: "outlet", devices, act, sync: nameSync, rootRef });
  useFirstField(names, rootRef);
  const [busy, setBusy] = useState(0);                    // the outlet that is being switched, -1 for all of them
  const [outletError, setOutletError] = useState("");     // an outlet switch that failed
  const [turnOnResult, setTurnOnResult] = useState(null); // Turn on all outlets: turnOnAllSummary()
  const guards = useRef(null);                            // read when a confirmation is answered
  guards.current = { can, pdu };
  const rows = useMemo(() => outletRows(pdu, map), [pdu, map]);
  const words = deviceWords({ kind: "pdu", name: device.name, status, maintenance, enabled: device.enabled !== false, alarm: pduAlarm(pdu) });
  const facts = pduFacts(pdu), notes = plainNotes(device.notes), told = maintenanceText(maintenance, formatMaintenanceTime);
  const toTurnOn = outletsToTurnOn(status);
  const turnOnBlocked = busy ? "A power request is in progress" : turnOnAllWhy({ pdu, status, can });
  const noMaintenance = maintenanceWhy(maintenances, can, pdu);

  async function switchOutlet(o, action) {
    setOutletError("");
    setBusy(o.n);
    try {
      const result = await onOutletAction(o.n, action);
      if (result?.ok === false) setOutletError(`Outlet ${o.n}: ${result.error}`);
      else if (result) act.toast(`${device.name} outlet ${o.n}${o.name ? ` (${o.name})` : ""} is ${action === "cycle" ? "cycled" : action}.`);
    } finally { setBusy(0); }
  }

  async function turnOnAll() {
    if (turnOnBlocked) return;
    setTurnOnResult(null);
    const accepted = await confirm(turnOnAllQuestion({ device, status, numbers: toTurnOn, reread: () => api.getPduStatus(device.id), starts,
      blocked: () => (guards.current.can.operate && !guards.current.pdu.maintenance ? "" : turnOnAllWhy({ ...guards.current, status })) }));
    if (!accepted) return;
    setBusy(-1);
    try {
      const results = await onTurnOnAll(toTurnOn);
      if (results?.length) setTurnOnResult(turnOnAllSummary(device, status, results));
    } finally { setBusy(0); }
  }

  const menu = o => () => {
    const reading = [o.watts != null && `${Math.round(o.watts)} W`, o.amps != null && `${o.amps} A`, o.protected && "protected"].filter(Boolean).join(", ");
    return [`Outlet ${o.n}${reading ? `, ${reading}` : ""}`,
      ...POWER.map(([action, label, icon]) => { const why = outletWhy(action, { pdu, outlet: o, can, busy: !!busy, protection: maintenances?.protection }); return { id: action, label, icon, tone: action === "on" ? undefined : "danger", disabled: !!why, note: why || undefined, onSelect: () => switchOutlet(o, action) }; }),
      "-", { id: "rename", label: o.name ? "Rename" : "Name", icon: "edit", onSelect: () => names.start(o.n) },
      o.server && { id: "server", label: `Show ${o.server.name}`, icon: "server", onSelect: () => onServer(o.server) },
      { id: "link", label: "Copy link", icon: "link", onSelect: () => onCopyLink(o.n) }];
  };
  const waiting = words.state === "unknown";              // the first reading is on its way: no row says "no reading" yet
  const row = o => {
    const shown = OUTLET_STATE[waiting ? "waiting" : o.state], said = waiting ? "not read yet" : shown.toLowerCase();
    const watts = o.kind === "free" || o.state !== "on" ? "" : o.watts == null ? "–" : `${Math.round(o.watts)} W`, seen = serverMark(o.server);
    return <PortRow key={o.n} n={o.n} at={o.n === port} names={names} data-kind={o.kind}>
      {names.isOpen(o.n) ? <><PortField n={o.n} names={names} device={device}/>{names.all && <span className="dv-w">{watts}</span>}</> : <>
        <PortName n={o.n} name={o.name} empty={waiting ? "" : outletBlank(o.kind)} names={names} device={device} can={can} server={o.server} onServer={onServer}
          mark={seen?.word ? seen : null}/>
        <NameSyncBadge row={nameSync.ports[String(o.n)]}/>
        <span className="dv-w" title={o.amps != null ? `${o.amps} A` : o.state === "on" && o.watts == null ? "No power reading" : undefined}>{watts}</span>
        {can.operate ? <MenuBtn size="xs" kind="quiet" className="dv-state" data-state={o.state} aria-label={`Outlet ${o.n}${o.name ? `, ${o.name}` : ""}: ${said}. Switch it`} menuLabel={`Outlet ${o.n} of ${device.name}`} items={menu(o)}>
          <span>{busy === o.n ? "Wait" : shown}</span></MenuBtn> : <span className="dv-state" data-state={o.state}>{shown}</span>}
      </>}
    </PortRow>;
  };

  return <><WindowShell kind="pdu" name={device.name} state={words} can={can} busyRef={names.busyRef} onClose={onClose} deleteTarget={deleteTarget} deleteRole={deleteRole}
    badges={maintenance && device.enabled === false ? ["Disabled"] : []}
    facts={[pdu.racks.length > 0 && <>{pdu.racks.map((rack, i) => <span key={rack}>{i > 0 && " and "}<button type="button" className="k-lk" onClick={() => onRack(rack)}>{rackLabel(rack)}</button></span>)}</>, device.model, device.ip && <span className="k-mono">{device.ip}</span>]}
    tools={device.ip && <Btn kind="quiet" icon="external" data-tool="native" href={`https://${device.ip}/`} target="_blank" rel="noopener noreferrer" title={`Open the web page of ${device.name} in a new tab`}>Web page</Btn>}
    bar={<>
      {maintenance ? <Btn icon="power" kind="go" data-action="restore-power" disabled={!!noMaintenance} title={noMaintenance || undefined} onClick={() => onMaintenance("restore")}>Restore power</Btn>
        : <Btn icon="tool" data-action="maintenance" disabled={!!noMaintenance} title={noMaintenance || "Switch every outlet off for maintenance"} onClick={() => onMaintenance("shutdown")}>Maintenance</Btn>}
      <Btn icon="edit" data-action="edit-names" aria-pressed={names.all} disabled={!rows.length || names.all} title={rows.length ? undefined : "It has no list of outlets yet"} onClick={names.startAll}>Edit names</Btn>
      <Btn icon="map" className="dv-roomy" data-action="show-on-map" onClick={() => onMap(port)}>Show on the map</Btn>
    </>}
    more={[
      { id: "turn-on-all", label: "Turn on all outlets", icon: "power", disabled: !!turnOnBlocked, title: turnOnBlocked, onSelect: turnOnAll },
      { id: "edit-device", label: "Edit details", icon: "settings", disabled: !can.admin, title: can.admin ? undefined : NEEDS_ADMIN, onSelect: onEdit },
      { id: "map", label: "Show on the map", icon: "map", anyone: true, onSelect: () => onMap(port) },
      { id: "link", label: "Copy link", icon: "link", anyone: true, onSelect: () => onCopyLink(port) },
    ]}>
    <div ref={rootRef} className="dv">
      {words.say && <p role={words.tone === "bad" ? "alert" : "status"} className="k-note dv-top" data-tone={["offline", "error", "online"].includes(words.state) ? "bad" : undefined} dir="auto">{words.say}</p>}
      {told && <div role="status" className="k-note dv-top" data-tone="warn" data-maintenance=""><b>{told.title}</b>{told.reason && <p dir="auto">{told.reason}</p>}<p>{told.back}</p>{told.failed && <p className="k-bad">{told.failed}</p>}</div>}
      {can.operate && noMaintenance && maintenances?.password_mode === "unavailable" && <p className="k-note dv-top" data-tone="warn">Maintenance switches every outlet off and needs a password. None is configured yet.</p>}
      <Notice tone="error" className="k-note dv-top" data-tone="bad" data-notice-for="outlet">{outletError}</Notice>
      {turnOnResult && <Notice tone={turnOnResult.tone} data-notice-for="turn-on-all" className="k-note dv-top" data-tone={turnOnResult.tone === "error" ? "bad" : "ok"}>
        <p>{turnOnResult.text}</p>
        {turnOnResult.lines.length > 0 && <ul className="dv-list">{turnOnResult.lines.map(line => <li key={line.number} dir="auto" data-ok={line.ok ? "" : undefined}>{line.text}</li>)}</ul>}
      </Notice>}

      {facts.length > 0 && <WindowSection title="Load" id="load">
        <dl className="dv-facts">{facts.map(f => <div key={f.key} data-tone={f.tone || undefined}><dt>{f.label}</dt><dd><b>{f.value}</b>{f.note && ` ${f.note}`}</dd></div>)}</dl>
        {pdu.load != null && <div className="dv-meter" data-tone={loadTone(pdu.load) || undefined} role="img" aria-label={`${Math.round(pdu.load * 100)}% of ${pdu.ratedAmps} A`}><i style={{ width: `${Math.min(100, Math.max(1, pdu.load * 100))}%` }}/></div>}
      </WindowSection>}

      <WindowSection stacked id="outlets" title={<>Outlets <span className="dv-say" data-outlets-say="">{outletsSentence(rows, { waiting })}</span></>}>
        {rows.length ? <PortColumns rows={rows} columns={2} label={`${many(rows.length, "outlet")} of ${device.name}`}>{row}</PortColumns>
          : <p className={cx(!waiting && "k-dim")}>{waiting ? "Reading the outlets" : "It reported no outlets, and no name is saved for one."}</p>}
        <NamesBar names={names}/>
      </WindowSection>
      {notes && <WindowSection title="Notes" id="notes"><p dir="auto">{notes}</p></WindowSection>}
      <DeviceNamesPanel key={device.id} device={device} kind="pdu" sync={nameSync} can={can}/>
    </div>
  </WindowShell>{names.dialog}</>;
}
