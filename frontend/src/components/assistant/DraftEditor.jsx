// A work item before it is saved: what the assistant proposed, changed here as the person likes, and then exactly what
// will be stored, to be confirmed. Nothing is saved by itself, and nothing here switches anything. A Viewer reads it as a
// text: there is no field to type in.
//   onSaved(item) after the server stored it; onCancel() when it is closed without that.
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAccounts } from "../../accounts.jsx";
import { errorText, normalizeDraft, PRIORITIES, priorityLabel, saveWorkItem } from "../../api/assistant.js";
import { Btn, Field, IconBtn, Seg } from "../../ui/kit.jsx";
import { gearText, textDir } from "./panelModel.js";
import { Problem, Say, useAnswers, useGrow, WorkBtn } from "./parts.jsx";
import { isSheet, tabStops } from "./useAssistantFrame.js";

// Same caps as the work-item API (SEC-AI-14); over-long text is cut here so the confirmation shows what is stored.
export const LIMITS = { title: 200, description: 4000, rationale: 2000, step: 500, steps: 20, refs: 20, refId: 120, refLabel: 200 };
export const REF_KINDS = ["server", "pdu", "kvm", "rack", "item", "incident", "maintenance", "work_item"];
export const WORK_ITEMS_CHANGED_EVENT = "dcim-assistant-work-items-changed";

// Characters the work-item API rejects (C0/C1 control characters except tab, newline and carriage return, and
// bidi embedding/override/isolate marks, which could make a team-visible item read differently from what it
// says). They are removed here so a save never fails on them; single-line fields also fold tabs and newlines.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const clean = text => String(text ?? "").replace(CONTROL, "");
const oneLine = text => clean(text).replace(/\s+/g, " ").trim();

let stepSeq = 0;
const newStep = (text = "") => ({ key: `step-${++stepSeq}`, text });

export function formFromDraft(draft) {
  const d = normalizeDraft(draft);
  return {
    title: oneLine(d.title).slice(0, LIMITS.title),
    description: clean(d.description).slice(0, LIMITS.description),
    priority: d.priority,
    rationale: clean(d.rationale).slice(0, LIMITS.rationale),
    steps: d.steps.slice(0, LIMITS.steps).map(s => newStep(oneLine(s).slice(0, LIMITS.step))),
    // Read-only: refs whose id the API would reject are left out rather than altered.
    entity_refs: d.entity_refs
      .map(r => ({ kind: r.kind, id: oneLine(r.id), label: oneLine(r.label).slice(0, LIMITS.refLabel) }))
      .filter(r => REF_KINDS.includes(r.kind) && r.id && r.id.length <= LIMITS.refId)
      .slice(0, LIMITS.refs),
  };
}

// Exactly what POST /api/assistant/work-items receives as `draft`: the same cleaning the server applies (control
// characters removed, title and steps on one line, text trimmed, empty steps dropped), so the confirmation step
// shows what will be stored.
export function draftPayload(form) {
  return {
    title: oneLine(form.title),
    description: clean(form.description).trim(),
    entity_refs: form.entity_refs.map(r => ({ kind: r.kind, id: r.id, label: r.label })),
    priority: PRIORITIES.includes(form.priority) ? form.priority : "medium",
    rationale: clean(form.rationale).trim(),
    steps: form.steps.map(s => oneLine(s.text)).filter(Boolean),
  };
}

export function PriorityBadge({ priority }) { return <>עדיפות {priorityLabel(priority)}</>; }

const NO_ROLE = "נדרשת הרשאת Operator כדי לשמור";
const STATES = {
  offered: { word: "הצעה", tone: "muted", note: "הצעה מהעוזר. עדיין לא נשמרה; אפשר לערוך כל שדה לפני השמירה." },
  draft: { word: "טיוטה", tone: "warn", note: "טיוטה שנערכה כאן. עדיין לא נשמרה." },
};

const spliced = (list, ...how) => { const next = [...list]; next.splice(...how); return next; };

