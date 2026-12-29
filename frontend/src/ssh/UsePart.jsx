// SSH use: the option that reads who is connected to every server, how its last round went, which servers could not be read,
// and whose the addresses are that people connect from. An Admin turns it on and says which address is a tool; an Operator
// names the addresses. Answers and saves: useServerUse.js, rules and words: serverUseModel.js.
import { useEffect, useId, useRef, useState } from "react";
import { useEngineers } from "../engineers.jsx";
import { useSearch } from "../shell/searchContext.js";
import { Btn, cx, Icon, Seg, Toggle } from "../ui/kit.jsx";
import {
  ABOUT, addressRows, countedText, filterAddresses, filterUnread, heldRows, howSet, MAX_NAME, namedText, nameless, offeredNames, roundOf, serverNames, tidy, TRIED_LATER, triedLater,
  unreadRows, vmAddress, whose, whyStopped,
} from "./serverUseModel.js";
import { ServerName } from "./ServersPart.jsx";
import { PARTS } from "./settingsModel.js";
import { PartLink, plain, step, Switch, useListSearch, useShown } from "./settingsParts.jsx";

const SHOWN = 4;                                         // the servers of one address; a tool can be connected to all of them
const labelOf = part => PARTS.find(p => p.id === part).label;

export default function UsePart({ u, admin, go, focus, phone, timeZone, act }) {
  const { q, setQ } = useSearch(), people = useEngineers()?.engineers;
  const { data, error } = u.use, typing = Object.keys(u.drafts);
  const [only, setOnly] = useState(false);               // only the addresses without a name
  const unread = data?.enabled ? unreadRows(data, { timeZone }) : [], some = filterUnread(unread, q);
  const all = addressRows(u.book.data, { names: serverNames(data), vm: vmAddress(data), on: !!data?.enabled, timeZone }), open = all.filter(nameless).length;
  const found = filterAddresses(only ? all.filter(nameless) : all, q), before = useRef([]), list = heldRows(before.current, found, all, typing);
  before.current = list;
  useEffect(() => { if (only && !open) setOnly(false); }, [only, open]);
  useShown(focus, unread.length + all.length);
  const lists = unread.length > 0 || all.length > 0;

  // A field that closed gives the focus to its row's name, or to the next row's when the filter took the row away.
  const box = useRef(null), back = useRef(null);
  useEffect(() => {
    if (!back.current) return;
    if (document.activeElement && document.activeElement !== document.body) { back.current = null; return; }
    const at = back.current.map(address => box.current?.querySelector(`[data-key="${CSS.escape(address)}"] [data-focus]`)).find(Boolean);
    if (at) { back.current = null; at.focus({ preventScroll: true }); }
  });
  const typed = (address, value) => {
    if (!value) { const at = list.findIndex(r => r.address === address); back.current = [list[at], list[at + 1], list[at - 1]].filter(Boolean).map(r => r.address); }
    u.draft(address, value);
  };
  const saveName = async (row, name) => { const saved = await u.saveName(row.address, name, row.name); if (saved) act.toast(namedText(row.address, name)); return saved; };
  const saveCounts = async (row, counts, undone = false) => {
    await u.saveCounts(row.address, counts);
    act.toast(countedText(row, counts), { undo: undone ? null : () => saveCounts(row, !counts, true).catch(e => act.toast(e.message, { tone: "error" })) });
  };
  const cells = { act, name: row => <NameCell row={row} draft={u.drafts[row.address]} people={people} onDraft={typed} onSave={saveName}/>, counts: row => <Counts row={row} admin={admin} phone={phone} onSave={saveCounts}/> };

  return <section className="ss-part" aria-labelledby="ss-h-use" data-part="use">
    <header className="ss-h"><h2 id="ss-h-use">SSH use</h2></header>
    <div className="ss-text">{ABOUT.map(line => <p key={line}>{line}</p>)}</div>
    {error && <Failed what="The SSH use" error={error} old={!!data} again={u.refresh}/>}
    {!data ? !error && <p role="status" className="ss-none">Reading the SSH use</p> : <>
      <Option u={u} admin={admin}/>
      {data.enabled && <Round u={u} act={act} timeZone={timeZone}/>}
      {lists && <ListSearch found={some.length + found.length}/>}
      {some.length > 0 && <>
        <h3 className="k-h2 ss-sub">Could not be read ({many(some, unread)})</h3>
        <div className="ss-wrap"><table className="k-table ss-small" data-table="unread"><thead><tr><th scope="col">Server</th><th scope="col">Why</th><th scope="col">Since</th><th scope="col">Put it right under</th></tr></thead>
          <tbody onKeyDown={step}>{some.map(row => <tr key={row.key} data-key={row.key} data-on={row.key === focus || undefined}>
            <th scope="row"><ServerName row={row} act={act}/></th><td>{row.why}</td><td title={row.full || undefined}>{phone && row.since && "Since "}{row.since}</td>
            <td>{row.part != null && <>{phone && "Put it right under "}<PartLink part={row.part} focus={row.key} go={go} aria-label={`${labelOf(row.part)}, for ${row.name}`}>{labelOf(row.part)}</PartLink></>}</td>
          </tr>)}</tbody></table></div>
        {triedLater(some) && <p className="ss-foot">{TRIED_LATER}</p>}</>}
      {u.book.error && <Failed what="The addresses" error={u.book.error} old={!!u.book.data} again={u.refresh}/>}
      {all.length > 0 ? <>
        <div className="ss-h ss-sub" data-row="from"><h3 className="k-h2">Where people connect from ({many(list, all)})</h3>
          {open > 0 && open < all.length && <Toggle on={only} onClick={() => setOnly(!only)}><b>{open}</b> without a name</Toggle>}</div>
        <p className="ss-text">Give an address the name of the person or the VM behind it, and Lab Manager shows that name instead.{admin && " Untick a tool that connects to many servers, like a dashboard, so that it does not make them in use."}</p>
        {list.length > 0 && <div ref={box}>{phone ? <Lines list={list} focus={focus} {...cells}/> : <Table list={list} focus={focus} {...cells}/>}</div>}
      </> : data.enabled && u.book.data && !data.checking && <p className="ss-foot">No connection was seen yet, so there is no address to name.</p>}
      {lists && q.trim() && !some.length && !list.length && <div className="ss-none"><p role="status">{`No server and no address matches “${q.trim()}”.`}</p><Btn onClick={() => setQ("")}>Show all</Btn></div>}
      {!admin && <p className="ss-foot">Only an Admin can turn the check on or off and say that an address does not count as use.</p>}
    </>}
  </section>;
}

