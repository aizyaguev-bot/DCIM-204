// The Ping monitor (?tab=monitoring): what is wrong now, then everything. One sentence says how many servers answer and
// when the rounds run; under it what stops the checks, if anything; then every server on one line, what needs a look
// first. A click opens a server beside the list (its checks, its failures, its settings) without leaving the list. The
// schedule and the email alerts are the quiet end of the page.
//   ?tab=monitoring[&view=failures][&show=<filter>][&focus=<server>][&q=<text>]     words and order: monitor/monitorModel.js
import { useEffect, useMemo, useRef, useState } from "react";
import { useAccounts } from "../accounts";
import { withoutRemovedTargets } from "../api/removedServers.js";
import { useLiveReload } from "../api/useLiveReload";
import { pollWhileVisible } from "../api/visiblePolling";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import MonitorDetails, { monitorRequest } from "../components/monitoring/MonitorDetails.jsx";
import TargetSettings from "../components/monitoring/TargetSettings.jsx";
import { prefersReducedMotion, useMediaQuery } from "../components/racks/hooks.js";
import { isPlaceholderMonitor } from "../labDisplay.js";
import { ActBtn } from "../map/dockParts.jsx";
import { buildMap } from "../map/mapModel.js";
import { deviceProblems } from "../monitorAttention.js";
import { useRemovedServers } from "../removedServers.jsx";
import { leavesFor } from "../shell/nav.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn, Mark, MenuBtn, Page, Seg, Toggle, cx } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import { unreadText } from "../window/unreadText.js";
import { otherModalOpen } from "../window/useWindowFocus.js";
import DeviceProblems from "../monitor/DeviceProblems.jsx";
import FailureTable from "../monitor/FailureTable.jsx";
import MonitorFoot from "../monitor/MonitorFoot.jsx";
import { AddPanel, LatestFailures, OftenFailing, ServerFailures, ServerPanel, StartMonitoring } from "../monitor/MonitorSide.jsx";
import MonitorTable from "../monitor/MonitorTable.jsx";
import { FAILURES_READ, MONITOR_FILTERS, bare, emailState, findFailures, findRows, focusOf, headline, monitorFilter, monitorRows, monitorSearch, monitorState, rowAt, serviceProblem, sortMonitorRows, stripsShown } from "../monitor/monitorModel.js";
import { useStick } from "../monitor/useStick.js";
import "../monitor/monitor.css";

const PHONE = "(max-width: 1000px)", WIDE = "(min-width: 1700px)";
const typing = el => !!el?.closest?.("input, textarea, select, [contenteditable=true]");
const rowEl = id => document.querySelector(`[data-row="${CSS.escape(id)}"]`);