// The whole draft as a text: exactly what is stored, once more in one place, and what a Viewer reads.
function Stored({ payload }) {
  const nothing = word => <span className="as-small">{word}</span>;
  return <dl className="as-dl">
    <dt>כותרת</dt><dd data-strong=""><Say links={false}>{payload.title}</Say></dd>
    <dt>עדיפות</dt><dd>{priorityLabel(payload.priority)}</dd>
    <dt>תיאור</dt><dd className="as-lines">{payload.description ? <Say links={false}>{payload.description}</Say> : nothing("(ללא תיאור)")}</dd>
    <dt>שלבים מוצעים</dt><dd>{payload.steps.length ? <ol className="as-ol">{payload.steps.map((s, i) => <li key={i}><Say links={false}>{s}</Say></li>)}</ol> : nothing("(ללא שלבים)")}</dd>
    <dt>ציוד קשור</dt><dd><Say links={false}>{gearText(payload.entity_refs) || "אין ציוד מקושר."}</Say></dd>
    <dt>נימוק</dt><dd className="as-lines">{payload.rationale ? <Say links={false}>{payload.rationale}</Say> : nothing("(ללא נימוק)")}</dd>
  </dl>;
}

// One step: a line of text that is shown whole, also a long one on a phone. Enter starts the next step.
function StepText({ value, onText, onEnter, fieldRef, ...field }) {
  const own = useRef(null);
  useGrow(own, value);
  return <textarea ref={el => { own.current = el; fieldRef(el); }} className="k-in" rows={1} dir={textDir(value)} value={value} maxLength={LIMITS.step} {...field}
    onChange={e => onText(e.target.value.replace(/[\r\n]+/g, " "))} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } }}/>;
}

