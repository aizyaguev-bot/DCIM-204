// What a confirmed action does now, and what came of it: the bar while it runs, then one sentence, the outlets or PDUs
// one by one (what was not switched first), the way back for the ones it switched off, and the consoles to open next.
// Draws nothing while the proposal waits for a decision. The shared poller asks the server: every 2 s while this is
// shown, slower while nobody looks, with pauses when the connection is lost, until the action ended (useAssistantActions
// starts it and follows it with the panel closed). Every name is text; the focus never moves here by itself.
import { Fragment, useContext, useEffect, useId, useRef, useState } from "react";
import { actionErrorInfo, dataResultView, displayStatus, isDataKind, normalizeProposal } from "../../api/assistantActions.js";
import { actionPoller, CONSOLE_AFTER_CYCLE_NOTE, CONSOLE_INVALID_NOTE, CONSOLE_UNKNOWN_NOTE, consoleTargets, currentPdu, executingLine, executingNote, isFinalStatus, kindSwitch, OFFLINE_ALERT_MS, pollNotice,
  progressInfo, proposalId, proposalStatus, RESTORE_BUTTON, RESTORE_CREATED, RESTORE_HELP, restoreErrorText, resultRows, summarizeResult } from "../../api/assistantActionProgress.js";
import { cx, Mark } from "../../ui/kit.jsx";
import { DataChanges } from "./ActionImpact.jsx";
import ConsoleButton from "./ConsoleButton.jsx";
import { buttonText, rangesText, tidy } from "./panelModel.js";
import { ActionsContext, Problem, Say, WorkBtn } from "./parts.jsx";

const MARKS = { ok: "up", failed: "down", off: "down", unknown: "error", skipped: "error", left: "error" };

export function Bar({ progress: { total, done, percent, text }, label = "התקדמות הפעולה" }) {
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total || undefined} aria-valuenow={total ? done : undefined} aria-valuetext={text || "הפעולה מתחילה"}
    className="as-bar" data-unknown={total ? undefined : ""}><i style={total ? { width: `${percent}%` } : undefined}/></div>;
}

// A line per outlet or PDU with what came of it; what there is to add stands under it, over the whole width.
function Results({ rows, final }) {
  return <table className="as-table as-results" aria-label={rows[0].type === "pdu" ? "תוצאות לפי PDU" : "תוצאות לפי שקע"}>
    <thead className="k-sr"><tr>{final && <td/>}<th scope="col">{rows[0].type === "pdu" ? "PDU" : "שקע"}</th><th scope="col">תוצאה</th></tr></thead>
    <tbody>{rows.map(r => {
      const said = buttonText(r.text), [end, ...more] = said.length > 16 ? said.split(", ") : [said], notes = [...more, ...r.notes.map(rangesText)];
      const rack = r.rack && !r.pduName.includes(r.rack) ? r.rack : "";
      return <Fragment key={r.key}>
        <tr>
          {final && <td><Mark kind={MARKS[r.state] || "none"}/></td>}
          <th scope="row"><bdi>{r.pduName}</bdi>{r.outlet !== null && `, שקע ${r.outlet}`}{(r.who || rack) && <small>{r.who && <bdi dir="auto">{r.who}</bdi>}{r.who && rack && ", "}{rack && <bdi>{rack}</bdi>}</small>}</th>
          <td className={cx("as-end", end.length > 16 && "long")} data-tone={r.tone}>{end}</td>
        </tr>
        {(notes.length > 0 || r.detail) && <tr className="as-added">{final && <td/>}<td colSpan={2}>{notes.map((note, i) => <small key={i}><Say links={false}>{note}</Say></small>)}{r.detail && <small><bdi dir="ltr">{r.detail}</bdi></small>}</td></tr>}
      </Fragment>;
    })}</tbody>
  </table>;
}

// The server says with a refusal what the sentence above it says already.
const SAID = /^המצב השתנה; יש לבקש הצעה חדשה\.?$/;
const Summary = ({ text, tone, lines }) => <><p className="as-sum" data-tone={tone}><Say>{tidy(text)}</Say></p>{lines.filter(line => !SAID.test(line)).map((line, i) => <p key={i}><Say>{line}</Say></p>)}</>;
const Notice = ({ id, notice }) => notice && <Problem live={notice.alert ? "alert" : "status"} tone={notice.tone === "error" ? "bad" : "warn"} action={notice.action === "retry" ? "נסה עכשיו" : "בדוק מצב"}
  onAction={notice.action ? () => actionPoller.refresh(id) : null}>{tidy(notice.text)}</Problem>;

