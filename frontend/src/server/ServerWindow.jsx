// The server window (v1 §1): one window for every change to one server. Keyed by identity (windowKey), so every feed of a
// server opens it; KVM-only, unplaced, monitor-only and removed servers open too (removed: read only). Its head has the
// name with its mark, one sentence about how it is and the main actions; under it one short row per subject, whose value
// opens its editor. The Lab page's details band (map/DockServer.jsx) shows the same server from the same parts.
import { useEffect, useMemo, useRef, useState } from "react";
import { rackLabel } from "../components/racks/floors.js";
import { buildMap, serverStatus } from "../map/mapModel.js";
import { Lk, useCopyLink } from "../map/dockParts.jsx";
import { floorOf } from "../map/selection.js";
import { Btn, IconBtn } from "../ui/kit.jsx";
import WindowShell from "../window/WindowShell.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import { AssignBtn, Given } from "./AssignAction.jsx";
import HeaderTools, { portName } from "./HeaderTools.jsx";
import PlaceActions from "./PlaceActions.jsx";
import PowerAction from "./PowerAction.jsx";
import RemoveAction from "./RemoveAction.jsx";
import { windowKey } from "./serverKey.js";
import { PACKAGES, ServerDialogs, useServerAct } from "./serverParts.jsx";
import { offWords, plain } from "./serverText.js";
import { useServerRecord } from "./useServerRecord.js";
import ActivitySection, { MonitorBlock } from "./sections/ActivitySection.jsx";
import { NetworkBlock, OwnerBlock } from "./sections/OwnerNetworkBlock.jsx";
import PlaceBlock from "./sections/PlaceBlock.jsx";
import PowerBlock from "./sections/PowerBlock.jsx";
import UnitsSection from "./sections/UnitsSection.jsx";
import { UseBlock } from "./sections/UseBlock.jsx";
import { ImageBlock } from "./sections/ImageBlock.jsx";
import "./server-ops.css";

const READ_ONLY = { operate: false, admin: false };
const ICONS = { pin: "check", "take-over": "swap", "choose-ports": "plug", "clear-location": "close", "monitor-settings": "pulse", "ssh-settings": "ssh" };
const SETTINGS = ["monitor-settings", "ssh-settings"];
// A window that covers the whole server on the Lab page stays one when it goes on to another server.
const WHOLE = ["full", "units", "activity"];

// An address without a server: never known, or renamed or taken out elsewhere while its window was open (the head says
// which). The next step is the server's new name, or a search over the server list.
function NotFound({ id, gone, renamedTo, onOpen }) {
  const { servers } = useLabWindow();
  const [q, setQ] = useState("");
  const next = useRef(null), find = useRef(null);
  // The dialog or the editor that had the focus went with the server. Its new name may be read a moment later.
  useEffect(() => {
    const at = document.activeElement;
    if (gone && (at === document.body || (at === find.current && !q))) (next.current || find.current)?.focus({ preventScroll: true });
  }, [!!renamedTo]);   // eslint-disable-line react-hooks/exhaustive-deps
  const words = q.trim().toLowerCase();
  const hits = words ? servers.filter(s => s.name.toLowerCase().includes(words) || s.key.includes(words)).slice(0, 8) : [];
  return <div className="sv-find">
    <p role="status" dir="auto" className={renamedTo ? "k-sr" : undefined}>{renamedTo ? `Renamed to ${renamedTo.name}`
      : gone ? "No outlet, console port or ping monitor has this name any more." : <>No server is named <bdi>{id}</bdi>.</>}</p>
    {renamedTo && <div><Btn ref={next} kind="go" onClick={() => onOpen(renamedTo.key)}><span>Open <bdi>{renamedTo.name}</bdi></span></Btn></div>}
    <label className="k-field"><span>Find a server</span>
      <input ref={find} id="server-window-find" className="k-in" value={q} onChange={e => setQ(e.target.value)} placeholder="Name, for example OPT12" autoComplete="off" spellCheck={false}/></label>
    {words && !hits.length && <p className="k-dim">No server has this name.</p>}
    {hits.length > 0 && <ul>{hits.map(s => <li key={s.key} className="sv-line"><Lk dir="auto" onClick={() => onOpen(s.key)}>{s.name}</Lk>{s.rack && <span className="k-dim">{rackLabel(s.rack)}</span>}</li>)}</ul>}
  </div>;
}

