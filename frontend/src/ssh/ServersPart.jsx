// The servers of the SSH settings: what has to be put right, how a server becomes allowed, and one table. The tick and the
// SSH user are changed right in the line and saved together (the bar at the end of the page); Test opens the server's
// terminal in another tab.
import { useEffect, useRef, useState } from "react";
import { sshAvailability, terminalPageUrl } from "../api/ssh";
import { useSearch } from "../shell/searchContext.js";
import { Btn, cx, Icon, Mark, Toggle } from "../ui/kit.jsx";
import { autoSaved, count, filterRows, onPage, troublesOf } from "./settingsModel.js";
import { labKey } from "./terminalModel.js";
import { PartLink, Said, useListSearch, useShown } from "./settingsParts.jsx";

export default function ServersPart({ s, admin, accountMode, go, focus, phone, act }) {
  const { q, setQ } = useSearch();
  const [only, setOnly] = useState("");                    // "look": to check, "off": turned off or not allowed
  const [editing, setEditing] = useState("");              // the server whose user is being typed; "*": the default user
  const kept = useRef([]);
  const { rows, saved } = s, { autoSupported, system: systemAuto, auto } = saved;
  const chosen = only === "look" ? rows.filter(r => r.look) : only === "off" ? rows.filter(r => r.off) : rows;
  const found = filterRows(chosen, q);
  // While a user is typed every line stays, whatever arrives meanwhile.
  const list = editing && editing !== "*" ? kept.current.map(key => rows.find(r => r.key === key)).filter(Boolean) : found;
  if (list === found) kept.current = found.map(r => r.key);
  useListSearch("Filter by server, address, user", found.length);
  useShown(focus, rows.length);
  const look = rows.filter(r => r.look).length, off = rows.filter(r => r.off).length;
  useEffect(() => { if ((only === "look" && !look) || (only === "off" && !off)) setOnly(""); }, [only, look, off]);
  const settingBusy = !!s.setting.busy, locked = !admin || s.busy || settingBusy || !s.ready;
  const troubles = s.status && !s.blockers.length ? troublesOf({ rows, saved, admin }) : [];
  const checkAgain = () => s.saveSetting("auto_allow", { auto_allow: true }, autoSaved(true, true));
  const checkBtn = <Btn size="sm" disabled={locked || s.dirty || !s.status?.config_revision} onClick={checkAgain}>{s.setting.busy === "auto_allow" ? "Checking" : "Check addresses again"}</Btn>;
  const user = row => <UserValue label={`SSH user for ${row.name}`} value={row.own} shown={row.user} own={!!row.own} changed={row.userNew} placeholder={s.view.default_user || "default"} disabled={!admin || s.busy || !s.ready}
    error={editing === row.key && !s.asked ? "" : row.errors.user} open={editing === row.key} onOpen={on => setEditing(on ? row.key : "")} onChange={value => s.edit(row.key, { user: value })}/>;
  const word = row => <AllowedWord row={row} go={go}/>;
  const tick = row => <input type="checkbox" checked={row.access.ticked} disabled={locked || !row.access.can} aria-label={`Allow SSH to ${row.name}`} aria-description={row.access.why || row.access.word} onChange={e => s.edit(row.key, e.target.checked ? { allow: true, host: row.host } : { allow: false })}/>;
  const test = row => <TestLink row={row} status={s.status} accountMode={accountMode}/>;
  const lines = { s, list, admin, focus, act, user, word, tick, test };
  const defaultUser = s.status && <div className="ss-default"><span>Default SSH user</span>
    <UserValue label="Default SSH user" value={s.view.default_user} shown={s.view.default_user || "none"} own changed={s.edits.default_user != null} placeholder="root" disabled={!admin || s.busy || !s.ready} side
      error={editing === "*" && !s.asked ? "" : s.errors.default_user} open={editing === "*"} onOpen={on => setEditing(on ? "*" : "")} onChange={value => s.edit("", { default_user: value })}/></div>;
  const filtered = !!(q.trim() || only), empty = !s.status ? (s.error ? "" : "Reading the servers") : !rows.length ? "No known servers yet. They come from the Ping monitor and from the names on PDU outlets and KVM ports."
    : !list.length ? `No server matches${q.trim() ? ` “${q.trim()}”` : " this filter"}.` : "";

  return <section className="ss-part" aria-labelledby="ss-h-servers" data-part="servers">
    {troubles.length > 0 && <ul className="ss-miss" aria-label="What to put right">{troubles.map(t => <li key={t.id} data-trouble={t.id}><Mark kind={t.tone === "bad" ? "down" : "error"} size={13}/><p>{t.text}{" "}
      {t.link && <PartLink part={t.link.part} go={go}>{t.link.label}</PartLink>}</p>{t.check && checkBtn}</li>)}</ul>}
    <header className="ss-h">
      <h2 id="ss-h-servers">Servers{" "}{s.status && <span className="ss-n">{filtered && list.length !== rows.length ? `${list.length} of ${rows.length}` : rows.length}</span>}</h2>
      {look > 0 && <Toggle on={only === "look"} tone="warn" onClick={() => setOnly(only === "look" ? "" : "look")}><b>{look}</b> to check</Toggle>}
      {off > 0 && <Toggle on={only === "off"} onClick={() => setOnly(only === "off" ? "" : "off")}><b>{off}</b> {auto ? "turned off" : "not allowed"}</Toggle>}
      {!phone && defaultUser}
    </header>
    {systemAuto && !s.blockers.length && <p className="ss-how">SSH works for every lab server automatically; turn a server off here if needed.</p>}
    {autoSupported && !systemAuto && <div className="ss-auto">
      {admin
        ? <div><Switch checked={auto} label="Allow every server with an address" busy={s.setting.busy === "auto_allow"} describedBy="ss-auto-help" disabled={locked || s.dirty || !s.status?.config_revision}
            onChange={on => s.saveSetting("auto_allow", { auto_allow: on }, autoSaved(on, false))}/>{auto && !troubles.some(t => t.check) && checkBtn}</div>
        : <p><b>{auto ? "Every server with an address is allowed." : "Only the servers an Admin allowed can be opened."}</b></p>}
      <p id="ss-auto-help">{auto
        ? `Every known server whose address the VM can resolve is allowed, at that address only. A new server, or one whose address changed, waits until an Admin presses Check addresses again. A server that is turned off below stays off.${admin ? alone(s) : ""}`
        : `Only the servers ticked below are allowed.${admin ? " Turn this on to allow every known server whose address the VM can resolve." : ""}`}</p>
      {admin && s.dirty && <p className="k-warn">Save or discard the changes below before switching this.</p>}
      <Said setting={s.setting} kind="auto_allow"/>
    </div>}
    {empty ? <div className="ss-none"><p role="status">{empty}</p>{rows.length > 0 && <Btn onClick={() => { setQ(""); setOnly(""); }}>Show all servers</Btn>}</div>
      : list.length > 0 && (phone ? <Lines {...lines}/> : <Table {...lines}/>)}
    {phone && defaultUser}
    {!admin && s.status && <p className="ss-foot">Only an Admin can change which servers allow SSH, SSH users and host keys.</p>}
  </section>;
}

