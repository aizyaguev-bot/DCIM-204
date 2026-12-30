// The details band of a server (map/Dock.jsx): how it is, its owner, power, console, network, units and activity, and
// everything an Operator does with it one click away. The actions are the server window's own (server/serverParts.jsx):
// power always asks, a move is previewed first, and an action that is refused says why.
import { useEffect, useRef, useState } from "react";
import { useAccounts } from "../accounts.jsx";
import { showsImage } from "../api/serverImages.js";
import { sshStatusStore } from "../api/ssh.js";
import SshButton from "../components/SshButton.jsx";
import { floorName, placeWord, rackLabel } from "../components/racks/floors.js";
import { AssignBtn, Given } from "../server/AssignAction.jsx";
import { BurnBtn } from "../server/BurnAction.jsx";
import { powerItems } from "../server/PowerAction.jsx";
import { ImageFacts } from "../server/sections/ImageBlock.jsx";
import { feedNotes } from "../server/sections/PowerBlock.jsx";
import { UseFacts, UseOff } from "../server/sections/UseBlock.jsx";
import { buildTimeline, defaultMonitorHost } from "../server/serverHistory.js";
import { scanTarget, switchValue } from "../server/serverIdentity.js";
import { PACKAGES, ServerDialogs, useServerAct } from "../server/serverParts.jsx";
import { blockWords, eventDetail, newerSwitch, offWords, perKeyWords, shownAgain, switchWords } from "../server/serverText.js";
import { saveMonitorAddress } from "../server/monitorAddress.js";
import { useIncidents } from "../server/useIncidents.js";
import { useOwnerSave } from "../server/useOwnerSave.js";
import { SWITCH_CHANGED, useSwitchSave } from "../server/useSwitchSave.js";
import { useSearch } from "../shell/searchContext.js";
import { TWIN_ENABLED } from "../twinLinks.js";
import { windowHref } from "../window/windowUrl.js";
import { Btn, IconBtn, Mark, MenuBtn } from "../ui/kit.jsx";
import { ActBtn, Column, Links, Lk, NoEngineers, seenMonitors, shortTime, UnitAway, useCopyLink, useFocusHold, Who } from "./dockParts.jsx";
import { unitAway, unitFirst, unitName } from "./mapModel.js";
import { floorOf } from "./selection.js";

const ICONS = { assign: "user", pin: "check", "take-over": "swap", "choose-ports": "plug", "clear-location": "close", "monitor-settings": "pulse", "ssh-settings": "ssh" };
const plain = label => label.replace(/…$/, "");
const PENDING = { on: "Switching on", off: "Switching off", cycle: "Cycling" };

// A value that follows its input once it stopped changing: walking over the servers with the arrow keys asks the
// backend only about the one that stays selected.
function useSettled(value, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setSettled(value), ms); return () => clearTimeout(timer); }, [value, ms]);
  return settled;
}