export default function DraftEditor({ draft, conversationId, onSaved, onCancel }) {
  const { canOperate } = useAccounts(), readOnly = !canOperate;
  const [form, setForm] = useState(() => formFromDraft(draft));
  const [initial] = useState(() => JSON.stringify(draftPayload(form)));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [noTitle, setNoTitle] = useState(false);
  const [leaving, setLeaving] = useState(false);                  // "close without saving?"
  const [focusStep, setFocusStep] = useState(null);               // { key, part } after a step moved, came or went
  const panelRef = useRef(null), headRef = useRef(null), titleRef = useRef(null), confirmRef = useRef(null), stayRef = useRef(null), addRef = useRef(null), steps = useRef({});
  const busyRef = useRef(false), mounted = useRef(true), onKey = useRef(null), { answers, guard } = useAnswers(`${confirming} ${leaving}`);
  // Read while drawing for the first time, before the focus moves in here.
  const opener = useRef(typeof document === "undefined" ? null : document.activeElement);
  const base = useId(), id = name => `${base}-${name}`;

  const payload = draftPayload(form), dirty = JSON.stringify(payload) !== initial;
  const state = dirty ? STATES.draft : STATES.offered;
  const set = (field, value) => {
    setForm(f => ({ ...f, [field]: value }));
    if (field === "title" && value.trim()) setNoTitle(false);
  };

  // ── the steps ──
  const setSteps = change => setForm(f => ({ ...f, steps: change(f.steps) }));
  function addStep(after) {
    if (form.steps.length >= LIMITS.steps) return;
    const step = newStep();
    setSteps(list => spliced(list, after === undefined ? list.length : after + 1, 0, step));
    setFocusStep({ key: step.key, part: "text" });
  }
  function moveStep(i, by) {
    const to = i + by;
    if (to < 0 || to >= form.steps.length) return;
    const step = form.steps[i];
    setSteps(list => spliced(spliced(list, i, 1), to, 0, step));
    setFocusStep({ key: step.key, part: to === 0 || to === form.steps.length - 1 ? "text" : by < 0 ? "up" : "down" });
  }
  function removeStep(i) {
    const next = form.steps[i + 1] || form.steps[i - 1];
    setSteps(list => spliced(list, i, 1));
    setFocusStep(next ? { key: next.key, part: "text" } : { key: "add" });
  }
  useEffect(() => {
    if (!focusStep) return;
    (focusStep.key === "add" ? addRef.current : steps.current[`${focusStep.key}:${focusStep.part}`])?.focus();
    setFocusStep(null);
  }, [focusStep]);
  const stepRef = (key, part) => el => { if (el) steps.current[`${key}:${part}`] = el; else delete steps.current[`${key}:${part}`]; };

  // ── edit, look at it, save ──
  function toConfirm(e) {
    e.preventDefault();
    if (readOnly) return;
    if (!payload.title) { setNoTitle(true); titleRef.current?.focus(); return; }
    setError(""); setLeaving(false); setConfirming(true);
  }
  function toEdit() { if (!busyRef.current) { setError(""); setConfirming(false); } }
  async function save(e) {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError("");
    const body = draftPayload(form);
    try {
      const item = await saveWorkItem(body, conversationId || undefined);
      window.dispatchEvent(new CustomEvent(WORK_ITEMS_CHANGED_EVENT, { detail: { id: item?.id ?? null } }));
      if (mounted.current) onSaved(item && typeof item === "object" ? item : { ...body, status: "saved" });
    } catch (err) { if (mounted.current) setError(err?.status === 403 ? `${NO_ROLE}.` : errorText(err)); } finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  }
  function close() {
    if (busyRef.current) return;
    if (dirty && !leaving) setLeaving(true); else onCancel();
  }

  // The focus follows: the title (on a phone the heading: a field would open the keyboard over the draft), the question
  // what will be stored, the button that keeps the text.
  useEffect(() => { (confirming ? confirmRef : readOnly || isSheet() ? headRef : titleRef).current?.focus(); }, [confirming]);     // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (leaving) stayRef.current?.focus(); }, [leaving]);
  // On the document and first, so neither the panel nor the page sees Escape and Tab.
  onKey.current = e => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (busyRef.current) return;
      if (leaving) setLeaving(false); else if (confirming) toEdit(); else close();
      return;
    }
    const panel = panelRef.current;
    if (e.key !== "Tab" || !panel) return;
    const list = tabStops(panel), first = list[0], last = list[list.length - 1], at = document.activeElement;
    if (list.length && (!panel.contains(at) || at === (e.shiftKey ? first : last) || (e.shiftKey && (at === confirmRef.current || at === headRef.current)))) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  };
  useEffect(() => {
    mounted.current = true;
    const back = opener.current, listener = e => onKey.current(e);
    document.addEventListener("keydown", listener, true);
    return () => {
      mounted.current = false;
      document.removeEventListener("keydown", listener, true);
      if (back instanceof HTMLElement && back !== document.body && document.contains(back)) back.focus();
    };
  }, []);

  const foot = leaving ? <footer className="dlg-foot" role="group" aria-labelledby={id("leave")} {...guard}>
    <p id={id("leave")}>לסגור בלי לשמור? השינויים בטיוטה יאבדו.</p>
    <Btn ref={stayRef} onClick={() => setLeaving(false)}>המשך לערוך</Btn><Btn kind="danger" onClick={onCancel}>סגור בלי לשמור</Btn>
  </footer> : confirming ? <footer className="dlg-foot" {...guard}><Btn onClick={toEdit} disabled={busy}>חזור לעריכה</Btn><WorkBtn type="submit" kind="go" busy={busy} doing="שומר">שמור משימה</WorkBtn></footer>
    : <footer className="dlg-foot" {...guard}>{readOnly && <p>{NO_ROLE}</p>}<Btn onClick={close}>{readOnly ? "סגור" : "ביטול"}</Btn><Btn type="submit" kind="go" disabled={readOnly}>המשך לשמירה</Btn></footer>;

  return createPortal(<div className="fixed inset-0 as-over" onMouseDown={e => { if (e.target === e.currentTarget && answers(e)) close(); }}>
    <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={id("title")} aria-describedby={id("state")} dir="rtl" lang="he" className="racks-dialog racks-dialog-wide dlg as-dlg" data-dialog="assistant-draft">
      <header className="dlg-head">
        <h2 id={id("title")} ref={headRef} tabIndex={-1} className="racks-dialog-title">טיוטת עבודה</h2>
        <span className="as-left as-state" data-tone={state.tone}>{state.word}</span>
        <IconBtn kind="quiet" size="sm" icon="close" className="dlg-x" label="סגור" onClick={close} disabled={busy}/>
        <p id={id("state")} role="status" className="dlg-sub as-small">{readOnly ? "הצעה מהעוזר, לקריאה בלבד. היא לא נשמרה." : state.note}</p>
      </header>
      {confirming ? <form onSubmit={save}>
        <div className="dlg-body">
          <h3 ref={confirmRef} tabIndex={-1} className="as-lead">לשמור משימה חדשה?</h3>
          <p>זה בדיוק מה שיישמר. המשימה תהיה גלויה לכל הצוות. העוזר אינו מפעיל ציוד ואינו משנה תשתיות.</p>
          <Stored payload={payload}/>
          {error && <Problem>{error}</Problem>}
        </div>
        {foot}
      </form> : <form onSubmit={toConfirm} noValidate>
        {readOnly ? <div className="dlg-body"><Stored payload={payload}/></div> : <div className="dlg-body as-form">
          <Field label="כותרת"><input ref={titleRef} className="k-in" dir={textDir(form.title)} value={form.title} onChange={e => set("title", e.target.value)} required maxLength={LIMITS.title}
            aria-invalid={noTitle || undefined} aria-describedby={noTitle ? id("no-title") : undefined}/></Field>
          {noTitle && <p id={id("no-title")} role="alert" className="as-err">יש למלא כותרת למשימה.</p>}
          <div className="k-field"><span>עדיפות</span><Seg label="עדיפות" value={form.priority} onChange={value => set("priority", value)} options={PRIORITIES.map(p => [p, priorityLabel(p)])}/></div>
          <Field label="תיאור"><textarea className="k-in" dir={textDir(form.description)} rows={4} value={form.description} onChange={e => set("description", e.target.value)} maxLength={LIMITS.description}/></Field>
          <fieldset>
            <legend>שלבים מוצעים</legend>
            {form.steps.length > 0 && <ol>{form.steps.map((step, i) => <li key={step.key} className="as-step">
              <i aria-hidden="true">{i + 1}</i>
              <StepText fieldRef={stepRef(step.key, "text")} aria-label={`שלב ${i + 1}`} value={step.text} onText={text => setSteps(list => list.map(s => (s.key === step.key ? { ...s, text } : s)))} onEnter={() => addStep(i)}/>
              <IconBtn ref={stepRef(step.key, "up")} kind="quiet" size="sm" icon="up" label={`העבר את שלב ${i + 1} למעלה`} title="למעלה" disabled={i === 0} onClick={() => moveStep(i, -1)}/>
              <IconBtn ref={stepRef(step.key, "down")} kind="quiet" size="sm" icon="down" label={`העבר את שלב ${i + 1} למטה`} title="למטה" disabled={i === form.steps.length - 1} onClick={() => moveStep(i, 1)}/>
              <IconBtn kind="quiet" size="sm" icon="close" label={`מחק את שלב ${i + 1}`} title="מחק" onClick={() => removeStep(i)}/>
            </li>)}</ol>}
            <Btn ref={addRef} size="sm" icon="plus" onClick={() => addStep()} disabled={form.steps.length >= LIMITS.steps}>הוסף שלב</Btn>{form.steps.length >= LIMITS.steps && <span className="as-small"> עד {LIMITS.steps} שלבים.</span>}
          </fieldset>
          <div className="k-field"><span>ציוד קשור (מנתוני המערכת, לא ניתן לעריכה)</span><p><Say links={false}>{gearText(form.entity_refs) || "אין ציוד מקושר."}</Say></p></div>
          <Field label="נימוק"><textarea className="k-in" dir={textDir(form.rationale)} rows={3} value={form.rationale} onChange={e => set("rationale", e.target.value)} maxLength={LIMITS.rationale}/></Field>
        </div>}
        {foot}
      </form>}
    </div>
  </div>, document.body);
}
