import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import useDialogFocus from "./racks/useDialogFocus.js";
import { ARM_MS, countText, createDecisions, phraseMatches, recheck } from "./confirmModel.js";

// The in-app confirmation of a risky decision (never window.confirm). ConfirmProvider sits in the always-loaded shell
// (main.jsx); anything under it asks with
//   const confirm = useConfirm();
//   if (!(await confirm({ title, action, targets, noun, impact }))) return;
// The answer is true once, after the confirm button, and false after Cancel, Escape, the backdrop, a refusal, or when
// the page goes away. Options:
//   title       the exact action as a question ("Power off OPT13 (PDU 01 outlet 3)?")
//   action      the confirm button ("Power off"); tone "danger" (default) or "primary" colours it
//   targets     [text]: every named target; noun / plural make the count line ("2 outlets")
//   impact      what it does; details: [text], further lines
//   note        a React node under them, for a line that follows while the question is open (server/SshNotice.jsx)
//   phrase      text to type before the button works (whole-PDU / whole-rack actions: the identifier shown)
//   revalidate  () => refusal text | null, or a promise of one: re-reads the current state just before accepting. A
//               refusal ends this decision (the caller dispatches nothing) and the dialog says why.
//   onAccept    () => void, run synchronously inside the confirm click before the answer (a popup needs that click)
const ConfirmContext = createContext(null);

export function useConfirm() {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm needs the ConfirmProvider (main.jsx)");
  return confirm;
}

export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const decisions = useRef(null);
  if (!decisions.current) decisions.current = createDecisions(setRequest);
  useEffect(() => () => decisions.current.close(), []);
  return <ConfirmContext.Provider value={decisions.current.ask}>
    {children}
    {request && <ConfirmDialog key={request.id} options={request.options}
      onDecide={answer => decisions.current.decide(request, answer)}/>}
  </ConfirmContext.Provider>;
}

function ConfirmDialog({ options, onDecide }) {
  const { title, action = "Confirm", targets = [], noun = "", plural, impact = "", details = [], note = null, phrase = "",
    tone = "danger", revalidate, onAccept } = options;
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState("");
  const busyRef = useRef(false);
  const decided = useRef(false);
  const mounted = useRef(true);
  const panelRef = useRef(null);
  const cancelRef = useRef(null);
  const openedAt = useRef(null);
  if (openedAt.current === null) openedAt.current = performance.now();
  const id = useId();
  const titleId = `${id}-title`, bodyId = `${id}-body`, phraseId = `${id}-phrase`;
  const phraseOk = phraseMatches(typed, phrase);
  const danger = tone !== "primary";

  function cancel() {
    if (busyRef.current || decided.current) return;
    decided.current = true;
    onDecide(false);
  }
  useDialogFocus(panelRef, { initialRef: cancelRef, busyRef, onEscape: cancel });
  useEffect(() => () => { mounted.current = false; }, []);

  function armed(e) {
    if (e.detail > 1) return false;
    const now = performance.now();
    const at = e.timeStamp > 0 && e.timeStamp <= now + 1000 ? e.timeStamp : now;
    return at - openedAt.current >= ARM_MS;
  }

  async function accept(e) {
    if (decided.current || busyRef.current || refusal || !phraseOk || !armed(e)) return;
    let verdict = recheck(revalidate);
    if (typeof verdict !== "string") {
      busyRef.current = true; setBusy(true);
      verdict = await verdict;
      busyRef.current = false;
      if (!mounted.current) return;
      setBusy(false);
    }
    if (decided.current) return;
    if (verdict) {
      setRefusal(verdict);
      requestAnimationFrame(() => cancelRef.current?.focus());
      return;
    }
    decided.current = true;
    try { onAccept?.(); } finally { onDecide(true); }
  }

  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
    onMouseDown={e => { if (e.target === e.currentTarget && e.detail < 2) cancel(); }}>
    <section ref={panelRef} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}
      tabIndex={-1} className="racks-dialog" data-dialog="confirm" aria-busy={busy ? "true" : undefined}>
      <h2 id={titleId} dir="auto" className="racks-dialog-title">{title}</h2>
      <div id={bodyId}>
        {targets.length > 0 && <ul className="power-feeds" data-list="targets">
          {targets.map((target, i) => <li key={i} className="power-feed" dir="auto"><bdi>{target}</bdi></li>)}
        </ul>}
        {noun && <p className="racks-dialog-note" data-count={targets.length}>{countText(targets.length, noun, plural)}</p>}
        {impact && <p className={danger ? "power-consequence" : "racks-dialog-note"} dir="auto">{impact}</p>}
        {details.map((line, i) => <p key={i} className="racks-dialog-note" dir="auto">{line}</p>)}
        {note}
      </div>
      {phrase && <div className="racks-field">
        <label htmlFor={phraseId}>Type <bdi className="racks-mono">{phrase}</bdi> to confirm</label>
        <input id={phraseId} value={typed} onChange={e => setTyped(e.target.value)} disabled={busy || !!refusal}
          autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} dir="auto" data-confirm="phrase"/>
      </div>}
      {refusal && <p role="alert" dir="auto" className="racks-dialog-error" data-refusal="">{refusal}</p>}
      <div className="racks-dialog-actions">
        <button ref={cancelRef} type="button" className="racks-btn" data-action="cancel" disabled={busy} onClick={cancel}>
          {refusal ? "Close" : "Cancel"}</button>
        {!refusal && <button type="button" className={`racks-btn ${danger ? "racks-btn-danger" : "racks-btn-primary"}`}
          data-action="confirm" disabled={busy || !phraseOk} onClick={accept}>{busy ? "Checking" : action}</button>}
      </div>
    </section>
  </div>;
}