export default function DockServer({ server, thing, map, lab, phone, folded, remoteInstall, onSelect, onMove, onLabels }) {
  const { record, key } = server;
  const { can, data } = lab;
  const act = useServerAct(record, key);
  const { mode } = useAccounts();
  const floor = floorOf(map, server);
  const settled = useSettled(key);
  useEffect(() => { if (can.operate && mode === "accounts" && settled === key) sshStatusStore.refresh()?.catch?.(() => {}); }, [settled, can.operate, mode]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (server.monitor) seenMonitors.set(key, server.monitor.id); }, [key, server.monitor?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  // An address with sec=move or sec=delete (the 3D twin, an old link) opens its dialog once, prefilled; it applies nothing.
  const target = lab.current, opened = useRef("");
  useEffect(() => {
    if (!target?.sec || target.kind !== "server" || target.id !== key || opened.current === `${key}:${target.sec}`) return;
    opened.current = `${key}:${target.sec}`;
    if (target.sec === "move" && can.operate) act.openMove({ mode: target.swapWith ? "swap" : "move", moveTo: target.moveTo || null, swapWith: target.swapWith || null });
    if (target.sec === "delete" && can.admin) act.openDelete([{ kind: "server", id: key }]);
  }, [target, key]);                                // eslint-disable-line react-hooks/exhaustive-deps

  const place = !server.rack ? "Not on a rack" : server.floor ? floorName(server.rack, server.floor) : `${rackLabel(server.rack)}, no ${placeWord(server.rack)}`;
  const ctx = { server, record, map, lab, act, can, data, phone, onSelect, floor, unit: thing?.unit };
  const rail = <Rail {...ctx} onMove={onMove} onLabels={onLabels} remoteInstall={remoteInstall} brief={!folded && !phone}/>;
  const dialogs = <ServerDialogs id={key} record={record} can={can} act={act}/>;
  if (folded) return <>
    <div className="d-strip"><h2><Mark kind={server.status.mark} size={15}/><span className="k-cut" dir="auto">{server.name}</span>{server.assigned && <Given {...ctx}/>}</h2><Status server={server}/><p>{place}</p><p className="k-cut" dir="auto">{server.owner}</p>
      <div className="d-rail">{rail}</div></div>
    {dialogs}
  </>;
  // "Optn114 (VM)": the ending is only on its outlet or port, and it is why such a server has no address of its own.
  const label = [...server.feeds, ...server.ports].map(p => p.label).find(l => l && /\([^)]*\)\s*$/.test(l) && l !== server.name);
  const others = floor ? [floor.server, ...floor.more].filter(s => s && s.key !== key) : [], word = placeWord(server.rack);
  // What needs a look beyond the ping answer that the first line says already (a console port with no target).
  const extra = server.reasons.filter(r => /^KVM port/.test(r)), again = shownAgain(record.removed), imaged = showsImage(server.image, can.operate);
  return <>
    <Who mark={<Mark kind={server.status.mark} size={18}/>} name={server.name} rail={rail}
      flag={<>{server.assigned && <Given {...ctx}/>}{server.ports.some(p => p.inUse) && <span className="d-flag" title="Its console port is in use: someone may be working on it">Console in use</span>}</>}>
      <Status server={server}/>
      <p title={server.auto && server.floor ? `It is there only because that is the next free ${word}; pin it in More` : undefined}>{place}{server.auto && server.floor && <span className="k-dim"> (automatic)</span>}</p>
      {again && <p className="k-warn">{again}</p>}
      {extra.map(text => <p key={text} className="k-warn">{text}</p>)}
      {server.maintenance && <p className="k-warn">Its PDU is in maintenance</p>}
      {server.assigned?.note && <p className="k-cut use-note" dir="auto" title={server.assigned.note}>{server.assigned.note}</p>}
      {server.use ? <UseFacts server={server} full={phone} most={phone ? undefined : 3} onMore={() => lab.open({ kind: "server", id: key, sec: "full" })}/> : <UseOff/>}
      {label && <p className="k-dim">On its outlet it is <span dir="auto">{label}</span></p>}
      {others.length > 0 && <p>Shares the {word} with <Links items={others.map(s => ({ id: s.key, name: s.name }))} onPick={s => onSelect({ kind: "server", id: s.id })}/></p>}
    </Who>
    <Owner {...ctx}/>
    <Power {...ctx}/>
    <Network {...ctx}/>
    <Units {...ctx}/>
    {imaged && <Column title="PXE image" className="d-image" rail={<><BurnBtn server={server} onOpen={() => act.openDialog("burn", { key })}/><Btn data-action="images" onClick={() => act.goTo("images")}>All PXE images</Btn></>}><ImageFacts server={server} act={act}/></Column>}
    {(!imaged || phone) && <Activity {...ctx} settled={settled === key}/>}{/* the band has room for one of the two: the history is in More then */}
    {dialogs}
  </>;
}

const Status = ({ server: { status, feeds } }) => <p className={{ bad: "k-bad", warn: "k-warn" }[status.tone]}>{status.key === "off" ? offWords(feeds, status.detail) : status.detail}</p>;