const many = (shown, all) => (shown.length === all.length ? all.length : `${shown.length} of ${all.length}`);
const Failed = ({ what, error, old, again }) => <div role="alert" className="k-note" data-tone="bad"><p>{what} could not load: {error}{old && " What you see is from before."}</p><Btn size="sm" onClick={again}>Try again</Btn></div>;
// The bar's search is this part's filter only while there is something to filter.
function ListSearch({ found }) { useListSearch("Filter by name, address, server", found); return null; }

function Option({ u, admin }) {
  const { data } = u.use, { busy, error } = u.option, why = whyStopped(data), every = busy?.interval_minutes ?? data.interval_minutes;
  return <div className="ss-auto" data-option="">
    {admin ? <div>
      <Switch checked={data.enabled} label="Check who uses the servers" busy={busy?.enabled != null} describedBy={why ? "ss-use-why" : undefined} disabled={!data.enabled && !data.can_check} onChange={enabled => u.set({ enabled })}/>
      <div className="ss-every"><span aria-hidden="true">Every</span><Seg label="How often" value={every} options={(data.intervals || []).map(n => [n, <>{n}<span className="k-sr"> minutes</span></>])} onChange={n => { if (n !== every) u.set({ interval_minutes: n }); }}/><span aria-hidden="true">minutes</span></div>
    </div> : <p><b>{howSet(data)}</b></p>}
    {why && <p id="ss-use-why" className="k-warn">{why}</p>}
    {error && <p role="alert" className="k-note" data-tone="bad">{error}</p>}
  </div>;
}

