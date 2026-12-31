// Consoles (?tab=consoles): every KVM of the lab with its ports on one screen. A row is one port: the server on it with
// its state, whether somebody works on it now, where it stands and whose it is. A click on a row opens the console inside
// the page (console/ConsolePane.jsx, through App, which asks when the port is in use); on a free port it opens the name
// field in that row. The bar's search filters the rows and Enter takes the marked one. What is shown is
// console/consoleModel.js, on top of the lab's one model; the words for a KVM's state are those of its own window.
import { useEffect, useMemo, useRef, useState } from "react";
import { clearText, consoleRows, consolesSearch, freeText, IN_USE, inUseText, kvmPlace, newTabWords, placeOf, portsInUse } from "../console/consoleModel.js";
import PortName from "../console/PortName.jsx";
import { consoleStep } from "../console/useConsoleVisit.js";
import { deviceWords, NEEDS_OPERATOR } from "../devices/deviceModel.js";
import { deviceMap } from "../devices/deviceModel.js";
import { buildMap } from "../map/mapModel.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn, cx, IconBtn, Mark, MenuBtn, Name, Page, Toggle, Updated } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import { unreadText } from "../window/unreadText.js";
import "./consoles.css";

const READ_ONLY = "Opening a console and changing a name need the Operator role.";
const NO_SERVER = "No server of the lab has this name";
const MARKS = { online: "up", offline: "down", error: "error" };
const param = name => new URLSearchParams(window.location.search).get(name);
const here = () => ["consoles", null].includes(param("tab")), asked = () => param("q") || "";