// ── the main actions ── (brief: the columns beside it show their own buttons, so More leaves those out)
function Rail({ server, record, lab, act, can, phone, brief, remoteInstall, onMove, onLabels }) {
  const copyLink = useCopyLink();
  const powerRef = useRef(null);
  const pending = act.power.pending, items = powerItems(act.power.group);
  const open = sec => lab.open({ kind: "server", id: server.key, sec });
  const ports = record.kvm;
  const consoleOf = port => ({ id: `console:${port.device_id}:${port.port}`, label: `${port.device_name}, port ${port.port}`, icon: "console", note: port.inUse ? "In use now" : undefined, onSelect: () => act.openConsole(port) });
  const power = () => items.flatMap(i => [i.separator && "-", { id: i.id, label: plain(i.label), icon: i.action === "cycle" ? "cycle" : "power", note: i.note || undefined, disabled: !!i.note,
    onSelect: () => act.power.request(i.action, powerRef.current, { scope: i.scope, feedId: i.feedId }) }]);
  const more = () => {
    const own = PACKAGES.flatMap(p => p.more?.({ record, can, act }) || []).filter(i => !(brief && i.id === "monitor-settings") && (phone || i.id !== "assign")).map(i => ({ id: i.id, label: plain(i.label), icon: ICONS[i.id], disabled: i.disabled, note: i.disabled ? i.title : undefined,
      onSelect: i.id === "monitor-settings" ? () => open("activity") : i.onSelect }));
    const place = own.filter(i => !["monitor-settings", "ssh-settings"].includes(i.id)), settings = own.filter(i => ["monitor-settings", "ssh-settings"].includes(i.id));
    return [
      ...(can.operate ? [
        phone && { id: "move", label: "Move or swap on the map", icon: "move", onSelect: () => onMove(server.key) },
        { id: "rename", label: "Rename", icon: "edit", onSelect: () => act.openDialog("rename", { key: server.key }) },
        { id: "move-list", label: "Move to a place from a list", icon: "move", onSelect: () => act.openMove({ mode: "move" }) },
        { id: "swap-list", label: "Swap with a server from a list", icon: "swap", onSelect: () => act.openMove({ mode: "swap" }) },
        ...place, "-", ...settings,
        remoteInstall && { id: "install", label: "Remote install", icon: "install", href: `/?tab=pxe&server=${encodeURIComponent(server.key)}`, onSelect: () => act.goTo("pxe", { params: { server: server.key } }) },
        ports.length > 0 && { id: "console-tab", label: "Console in a new tab", icon: "external", onSelect: () => act.app.openConsole(ports[0].device_id, Number(ports[0].port), { newTab: true }) },
      ] : []),
      { id: "details", label: "All details", icon: "server", href: windowHref(window.location.href, { kind: "server", id: server.key, sec: "full" }), onSelect: () => open("full") },
      (!brief || showsImage(server.image, can.operate)) && { id: "history", label: "History", icon: "history", onSelect: () => open("activity") },
      TWIN_ENABLED && { id: "3d", label: "Show in 3D", icon: "box", onSelect: () => act.showIn3d() },
      server.floor && { id: "label", label: "Print its shelf label", icon: "label", onSelect: () => onLabels({ rack: server.rack, u: server.floor }) },
      { id: "link", label: "Copy link", icon: "link", onSelect: () => copyLink(`srv=${encodeURIComponent(server.key)}`, server.name) },
      can.operate && "-",
      can.operate && { id: "delete", label: "Delete", icon: "trash", tone: "danger", disabled: !can.admin, note: can.admin ? undefined : "Needs the Admin role", onSelect: () => act.openDelete([{ kind: "server", id: server.key }], { onDone: () => lab.close() }) },
    ];
  };
  return <>
    {can.operate ? <>
      {ports.length > 1 ? <MenuBtn icon="console" kind="go" items={() => ports.map(consoleOf)} menuLabel={`Console of ${server.name}`}>Console</MenuBtn>
        : <ActBtn icon="console" kind="go" data-action="console" why={ports.length ? "" : "No KVM port carries this server's name. Choose one in More, Choose ports."}
          title={ports.length ? `${ports[0].device_name}, port ${ports[0].port}` : undefined} onClick={() => act.openConsole(ports[0])}>Console</ActBtn>}
      <SshButton name={server.name} look="k"/>
      <MenuBtn ref={powerRef} icon="power" caret={false} items={power} data-action="power" disabled={!items.length || !!pending} title={items.length ? undefined : lab.data.devicesRead === false ? "The PDUs are not read yet" : "No PDU outlet carries this server's name"}
        menuLabel={`Power of ${server.name}`}>{pending ? (brief && pending !== "cycle" ? "Switching" : PENDING[pending] || "Switching") : "Power"}</MenuBtn>
      <Btn icon="move" className="d-move" data-action="move" onClick={() => onMove(server.key)}>Move</Btn>
      <AssignBtn server={server} act={act}/>
    </> : <p className="k-dim">Read only</p>}
    <MenuBtn icon="more" square className="d-more" label={`More for ${server.name}`} items={more}/>
  </>;
}