export default function ActionProgress({ proposal }) {
  const { devices, proposals, restoreRun, canOperate } = useContext(ActionsContext);
  const helpId = useId(), id = proposalId(proposal);
  const [state, setState] = useState(() => (id ? actionPoller.get(id) : null));
  const [restore, setRestore] = useState({ busy: false, error: "" });
  const [, setTick] = useState(0);
  const mounted = useRef(true), restoring = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // One subscription per proposal; a newer copy from the page (the answer of the confirmation) reaches the poller too.
  useEffect(() => (id ? actionPoller.watch(proposal, setState) : undefined), [id]);     // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (id) actionPoller.update(proposal); }, [proposal, id]);
  // Without a connection for a minute the notice becomes a warning: drawn again on time.
  const failures = state?.failures || 0, offlineSince = state?.offlineSince;
  useEffect(() => {
    if (!failures || !Number.isFinite(offlineSince)) return undefined;
    const left = offlineSince + OFFLINE_ALERT_MS - Date.now();
    if (left <= 0) return undefined;
    const timer = setTimeout(() => setTick(n => n + 1), left + 50);
    return () => clearTimeout(timer);
  }, [failures, offlineSince]);

  // The poller's copy is the newest, and the server's own (it may say more: why it stopped, what stayed on).
  const view = state?.proposal && proposalId(state.proposal) === id ? state.proposal : proposal, status = proposalStatus(view);
  if (!id || status === "pending" || status === "ready") return null;
  const notice = pollNotice(state, Date.now());

  if (isDataKind(view?.kind)) {
    const data = dataResultView(view);
    return data && <div className="as-done" data-action-progress={status}>
      <div role={data.alert ? "alert" : "status"}><Summary {...data} text={data.text}/></div>
      {data.applied?.count > 0 && <div><h5 className="as-h">מה שונה</h5><DataChanges changes={data.applied.changes} positions={data.applied.positions} unplaced={data.applied.unplaced} past most={8}/></div>}
      <Notice id={id} notice={notice}/>
    </div>;
  }

  const running = status === "executing", final = isFinalStatus(status), progress = progressInfo(view), current = currentPdu(view);
  const summary = running ? null : summarizeResult(view), rows = resultRows(view);
  const consoles = final ? consoleTargets(view, devices) : { buttons: [], invalid: 0, unknown: 0 };
  // The way back was asked for already, and stands in a proposal of its own.
  const back = Object.values(proposals).map(p => (p.restore_of === id ? displayStatus(p) : "")), backWaits = back.includes("pending"), backRuns = back.includes("executing");

  async function startRestore() {
    if (restoring.current) return;
    restoring.current = true;
    setRestore({ busy: true, error: "" });
    let next = { busy: false, error: "" };
    try { await restoreRun(normalizeProposal(view) || proposal); } catch (err) {
      let text = "";
      try { text = actionErrorInfo(err, { proposal: normalizeProposal(view), phase: "create" })?.text || ""; } catch { /* the plain text below */ }
      next = { busy: false, error: text || restoreErrorText(err) };
    }
    restoring.current = false;
    if (mounted.current) setRestore(next);
  }

  return <div className="as-done" data-action-progress={status}>
    {running && <div>
      <p><Say>{tidy(executingLine(view))}</Say></p>
      <Bar progress={progress}/>
      <p className="as-small">{current && <>כעת: <bdi>{current.name}</bdi>{current.rack && <>, <bdi>{current.rack}</bdi></>}. </>}{executingNote(view)}</p>
    </div>}
    {/* One quiet region says that it started and that it ended well; what went wrong is said once, as an alert. */}
    <div role="status">{running ? <span className="k-sr">הפעולה התחילה</span> : summary && !summary.alert && <Summary {...summary}/>}</div>
    {summary?.alert && <div role="alert"><Summary {...summary}/></div>}
    <Notice id={id} notice={notice}/>
    {(rows.length > 1 || rows.some(r => r.state !== "ok")) && <Results rows={rows} final={final}/>}
    {final && view?.can_restore === true && !backRuns && (backWaits ? <p>{RESTORE_CREATED}</p> : <div>
      <WorkBtn icon="restore" onClick={startRestore} busy={restore.busy} doing="מכין הצעה" aria-describedby={helpId}>{buttonText(RESTORE_BUTTON)}</WorkBtn>
      <p id={helpId} className="as-small">{RESTORE_HELP}</p>
      {restore.error && <Problem>{restore.error}</Problem>}
    </div>)}
    {consoles.buttons.map(b => <ConsoleButton key={b.key} entry={b.entry} inUse={b.inUse}/>)}
    {canOperate && consoles.buttons.length > 0 && kindSwitch(view?.kind) === "cycle" && <p className="as-small">{CONSOLE_AFTER_CYCLE_NOTE}</p>}
    {canOperate && consoles.invalid > 0 && <p className="as-small" data-tone="warn">{CONSOLE_INVALID_NOTE}</p>}
    {canOperate && consoles.unknown > 0 && <p className="as-small" data-tone="warn">{CONSOLE_UNKNOWN_NOTE}</p>}
  </div>;
}
