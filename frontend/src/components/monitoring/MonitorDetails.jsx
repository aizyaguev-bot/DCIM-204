// One ping monitor in detail: how it is now, its last checks as a strip (the list on a click), its failures (where the
// caller gives them), its PDU and KVM links with each device's check time, and last its settings. The checks refresh on their
// own. Used by the server window (MonitorBlock) and by the Ping monitor's panel, so the two can never say two things.
import { useCallback, useEffect, useState } from "react";
import { useAccounts } from "../../accounts";
import { useLiveReload } from "../../api/useLiveReload";
import { pollWhileVisible } from "../../api/visiblePolling";
import { serverStatus } from "../../map/mapModel.js";
import { linkName, linkState, rttText } from "../../monitor/monitorModel.js";
import { fullStamp, stamp } from "../../monitor/time.js";
import { checkStrip } from "../../server/serverHistory.js";
import { Btn, Mark } from "../../ui/kit.jsx";
import "./monitorDetails.css";

// GET / PUT / POST under /api/monitoring. Errors carry the server's detail and the HTTP status; no connection has no status.
export async function monitorRequest(path = "", method = "GET", body, signal) {
  const response = await fetch(`/api/monitoring${path}`, {
    method, signal, headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  }).catch(e => { throw e instanceof TypeError ? new Error("Could not reach the server. Check the connection and try again.") : e; });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const detail = typeof data.detail === "string" ? data.detail : data.detail?.map(e => e.msg).join("; ");
    const error = new Error(detail || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

const STRIP = 60;
const TONES = { bad: "k-bad", warn: "k-warn", ok: "k-ok" };
const KINDS = [["pdu", "PDU outlet", "No PDU outlet carries this server's name."], ["kvm", "KVM port", "No KVM port carries this server's name."]];
// The result of one check: its word and its mark.
const RESULTS = { up: ["Answered", "up"], down: ["No reply", "down"], error: ["Check failed", "error"] };
const resultOf = check => RESULTS[check.status] || ["Not checked", "none"];

// The recent checks of one monitor: read now, every refresh_seconds, and when the change feed reports a monitoring
// change (a finished round, an address change). Returns { history, error }.
function useCheckHistory(targetId) {
  const { preferences } = useAccounts();
  const [history, setHistory] = useState(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const again = useCallback(() => setTick(n => n + 1), []);
  useLiveReload(["monitoring"], again);
  useEffect(() => pollWhileVisible(async signal => {
    try {
      const rows = await monitorRequest(`/targets/${encodeURIComponent(targetId)}/history`, "GET", undefined, signal);
      if (!signal.aborted) { setHistory(rows); setError(""); }
    } catch (e) {
      if (!signal.aborted) setError(e.message);
    }
  }, (preferences.refresh_seconds || 15) * 1000), [targetId, preferences.refresh_seconds, tick]);
  return { history, error };
}

// target: a GET /api/monitoring target. settings: the form (TargetSettings, for roles that may edit); failures: its
// failures, where the caller does not list them elsewhere. compact: inside a window. headingLevel: 3 (a page's panel) or
// 4 (inside a window's section).
export default function MonitorDetails({ target, timezone, settings = null, compact = false, headingLevel = 3, failures = null }) {
  const { history, error } = useCheckHistory(target.id);
  const time = { timeZone: timezone }, status = serverStatus({ power: null, monitor: target });
  const H = headingLevel >= 4 ? "h4" : "h3";
  // An overdue check hides the last ping result from the status; a failed reply stays visible.
  const known = target.status === "stale" && target.last_result === "down";
  const said = String(target.detail || "").trim(), detail = said.toLowerCase().replace(/\.$/, "") === status.word.toLowerCase() ? "" : said;
  return <div className="mon" data-monitor-details={target.id} data-compact={compact ? "" : undefined}>
    <div className="mon-now">
      <p className="mon-status"><Mark kind={status.mark} size={14}/><b className={TONES[status.tone === "ok" ? "" : status.tone]}>{status.word}</b>{known && <span className="k-bad">Last known: no reply</span>}</p>
      {detail && <p>{detail}</p>}
      <dl className="mon-facts">
        <div><dt>Address</dt><dd className={target.host ? "k-mono" : "k-warn"}>{target.host || "Not set"}</dd></div>
        <div><dt>Last check</dt><dd title={fullStamp(target.checked_at, time) || undefined}>{stamp(target.checked_at, time) || "Not checked yet"}</dd></div>
        <div><dt>Answer time</dt><dd>{rttText(target.rtt_ms) || "–"}</dd></div>
        <div><dt>Last answered</dt><dd title={fullStamp(target.last_up_at, time) || undefined}>{stamp(target.last_up_at, time) || "Never at this address"}</dd></div>
      </dl>
    </div>
    <section aria-label={`Recent checks of ${target.name}`}>
      <H className="k-h3">Recent checks</H>
      {error && <p role="alert" className="k-warn">The checks could not be read: {error}</p>}
      {history === null && !error && <p role="status" className="k-dim">Reading the checks</p>}
      {history?.length === 0 && <p className="k-dim">No checks yet. Save an address, then use Check all now on the Ping monitor, or wait for the next scheduled check.</p>}
      {history?.length > 0 && <Checks history={history} target={target} time={time}/>}
    </section>
    {failures && <section aria-label={`Failures of ${target.name}`}><H className="k-h3">Failures</H>{failures}</section>}
    <div className="mon-links">{KINDS.map(([kind, title, none]) => <section key={kind} aria-label={`${kind.toUpperCase()} connections for ${target.name}`}>
      <H className="k-h3">{title}</H>
      {target[kind]?.length ? target[kind].map(link => <Connection key={`${link.device_id}-${link.port}`} kind={kind} link={link} time={time}/>) : <p className="k-dim">{none}</p>}
    </section>)}</div>
    {settings && <section aria-label={`Ping settings of ${target.name}`}><H className="k-h3">Settings</H>{settings}</section>}
  </div>;
}

// The strip of the last 60 checks, oldest first; its bars differ in height too, so it reads without colour. Every check
// with its time, its answer time and its explanation is in the list under it.
function Checks({ history, target, time }) {
  const [all, setAll] = useState(false);
  const strip = checkStrip(history, STRIP), answered = strip.filter(c => c.status === "up").length;
  return <>
    <div className="mon-strip" role="img" aria-label={`Last ${strip.length} check results, oldest to newest: ${answered} answered`} data-check-strip="">
      {strip.map(c => <i key={c.id} data-s={c.status} title={[`${stamp(c.checked_at, time)}, ${resultOf(c)[0].toLowerCase()}`, rttText(c.rtt_ms)].filter(Boolean).join(", ")}/>)}</div>
    <p className="mon-scale"><span>{stamp(strip[0].checked_at, time)}</span><span>{answered} of {strip.length} answered</span><span>{stamp(strip.at(-1).checked_at, time)}</span></p>
    <Btn kind="quiet" size="sm" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? "Hide the checks" : `List the last ${history.length} checks`}</Btn>
    {all && <><ol className="mon-checks">{history.map(c => { const [word, mark] = resultOf(c); return <li key={c.id}>
      <time dateTime={c.checked_at} title={fullStamp(c.checked_at, time)}>{stamp(c.checked_at, time)}</time><Mark kind={mark}/><span>{word}</span><em>{rttText(c.rtt_ms)}</em>
      {(c.detail || (c.host && c.host !== target.host)) && <small>{[c.host !== target.host && c.host, c.detail].filter(Boolean).join(": ")}</small>}</li>; })}</ol>
      <p className="k-dim">The latest 200 checks are listed. Checks are kept for 30 days.</p></>}
  </>;
}

// One PDU outlet or KVM port that carries the server's name, with its explanation and its device's address and check time.
function Connection({ kind, link, time }) {
  const { word, tone } = linkState(kind, link.status), at = stamp(link.checked_at, time);
  return <div className="mon-link">
    <p><b dir="auto">{linkName(kind, link)}</b><span className={TONES[tone] || "k-dim"}>{word}</span></p>
    {link.detail && <small>{link.detail}</small>}
    <small title={fullStamp(link.checked_at, time) || undefined}>{at ? `Checked ${at}` : "Not checked yet"}{link.device_ip && <>, <span className="k-mono">{link.device_ip}</span></>}</small>
  </div>;
}