// ── owner ──
function Owner({ server, record, map, act, can, data, onSelect }) {
  const save = useOwnerSave(record, act);
  const { setQ } = useSearch();
  const [state, setState] = useState({ busy: false, error: "" });
  const hold = useFocusHold(state.busy);
  const also = server.owner ? map.servers.filter(s => s.owner === server.owner && s.key !== server.key) : [];
  async function choose(id) {
    hold();
    setState({ busy: true, error: "" });
    try { await save(id); setState({ busy: false, error: "" }); }
    catch (e) { setState({ busy: false, error: e.message || String(e) }); }
  }
  const people = (data.engineers || []).filter(e => e.active);
  const items = () => [...people.map(e => ({ id: e.id, label: e.name, icon: "user", checked: e.name === server.owner || undefined, onSelect: () => choose(e.id) })),
    "-", { id: "none", label: "No owner", icon: "close", disabled: !server.owner, onSelect: () => choose(null) }];
  return <Column title="Owner" className="d-line" rail={can.operate && <MenuBtn items={items} data-action="owner" disabled={state.busy || data.owners == null || data.engineers == null} menuLabel={`Owner of ${server.name}`}>{state.busy ? "Saving" : server.owner ? "Change" : "Set owner"}</MenuBtn>}>
    <p className="d-f1" dir="auto">{server.owner || <span className="k-dim">{server.noOwner ? "No owner" : "The owners are not read yet"}</span>}</p>
    {can.operate && <NoEngineers/>}
    {state.error && <p role="alert" className="k-bad" dir="auto">{state.error}</p>}
    {record.owner.disagree && <p className="k-warn" dir="auto">Its feeds disagree: {perKeyWords(record, record.owner.perKey)}</p>}
    {also.length > 0 && <p>Also <Links items={also.map(s => ({ id: s.key, name: s.name }))} onPick={s => onSelect({ kind: "server", id: s.id })} onMore={() => setQ(server.owner)}/></p>}
  </Column>;
}

