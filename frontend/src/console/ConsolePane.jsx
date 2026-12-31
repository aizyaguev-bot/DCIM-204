// The KVM console inside the page: App.jsx shows this while a console is open, over everything under the bar. Left the
// servers rack by rack, where one click opens the next console; beside them one line about the open one, its viewer as
// large as it gets, and a strip with what is needed while working on that server. App decides (the question about a port
// in use, the mark on it, the step in the history); this pane asks: onOpen(kvmId, port, { newTab }) and onClose().
// Each port is a pane of its own (App's key); what one visit keeps over them is in useConsoleVisit.js.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useAccounts } from "../accounts.jsx";
import { sshAvailability, sshStatusStore, terminalPageUrl } from "../api/ssh.js";
import SshButton from "../components/SshButton.jsx";
import { ActBtn } from "../map/dockParts.jsx";
import { buildMap } from "../map/mapModel.js";
import { powerItems } from "../server/PowerAction.jsx";
import { useServerAct } from "../server/serverParts.jsx";
import { useSearch } from "../shell/searchContext.js";
import { useLabData } from "../window/labWindowContext.js";
import { Btn, cx, Icon, IconBtn, Mark, Menu, MenuBtn, Name } from "../ui/kit.jsx";
import { consoleGroups, feedText, IN_USE, openConsole, ownerText, placeOf, portText, rowsOf, shownOnLab, stepRow, viewerProblem } from "./consoleModel.js";
import PortName from "./PortName.jsx";
import useConsoleVisit, { covered, leaveFor } from "./useConsoleVisit.js";
import "./console.css";

const SLOW_MS = 12000;                            // signing in to a KVM takes a few seconds; after this a word about it
const NO_SERVER = { powerGroup: null, name: "", dcim_ids: [], drawn: null, rack: null };
const NO_OUTLET = "No PDU outlet carries this server's name";
const PENDING = { on: "Switching on", off: "Switching off", cycle: "Cycling" };
const plain = label => label.replace(/…$/, "");
const typing = el => !!el?.closest?.("input, textarea, select, [contenteditable=true]");