// What the switch leaves behind when it is turned off.
function alone(s) {
  const n = s.servers.filter(server => s.saved.base.servers[server.key]?.explicit).length;
  return n ? ` Turned off, only ${count(n, "server")} allowed one by one ${n === 1 ? "stays" : "stay"} allowed.` : " Turned off, no server is allowed until you tick it.";
}

const COLUMNS = [["name", "Server"], ["address", "Address"], ["user", "User"], ["allowed", "Allowed"], ["last", "Last session"], ["do", "Test"]];
function Table({ s, list, admin, focus, act, user, word, tick, test }) {
  const columns = COLUMNS.filter(([key]) => key !== "last" || admin);
  return <table className="ss-t" data-admin={admin || undefined}>
    <colgroup>{columns.map(([key]) => <col key={key} data-c={key}/>)}</colgroup>
    <thead><tr>{columns.map(([key, label]) => <th key={key} scope="col">{key === "do" ? <span className="k-sr">{label}</span> : label}</th>)}</tr></thead>
    <tbody onKeyDown={step}>{list.map(row => <tr key={row.key} data-key={row.key} data-on={row.key === focus || undefined}>
      <th scope="row"><ServerName row={row} act={act}/></th>
      <td data-c="address"><Address row={row} s={s} admin={admin}/></td>
      <td data-c="user">{user(row)}</td>
      <td data-c="allowed">{admin ? <label className="ss-ck" title={row.access.why || undefined}>{tick(row)}{word(row)}</label> : <span className="ss-ck">{word(row)}</span>}</td>
      {admin && <td data-c="last"><Last last={row.last} log={s.log}/></td>}
      <td data-c="do">{test(row)}</td>
    </tr>)}</tbody>
  </table>;
}
// A phone: two lines per server, its tick and Test beside them. A ticked server needs no word for it.
function Lines({ s, list, admin, focus, act, user, word, tick, test }) {
  return <ul className="ss-list">{list.map(row => <li key={row.key} data-key={row.key} data-on={row.key === focus || undefined}>
    <ServerName row={row} act={act}/>
    <div className="ss-at">{user(row)}<span>at</span><Address row={row} s={s} admin={admin}/>{(!admin || row.access.tone !== "ok") && word(row)}{admin && row.last && <Last last={row.last} log={s.log}/>}</div>
    {admin && <label className="ss-ck">{tick(row)}</label>}
    {test(row)}
  </li>)}</ul>;
}
// Up and Down go from server to server, from the search box on.
function step(e) {
  if (!["ArrowDown", "ArrowUp"].includes(e.key) || !e.target.matches?.("[data-focus]")) return;
  const all = [...e.currentTarget.querySelectorAll("[data-focus]")], next = all[all.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)];
  if (next) { e.preventDefault(); next.focus(); }
}