function Round({ u, act, timeZone }) {
  const { data } = u.use, round = roundOf(data, { timeZone }), wait = !data.can_check || round.checking || !!u.round.busy;
  return <>
    <div className="ss-round"><p><span role="status">{round.said}</span>{round.sofar && ` ${round.sofar}`}</p>
      <Btn size="sm" aria-disabled={wait || undefined} title={!data.can_check ? data.why_not : round.checking ? "The servers are being read now" : undefined} onClick={() => { if (!wait) u.checkAll(); }}>Check all now</Btn></div>
    {u.round.error && <p role="alert" className="k-note" data-tone="bad">{u.round.error}</p>}
    {round.tally.length > 0 && <ul className="ss-tally" aria-label="The servers">{round.tally.map(t => <li key={t.id} data-tally={t.id}>{t.show
      ? <a className="ss-link" href={`/?tab=lab&show=${t.show}`} title="Show them on the map" onClick={e => { if (plain(e)) { e.preventDefault(); act.goTo("lab", { params: { show: t.show } }); } }}><b>{t.n}</b> {t.word}</a>
      : <><b>{t.n}</b> {t.word}</>}</li>)}</ul>}
  </>;
}

// ── the addresses ──
const COLUMNS = [["name", "Name"], ["address", "Address"], ["host", "DNS name"], ["where", "Connected to"], ["counts", "Counts as use"]];
function Table({ list, focus, act, name, counts }) {
  return <table className="ss-t" data-table="from">
    <colgroup>{COLUMNS.map(([key]) => <col key={key} data-c={`f-${key}`}/>)}</colgroup>
    <thead><tr>{COLUMNS.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
    <tbody onKeyDown={step}>{list.map(row => <tr key={row.address} data-key={row.address} data-on={row.address === focus || undefined}>
      <th scope="row">{name(row)}</th>
      <td className="k-mono">{row.address}</td><td className={cx("k-mono", !row.host && "k-dim")}>{row.host || "None"}</td>
      <td><Where row={row} act={act}/></td><td>{counts(row)}</td>
    </tr>)}</tbody>
  </table>;
}
// A phone: the name with its tick, then the address, then the servers.
function Lines({ list, focus, act, name, counts }) {
  return <ul className="ss-from">{list.map(row => <li key={row.address} data-key={row.address} data-on={row.address === focus || undefined}>
    {name(row)}{counts(row)}
    <p className="ss-at"><span className="k-mono">{row.address}</span>{row.host && <span className="k-mono">{row.host}</span>}</p>
    <div className="ss-at">{row.servers.length > 0 && <span>Connected to</span>}<Where row={row} act={act}/></div>
  </li>)}</ul>;
}

function Where({ row, act }) {
  const [all, setAll] = useState(false), { servers } = row, few = all || servers.length <= SHOWN + 1 ? servers : servers.slice(0, SHOWN);
  if (!servers.length) return <span className="k-dim" title={row.full || undefined}>{row.seen ? `Last seen ${row.seen}` : "Not connected"}</span>;
  return <div className="ss-where">{few.map(server => <ServerName key={server.key} row={server} act={act}/>)}
    {servers.length > SHOWN + 1 && <button type="button" className="k-lk" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `and ${servers.length - SHOWN} more`}</button>}</div>;
}