// ── power ──
// The column is narrow: the PDU's name stands above the note, and the refused buttons say what maintenance refuses.
const brief = (note, pdu) => blockWords(note, pdu).replace(`${pdu} is in maintenance`, "In maintenance").replace(/ Power on and cycle are refused.*$/, "");
function Power({ server, map, act, can, data, phone, onSelect }) {
  const group = act.power.group, feeds = group?.feeds || [], pending = act.power.pending, items = powerItems(group);
  const unread = f => data.pduStatuses?.[f.pduId] == null;      // its first reading is under way: not a fault
  const say = f => (f.state === "on" ? `on${f.watts != null ? `, ${f.watts} W` : ""}` : ["off", "cycling"].includes(f.state) ? f.state : unread(f) ? "reading it now" : "no reading");
  const press = (item, label) => item && <ActBtn key={item.id} data-power={item.action} why={pending ? "A power request is in progress" : item.note} aria-label={`${plain(item.label)}, ${server.name}`}
    onClick={e => act.power.request(item.action, e.currentTarget, { scope: item.scope, feedId: item.feedId })}>{label}</ActBtn>;
  const whole = action => items.find(i => i.action === action && i.scope === "server");
  const cycles = items.filter(i => i.action === "cycle");
  const cycleRef = useRef(null);
  return <Column title={server.feeds.length > 1 ? `Power, ${server.feeds.length} feeds` : "Power"} rail={can.operate && feeds.length > (phone ? 1 : 0) && <>
    {press(whole("on"), "On")}{press(whole("off"), "Off")}
    {cycles.length > 1 ? <MenuBtn ref={cycleRef} disabled={!!pending} menuLabel="Cycle one feed" items={() => cycles.map(i => ({ id: i.id, label: plain(i.label), icon: "cycle", note: i.note || undefined, disabled: !!i.note,
      onSelect: () => act.power.request("cycle", cycleRef.current, { scope: "feed", feedId: i.feedId }) }))}>Cycle</MenuBtn> : press(cycles[0], "Cycle")}
  </>}>
    {!server.feeds.length && <p className="k-dim">No PDU outlet carries its name</p>}
    {server.feeds.map((f, i) => {
      const feed = feeds.find(x => x.pduId === f.pduId && x.outlet === f.n), notes = feed && !unread(f) ? feedNotes(feed, data.maintenance) : [];
      return <div key={`${f.pduId}:${f.n}`}>
        <p className={i ? undefined : "d-f1"}><Lk onClick={() => onSelect({ kind: "dev", id: f.pduId, port: f.n })}>{f.pduName}</Lk></p>
        <p>Outlet {f.n}, {say(f)}</p>
        {f.away && map.known.devices !== false && <p className="k-warn" title={`${f.pduName} does not serve ${rackLabel(server.rack)}`}>PDU of another rack</p>}
        {notes.map(n => <p key={n.text} className={n.tone === "bad" ? "k-bad" : "k-warn"} dir="auto">{brief(n.text, f.pduName)}</p>)}
      </div>;
    })}
    {can.operate && server.feeds.length > 0 && map.known.devices === false && <p className="k-dim">The PDUs are not read yet, so nothing can be switched</p>}
  </Column>;
}