export default function ConsolesPage({ lastUpdated = null }) {
  const { data, can, act, errors, reload } = useLabData("all");
  // Without the list of servers its ports still have their names and their consoles.
  const map = useMemo(() => (errors.locations ? deviceMap(data, can) : buildMap(data, { operate: can.operate })), [data, can, !errors.locations]);
  const search = useSearch(), { setQ } = search;
  const q = consoleStep() ? asked() : search.q;       // while a console is open, the box finds servers of its list
  const [naming, setNaming] = useState("");           // the port whose name is typed now
  const [hit, setHit] = useState(0);                  // the found port the keyboard is on
  const { kvms, rows, searching } = useMemo(() => consoleRows(map, q, naming), [map, q, naming]);
  const racks = useMemo(() => map.racks.map(rack => rack.name), [map]);
  const root = useRef(null);
  const at = searching && rows.length ? rows[Math.min(hit, rows.length - 1)] : null;
  const rowOf = id => root.current?.querySelector(`[data-row="${CSS.escape(id)}"]`);

  async function open(row, newTab = false) {
    if (!can.operate) { act.toast(READ_ONLY, { tone: "info", timeout: 6000 }); return; }
    const how = await act.app.openConsole(row.kvm.id, row.n, { newTab });      // (a new tab opens inside the click)
    const words = newTab && newTabWords(how, row.name || `${row.kvm.name} port ${row.n}`);
    if (words) act.toast(...words);
  }
  // What a click on a row and Enter in the search do: the console of a server, the name of a free port.
  const pick = (row, newTab = false) => (row.free && can.operate && !newTab ? setNaming(row.id) : open(row, newTab));
  const named = id => { setNaming(""); requestAnimationFrame(() => rowOf(id)?.querySelector("[data-walk]")?.focus({ preventScroll: true })); };

  // ── the bar's search ── the text is in the address too, so a link and Back keep it
  usePageSearch({ id: "consoles", placeholder: "Filter by server, owner, rack, in use", found: searching ? rows.length : null, onKey: e => {
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else e.currentTarget.blur(); return true; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && rows.length) { e.preventDefault(); if (searching) setHit(Math.max(0, Math.min(rows.length - 1, hit + step))); else rowOf(rows[0].id)?.querySelector("[data-walk]")?.focus(); return true; }
    if (e.key === "Enter" && at) { e.preventDefault(); pick(at); return true; }
    return false;
  } });
  useEffect(() => { setHit(0); }, [q]);
  useEffect(() => { if (at) rowOf(at.id)?.scrollIntoView({ block: "nearest" }); }, [at?.id]);      // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (consoleStep() || !here() || q.trim() === asked()) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${consolesSearch(window.location.search, q.trim())}${window.location.hash}`);
  }, [q]);

  // The arrows go from row to row.
  function walk(e) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || !e.target.matches?.("[data-walk]")) return;
    const all = [...root.current.querySelectorAll("[data-walk]")], next = all[all.indexOf(e.target) + step];
    if (next) { e.preventDefault(); next.focus(); }
  }

  const frame = { name: "consoles", title: "Consoles", className: "cs" };
  if (!map.ready) return <Page {...frame}>{errors.locations ? <div className="k-note cs-note" data-tone="bad" role="alert"><p>The lab could not be read: {errors.locations}</p><Btn size="sm" onClick={() => reload()}>Try again</Btn></div>
    : <p className="k-empty" role="status">Reading the KVMs</p>}</Page>;
  if (map.known.devices === false) return <Page {...frame}><p className="k-empty" role="status">Reading the KVMs</p></Page>;
  if (!map.kvms.length) return <Page {...frame}><div className="k-empty"><p>No KVM yet. {can.admin ? "Add one in Equipment: Add, PDU or KVM." : "An Admin adds one in Equipment."}</p>
    <Btn onClick={() => act.goTo("inventory", { params: { type: "kvm" } })}>KVMs in Equipment</Btn></div></Page>;
  const inUse = inUseText(map.kvms), unread = unreadText(errors);
  // On a phone the search box folds away while its text still filters the page: the text stands here, with the way out.
  const tools = <><Updated at={lastUpdated} className="cs-updated"/>{searching && <Toggle on className="cs-only" aria-label={`Only what matches ${q.trim()}. Show every port`} onClick={() => setQ("")}><bdi className="k-cut">{q.trim()}</bdi></Toggle>}</>;
  return <Page {...frame} tools={tools} note={<>{freeText(map.kvms)}{inUse && `, ${inUse}`}{!can.operate && `. ${READ_ONLY}`}</>}>
    {unread && <div className="k-note cs-note" data-tone="warn" role="alert"><p>{unread}</p><Btn size="sm" onClick={() => reload()}>Try again</Btn></div>}
    {!kvms.length && <div className="k-empty"><p>No console port matches <bdi>{q.trim()}</bdi></p><Btn onClick={() => setQ("")}>Clear the search</Btn></div>}
    <div ref={root} className="cs-kvms" data-read={can.operate ? undefined : ""} onKeyDown={walk}>
      {kvms.map(({ kvm, rows: ports }) => <Kvm key={kvm.id} kvm={kvm} racks={racks} can={can} act={act}>
        {ports.map(row => <Port key={row.id} row={row} byKey={map.byKey} listed={map.known.servers !== false} can={can} act={act} at={at === row} naming={naming === row.id} onPick={pick} onOpen={open} onName={() => setNaming(row.id)} onNamed={() => named(row.id)}/>)}
      </Kvm>)}
    </div>
  </Page>;
}

// One KVM: its name (its window), its place and state, how many of its ports are free, and its menu.
function Kvm({ kvm, racks, can, act, children }) {
  const words = deviceWords({ kind: "kvm", name: kvm.name, status: kvm.status, enabled: kvm.enabled });
  const tone = words.tone === "bad" ? "k-bad" : words.state === "unavailable" ? "k-warn" : "", place = kvmPlace(kvm, racks);
  const details = () => act.open({ kind: "dev", id: kvm.id }), clear = clearText(kvm), marked = portsInUse([kvm]);
  const menu = () => [
    { id: "free", label: "Mark all free", icon: "check", disabled: !can.operate || !marked, note: can.operate ? clear : NEEDS_OPERATOR, onSelect: () => act.app.markKvmFree(kvm.id) },
    kvm.ip && { id: "native", label: "Web page", icon: "external", href: `https://${kvm.ip}`, newTab: true }, "-",
    { id: "details", label: "Details", icon: "console", onSelect: details },
    { id: "map", label: "Show on the map", icon: "map", href: `/?tab=lab&open=dev:${encodeURIComponent(kvm.id)}`, onSelect: () => act.goTo("lab", { target: { kind: "dev", id: kvm.id } }) },
  ];
  return <section className="cs-kvm" aria-label={kvm.name} data-kvm={kvm.id}>
    <header className="cs-head">
      <h2><button type="button" data-action="details" title={`Details of ${kvm.name}`} onClick={details}><Name title={undefined}>{kvm.name}</Name></button></h2>
      <p className="k-cut cs-at" title={place}>{place}</p>
      <p className={cx("cs-state", tone)}><Mark kind={!kvm.enabled ? "off" : MARKS[words.state] || "none"}/>{words.word}</p>
      <p className="cs-free">{freeText([kvm])}</p>
      <MenuBtn icon="more" square size="sm" kind="quiet" label={`More for ${kvm.name}`} items={menu}/>
    </header>
    {tone && <p className={cx("cs-why", tone)} role="status" dir="auto">{words.say}</p>}
    {kvm.ports.length ? <ul>{children}</ul> : <p className="cs-why">{words.state === "unknown" ? "Reading its ports" : "Its list of ports is not available, and no name is saved for a port."}</p>}
  </section>;
}