// The name opens the server's own window over this page, so nothing that is not saved yet is lost.
export function ServerName({ row, act }) {
  const id = labKey({ name: row.name }, row.key);
  return <a className="ss-name" data-focus="" href={`/?tab=lab&srv=${encodeURIComponent(id)}`} dir="auto" title={row.name} onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); act.openServer(id); }}>{row.name}</a>;
}
function Address({ row, s, admin }) {
  const same = row.address.toLowerCase() === row.name.toLowerCase();
  return <><span className={cx("k-cut k-mono", same && "k-dim")} title={row.address}>{row.address || "No address"}</span>
    {row.moved && <span className="ss-more k-warn">Now discovered as <span className="k-mono">{row.host}</span>.{admin && <> <button type="button" className="k-lk" disabled={s.busy || !s.ready} onClick={() => s.edit(row.key, { host: row.host })}>Approve this address</button></>}</span>}
    {s.asked && row.errors.host && <span className="ss-more k-bad" data-error="">{row.errors.host}</span>}</>;
}
// What the tick means for this server. Where a tick changes nothing (its address cannot be used) the words lead to why.
function AllowedWord({ row, go }) {
  const { word, tone, why, part } = row.access;
  return part ? <PartLink part={part} focus={row.key} go={go} title={why || undefined} className={tone === "bad" ? "k-bad" : "k-warn"}>{word}</PartLink>
    : <span className={cx(tone === "warn" && "k-warn", tone === "new" && "ss-new", !tone && "k-dim")} title={why || undefined}>{word}</span>;
}
function Last({ last, log }) {
  if (!last) return <span className="k-dim" title={log.data ? "No session with this server in the log" : undefined}>{log.data ? "None" : log.error ? "Unknown" : ""}</span>;
  return <span className={cx("ss-last", last.state === "failed" ? "k-warn" : last.state === "open" ? "ss-open" : "")} title={`${last.word}${last.by ? `, ${last.by}` : ""}, ${last.full}`}>
    {last.state === "failed" && <Mark kind="error"/>}{last.state === "open" && <Mark kind="up"/>}<span className="k-cut">{last.word}</span><small>{last.when}</small></span>;
}
// There is no test without a session: it opens the server's terminal, and what came of it is the row's last session.
function TestLink({ row, status, accountMode }) {
  const { enabled, reason } = sshAvailability({ status, name: row.name, accountMode, protocol: window.location.protocol });
  if (!enabled) return <Btn kind="quiet" size="sm" className="ss-test" aria-disabled="true" title={onPage(reason)} aria-label={`Test SSH to ${row.name}, not possible: ${onPage(reason)}`}>Test</Btn>;
  return <a className="k-btn quiet sm ss-test" href={terminalPageUrl(row.key)} target="_blank" rel="noopener noreferrer" title={reason} aria-label={`Test SSH to ${row.name} (opens its terminal in a new tab)`}>Test</a>;
}

// An on/off setting that saves when it is pressed, so arrow keys never change it.
function Switch({ checked, label, disabled, busy, describedBy, onChange }) {
  return <button type="button" role="switch" aria-checked={checked} aria-describedby={describedBy} disabled={disabled} className="ss-switch" onClick={() => onChange(!checked)}>
    <i aria-hidden="true"/><span>{label}</span><em aria-hidden="true">{busy ? "Saving" : checked ? "On" : "Off"}</em></button>;
}

// A user name that becomes a field when it is clicked. What is typed is a change that is not saved yet from the first
// letter on; Enter and leaving the field close it, Escape takes back what was typed here.
function UserValue({ label, value, shown, own, changed, placeholder, disabled, error, open, onOpen, onChange, side = false }) {
  const field = useRef(null), button = useRef(null), before = useRef(value), back = useRef(false);
  useEffect(() => {
    if (open) { field.current?.focus({ preventScroll: true }); field.current?.select(); }
    else if (back.current) { back.current = false; button.current?.focus({ preventScroll: true }); }
  }, [open]);
  const text = <span className={cx("k-cut k-mono", error ? "k-bad" : changed ? "ss-new" : !own && "k-dim")}>{shown}</span>;
  const wrong = error && <span className="ss-more k-bad" data-error="" id={`${label.replace(/\W+/g, "-")}-error`}>{error}</span>;
  if (disabled && !open) return <><span className="ss-plain" title={own ? undefined : "The default SSH user"}>{text}</span>{wrong}</>;
  if (!open) return <><button ref={button} type="button" className="ss-ed" aria-label={`${label}: ${shown || "none"}${own ? "" : ", the default"}`} title={own ? "Click to change it" : "The default SSH user. Click to use another one here"} onClick={() => { before.current = value; onOpen(true); }}>{text}<Icon name="edit" size={13}/></button>{wrong}</>;
  const close = () => { back.current = true; onOpen(false); };
  return <><input ref={field} className="k-in ss-in" value={value} placeholder={placeholder} disabled={disabled} maxLength={33} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-label={label} aria-invalid={error ? "true" : undefined}
    aria-describedby={error ? `${label.replace(/\W+/g, "-")}-error` : undefined} data-side={side || undefined} onChange={e => onChange(e.target.value)} onBlur={() => onOpen(false)}
    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); close(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onChange(before.current); close(); } }}/>{wrong}</>;
}
