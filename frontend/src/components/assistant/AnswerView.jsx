// One answer of the assistant (contracts.ANSWER_SCHEMA after normalizeAnswer) as a text to read: what it says, the
// actions it proposes, the equipment it names with its state now, the facts with their sources, what is only a guess,
// what to check, what it recommends and what is missing. Where the data came from, when, and who answered stand quietly
// at the end. Every word comes from the server or the model and is text: no HTML, no markdown, no addresses.
import { memo, useContext, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { answerModeBadge, draftFromRecommendation, formatAge, formatAsOf, priorityLabel, sourceStatusLabel } from "../../api/assistant.js";
import { Btn, Mark } from "../../ui/kit.jsx";
import ActionProposalCard from "./ActionProposalCard.jsx";
import { answerTexts, draftKey, equipmentRows, lacks, looseDrafts, recKey, unsourced } from "./panelModel.js";
import { ActionsContext, Fold, LabContext, Say, Thing } from "./parts.jsx";

export const sourceDomId = (messageId, index) => `assistant-src-${String(messageId).replace(/[^A-Za-z0-9_-]/g, "_")}-${index}`;
const MOST = 8, MOST_LACKS = 3;                                  // names of equipment, and lines of missing data, before the rest is folded
const some = (list, most) => (list.length > most + 1 ? list.slice(0, most) : list);

// The numbers of the sources behind a sentence; one opens the list of sources at its line.
function Refs({ ids, sources, show, none = false }) {
  if (!ids?.length) return none ? <span className="as-refs"><em>ללא מקור</em></span> : null;
  const at = id => { const i = sources.findIndex(s => s.id === id); return i < 0 ? sources.length : i; };
  return <span className="as-refs">{[...ids].sort((a, b) => at(a) - at(b)).map(id => {
    const i = at(id), source = sources[i];
    if (!source) return <em key={id} title={`מקור שלא הוחזר בתשובה: ${id}`}>מקור חסר</em>;
    const state = sourceStatusLabel(source.status);
    return <button key={id} type="button" data-weak={source.status !== "ok" ? "" : undefined} aria-label={`מקור: ${i + 1}, ${source.name}, ${state}`}
      title={`${source.name}, ${state}${source.note ? `. ${source.note}` : ""}`} onClick={() => show(i)}>{i + 1}{source.status !== "ok" && <Mark kind="error" size={9}/>}</button>;
  })}</span>;
}

// What the answer names, as it is now and not as it was when the answer was written.
function Equipment({ refs }) {
  const { lab, devices } = useContext(LabContext);
  const rows = useMemo(() => equipmentRows(refs, { lab, devices }), [refs, lab, devices]);
  if (!rows.length) return null;
  const table = list => <table className="as-table as-gear">
    <thead className="k-sr"><tr><td/><th scope="col">שם</th><th scope="col">מיקום</th><th scope="col">מצב</th></tr></thead>
    <tbody>{list.map(r => <tr key={r.key}>
      <td>{r.state && <Mark kind={r.state.mark}/>}</td>
      <th scope="row"><span className={r.state ? "k-sr" : undefined}>{r.word} </span><Thing thing={r.thing} name={r.name}/></th>
      <td><Say links={false}>{r.place}</Say></td>
      <td className="as-end" data-tone={r.state?.tone}>{r.state?.word}</td>
    </tr>)}</tbody>
  </table>;
  const shown = some(rows, MOST);
  return <section><h4 className="as-h">ציוד בתשובה, לפי המצב עכשיו</h4>{table(shown)}{rows.length > shown.length && <Fold title={`ועוד ${rows.length - shown.length}`}>{table(rows.slice(shown.length))}</Fold>}</section>;
}

function GearNames({ refs }) {
  const { lab, devices } = useContext(LabContext);
  return equipmentRows(refs, { lab, devices }).map((r, i) => <span key={r.key}>{i > 0 && ", "}<Thing thing={r.thing} name={r.name}/></span>);
}

// Who may not save one only reads it.
function DraftBtn({ onClick, children }) {
  const { canOperate } = useContext(ActionsContext);
  return <Btn size="sm" onClick={onClick}>{canOperate ? children : "הצג טיוטת עבודה"}</Btn>;
}

function Recommendation({ rec, drafts, sources, show, saved, onDraft }) {
  return <li>
    <h5><Say>{rec.title || rec.problem}</Say></h5>
    <p className="as-meta">עדיפות {priorityLabel(rec.priority)}{saved && <>, <b role="status">נשמרה כמשימה</b></>}</p>
    <dl className="as-dl">
      {rec.problem && <><dt>הבעיה</dt><dd><Say>{rec.problem}</Say></dd></>}
      {rec.evidence && <><dt>נתונים תומכים</dt><dd><Say>{rec.evidence}</Say> <Refs ids={rec.source_ids} sources={sources} show={show}/></dd></>}
      {!rec.evidence && rec.source_ids.length > 0 && <><dt>מקורות</dt><dd><Refs ids={rec.source_ids} sources={sources} show={show}/></dd></>}
      {rec.next_step && <><dt>הצעד הבא</dt><dd data-strong=""><Say>{rec.next_step}</Say></dd></>}
      {rec.missing_info.length > 0 && <><dt data-tone="warn">מידע חסר להחלטה</dt><dd>{rec.missing_info.length === 1 ? <Say>{rec.missing_info[0]}</Say> : <ul className="as-ul">{rec.missing_info.map((m, i) => <li key={i}><Say>{m}</Say></li>)}</ul>}</dd></>}
      {rec.entity_refs.length > 0 && <><dt>ציוד</dt><dd><GearNames refs={rec.entity_refs}/></dd></>}
    </dl>
    <DraftBtn onClick={() => onDraft(draftFromRecommendation(rec, drafts))}>{saved ? "צור טיוטה נוספת" : "צור טיוטת עבודה"}</DraftBtn>
  </li>;
}

// The proposals of this answer, each in its newest state.
function Proposals({ ids }) {
  const { proposals } = useContext(ActionsContext), list = ids.map(id => proposals[id]).filter(Boolean);
  return list.length > 0 && <section aria-label={list.length === 1 ? "פעולה מוצעת" : "פעולות מוצעות"}><ul>{list.map(p => <li key={p.id}><ActionProposalCard proposal={p}/></li>)}</ul></section>;
}

function Sources({ list, messageId, open, onToggle }) {
  const weak = list.filter(s => s.status !== "ok").length;
  return <Fold title={<span role="heading" aria-level={4}>מקורות ({list.length})</span>} note={weak ? `${weak} לא עדכניים או חסרים` : null} tone="warn" open={open} onToggle={onToggle}>
    <ol className="as-sources">{list.map((s, i) => <li key={s.id} id={sourceDomId(messageId, i)} tabIndex={-1}>
      <span>{i + 1}</span>
      <div><b><bdi dir="auto">{s.name}</bdi></b>{s.status !== "ok" && <> <Mark kind="error" size={11}/></>} <span data-tone={s.status === "ok" ? undefined : "warn"}>{sourceStatusLabel(s.status)}</span>
        <small>{s.as_of && <>נכון ל־<bdi>{formatAsOf(s.as_of)}</bdi>, </>}{formatAge(s.age_s)}{s.ref && <>, <bdi dir="ltr">{s.ref}</bdi></>}</small>
        {s.note && <small><bdi dir="auto">{s.note}</bdi></small>}</div>
    </li>)}</ol>
  </Fold>;
}

function Lacks({ list }) {
  const shown = some(list, MOST_LACKS), lines = part => <ul className="as-ul">{part.map((m, i) => <li key={i}><Say>{m}</Say></li>)}</ul>;
  return <section className="as-lacks"><h4 className="as-h"><Mark kind="error"/>מידע חסר</h4>{lines(shown)}{list.length > shown.length && <Fold title={`ועוד ${list.length - shown.length}`}>{lines(list.slice(shown.length))}</Fold>}</section>;
}

function AnswerView({ message, savedKeys, onDraft }) {
  const { answer, sources = [], id, proposalIds = [] } = message;
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const loose = useMemo(() => looseDrafts(answer), [answer]);
  const { summary, said, facts } = useMemo(() => answerTexts(answer, proposalIds.length > 0), [answer, proposalIds.length]);
  const missing = useMemo(() => lacks(message), [message]);
  const badge = answerModeBadge(message.mode, message.demo_reason);      // what answered this one; the status may be older or newer
  function show(i) {
    flushSync(() => setSourcesOpen(true));
    const line = document.getElementById(sourceDomId(id, i));
    line?.scrollIntoView({ block: "nearest" });
    line?.focus({ preventScroll: true });
  }
  return <div className="as-a">
    {summary && <p><Say>{summary}</Say> <Refs ids={said} sources={sources} show={show}/></p>}
    <Proposals ids={proposalIds}/>
    <Equipment refs={answer.entity_refs}/>
    {facts.length > 0 && <section><h4 className="as-h">עובדות</h4>
      <ul className="as-facts">{facts.map((f, i) => <li key={i}><p><Say>{f.text}</Say></p><Refs ids={f.source_ids} sources={sources} show={show} none/></li>)}</ul></section>}
    {answer.hypotheses.length > 0 && <section><h4 className="as-h">השערות <small>אלה סיבות אפשריות, לא עובדות. יש לאמת לפני פעולה.</small></h4>
      <ul className="as-items">{answer.hypotheses.map((h, i) => <li key={i}>
        <div className="as-claim"><p><Say>{h.text}</Say></p><Refs ids={h.source_ids} sources={sources} show={show}/></div>
        {(h.support.length > 0 || h.verify) && <dl className="as-dl">
          {h.support.length > 0 && <><dt>מה תומך</dt><dd>{h.support.length === 1 ? <Say>{h.support[0]}</Say> : <ul className="as-ul">{h.support.map((s, j) => <li key={j}><Say>{s}</Say></li>)}</ul>}</dd></>}
          {h.verify && <><dt>איך לאמת</dt><dd><Say>{h.verify}</Say></dd></>}
        </dl>}
      </li>)}</ul></section>}
    {answer.checks.length > 0 && <section><h4 className="as-h">מה לבדוק קודם</h4><ol className="as-ol">{answer.checks.map((c, i) => <li key={i}><Say>{c}</Say></li>)}</ol></section>}
    {answer.recommendations.length > 0 && <section><h4 className="as-h">המלצות</h4>
      <ul className="as-items">{answer.recommendations.map((rec, i) => <Recommendation key={i} rec={rec} drafts={answer.work_item_drafts} sources={sources} show={show} saved={!!savedKeys[recKey(id, i)]}
        onDraft={draft => onDraft({ key: recKey(id, i), draft })}/>)}</ul></section>}
    {loose.length > 0 && <section><h4 className="as-h">טיוטות עבודה מוצעות</h4>
      <ul className="as-items">{loose.map(({ draft, i }) => <li key={i} className="as-row"><div><h5><Say>{draft.title}</Say></h5><p className="as-meta">עדיפות {priorityLabel(draft.priority)}{savedKeys[draftKey(id, i)] && <>, <b role="status">נשמרה כמשימה</b></>}</p></div>
        <DraftBtn onClick={() => onDraft({ key: draftKey(id, i), draft })}>פתח טיוטה לעריכה</DraftBtn></li>)}</ul></section>}
    {missing.length > 0 && <Lacks list={missing}/>}
    {unsourced(message) && <p className="as-small" data-tone="warn">לא צורפו מקורות לתשובה זו. אין לראות בה מידע מאומת.</p>}
    {sources.length > 0 && <Sources list={sources} messageId={id} open={sourcesOpen} onToggle={setSourcesOpen}/>}
    <p className="as-foot">
      {badge && <span data-answer-mode={badge.tone} title={badge.tone === "llm" ? badge.text : undefined}>{badge.tone === "llm" ? <>מודל שפה (<bdi>Claude</bdi>)</> : <><b>{badge.text}</b>{badge.reason && <>. <bdi dir="auto">{badge.reason}</bdi></>}</>}</span>}
      {message.created_at && <span><bdi>{formatAsOf(message.created_at)}</bdi></span>}
      {message.elapsed_ms != null && <span>נענתה תוך {message.elapsed_ms < 1500 ? "שנייה" : `${Math.round(message.elapsed_ms / 1000)} שניות`}</span>}
    </p>
  </div>;
}
export default memo(AnswerView);