// Whether the connections of an address make a server "in use": a tick that is saved at once.
function Counts({ row, admin, phone, onSave }) {
  const [busy, setBusy] = useState(null), [error, setError] = useState(""), counts = busy ?? row.counts, word = counts ? "Yes" : "No, a tool";
  async function change(to) {
    if (busy != null) return;
    setBusy(to); setError("");
    try { await onSave(row, to); } catch (e) { setError(e.message); } finally { setBusy(null); }
  }
  if (!admin) return phone ? !counts && <p className="k-dim">A tool, does not count as use</p> : <span className={cx(counts && "k-dim")}>{word}</span>;
  return <><label className="ss-ck"><input type="checkbox" checked={counts} aria-label={`Counts as use, ${whose(row)}`} onChange={e => change(e.target.checked)}/><span aria-hidden="true">{phone ? "Counts as use" : word}</span></label>
    {error && <span role="alert" className="ss-more k-bad">{error}</span>}</>;
}

// The name of an address: a button that becomes a field in its place. Enter and Save keep the name, Escape leaves it as it
// was. What is typed stays whatever arrives meanwhile; a name that somebody else gave is shown before it is replaced.
function NameCell({ row, draft, people, onDraft, onSave }) {
  const field = useRef(null), asked = useRef(false), list = useId(), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const open = !!draft, other = open && row.name !== draft.start && row.name !== tidy(draft.text), says = useId();
  useEffect(() => { if (open && asked.current) { asked.current = false; field.current?.focus({ preventScroll: true }); field.current?.select(); } }, [open]);
  const close = () => { setError(""); onDraft(row.address, null); };
  async function save(name, late = "") {
    if (busy) return;
    if (name === row.name) { close(); return; }
    setBusy(true); setError("");
    try { if (await onSave(row, name)) close(); else setError(late); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); if (field.current?.form.contains(document.activeElement)) field.current.focus({ preventScroll: true }); }
  }
  const wrong = error && <span role="alert" className="ss-more k-bad" id={says}>{error}</span>;
  if (!open) return <>
    <button type="button" className="ss-ed" data-focus="" aria-label={row.name ? `${row.name}, change the name of ${row.address}` : row.vm ? `The Lab Manager VM, give ${row.address} another name` : `Add a name for ${row.address}`}
      onClick={() => { asked.current = true; setError(""); onDraft(row.address, { text: row.name, start: row.name }); }}>
      <span className={cx("k-cut", row.name ? "ss-given" : row.vm ? "k-dim" : "ss-link")} dir="auto" title={row.name || undefined}>{row.name || (row.vm ? "The Lab Manager VM" : "Add a name")}</span><Icon name="edit" size={13}/></button>
    {row.suggested && <button type="button" className="k-lk ss-guess" title={`${row.suggested} opened an SSH terminal of this site from this address`} aria-label={`Name it ${row.suggested}, ${row.address}`} aria-disabled={busy || undefined} onClick={() => save(row.suggested, "It got another name meanwhile.")}>Name it <span dir="auto">{row.suggested}</span></button>}
    {wrong}</>;
  return <form className="ss-naming" onSubmit={e => { e.preventDefault(); save(tidy(draft.text)); }} onKeyDown={e => { if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); close(); } }}>
    <input ref={field} className="k-in" dir="auto" aria-label={`Name for ${row.address}`} aria-invalid={error ? "true" : undefined} aria-describedby={error || other ? says : undefined} list={list} maxLength={MAX_NAME} autoComplete="off" spellCheck={false}
      readOnly={busy} value={draft.text} onChange={e => { setError(""); onDraft(row.address, { ...draft, text: e.target.value }); }}/>
    <datalist id={list}>{offeredNames(people, row.suggested).map(name => <option key={name} value={name}/>)}</datalist>
    <Btn type="submit" size="sm" kind="go" aria-disabled={busy || undefined}>{busy ? "Saving" : "Save"}</Btn><Btn size="sm" aria-disabled={busy || undefined} onClick={() => { if (!busy) close(); }}>Cancel</Btn>
    {other ? <span role="status" className="ss-more k-warn" id={says} dir="auto">It was changed meanwhile: {row.name || "nothing is set"} now. Saving replaces it.</span> : wrong}
  </form>;
}
