// The last question before an action runs: the server's own list of what changes, the words to type (a rack, the lab, a
// restore) and the person's own password. The password is read from the field itself, wiped before the request, after
// every error and on closing, and never kept in React. What has to be typed, and what went wrong, stay in view under a
// long list. Escape and Tab are caught on the document first, so the panel under it never sees them. The button that acts
// never has the focus at the start, and stays reachable but inert until everything is filled in.
// A change of names and places needs neither words nor a password: Enter confirms it (outside other buttons, never on a
// key that repeats) and Escape closes it. The press that opened this never answers it (useAnswers).
//   onExecuted(proposal, epoch) after a 2xx; onRefresh() reads the proposal again -> it, or null when that failed;
//   getEpoch(): the session it belongs to (an answer after a sign-out is dropped).
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { actionErrorInfo, actionTone, confirmState, countdownLabel, executeProposal, formatCountdown, generationGuard, impactSentence, isDataKind, isWide, normalizeProposal, NOTHING_DONE,
  passwordLabelHe, remainingSeconds, verbLabel } from "../../api/assistantActions.js";
import { Btn, Field, IconBtn } from "../../ui/kit.jsx";
import ActionImpact, { AllTargets, proposalWarnings, Risk, Warnings } from "./ActionImpact.jsx";
import { Say, Spin, useAnswers, useNow, WorkBtn } from "./parts.jsx";
import { isSheet, tabStops } from "./useAssistantFrame.js";

const ENDS_IT = ["expired", "not_found", "drift", "not_pending", "disabled", "password_mode", "forbidden", "protected", "protected_unset"];