// ── console and network ──
function Network({ server, record, map, act, can, data, lab, onSelect }) {
  const [edit, setEdit] = useState("");           // "address" | "switch"
  const [draft, setDraft] = useState({});
  const [state, setState] = useState({ busy: false, error: "" });
  const saveSwitch = useSwitchSave(record, act);
  const first = useRef(null), change = useRef(null), was = useRef("");
  const base = useRef(null);                      // the monitor, or the switch port, the form started from: a newer one is told, not replaced
  const latest = useRef(null); latest.current = record.switch;      // as it is drawn now, for a save that was refused
  // The form takes the focus; when it closes, the button that opened it has it again.
  useEffect(() => { if (edit) { first.current?.focus(); first.current?.select(); } else if (was.current) change.current?.focus({ preventScroll: true }); was.current = edit; }, [edit]);
  const sw = record.switch?.value;
  const start = what => { setState({ busy: false, error: "" }); base.current = what === "switch" ? record.switch : server.monitor ? { id: server.monitor.id, revision: server.monitor.revision } : null;
    setDraft(what === "address" ? { host: server.address || defaultMonitorHost(record) } : { switch: sw?.switch || "", port: sw?.port || "" }); setEdit(what); };
  const stop = () => { if (!state.busy) setEdit(""); };
  // Somebody else saved another switch port while this form is open: said at once. A Save then only names it once more, and
  // the next one replaces it.
  const newer = edit === "switch" ? newerSwitch(base.current, record.switch, draft) : "";
  const askAgain = said => { base.current = latest.current; return `${said} Save again to replace that.`; };
  async function save() {
    if (state.busy) return;
    if (newer) { setState({ busy: false, error: askAgain(newer) }); first.current?.focus({ preventScroll: true }); return; }
    setState({ busy: true, error: "" });
    try {
      if (edit === "address") {
        await act.during(() => saveMonitorAddress({ key: server.key, name: server.name, rack: server.rack, host: draft.host, from: base.current }));
        await act.reload(["monitoring"]);
        act.toast(`${server.name} will be checked at ${draft.host.trim()}.`);
      } else await saveSwitch(switchValue(draft));
      setState({ busy: false, error: "" }); setEdit("");
    } catch (e) {
      if (e.now) { base.current = { id: e.now.id, revision: e.now.revision }; act.reload(["monitoring"]); }
      let said = e.status === 422 ? "Enter one IP address or DNS name, without http:// or a port." : e.message || String(e);
      if (said === SWITCH_CHANGED) {
        // This page had not seen the change. The list was read again; once it is drawn, what this server has now is named.
        await new Promise(done => { setTimeout(done, 0); });
        const found = newerSwitch(base.current, latest.current, draft);
        if (found) said = askAgain(found);
      }
      setState({ busy: false, error: said });
      first.current?.focus({ preventScroll: true });
    }
  }
  const field = (name, label, rest = {}) => <input className="k-in" aria-label={label} placeholder={label} dir="auto" autoComplete="off" spellCheck={false} readOnly={state.busy} value={draft[name] || ""} aria-invalid={state.error ? true : undefined}
    onChange={e => { setDraft(d => ({ ...d, [name]: e.target.value })); if (state.error) setState({ busy: false, error: "" }); }} {...rest}/>;
  if (edit) return <Column title={edit === "address" ? "Address to ping" : "Switch and port"} className="d-two" onSubmit={save} onCancel={stop}
    rail={<><Btn type="submit" kind="go" disabled={state.busy}>{state.busy ? "Saving" : "Save"}</Btn><Btn disabled={state.busy} onClick={stop}>Cancel</Btn></>}>
    <div className="d-form" style={edit === "switch" ? { gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr)" } : undefined}>{/* side by side: what stands under them stays in sight */}
      {edit === "address" ? field("host", "IP or DNS name", { ref: first, maxLength: 253 }) : <>{field("switch", "Switch", { ref: first, maxLength: 120 })}{field("port", "Port", { maxLength: 40 })}</>}
      {state.error ? <p role="alert" className="k-bad" dir="auto" style={{ gridColumn: "1 / -1" }}>{state.error}</p> : newer ? <p role="status" className="k-warn" dir="auto" style={{ gridColumn: "1 / -1" }}>{newer}</p>
        : edit === "switch" && record.switch?.disagree && <p className="k-dim" style={{ gridColumn: "1 / -1" }}>Its feeds have different ports now. Saving sets them all.</p>}
    </div>
  </Column>;
  const ready = data.monitoring != null;
  // A KVM that was not read yet says nothing; one that does not answer hides whether somebody works on the port.
  const silent = server.ports.some(p => { const kvm = map.kvmById.get(p.kvmId); return !!kvm?.status && kvm.reach !== "online"; });
  return <Column title="Console and network" className="d-line" rail={can.operate && <>
    {ready && !server.address && <Btn data-action="address" onClick={() => start("address")}>Set address</Btn>}
    <MenuBtn ref={change} data-action="network" menuLabel="Change the network of this server" items={[
      { id: "address", label: server.address ? "Address to ping" : "Set the address to ping", icon: "pulse", disabled: !ready, onSelect: () => start("address") },
      { id: "switch", label: "Switch and port", icon: "link", disabled: data.switches == null, onSelect: () => start("switch") },
      { id: "ports", label: "Console port and outlet", icon: "plug", onSelect: () => act.openPorts() },
      { id: "monitor", label: "Ping monitor settings", icon: "settings", onSelect: () => lab.open({ kind: "server", id: server.key, sec: "activity" }) }]}>{ready && !server.address ? "More" : "Change"}</MenuBtn>
  </>}>
    {server.ports.length ? server.ports.map((p, i) => <p key={`${p.kvmId}:${p.n}`} className={i ? undefined : "d-f1"}><Lk onClick={() => onSelect({ kind: "dev", id: p.kvmId, port: p.n })}>{p.kvmName}</Lk> port {p.n}</p>)
      : <p className="k-dim">No console port</p>}
    {silent && <p className="k-warn">The KVM gives no reading, so nobody can tell whether it is in use</p>}
    {can.operate && (server.address ? <p>Address <span className="k-mono">{server.address}</span></p> : ready && <p className={server.monitor ? "k-warn" : "k-dim"}>No address</p>)}
    {record.switch?.disagree ? <p className="k-warn" dir="auto">Its feeds have different switch ports: {perKeyWords(record, record.switch.perKey, v => switchWords(v) || "none")}</p>
      : <p dir="auto">{switchWords(sw) || <span className="k-dim">{data.switches != null ? "No switch port" : lab.errors?.switches ? "The switch ports could not load" : "The switch ports are not read yet"}</span>}</p>}
  </Column>;
}

// ── the unit under it ──
function Units({ server, record, floor, unit, map, act, can, data, lab, onSelect }) {
  const entries = unitFirst(floor ? floor.slot : server.units, unit), away = map.known.units ? unitAway(map, entries, unit) : null;      // unit: the one that was searched for
  const [first, ...rest] = away ? [undefined, ...entries] : entries;
  // The units and the cooling units are two lists: what stands here is all of it only when both were read.
  const missing = data.rackItems == null ? "rackItems" : data.chillers == null ? "chillers" : "";
  const unread = missing && `${!first ? "The units" : missing === "chillers" ? "The cooling units" : "The other units"} ${lab.errors?.[missing] ? "could not load" : "are not read yet"}`;
  const place = scanTarget(record), word = placeWord(server.rack);
  const open = entry => act.open({ kind: entry.kind, id: entry.id });
  return <Column title={entries.length > 1 ? `Units on this ${word}, ${entries.length}` : `Unit on this ${word}`} className="d-two d-units" rail={<>
    {first && <Btn data-action="open-unit" onClick={() => open(first)}>Open</Btn>}
    {can.operate && place.target && <>
      <Btn icon="scan" data-action="scan-unit" onClick={() => act.openDialog("scan-unit", { target: place.target })}>Scan barcode</Btn>
      <Btn icon="plus" data-action="add-unit" onClick={() => act.openDialog("add-unit", { rack: place.target.rack, u: place.target.u })}>Add unit</Btn>
    </>}
  </>}>
    {away && <UnitAway away={away} unit={unit} word={word} onSelect={onSelect}/>}
    {first ? <>
      <p className="d-f1 k-cut" dir="auto" title={first.name}>{first.name}</p>
      {first.kind === "cooling" ? <p>Cooling unit</p> : <><p>P/N <span className="k-mono">{first.pn || "–"}</span></p><p>S/N <span className="k-mono">{first.sn || "–"}</span></p></>}
      {rest.length > 0 && <p>And <Links items={rest.map(e => ({ ...e, name: unitName(e, entries) }))} most={3} onPick={open}/></p>}
      {unread && <p className="k-dim">{unread}</p>}
    </> : rest.length > 0 ? <p>Here: <Links items={rest.map(e => ({ ...e, name: unitName(e, entries) }))} most={3} onPick={open}/></p> : <p className="k-dim">{place.target ? unread || "No unit" : place.why}</p>}
  </Column>;
}

// ── what happened ──
function Activity({ server, record, lab, can, data, settled }) {
  const incidents = useIncidents(settled ? server.monitor?.id || null : null, 3);
  const last = lab.lastChange(server.key);
  const entries = buildTimeline({ key: server.key, incidents: incidents.rows, removedLog: data.removed?.log, admin: can.admin, units: record.units, lastChange: last, format: shortTime }).slice(0, 3);
  // An empty list says what it would hold: right after a power cycle "Nothing recorded" would read as if it had not happened.
  const none = !settled || !incidents.loaded ? "Reading" : incidents.error ? "The history could not load"
    : data.monitoring == null || record.drawn && data.rackItems == null ? "Not all of it is read yet"
    : `${server.monitor ? "No outage and no change recorded." : "No change recorded."} Power switching is not listed here.`;
  return <Column title="Recent activity" className="d-hush" rail={<><Btn data-action="history" onClick={() => lab.open({ kind: "server", id: server.key, sec: "activity" })}>History</Btn>
    {last && <IconBtn icon="close" label="Dismiss the last change" onClick={() => lab.dismissLastChange(server.key)}/>}</>}>
    {entries.map(e => <p key={e.id} title={eventDetail(e) || undefined} dir="auto">{e.at != null && <span className="k-dim">{shortTime(e.at)} </span>}<span className={e.tone === "bad" ? "k-bad" : undefined}>{e.title}</span></p>)}
    {!entries.length && <p className="k-dim">{none}</p>}
  </Column>;
}