// One port. at: the search's Enter takes this one. The buttons show on hover, on focus and on a touch screen; the row
// itself is the large target for the first of them.
function Port({ row, byKey, listed, at, naming, can, act, onPick, onOpen, onName, onNamed }) {
  const { kvm, n, server, name, free, inUse } = row, what = name || `port ${n} of ${kvm.name}`;
  if (naming) return <li className="cs-row" data-row={row.id} data-naming=""><i>{n}</i><PortName kvm={kvm} port={row.port} byKey={byKey} onDone={onNamed}/></li>;
  const menu = () => [`${name || "Free"}, port ${n}`,
    { id: "tab", label: "Open in a new tab", icon: "external", disabled: !can.operate, note: can.operate ? undefined : NEEDS_OPERATOR, onSelect: () => onOpen(row, true) },
    { id: "name", label: free ? "Name" : "Rename", icon: "edit", disabled: !can.operate, note: can.operate ? undefined : NEEDS_OPERATOR, onSelect: onName },
    server && { id: "map", label: "Show on the map", icon: "map", href: `/?tab=lab&srv=${encodeURIComponent(server.key)}`, onSelect: () => act.goTo("lab", { target: { kind: "server", id: server.key } }) }];
  // Text that was just selected (to copy a name) is not a click; Ctrl or Shift opens a tab, as on a link.
  const click = e => { if (!e.target.closest("button, a") && !String(window.getSelection())) onPick(row, e.ctrlKey || e.metaKey || e.shiftKey); };
  return <li className="cs-row" data-row={row.id} data-free={free ? "" : undefined} data-at={at ? "" : undefined} onClick={can.operate ? click : undefined}>
    <i><span className="k-sr">Port </span>{n}</i>
    <span className="cs-name">{server && <Mark kind={server.status.mark}/>}<Name as="b" title={server ? `${name}, ${server.status.word.toLowerCase()}` : name || undefined}>{name || "Free"}</Name>{inUse && <em className="k-warn" title={IN_USE}>In use</em>}</span>
    {!free && <span className="cs-where"><span className="k-cut" dir="auto" title={server ? [placeOf(server), server.owner].filter(Boolean).join(", ") : listed ? NO_SERVER : undefined}>{server ? placeOf(server) : listed ? "Not in the lab list" : ""}</span>{server?.owner && <Name className="cs-owner">{server.owner}</Name>}</span>}
    <span className="cs-do">
      {can.operate && <><IconBtn icon="edit" size="xs" kind="quiet" iconSize={14} className="cs-pen" tabIndex={-1} label={`${free ? "Name" : "Rename"} port ${n}`} aria-label={`${free ? "Name" : "Rename"} port ${n} of ${kvm.name}`} data-action="name-port" onClick={onName}/>
        <Btn size="xs" data-action="open-console" data-walk="" title={inUse ? IN_USE : undefined} aria-label={`Open the console of ${what}${inUse ? ", in use now" : ""}`} onClick={e => onOpen(row, e.ctrlKey || e.metaKey || e.shiftKey)}>Open</Btn></>}
      {(can.operate || server) && <MenuBtn icon="more" square size="xs" kind="quiet" label={`More for ${what}`} items={menu}/>}
    </span>
  </li>;
}