export default function ActionConfirmDialog({ proposal, passwordMode, blockedText = "", onClose, onExecuted, onRefresh, getEpoch }) {
  const base = useId(), ids = Object.fromEntries(["title", "what", "error", "hint", "phrase", "password"].map(name => [name, `${base}-${name}`]));
  const [phraseValue, setPhraseValue] = useState("");
  const [passwordFilled, setPasswordFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);                      // actionErrorInfo(...) and { unknown }
  const [ended, setEnded] = useState(false);                     // it cannot be confirmed from here any more
  const [waitUntil, setWaitUntil] = useState(0);
  const [announce, setAnnounce] = useState("");
  const now = useNow(true), { answers, guard } = useAnswers("");
  const panelRef = useRef(null), titleRef = useRef(null), phraseRef = useRef(null), passwordRef = useRef(null), closeRef = useRef(null);
  const busyRef = useRef(false), mounted = useRef(true), warned = useRef(false), onKey = useRef(null);

  const wide = isWide(proposal), isData = isDataKind(proposal), tone = actionTone(proposal), needsPassword = proposal.needs_password !== false;
  const remaining = remainingSeconds(proposal, now), expired = remaining !== null && remaining <= 0, countdown = countdownLabel(remaining);
  const waitLeft = Math.max(0, Math.ceil((waitUntil - now) / 1000));
  const state = confirmState(proposal, { phraseValue, passwordFilled });
  const blocked = !!blockedText || ended || expired || waitLeft > 0 || !!error?.unknown || !proposal.can_execute;
  const ready = state.ready && !blocked;

  function clearPassword() {
    if (passwordRef.current) passwordRef.current.value = "";
    setPasswordFilled(false);
  }
  function close() {
    if (busyRef.current) return;                                  // the request is on its way
    clearPassword();
    onClose();
  }

  useEffect(() => {
    if (remaining !== null && remaining <= 30 && remaining > 0 && !warned.current) { warned.current = true; setAnnounce(`ההצעה תפוג בעוד ${remaining > 1 ? `${remaining} שניות` : "שנייה"}`); }
    if (expired && !ended && !busyRef.current) { setEnded(true); clearPassword(); setError({ ...actionErrorInfo({ status: 410, code: "expired" }, { proposal }), unknown: false }); }
  }, [remaining, expired]);                      // eslint-disable-line react-hooks/exhaustive-deps

  onKey.current = e => {
    if (e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    const panel = panelRef.current;
    if (e.key === "Enter" && isData && !e.repeat && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const at = e.target;
      if (panel && (at === document.body || panel.contains(at)) && !(at instanceof Element && at.closest("button, a, input, textarea, select, summary, [role='button']"))) { e.preventDefault(); e.stopPropagation(); if (answers(e)) submit(); }
      return;
    }
    if (e.key !== "Tab" || !panel) return;
    const list = tabStops(panel), first = list[0], last = list[list.length - 1], at = document.activeElement;
    if (list.length && (!panel.contains(at) || at === (e.shiftKey ? first : last) || (e.shiftKey && at === titleRef.current))) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  };
  useEffect(() => {
    mounted.current = true;
    const listener = e => onKey.current(e);
    document.addEventListener("keydown", listener, true);
    // On a phone a field would open the keyboard over what is to be read first.
    const start = blockedText || !proposal.can_execute ? closeRef.current : isSheet() ? titleRef.current : proposal.phrase ? phraseRef.current : needsPassword ? passwordRef.current : titleRef.current;
    requestAnimationFrame(() => (start || closeRef.current)?.focus({ preventScroll: true }));
    const field = passwordRef.current;
    return () => { mounted.current = false; document.removeEventListener("keydown", listener, true); if (field) field.value = ""; };
  }, []);                                        // eslint-disable-line react-hooks/exhaustive-deps

  // For a rack, the lab and a restore only the button starts it: Enter in a field does nothing.
  const onFieldKey = e => { if (e.key === "Enter" && wide) e.preventDefault(); };

  async function check() {
    if (checking) return;
    setChecking(true);
    try {
      const fresh = await onRefresh();
      if (!mounted.current) return;
      if (fresh && fresh.status !== "pending") { onClose(); return; }
      if (fresh) setError({ text: `ההצעה עדיין ממתינה לאישור בשרת. ${NOTHING_DONE} אפשר לאשר שוב.`, details: [], code: "pending", unknown: false });
      else setError({ text: "לא ידוע אם הפעולה התחילה. אל תאשר שוב, לחץ \"בדוק מצב\".", details: [], code: "unknown", unknown: true });
    } finally { if (mounted.current) setChecking(false); }
  }

  async function submit(e) {
    e?.preventDefault();
    // An aria-disabled button does not stop a form from being sent, so every guard is here.
    if (busyRef.current) return;
    if (!ready) { (state.missing[0] === "phrase" ? phraseRef : state.missing[0] === "password" ? passwordRef : null)?.current?.focus(); return; }
    const body = {};                                              // without words and without a password: exactly {}
    if (needsPassword) {
      body.password = passwordRef.current?.value || "";
      clearPassword();
      if (!body.password) { passwordRef.current?.focus(); return; }
    }
    if (proposal.phrase) body.phrase = phraseValue;
    busyRef.current = true;
    setBusy(true); setError(null);
    const session = generationGuard(getEpoch);
    try {
      const next = normalizeProposal(await executeProposal(proposal.id, body));
      busyRef.current = false;
      if (!session.isCurrent()) return;
      if (next) onExecuted(next, session.epoch); else await onRefresh();
      if (mounted.current) onClose();
    } catch (err) {
      busyRef.current = false;
      if (!mounted.current || !session.isCurrent()) return;
      const info = actionErrorInfo(err, { proposal, phase: "execute" });
      // Confirmed elsewhere, or our own answer was lost: the proposal shows what is so.
      if (info.code === "not_pending") { await onRefresh(); if (mounted.current) onClose(); return; }
      setError({ ...info, unknown: info.outcomeUnknown });
      if (info.code === "throttled") setWaitUntil(Date.now() + (info.retryAfter || 300) * 1000);
      if (ENDS_IT.includes(info.code)) { setEnded(true); onRefresh(); }
      if (info.code === "password") requestAnimationFrame(() => passwordRef.current?.focus());
      if (info.code === "phrase") requestAnimationFrame(() => phraseRef.current?.focus());
      if (info.outcomeUnknown) check();
    } finally { body.password = undefined; if (mounted.current) setBusy(false); }
  }

  const closeWord = error?.unknown ? "סגור" : "סגור בלי לבצע";     // it may have started: nobody knows that nothing was done
  const hint = !ready && !busy && !blocked ? state.hint : "";
  const errorText = error && (error.code === "throttled" && waitLeft > 0 ? `יותר מדי ניסיונות סיסמה שגויים. אפשר לנסות שוב בעוד ${formatCountdown(waitLeft)}. ${NOTHING_DONE}` : error.text);
  const wrong = code => (error?.code === code ? { "aria-invalid": "true", "aria-describedby": ids.error } : {});
  return createPortal(<div className="fixed inset-0 as-over" onMouseDown={e => { if (e.target === e.currentTarget && answers(e)) close(); }}>
    <div ref={panelRef} role="alertdialog" aria-modal="true" aria-labelledby={ids.title} aria-describedby={ids.what} aria-busy={busy || undefined} dir="rtl" lang="he" className="racks-dialog racks-dialog-wide dlg as-dlg" data-dialog="assistant-action">
      <header className="dlg-head">
        <h2 id={ids.title} ref={titleRef} tabIndex={-1} className="racks-dialog-title">אישור: <Say links={false}>{proposal.title_he}</Say></h2>
        {countdown && (!ended || expired) && <span className="as-left" data-tone={countdown.tone}>{countdown.text}</span>}
        <IconBtn ref={closeRef} kind="quiet" size="sm" icon="close" className="dlg-x" label={closeWord} onClick={close} disabled={busy}/>
      </header>
      <form onSubmit={submit} noValidate>
        <div className="dlg-body">
          <p id={ids.what} className="as-lead"><Say links={false}>{impactSentence(proposal)}</Say></p>
          <Risk proposal={proposal}/>
          <ActionImpact proposal={proposal} full past={ended}/>
          <Warnings list={proposalWarnings(proposal)}/>
          {isData && <p className="as-small">שינוי בתוויות ובמיקומים בלבד, ולכן לא נדרשת סיסמה. <span className="as-keys">Enter מאשר, Escape סוגר בלי לשנות.</span></p>}
          {proposal.background && <p className="as-small">הפעולה רצה ברקע, PDU אחרי PDU. אי אפשר לעצור באמצע{tone === "danger" ? "; בסיום אפשר להחזיר חשמל לאותם שקעים." : "."}</p>}
          {blockedText && <p role="alert" className="k-note" data-tone="warn">{blockedText}</p>}
          <AllTargets proposal={proposal}/>
          <p role="status" className="k-sr">{expired ? "" : announce}</p>
        </div>
        {(proposal.phrase || needsPassword) && <div className="as-fields">
          {proposal.phrase && <div className="as-type">
            <label htmlFor={ids.phrase}>כדי לאשר, הקלד בדיוק: <code dir="ltr">{proposal.phrase}</code></label>
            <input id={ids.phrase} ref={phraseRef} className="k-in" dir="ltr" value={phraseValue} onChange={e => setPhraseValue(e.target.value)} onKeyDown={onFieldKey} readOnly={busy || ended}
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} maxLength={100} {...wrong("phrase")}/>
            <p aria-live="polite">{phraseValue && !state.missing.includes("phrase") ? "הצירוף תואם" : ""}</p>
          </div>}
          {needsPassword && <Field label={passwordLabelHe(passwordMode)}>
            <input id={ids.password} ref={passwordRef} className="k-in" dir="ltr" type="password" name="action-password" autoComplete="current-password" maxLength={256} readOnly={busy || ended}
              onInput={e => setPasswordFilled(!!e.currentTarget.value)} onKeyDown={onFieldKey} {...wrong("password")}/>
          </Field>}
        </div>}
        {error && <div id={ids.error} role="alert" className="k-note as-problem dlg-error" data-tone="bad">
          <p><Say links={false}>{errorText}</Say></p>
          {error.details?.length > 0 && <ul className="as-ul">{error.details.map((d, i) => <li key={i}><Say links={false}>{d}</Say></li>)}</ul>}
          {error.unknown && <div><WorkBtn size="sm" onClick={check} busy={checking} doing="בודק">בדוק מצב</WorkBtn></div>}
        </div>}
        <footer className="dlg-foot" {...guard}>
          {hint && <p id={ids.hint}><Say links={false}>{hint}</Say></p>}
          <Btn onClick={close} disabled={busy}>{closeWord}</Btn>
          <Btn type="submit" kind={tone === "danger" ? "danger" : "go"} aria-disabled={!ready || busy ? "true" : undefined} aria-describedby={error ? ids.error : hint ? ids.hint : undefined}>
            {busy ? <><Spin/>מבצע</> : <span><Say links={false}>{verbLabel(proposal)}</Say></span>}</Btn>
        </footer>
      </form>
    </div>
  </div>, document.body);
}