// visit: App counts every way to this page (the bar, a server's window), also while it is open already.
export default function MonitoringView({ visit = 0 }) {
  const { preferences } = useAccounts();
  const { hidden } = useRemovedServers();
  const { data: lab, errors: labErrors, can, act, reload: readLab } = useLabData("all");
  const confirm = useConfirm();
  const phone = useMediaQuery(PHONE), wide = useMediaQuery(WIDE);

  // ── what the server says: the monitors and the latest failures, read together ──
  const [overview, setOverview] = useState(null);
  const [incidents, setIncidents] = useState(null);
  const [error, setError] = useState("");
  const latestRefresh = useRef(0);
  const manualReads = useRef(0);
  async function refresh(signal) {
    // Explicit refreshes may supersede a poll, never the other way round.
    if (signal && manualReads.current) return;
    if (!signal) manualReads.current++;
    const id = ++latestRefresh.current;
    try {
      const [next, events] = await Promise.all([monitorRequest("", "GET", undefined, signal), monitorRequest("/incidents", "GET", undefined, signal)]);
      if (!signal?.aborted && id === latestRefresh.current) { setOverview(next); setIncidents(Array.isArray(events) ? events : []); setError(""); }
    } catch (e) {
      if (!signal) throw e; // the caller's form or action says it
      if (!signal.aborted && id === latestRefresh.current) setError(e.message);
    } finally {
      if (!signal) manualReads.current--;
    }
  }
  const retry = () => refresh().catch(e => setError(e.message));
  useEffect(() => pollWhileVisible(refresh, preferences.refresh_seconds * 1000), [preferences.refresh_seconds]);
  // Live sync: a server moved, swapped, renamed or relabelled anywhere, or a monitor changed, shows here at once. An open
  // settings form keeps what is typed in it (TargetSettings).
  useLiveReload(["monitoring", "layout", "devices", "removed", "power"], retry);

  // Servers an Admin removed from the lab are not listed (their monitors are paused, their history is kept). Nor are
  // monitors imported for placeholder labels ("empty", "KVM Power", "OptXXX"): no servers, the next check deletes them. A
  // monitor added by hand stays listed whatever its name, so it can still be edited or paused here.
  const targets = useMemo(() => withoutRemovedTargets(overview?.targets || [], hidden).filter(t => t.removed !== true && !isPlaceholderMonitor(t)), [overview, hidden]);
  const failures = useMemo(() => { const listed = new Set(targets.map(t => t.id)); return (incidents || []).filter(i => listed.has(i.target_id)); }, [incidents, targets]);
  const map = useMemo(() => (overview ? buildMap({ ...lab, monitoring: overview }, { operate: can.operate }) : null), [lab, overview, can.operate]);
  const rows = useMemo(() => monitorRows({ targets, map: map?.ready ? map : null, incidents: failures }), [targets, map, failures]);
  const failing = useMemo(() => deviceProblems(targets), [targets]);
  const time = useMemo(() => ({ timeZone: overview?.timezone, now: Date.now() }), [overview, incidents]);   // eslint-disable-line react-hooks/exhaustive-deps
  const rowOf = incident => rows.find(r => r.target?.id === incident.target_id) || null;

  // ── how the page is looked at: kept in the address ──
  // A phone shows a server's details under its own line, so an address with one opens the whole list there.
  const fromAddress = () => { const next = monitorState(window.location.search); return phone && next.focus ? { ...next, view: "servers", show: "all" } : next; };
  const [state, setState] = useState(fromAddress);
  const [sort, setSort] = useState({ key: "", dir: 1 });        // "": what needs a look first
  const [adding, setAdding] = useState(false);
  const holding = useRef(false);                                // a Back of this page itself: the filter and the text stay
  const listView = state.view !== "failures";
  // The server the address names: it stays open when it is renamed, and one that is not in the list (removed elsewhere,
  // an old link) is said, not passed over.
  const seen = useRef(null);                                    // { focus, id, name } of the server that was open last
  const wasOpen = seen.current?.focus === state.focus ? seen.current : null;
  const open = rowAt(rows, state.focus, wasOpen);
  if (open) seen.current = { focus: state.focus, id: open.id, name: open.name };
  const openKey = open && focusOf(open), missing = !open && !!state.focus && !!map?.ready;
  useEffect(() => { if (openKey && !rowAt(rows, state.focus)) setState(s => ({ ...s, focus: openKey })); }, [openKey, rows, state.focus]);
  const { q, setQ } = useSearch();
  const shown = useMemo(() => (listView ? sortMonitorRows(findRows(rows, { show: state.show, q }), sort) : findFailures(failures, { q, open: state.show === "down" })), [listView, rows, failures, state.show, q, sort]);
  const lines = phone && listView && open && !shown.includes(open) ? [open, ...shown] : shown;      // what is typed there is not lost by a search
  usePageSearch({ id: "monitoring", placeholder: "Find server, address, owner, place", found: q.trim() && overview ? shown.length : null, onKey: onSearchKey, hold: holding });
  const latest = useRef(null);
  latest.current = { ...state, q };
  const write = (value, push = false) => {
    if (leavesFor("monitoring")) return;
    const next = monitorSearch(window.location.search, value);
    if (push) window.history.pushState({ ...window.history.state, monitorPanel: true }, "", next);
    else if (next !== window.location.search) window.history.replaceState(window.history.state, "", next);
  };
  // Asked for again: the page is what the address says now, as after a Back.
  const asked = useRef(visit);
  useEffect(() => { if (asked.current === visit) return; asked.current = visit; popped.current(); }, [visit]);
  // Two effects, each for its own part of the address: a Back brings the text first (shell/searchContext.js), and what else
  // that address says must still be in it when this page reads it.
  useEffect(() => { write({ ...state, q: new URLSearchParams(window.location.search).get("q") || "" }); }, [state]);
  useEffect(() => { write({ ...monitorState(window.location.search), q }); }, [q]);

  // ── the open server: one step in the history, so Back closes it ──
  const unsaved = useRef(false), opener = useRef(null);          // opener: the line of the failures that opened it
  const headRef = useRef(null), sideRef = useRef(null), addRef = useRef(null);
  const headAt = useStick(sideRef, !phone);
  const focusNext = find => requestAnimationFrame(() => find()?.focus({ preventScroll: true }));      // when it is drawn
  const lineOf = id => rowEl(id)?.querySelector("[data-focus]");
  const stays = () => (opener.current?.isConnected && opener.current !== document.body ? opener.current : null);
  async function mayLeave() {
    if (!unsaved.current) return true;
    const yes = await confirm({ title: "Close without saving?", action: "Close without saving", impact: `The settings of ${open?.name || "this monitor"} have changes that are not saved.` });
    if (yes) unsaved.current = false;
    return yes;
  }
  async function pick(row) {
    if (!row) return;
    if (open?.id === row.id && listView) { if (phone) closePanel(); else headRef.current?.focus({ preventScroll: true }); return; }
    if (!(await mayLeave())) return;
    setAdding(false);
    opener.current = document.activeElement;
    const next = { ...latest.current, focus: focusOf(row), ...(phone ? { view: "servers", show: "all" } : {}) };
    if (!latest.current.focus) write(next, true);
    setState({ view: next.view, show: next.show, focus: next.focus });
    if (phone && !listView) setQ("");
    focusNext(() => lineOf(row.id) || (stays() ? null : headRef.current));      // a failure whose server the filter hides has no line
  }
  async function closePanel(e, refocus = true) {
    if (!(await mayLeave())) return;
    const id = open?.id;
    if (window.history.state?.monitorPanel) { holding.current = true; window.history.back(); }
    setState(s => ({ ...s, focus: "" }));
    if (refocus) focusNext(() => (id && lineOf(id)) || stays() || document.querySelector(".pm-list [data-focus]") || document.querySelector(".pm-list button"));
  }
  const popped = useRef(null);
  popped.current = async () => {
    const mine = latest.current;
    if (holding.current) { holding.current = false; write(mine); return; }
    const next = fromAddress();
    if (unsaved.current && next.focus !== mine.focus) {         // Back asks as the close button does
      write(mine, true);
      if (await mayLeave()) closePanel();
      return;
    }
    setState(next);
  };
  useEffect(() => {
    const onPop = () => popped.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // A server opened from a link, a failure or, on a phone, further down is brought into view, and so is the head of its details.
  const openId = open?.id || null, wanted = useRef(false);       // wanted: a monitor was just made, its line takes the focus
  useEffect(() => { if (openId && wanted.current) { wanted.current = false; focusNext(() => lineOf(openId)); } }, [openId]);
  useEffect(() => {
    const el = openId && rowEl(openId), box = el?.getBoundingClientRect(), calm = prefersReducedMotion() ? "auto" : "smooth";
    if (phone) { if (el && (box.top < 52 || box.top > window.innerHeight * .4)) el.scrollIntoView({ block: "start", behavior: calm }); return; }
    const far = el && (box.bottom < 90 || box.top > window.innerHeight);
    const to = Math.max(0, window.scrollY + (far ? Math.round((box.top + box.bottom - window.innerHeight) / 2) : 0));
    headAt(to);
    if (far) window.scrollTo({ top: to, behavior: calm });
  }, [openId, phone, headAt]);

  const show = key => setState(s => ({ ...s, show: s.show === key ? "all" : key }));
  const seeAll = () => { setQ(""); setState(s => ({ ...s, show: "all" })); };
  const setView = view => setState(s => ({ ...s, view, show: "all" }));
  async function startAdding() { if (adding) { setAdding(false); return; } if (state.focus) { if (!(await mayLeave())) return; closePanel(null, false); } setAdding(true); }
  function stopAdding() { setAdding(false); focusNext(() => addRef.current); }

  // ── the keyboard: the box's Enter opens the first line, Escape goes back one step ──
  function onSearchKey(e) {
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else e.currentTarget.blur(); return true; }
    if (e.key === "Enter" && shown.length) { e.preventDefault(); e.currentTarget.blur(); pick(listView ? shown[0] : rowOf(shown[0])); return true; }
    if (e.key === "ArrowDown" && shown.length) { e.preventDefault(); document.querySelector(".pm-list [data-focus]")?.focus(); return true; }
    return false;
  }
  const keys = useRef(null);
  keys.current = e => {
    if (e.key !== "Escape" || e.defaultPrevented || otherModalOpen(null) || document.querySelector(".k-pop")) return;
    if (typing(e.target)) { if (e.target.closest(".pm")) { e.preventDefault(); e.target.blur(); } return; }   // a typed value is not lost by one key
    if (open) closePanel(); else if (state.show !== "all") show("all"); else return;
    e.preventDefault();
  };
  useEffect(() => { const onKey = e => keys.current(e); window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, []);

  // ── actions ──
  const [busy, setBusy] = useState(false);
  const running = overview?.service === "running";
  const whyNot = !overview ? "The monitors are not read yet." : overview.service === "disabled" ? "Monitoring is switched off in the server configuration." : running ? "A round is running now." : "";
  async function check() {
    setBusy(true);
    try { await monitorRequest("/check", "POST"); await refresh(); act.toast(`Check queued. The list is read again every ${preferences.refresh_seconds} seconds.`); }
    catch (e) { act.toast(e.message, { tone: "error" }); }
    finally { setBusy(false); }
  }
  async function added(target) {
    await refresh();
    setAdding(false);
    act.toast(`${target.name} is monitored now, at ${target.host}.`);
    seeAll();
    write({ ...latest.current, view: "servers", show: "all", q: "", focus: target.server_key || target.id }, true);
    setState({ view: "servers", show: "all", focus: target.server_key || target.id });
    wanted.current = true;
  }
  const started = () => { wanted.current = true; return refresh(); };

  const head = headline(rows, overview, { now: time.now }), problem = serviceProblem(overview), mail = emailState(overview?.email_alerts);
  const counts = key => rows.filter(monitorFilter(key).test).length;
  const chip = f => { const n = counts(f.key), on = state.show === f.key; return <Toggle key={f.key} on={on && f.key !== "all"} aria-current={on && f.key === "all" ? "true" : undefined} tone={n ? f.tone : null} data-filter={f.key} disabled={!n && !on} onClick={() => show(f.key)}>
    {f.mark && <Mark kind={f.mark} size={13}/>}<span><b>{overview ? n : "–"}</b> {f.word(n)}</span></Toggle>; };
  const inLine = f => (phone ? f.small : f.main);
  const more = () => MONITOR_FILTERS.filter(f => !inLine(f)).map(f => { const n = counts(f.key); return { id: f.key, label: f.label, icon: "filter", checked: state.show === f.key || undefined, hint: n, disabled: !n && state.show !== f.key, onSelect: () => show(f.key) }; });
  const notOver = failures.filter(i => !i.ended_at).length, counted = !!overview && incidents != null;      // not read: a dash, not 0
  const missed = unreadText(labErrors, ["locations", "owners"]);                 // what this page shows beside the monitors

  const details = open && <ServerPanel row={open} can={can} act={act} headRef={headRef} onClose={closePanel} phone={phone}>
    {open.target ? <MonitorDetails key={open.target.id} target={open.target} timezone={overview.timezone} failures={<ServerFailures key={open.target.id} targetId={open.target.id} time={time}/>}
      settings={can.operate ? <TargetSettings key={open.target.id} target={open.target} onSaved={refresh} during={act.during} onDirty={value => { unsaved.current = value; }}/> : null}/>
      : <StartMonitoring key={open.id} row={open} can={can} act={act} onSaved={started}/>}
  </ServerPanel>;

  return <Page name="monitoring" title="Ping monitor" note={overview ? <><span className="pm-answer">{head.answer}</span> {head.rounds}</> : error ? null : "Reading the monitors"}
    tools={can.operate ? <><Btn ref={addRef} icon="plus" aria-expanded={adding} onClick={startAdding}>Add monitor</Btn>
      <ActBtn kind="go" why={whyNot} disabled={busy} onClick={check}>{busy ? "Queueing" : running ? "Checking" : "Check all now"}</ActBtn></>
      : <p className="pm-role">An Operator can check, add and change monitors.</p>}>
    <div className="pm-notes">
      {error && <div className="k-note" data-tone={overview ? "warn" : "bad"} role="alert"><p>{overview ? `The monitors could not be read again: ${bare(error)}. What is shown may be out of date.` : `The monitors could not be read: ${bare(error)}. The page keeps trying by itself.`}</p><Btn size="sm" onClick={retry}>Try again</Btn></div>}
      {problem && <div className="k-note" data-tone="warn" role="alert"><p>{problem}</p></div>}
      {missing && <div className="k-note" role="status"><p>{wasOpen ? <><bdi>{wasOpen.name}</bdi> is no longer in this list.</> : <>There is no server named <bdi>{state.focus}</bdi> in this list.</>}</p><Btn size="sm" onClick={closePanel}>Close</Btn></div>}
      {mail?.broken && <div className="k-note" data-tone="warn" role="alert"><p>Email alerts do not go out. {mail.why.join(". ")}.</p><Btn size="sm" onClick={() => { const el = document.getElementById("pm-email"); el?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" }); el?.focus({ preventScroll: true }); }}>Email settings</Btn></div>}
      {missed && <div className="k-note" data-tone="warn" role="alert"><p>{missed}</p><Btn size="sm" onClick={() => readLab()}>Try again</Btn></div>}
      {failing.length > 0 && <DeviceProblems devices={failing} time={time} filtered={state.show === "device"} onFilter={() => { if (!listView) setView("servers"); show("device"); }} onOpen={id => act.open({ kind: "dev", id })}/>}
    </div>
    <div className="pm">
      <div className="pm-two">
        <div className="pm-line">
          <div className="pm-filters" role="group" aria-label="Show only">
            {listView ? <>{MONITOR_FILTERS.filter(f => inLine(f) || f.key === state.show).map(chip)}<MenuBtn kind="quiet" items={more} menuLabel="More filters">More</MenuBtn></>
              : <><Toggle aria-current={state.show === "all" ? "true" : undefined} onClick={() => setState(s => ({ ...s, show: "all" }))}><span><b>{counted ? failures.length : "–"}</b> {counted && failures.length === 1 ? "failure" : "failures"}</span></Toggle>
                <Toggle on={state.show === "down"} tone={notOver ? "bad" : null} disabled={!notOver && state.show !== "down"} onClick={() => show("down")}><Mark kind="down" size={13}/><span><b>{counted ? notOver : "–"}</b> with no reply yet</span></Toggle></>}
          </div>
          <Seg label="Show" value={state.view} onChange={setView} options={[["servers", "Servers"], ["failures", "Failures"]]}/>
        </div>
        <section className="pm-list" aria-label={listView ? "Servers" : "Failures"}>
          {!overview ? <div className="pm-empty">{error ? <p>Nothing to show yet.</p> : <p role="status">Reading the monitors</p>}</div>
            : listView ? (lines.length ? <MonitorTable rows={lines} sort={sort} onSort={setSort} selected={openId} onPick={pick} onConsole={can.operate ? port => act.app.openConsole(port.kvmId, port.n) : null} strips={stripsShown(failures, { now: time.now })} wide={wide} time={time} phone={phone} open={phone ? details : null}/>
              : rows.length ? <div className="pm-empty"><p>No server matches{q.trim() ? <> “<bdi>{q.trim()}</bdi>”</> : null}.</p><Btn size="sm" onClick={seeAll}>Show all servers</Btn></div>
                : <div className="pm-empty"><p>No server is monitored yet. Servers named on a PDU outlet, a KVM port or in the computer inventory come into this list by themselves at the next check.{can.operate ? " You can also add one by hand." : ""}</p>{can.operate && <Btn size="sm" icon="plus" onClick={startAdding}>Add monitor</Btn>}</div>)
            : shown.length ? <FailureTable incidents={shown} time={time} rowOf={rowOf} selected={openId} onPick={pick} phone={phone}/>
              : <div className="pm-empty"><p>{!failures.length ? "No failed ping check is recorded yet." : "No failure matches."}</p>{failures.length > 0 && <Btn size="sm" onClick={seeAll}>Show all failures</Btn>}</div>}
        </section>
        {(listView || open || adding || failures.length > 0) && <div className="pm-beside"><aside ref={sideRef} className={cx("k-card pm-side", adding && "is-first")} aria-label={adding ? "Add a monitor" : open && !phone ? `Details of ${open.name}` : "Failures"}>
          {adding && can.operate ? <AddPanel racks={(map?.racks || []).map(r => r.name)} onAdded={added} onClose={stopAdding}/>
            : open && !phone ? details
              : listView ? <LatestFailures incidents={failures} time={time} known={incidents != null} failed={!!error} onPick={i => { const row = rowOf(i); return row ? () => pick(row) : null; }} onAll={() => { setView("failures"); window.scrollTo({ top: 0 }); }}/>
                : <OftenFailing incidents={failures} onPick={e => { const row = rowOf(e); return row ? () => pick(row) : null; }}/>}
        </aside></div>}
      </div>
      {!listView && (incidents?.length || 0) >= FAILURES_READ && <p className="k-dim pm-older">The latest {FAILURES_READ} failures are listed. The CSV file has the older ones too, up to 90 days back.</p>}
      {overview && <MonitorFoot overview={overview} time={time}/>}
    </div>
  </Page>;
}