export default function ServerWindow({ target, onClose }) {
  const lab = useLabWindow();
  const { data, errors } = lab;
  const key = windowKey(target.id);
  const record = useServerRecord(key || target.id);
  const removedActive = !!record.removed?.active;
  const can = useMemo(() => ({ operate: lab.can.operate && !removedActive && !record.missing, admin: lab.can.admin }),
    [lab.can.operate, lab.can.admin, removedActive, record.missing]);
  const busyRef = useRef(false);
  const copyLink = useCopyLink();
  const map = useMemo(() => buildMap(data, { operate: lab.can.operate }), [data, lab.can.operate]);
  const server = map.byKey.get(key) || null;
  // A record that was shown and then disappears: no longer in the lab, or renamed when its monitor now belongs to
  // another server.
  const seen = useRef({ found: false, monitorId: null });
  if (key && !record.loading && !record.missing) seen.current = { found: true, monitorId: record.monitor?.id || seen.current.monitorId };

  const own = useServerAct(record, key), whole = WHOLE.includes(target.sec);
  const act = useMemo(() => ({ ...own, openServer: (id, options) => own.openServer(id, whole ? { sec: "full", ...options } : options) }), [own, whole]);

  // sec=move (a link, a drag) and sec=delete open their dialog once, prefilled. Never applied.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || record.loading || record.missing || !key) return;
    opened.current = true;
    if (target.sec === "move" && can.operate) act.openMove({ mode: target.swapWith ? "swap" : "move", moveTo: target.moveTo || null, swapWith: target.swapWith || null });
    if (target.sec === "delete" && can.admin) act.openDelete([{ kind: "server", id: key }]);
  }, [record.loading, record.missing]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!key || record.missing || record.loading) {
    const loading = record.loading && !!key, failed = loading ? errors?.locations : "";
    const gone = seen.current.found, renamed = seen.current.monitorId && (data.monitoring?.targets || []).find(t => t.id === seen.current.monitorId && t.server_key && t.server_key !== key);
    const missing = renamed ? <>Renamed to <bdi>{renamed.name}</bdi></> : gone ? "No longer in the lab" : "Not found";
    return <WindowShell kind="server" name={key ? record.name : target.id} onClose={onClose} can={READ_ONLY} readOnlyText=""
      state={{ word: failed ? "The server list could not load" : loading ? "Reading the server" : missing, tone: failed ? "warn" : "unknown" }}>
      {failed ? <p role="alert" className="k-warn" dir="auto">{failed}. <Lk onClick={() => lab.reload()}>Try again</Lk></p>
        : loading ? null
        : <NotFound id={target.id} gone={gone} renamedTo={renamed ? { key: renamed.server_key, name: renamed.name } : null} onOpen={k => lab.openServer(k, { replace: true, sec: whole ? "full" : undefined })}/>}
    </WindowShell>;
  }

  const floor = floorOf(map, server);
  const ctx = { record, server, map, floor, can, act, busyRef };
  const status = server?.status || (removedActive ? { mark: "off", detail: "Not in the lab", tone: "idle" } : serverStatus({ power: null, monitor: record.monitor }));
  const inUse = record.kvm.some(p => p.inUse), maintenance = (record.powerGroup?.feeds || []).some(f => f.inMaintenance);
  const items = PACKAGES.flatMap(p => (typeof p.more === "function" ? p.more({ record, can, act }) || [] : [])).map(i => ({ ...i, icon: ICONS[i.id] }));
  const more = [
    can.operate && { id: "rename", label: "Rename", icon: "edit", onSelect: () => act.openDialog("rename", { key }) },
    can.operate && { id: "swap-with", label: "Swap with a server", icon: "swap", onSelect: () => act.openMove({ mode: "swap" }) },
    ...items.filter(i => !SETTINGS.includes(i.id) && i.id !== "assign"),
    ...(can.operate ? items.filter(i => SETTINGS.includes(i.id)).map((i, at) => ({ ...i, separator: !at })) : []),
    ...(can.operate ? record.kvm.map(p => ({ id: `console-tab:${p.device_id}:${p.port}`, label: "Console in a new tab", icon: "external", note: record.kvm.length > 1 ? portName(p) : undefined,
      onSelect: () => act.app.openConsole(p.device_id, Number(p.port), { newTab: true }) })) : []),
    !removedActive && { id: "show-on-map", label: "Show on the map", icon: "map", anyone: true, separator: true, onSelect: () => act.showOnRacks() },
    { id: "link", label: "Copy link", icon: "link", anyone: true, onSelect: () => copyLink(`srv=${encodeURIComponent(key)}`, record.name) },
  ];
  const last = lab.lastChange(key);
  return <WindowShell kind="server" name={record.name} onClose={onClose} can={can} busyRef={busyRef}
    mark={status.mark} state={{ word: status.key === "off" ? offWords(server?.feeds, status.detail) : status.detail, tone: { ok: "ok", bad: "bad", warn: "warn" }[status.tone] || "off" }}
    badges={[server?.assigned && <Given key="assigned" server={server} act={act} can={can}/>, inUse && { text: "Console in use", tone: "warn", title: "Its console port is in use: someone may be working on it" }, maintenance && { text: "Maintenance", tone: "warn", title: "One of its PDUs is in maintenance" }]}
    readOnlyText={removedActive ? "It cannot be changed until it is restored." : undefined}
    bar={<><HeaderTools {...ctx}/><PowerAction.Bar {...ctx}/><PlaceActions.Bar {...ctx}/>{server && <AssignBtn server={server} act={act}/>}</>}
    more={more} deleteTarget={{ kind: "server", id: key }} deleteRole="admin"
    maybeGone={!record.pdu.length && !record.kvm.length}
    banner={<RemoveAction.Banner {...ctx}/>}>
    {last && <div className="lab-window-banner sv-note" data-tone="ok" role="status" data-last-change="">
      <span dir="auto">{plain(last.title || "Saved.")}{Array.isArray(last.lines) && last.lines.map((line, i) => <small key={i} dir="auto">{plain(line)}</small>)}</span>
      <IconBtn icon="close" size="sm" kind="quiet" label="Dismiss" onClick={() => lab.dismissLastChange(key)}/>
    </div>}
    <PlaceBlock {...ctx}/>
    <PowerBlock {...ctx}/>
    <NetworkBlock {...ctx}/>
    <OwnerBlock {...ctx}/>
    <UseBlock {...ctx}/>
    <ImageBlock {...ctx}/>
    <UnitsSection {...ctx} wanted={target.sec === "units"}/>
    <ActivitySection {...ctx} wanted={target.sec === "activity"}/>
    <MonitorBlock {...ctx} wanted={target.sec === "activity"}/>
    <ServerDialogs id={key} record={record} can={can} act={act}/>
  </WindowShell>;
}