export default function ConsolePane({ console: open, onClose, onOpen }) {
  const { data, can, act, errors, reload } = useLabData("all");
  const { q, setQ, inputRef, focus } = useSearch();
  const { mode } = useAccounts();
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);
  const at = openConsole(map, open), { server } = at;
  const groups = useMemo(() => consoleGroups(map, open, q), [map, open, q]);
  const rows = useMemo(() => rowsOf(groups), [groups]);
  const searching = !!q.trim();

  const pane = useRef(null), list = useRef(null), stage = useRef(null), frame = useRef(null), more = useRef(null);
  const [listed, setListed] = useState(false);    // a phone: the servers lie over the viewer
  const [hit, setHit] = useState(0);              // the found server the keyboard is on
  const [choice, setChoice] = useState(null);     // { row, el }: a server with several console ports, asked which
  const [tries, setTries] = useState(0);          // how often the viewer was loaded again
  const [naming, setNaming] = useState(false);
  const full = useFullScreen(stage);
  const unmarked = useUnmarked(open.leaseP);
  const { onScroll } = useConsoleVisit({ pane, list, found: searching ? rows.length : null, onLeft: onClose });
  useEffect(() => setHit(0), [q]);
  useEffect(() => { if (listed) list.current.querySelector('[tabindex="0"]')?.focus(); }, [listed]);
  const rowEl = row => list.current?.querySelector(`[data-row="${CSS.escape(row.key)}"]`);

  // ── what can be done ──
  const toViewer = () => { setListed(false); setQ(""); frame.current?.focus(); };
  function pick(row, el) {
    if (row.why) act.toast(`${row.name}: ${row.why}`, { tone: "info", timeout: 8000 });
    else if (row.ports.length > 1) setChoice({ row, el });
    else if (row.here) toViewer();
    else onOpen(row.ports[0].kvmId, row.ports[0].n);
  }
  const ports = row => row.ports.map(p => {
    const here = p.kvmId === open.deviceId && p.n === at.n;
    return { id: `${p.kvmId}:${p.n}`, label: portText(p), icon: "console", checked: here || undefined, note: here ? "Open now" : p.inUse ? "Marked in use" : undefined,
      onSelect: () => (here ? toViewer() : onOpen(p.kvmId, p.n)) };
  });
  // The window opens inside the click. Its tab holds the port from then on, so the console here is closed.
  function newTab() {
    const how = onOpen(open.deviceId, at.n, { newTab: true });
    if (how === "popup") { onClose(); act.toast(`The console of ${at.name} is in a new tab. Closing that tab frees the port.`); }
    else if (how === "inline") act.toast("The browser did not allow a new tab, so the console stays here.", { tone: "error", timeout: 8000 });
  }
  function fullScreen() {
    if (full.on) { document.exitFullscreen().catch(() => {}); return; }
    stage.current.requestFullscreen().then(() => frame.current?.focus(), () => act.toast("The browser did not allow full screen.", { tone: "error", timeout: 6000 }));
  }
  const again = () => setTries(n => n + 1);
  function details() {
    const target = server ? { kind: "server", id: server.key } : { kind: "dev", id: open.deviceId, port: at.n };
    leaveFor(onClose, () => { if (!server || !shownOnLab(window.location.search, server.key)) act.goTo("lab", { target }); });
  }
  const named = () => { setNaming(false); requestAnimationFrame(() => pane.current?.querySelector('[data-action="name-port"], [data-action="details"]')?.focus()); };

  // ── the keyboard ── (what is typed in the viewer never comes here: it goes to the server)
  const keys = useRef(null);
  keys.current = e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || covered(pane.current) || e.target.closest?.("#assistant-panel, [data-editing]")) return;
    const box = e.target === inputRef.current, take = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Escape") {
      if (full.on || performance.now() - full.left.current < 400) return;      // the browser's own: it leaves full screen
      take();
      if (box && q) setQ(""); else if (box) pane.current.focus(); else if (listed) setListed(false); else onClose();
    } else if (e.key === "/" && !typing(e.target)) { take(); focus(); }
    else if (box && rows.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) { take(); setHit(i => Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))); }
    else if (box && searching && e.key === "Enter") {
      take();
      const row = rows[Math.min(hit, rows.length - 1)];
      if (row && !row.why) { flushSync(() => setQ("")); pane.current.focus(); rowEl(row)?.focus(); }
      if (row) pick(row, rowEl(row) || pane.current);
    }
  };
  useLayoutEffect(() => {
    const onKey = e => keys.current(e);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const own = useServerAct(server?.record || NO_SERVER, server?.key || "");
  const power = powerItems(own.power.group), pending = own.power.pending;
  const press = (item, opener) => own.power.request(item.action, opener, { scope: item.scope, feedId: item.feedId });
  const reason = item => (pending ? "A power request is in progress" : item.note);
  const noFull = full.possible ? "" : "This browser has no full screen";

  // A phone has one button for everything but Close.
  const all = () => {
    const now = sshStatusStore.getSnapshot();     // read by the SSH button of the strip, which a phone does not show
    const ssh = server && sshAvailability({ status: now.data, error: now.error, loading: now.loading, name: server.name, accountMode: mode, protocol: window.location.protocol });
    return [
      server ? `${ownerText(server)}, ${placeOf(server)}` : `Port ${at.n} has no name`,
      ...power.map(item => ({ id: item.id, label: plain(item.label), icon: item.action === "cycle" ? "cycle" : "power", disabled: !!reason(item), note: reason(item) || undefined, onSelect: () => press(item, more.current) })),
      server && !power.length && { id: "power", label: "Power", icon: "power", disabled: true, note: NO_OUTLET },
      ssh && { id: "ssh", label: "SSH", icon: "ssh", disabled: !ssh.enabled, note: ssh.enabled ? undefined : ssh.reason, href: ssh.enabled ? terminalPageUrl(ssh.server.key) : undefined, newTab: true },
      !server && can.operate && at.port && { id: "name", label: "Name this port", icon: "edit", onSelect: () => setNaming(true) },
      { id: "details", label: server ? "Details" : "KVM details", icon: server ? "server" : "console", onSelect: details }, "-",
      { id: "again", label: "Connect again", icon: "cycle", onSelect: again },
      { id: "tab", label: "Open in a new tab", icon: "external", onSelect: newTab },
      { id: "full", label: "Full screen", icon: "expand", disabled: !!noFull, note: noFull || undefined, onSelect: fullScreen },
    ];
  };

  const trouble = server && ["bad", "warn"].includes(server.status.tone) ? server.status : null;
  return <section ref={pane} className="cn" role="dialog" aria-modal="true" aria-label={`Console of ${at.name}`} tabIndex={-1} data-console-pane="" data-list={listed || searching ? "" : undefined}>
    <Servers listRef={list} groups={groups} rows={rows} hit={searching ? rows[Math.min(hit, rows.length - 1)]?.key : null} onPick={pick} onScroll={onScroll}>
      {!map.ready ? errors.locations ? <><p>The servers could not be read: {errors.locations}</p><Btn size="sm" onClick={() => reload()}>Try again</Btn></> : <p role="status">Reading the servers</p>
        : searching ? <><p>No server matches <bdi>{q.trim()}</bdi></p><Btn size="sm" onClick={() => { setQ(""); pane.current.focus(); }}>Clear the search</Btn></> : <p>No servers yet</p>}
    </Servers>
    <div ref={stage} className="cn-stage" data-full={full.on ? "" : undefined}>
      <div className="cn-line">
        <IconBtn kind="quiet" icon="racks" label="Servers" className="cn-phone" aria-expanded={listed || searching} onClick={() => { setListed(!listed && !searching); setQ(""); }}/>
        <div className="cn-title">
          <h2>{server && <Mark kind={server.status.mark} size={14}/>}<Name>{at.name}</Name></h2>
          <p>{at.where}</p>
          {trouble && <p className={cx("k-cut", trouble.tone === "bad" ? "k-bad" : "k-warn")} title={trouble.detail}>{trouble.word}</p>}
          {unmarked && <p role="alert" className="k-cut k-warn" title="Lab Manager could not mark the port, so nobody sees that you work on it. Check that you are still signed in.">Not marked in use</p>}
        </div>
        <div className="cn-tools">
          <Btn kind="quiet" icon="cycle" className="cn-wide" title="Loads the viewer once more: it signs in to the KVM again" onClick={again}>Connect again</Btn>
          <Btn kind="quiet" icon="external" className="cn-wide" title="The console moves to a tab of its own; closing that tab frees the port" onClick={newTab}>Open in new tab</Btn>
          <ActBtn kind="quiet" icon={full.on ? "shrink" : "expand"} className="cn-wide cn-full" why={noFull} onClick={fullScreen}>{full.on ? "Leave full screen" : "Full screen"}</ActBtn>
          <MenuBtn ref={more} kind="quiet" icon="more" square label={`More for ${at.name}`} className="cn-phone" items={all}/>
          <Btn kind="quiet" icon="close" className="cn-close" data-action="close-console" title="Closes the console and frees its port" onClick={onClose}>Close</Btn>
        </div>
      </div>
      <Viewer frame={frame} url={open.url} kvm={at.kvm} kvmName={at.kvmName} tries={tries} onAgain={again}/>
    </div>
    <div className="cn-strip" data-naming={naming ? "" : undefined}>
      {naming && at.port ? <PortName kvm={at.kvm} port={at.port} byKey={map.byKey} onDone={named}/> : server ? <>
        <div className="cn-facts"><p>{server.owner ? <><span className="k-dim">Owner</span> <bdi>{server.owner}</bdi></> : <span className="k-dim">{ownerText(server)}</span>}</p><p>{placeOf(server)}</p></div>
        <Power server={server} items={power} pending={pending} reason={reason} onPress={press}/>
        <div className="cn-do"><SshButton name={server.name} look="k"/><Btn data-action="details" title="The Lab page with this server selected; the console closes" onClick={details}>Details</Btn></div>
      </> : <>
        <div className="cn-facts"><p className="k-dim">{map.ready ? `Port ${at.n} has no name, so Lab Manager does not know which server this is` : ""}</p></div>
        <div className="cn-do">{can.operate && at.port && <Btn icon="edit" data-action="name-port" onClick={() => setNaming(true)}>Name this port</Btn>}
          <Btn data-action="details" title="The Lab page with this port selected; the console closes" onClick={details}>KVM details</Btn></div>
      </>}
    </div>
    {choice && <Menu anchor={choice.el} items={ports(choice.row)} label={`Consoles of ${choice.row.name}`} onClose={back => { const { el } = choice; setChoice(null); if (back) el.focus(); }}/>}
  </section>;
}

// The racks with their servers. One stop for Tab; the arrows, Home and End walk it, Enter or a click opens the console.
function Servers({ listRef, groups, rows, hit, onPick, onScroll, children }) {
  const [on, setOn] = useState("");
  const stop = rows.some(r => r.key === on) ? on : (rows.find(r => r.here) || rows[0])?.key;
  const step = e => {
    const next = stepRow(rows, stop, e.key);
    if (!next) return;
    e.preventDefault();
    listRef.current.querySelector(`[data-row="${CSS.escape(next.key)}"]`)?.focus();
  };
  useEffect(() => { if (hit) listRef.current.querySelector(`[data-row="${CSS.escape(hit)}"]`)?.scrollIntoView({ block: "nearest" }); }, [hit, listRef]);
  return <div ref={listRef} className="cn-list" role={rows.length ? "listbox" : undefined} aria-label="Servers" onScroll={onScroll} onKeyDown={step}>
    {groups.map(g => <div key={g.name} role="group" aria-label={g.name}>
      <p aria-hidden="true">{g.name}</p>
      {g.rows.map(row => <button key={row.key} type="button" role="option" className="cn-row" data-row={row.key} data-at={hit === row.key ? "" : undefined} tabIndex={row.key === stop ? 0 : -1}
        aria-selected={row.here} aria-disabled={row.why ? "true" : undefined} aria-label={row.say} title={row.why || (row.inUse ? IN_USE : row.say)} onFocus={() => setOn(row.key)} onClick={e => onPick(row, e.currentTarget)}>
        <i>{row.floor}</i><Mark kind={row.server.status.mark}/><b className="k-cut" dir="auto">{row.name}</b>
        {row.here ? <Icon name="console" size={14}/> : row.inUse ? <em className="k-warn">In use</em> : row.why ? <em>No port</em> : null}
      </button>)}
    </div>)}
    {!rows.length && <div className="cn-none">{children}</div>}
  </div>;
}

// The viewer: a page of this site that signs in to the KVM, so its frame can be read once it has loaded and a console
// that did not open says why. tries: every new number is a new frame, which leaves no step behind in the history.
function Viewer({ frame, url, kvm, kvmName, tries, onAgain }) {
  const [state, setState] = useState({ busy: true, slow: false, why: "" });
  useEffect(() => {
    setState({ busy: true, slow: false, why: "" });
    const timer = setTimeout(() => setState(s => (s.busy ? { ...s, slow: true } : s)), SLOW_MS);
    return () => clearTimeout(timer);
  }, [tries]);
  const native = kvm?.ip ? `https://${kvm.ip}` : null;
  return <div className="cn-view" aria-busy={state.busy || undefined}>
    <iframe key={tries} ref={frame} title="KVM console viewer" src={url} allowFullScreen referrerPolicy="no-referrer" onLoad={() => setState({ busy: false, slow: false, why: viewerProblem(answerOf(frame.current)) })}/>
    {state.busy && <div className="cn-say" role="status">
      <h3>Signing in to {kvmName}</h3>
      {state.slow && <><p>{kvmName} takes longer than usual to answer.</p><div><Btn onClick={onAgain}>Try again</Btn></div></>}
    </div>}
    {state.why && <div className="cn-say" role="alert">
      <h3>The console did not open</h3>
      <p dir="auto">{state.why}</p>
      <div><Btn kind="go" onClick={onAgain}>Try again</Btn>{native && <Btn icon="external" href={native} target="_blank" rel="noopener noreferrer">The KVM's own page</Btn>}</div>
    </div>}
  </div>;
}
function answerOf(frame) {
  try {
    const page = frame.contentDocument;
    return page?.body ? { type: page.contentType, text: (page.querySelector("pre") || page.body).textContent } : null;
  } catch { return null; }
}

// The outlet of the server with its switches; every one asks first (act.power, as on the Lab page).
function Power({ server, items, pending, reason, onPress }) {
  const cycle = useRef(null);
  const whole = action => items.find(i => i.action === action && i.scope === "server"), cycles = items.filter(i => i.action === "cycle");
  const button = (action, label, item) => <ActBtn data-power={action} why={item ? reason(item) : NO_OUTLET} aria-label={`Power ${action}, ${server.name}`} onClick={e => onPress(item, e.currentTarget)}>{label}</ActBtn>;
  return <div className="cn-power">
    <div>{pending ? <p role="status">{PENDING[pending] || "Switching"}</p> : server.feeds.length ? server.feeds.map(f => <p key={`${f.pduId}:${f.n}`}>{feedText(f)}</p>) : <p className="k-dim">No outlet</p>}</div>
    {button("on", "On", whole("on"))}{button("off", "Off", whole("off"))}
    {cycles.length > 1 ? <MenuBtn ref={cycle} disabled={!!pending} menuLabel={`Cycle one feed of ${server.name}`} items={() => cycles.map(i => ({ id: i.id, label: plain(i.label), icon: "cycle", disabled: !!reason(i), note: reason(i) || undefined, onSelect: () => onPress(i, cycle.current) }))}>Cycle</MenuBtn>
      : button("cycle", "Cycle", cycles[0])}
  </div>;
}

// The line and the viewer over the whole screen. left: when it ended, so the Escape that ended it ends nothing else.
function useFullScreen(ref) {
  const [on, setOn] = useState(false);
  const left = useRef(-1000);
  useEffect(() => {
    const change = () => { const now = !!ref.current && document.fullscreenElement === ref.current; if (!now) left.current = performance.now(); setOn(now); };
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, [ref]);
  return { on, left, possible: !!document.fullscreenEnabled };
}

// App marks the port when it opens the console; leaseP answers null when that failed.
function useUnmarked(leaseP) {
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.resolve(leaseP).then(lease => { if (live) setLost(lease === null); }, () => {});
    return () => { live = false; };
  }, [leaseP]);
  return lost;
}
