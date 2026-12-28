// One action the assistant proposes, as the server stored it: what it is and until when it stands, its risk and what it
// asks for, what changes and what stays, and the two buttons. Everything shown comes from the server's proposal, never
// from the model's words. Here one can only look, cancel and ask again: it runs only after ActionConfirmDialog.
// row: { ref, id } when it stands under its line in the list of actions, which has the title and the state already.
import { useContext, useEffect, useId, useRef, useState } from "react";
import { actionErrorInfo, cancelProposal, changesText, countdownLabel, dataChangeCount, displayStatus, generationGuard, getProposal, isDataKind, normalizeProposal, outletsText, proposalConsoles,
  remainingSeconds, STATUS_LINES, statusLabel } from "../../api/assistantActions.js";
import { formatAsOf } from "../../api/assistant.js";
import { Btn } from "../../ui/kit.jsx";
import ActionConfirmDialog from "./ActionConfirmDialog.jsx";
import ActionImpact, { proposalWarnings, Risk, Warnings } from "./ActionImpact.jsx";
import ActionProgress from "./ActionProgress.jsx";
import ConsoleButton from "./ConsoleButton.jsx";
import { buttonText, tidy } from "./panelModel.js";
import { ActionsContext, Fold, Problem, Say, useNow, WorkBtn } from "./parts.jsx";

const TONES = { pending: "warn", executing: "run", succeeded: "ok", ready: "ok", partial: "warn", refused: "warn", interrupted: "warn", failed: "error" };
export const statusTone = status => TONES[status] || "muted";
const clock = ms => { try { return new Date(ms).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", hour12: false }); } catch { return ""; } };

export default function ActionProposalCard({ proposal, row = null }) {
  const { blockedText, config, canOperate, canAdmin, update, executed, repropose, epoch, isFresh } = useContext(ActionsContext);
  const base = useId(), titleId = row?.id || `${base}-title`, lineId = `${base}-line`;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState("");                          // "cancel" | "again"
  const [again, setAgain] = useState(false);                     // the same request was made once more: a new proposal stands beside it
  const [error, setError] = useState(null);
  const [missing, setMissing] = useState(false);                 // the server has it no more (404)
  const ownTitle = useRef(null), titleRef = row?.ref || ownTitle, runRef = useRef(null), mounted = useRef(true);
  const now = useNow(proposal.status === "pending");
  useEffect(() => {
    mounted.current = true;
    if (isFresh(proposal.id)) titleRef.current?.focus();          // asked for a moment ago: it is what comes next
    return () => { mounted.current = false; };
  }, []);                                        // eslint-disable-line react-hooks/exhaustive-deps

  const status = missing ? "not_found" : displayStatus(proposal, now), pending = status === "pending";
  const countdown = pending ? countdownLabel(remainingSeconds(proposal, now)) : null;
  const isConsole = proposal.kind === "open_console", isData = isDataKind(proposal);
  const changes = isData ? dataChangeCount(proposal.impact.changes, proposal.impact.positions) : 0;
  const over = !pending && status !== "ready";                   // decided, run out of time, or gone: what it says is history
  const title = proposal.title_he || "פעולה מוצעת", asOf = formatAsOf(proposal.created_at), word = buttonText(statusLabel(status));
  // Why this person cannot confirm it.
  const refusal = !pending || isConsole ? "" : isData && !changes ? "אין רשימת שינויים מהשרת, ולכן אי אפשר לאשר את ההצעה. בקש מהעוזר הצעה חדשה."
    : blockedText || (proposal.can_execute ? "" : proposal.required_role === "Admin" && !canAdmin ? "דרושה הרשאת Admin" : !canOperate ? "דרושה הרשאת Operator" : "רק מי שביקש את ההצעה יכול לאשר אותה.");
  // States only this page knows: gone from the server, or run out before the server marked it.
  const line = missing ? STATUS_LINES.not_found : proposal.status === "pending" && status === "expired" ? STATUS_LINES.expired : "";

  // An answer counts only for the session that asked (another user, the end of the session: dropped).
  async function refresh() {
    const session = generationGuard(epoch);
    try {
      const fresh = normalizeProposal(await getProposal(proposal.id));
      if (!session.isCurrent()) return null;
      if (fresh) { if (mounted.current) setMissing(false); update(fresh, session.epoch); }
      return fresh;
    } catch (err) {
      if (err?.status === 404 && mounted.current && session.isCurrent()) setMissing(true);
      return null;
    }
  }
  async function run(kind, work) {
    if (busy) return;
    setBusy(kind); setError(null);
    try { await work(); } catch (err) {
      if (!mounted.current) return;
      const info = actionErrorInfo(err, { proposal, phase: kind === "cancel" ? "cancel" : "create" });
      setError(info);
      if (info.code === "not_found" && kind === "cancel") setMissing(true);
      if (["not_pending", "expired"].includes(info.code)) refresh();
    } finally { if (mounted.current) setBusy(""); }
  }
  const cancel = () => run("cancel", async () => {
    const session = generationGuard(epoch), next = normalizeProposal(await cancelProposal(proposal.id));
    if (next && session.isCurrent()) { update(next, session.epoch); titleRef.current?.focus({ preventScroll: true }); }
  });
  function close() {
    setConfirming(false);
    requestAnimationFrame(() => { const button = runRef.current; (button && document.contains(button) && !button.disabled ? button : titleRef.current)?.focus(); });
  }

  const warnings = <Warnings list={proposalWarnings(proposal)}/>;
  const left = countdown && !confirming ? <span className="as-left" data-tone={countdown.tone}><span aria-hidden="true">{countdown.text}</span><span className="k-sr">בתוקף עד {clock(proposal.ends_at)}</span></span>
    : confirming ? !row && <span className="as-left as-state" data-tone="warn">ממתין לאישור</span>
    : word && !row ? <span className="as-left as-state" data-tone={statusTone(status)}>{word}</span> : null;
  return <section aria-labelledby={titleId} aria-describedby={lineId} dir="rtl" lang="he" className={row ? "as-in-row" : "as-do"} data-proposal-id={proposal.id} data-status={status}>
    {row ? left && <p>{left}</p> : <header><h4 id={titleId} ref={ownTitle} tabIndex={-1}><Say links={false}>{title}</Say></h4>{left}</header>}
    {over && !missing && <ActionProgress proposal={proposal}/>}
    <p id={lineId} role="status">{line}</p>
    {canOperate && !!proposal.request?.kind && (status === "expired" || status === "refused") && (again ? <p className="as-small">נוצרה הצעה מעודכנת.</p> : <div className="as-btns">
      <WorkBtn onClick={() => run("again", async () => { await repropose(proposal); if (mounted.current) setAgain(true); })} busy={!!busy} doing="מכין הצעה">{status === "refused" ? "הצע שוב" : "בקש הצעה מעודכנת"}</WorkBtn>
      <p>השרת יחשב את ההשפעה מחדש; שום דבר לא יבוצע בלי אישור.</p>
    </div>)}
    {over ? <Fold title="מה ההצעה כללה" note={`(${isData ? changesText(changes) : outletsText(proposal.impact.counts.outlets)})`}><Risk proposal={proposal}/><ActionImpact proposal={proposal} past/>{warnings}</Fold>
      : <>
        <Risk proposal={proposal}/>
        <ActionImpact proposal={proposal}/>
        {warnings}
        {pending && !isConsole && asOf !== "—" && <p className="as-small">{isData ? "השינויים חושבו בשרת לפי התוויות והמיקומים השמורים ב־" : "ההשפעה חושבה בשרת לפי מצב ה-PDU ב־"}<bdi>{asOf}</bdi>{isData ? ". הם ייבדקו שוב אחרי האישור, רגע לפני הביצוע." : ". היא תיבדק שוב אחרי האישור, רגע לפני הביצוע."}</p>}
      </>}
    {isConsole && (proposal.status === "ready" || proposal.status === "pending") && (proposalConsoles(proposal).length
      ? proposalConsoles(proposal).map((c, i) => <ConsoleButton key={`${c.kvm_id}:${c.port}:${i}`} entry={c}/>) : <p className="as-small" data-tone="warn">לא נמצא חיבור KVM לשרת הזה.</p>)}
    {pending && !isConsole && <div className="as-btns">
      <Btn ref={runRef} onClick={() => { setError(null); setConfirming(true); }} disabled={!!refusal || confirming || !!busy} aria-haspopup="dialog" aria-label={`בצע: ${title}`}>בצע</Btn>
      {proposal.can_execute && !blockedText && <WorkBtn kind="quiet" onClick={cancel} disabled={confirming} busy={busy === "cancel"} doing="מבטל">בטל הצעה</WorkBtn>}
      {refusal && <p>{refusal}</p>}
    </div>}
    {error && <Problem details={error.details}>{tidy(error.text)}</Problem>}
    {confirming && <ActionConfirmDialog proposal={proposal} passwordMode={config?.password_mode} blockedText={blockedText} onClose={close} onRefresh={refresh} getEpoch={epoch} onExecuted={executed}/>}
  </section>;
}
