// The saved work items of the team ("משימות עבודה"). Everybody with access reads them; an Operator marks an open one as
// done or cancels it (the only changes the server allows), each after a question in its place. work: useWorkItems.
// Equipment here is text and never a link (SEC-AI-7).
import { useEffect, useId, useRef, useState } from "react";
import { formatAsOf, normalizeDraft, priorityLabel } from "../../api/assistant.js";
import { cx, Mark, Seg } from "../../ui/kit.jsx";
import { gearText } from "./panelModel.js";
import { AskBtn, Loading, Problem, Say, Spin, WorkBtn } from "./parts.jsx";

const STATUS = {
  saved: { label: "פתוחה" },
  done: { label: "בוצעה" },
  cancelled: { label: "בוטלה" },
};
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };
const timeOf = iso => { const ms = Date.parse(iso || ""); return Number.isFinite(ms) ? ms : 0; };

function normalizeItem(raw) {
  const d = normalizeDraft(raw);
  const text = v => (typeof v === "string" ? v : "");
  return {
    ...d,
    id: text(raw?.id) || String(raw?.id ?? ""),
    status: STATUS[raw?.status] ? raw.status : "saved",
    created_by: text(raw?.created_by),
    created_at: text(raw?.created_at) || null,
    updated_at: text(raw?.updated_at) || null,
    updated_by: text(raw?.updated_by),
    conversation_id: text(raw?.conversation_id) || null,
  };
}

export function normalizeItems(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : Array.isArray(raw?.work_items) ? raw.work_items : [];
  return list.filter(x => x && typeof x === "object").map(normalizeItem).filter(x => x.id);
}

// Open items first, then by priority, then the most recently changed.
export function sortItems(items) {
  return [...items].sort((a, b) => Number(a.status !== "saved") - Number(b.status !== "saved")
    || (a.status === "saved" ? PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] : 0)
    || timeOf(b.updated_at || b.created_at) - timeOf(a.updated_at || a.created_at));
}

export default function WorkItemsList({ work, canOperate }) {
  const headingId = useId();
  const [filter, setFilter] = useState("open");
  const [announce, setAnnounce] = useState("");
  const [refused, setRefused] = useState({});                     // id -> { title, text }: what the server did not change, and why
  const headingRef = useRef(null), listRef = useRef(null);
  useEffect(() => { work.load(); }, []);         // eslint-disable-line react-hooks/exhaustive-deps

  const all = work.items ? sortItems(work.items) : [], open = all.filter(x => x.status === "saved"), shown = filter === "open" ? open : all;
  const settle = (id, entry) => setRefused(({ [id]: _, ...rest }) => (entry ? { ...rest, [id]: entry } : rest));
  // A line that left the list takes the focus with it: the next one gets it, or the heading.
  async function change(item, status, said) {
    const at = shown.findIndex(x => x.id === item.id);
    settle(item.id, null);
    const problem = await work.change(item, status);
    if (problem) { settle(item.id, { title: item.title, text: problem }); return; }
    setAnnounce(`המשימה "${item.title}" ${said}.`);
    requestAnimationFrame(() => { const buttons = listRef.current?.querySelectorAll(".as-open") || []; (buttons[Math.min(at, buttons.length - 1)] || headingRef.current)?.focus(); });
  }
  // Changed by somebody else, it may have left the list that is shown: why it was not changed is said above the list then.
  const gone = Object.entries(refused).filter(([id]) => !shown.some(x => x.id === id));

  return <section aria-labelledby={headingId}>
    <div className="as-list-head"><h3 id={headingId} ref={headingRef} tabIndex={-1}>משימות שמורות</h3><span className="k-sp"/><WorkBtn size="sm" kind="quiet" onClick={work.load} busy={work.loading} doing={work.items ? "טוען" : ""}>רענון</WorkBtn></div>
    {all.length > 0 && <Seg label="סינון משימות" value={filter} onChange={setFilter} options={[["open", `פתוחות (${open.length})`], ["all", `הכל (${all.length})`]]}/>}
    {!canOperate && all.length > 0 && <p className="as-small">צפייה בלבד: נדרשת הרשאת Operator כדי לעדכן משימה.</p>}
    <p role="status" className="k-sr">{announce}</p>
    {work.error && <Problem onAction={work.load} busy={work.loading}>{work.items ? `לא ניתן לרענן את הרשימה; מוצגת הרשימה האחרונה שנטענה. ${work.error}` : `לא ניתן לטעון את המשימות. ${work.error}`}</Problem>}
    {gone.map(([id, { title, text }]) => <Problem key={id} tone="warn" onClose={() => settle(id, null)}>{`המשימה "${title}" לא שונתה. ${text}`}</Problem>)}
    {!work.items && !work.error && <Loading>טוען משימות</Loading>}
    {work.items && !shown.length && <p className="as-empty">{all.length ? "אין משימות פתוחות. אפשר לבחור \"הכל\" כדי לראות משימות שבוצעו או בוטלו."
      : canOperate ? "אין עדיין משימות שמורות. אפשר ליצור טיוטת עבודה מתוך המלצה בתשובה של העוזר, לערוך אותה ולשמור."
      : "אין עדיין משימות שמורות. כדי לשמור משימה נדרשת הרשאת Operator."}</p>}
    {shown.length > 0 && <ul ref={listRef} className="as-rows">{shown.map(item => <Item key={item.id} item={item} canOperate={canOperate} problem={refused[item.id]?.text} onChange={change}/>)}</ul>}
  </section>;
}

function Item({ item, canOperate, problem, onChange }) {
  const moreId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const active = item.status === "saved", gear = gearText(item.entity_refs);
  async function change(status, said) {
    if (busy) return;
    setBusy(status);
    await onChange(item, status, said);
    if (mounted.current) setBusy("");
  }
  return <li aria-busy={!!busy || undefined} data-item={item.id}>
    <div className="as-row">
      <div>
        <button type="button" className={cx("as-open", !active && "past")} aria-expanded={open} aria-controls={open ? moreId : undefined} onClick={() => setOpen(o => !o)}><Say links={false}>{item.title || "(ללא כותרת)"}</Say></button>
        <p className="as-meta">{active ? <>עדיפות <b>{priorityLabel(item.priority)}</b></> : <b>{STATUS[item.status].label}</b>}{gear && !open && <>, <Say links={false}>{gear}</Say></>}</p>
      </div>
      {canOperate && active && <AskBtn size="sm" question="לסמן את המשימה כבוצעה?" yes="כן, בוצעה" no="חזור" danger={false} onYes={() => change("done", "סומנה כבוצעה")}>{busy === "done" ? <><Spin/>מעדכן</> : "סמן כבוצעה"}</AskBtn>}
    </div>
    {open && <div id={moreId} className="as-more">
      {item.description && <p className="as-lines"><Say links={false}>{item.description}</Say></p>}
      <dl className="as-dl">
        {item.steps.length > 0 && <><dt>שלבים</dt><dd><ol className="as-ol">{item.steps.map((s, i) => <li key={i}><Say links={false}>{s}</Say></li>)}</ol></dd></>}
        {item.rationale && <><dt>נימוק</dt><dd className="as-lines"><Say links={false}>{item.rationale}</Say></dd></>}
        <dt>ציוד קשור</dt><dd><Say links={false}>{gear || "אין ציוד מקושר."}</Say></dd>
        <dt>נוצרה</dt><dd><bdi dir="auto">{item.created_by || "לא ידוע"}</bdi>, <bdi>{formatAsOf(item.created_at)}</bdi></dd>
        {!active && item.updated_by && <><dt>{STATUS[item.status].label}</dt><dd><bdi dir="auto">{item.updated_by}</bdi>, <bdi>{formatAsOf(item.updated_at)}</bdi>, עדיפות {priorityLabel(item.priority)}</dd></>}
      </dl>
      {!item.description && !item.steps.length && !item.rationale && <p className="as-small">אין פרטים נוספים.</p>}
      {canOperate && active && <p><AskBtn size="sm" question="לבטל את המשימה? היא תישאר ברשימה כמבוטלת." yes="כן, בטל" no="חזור" onYes={() => change("cancelled", "בוטלה")}>{busy === "cancelled" ? <><Spin/>מעדכן</> : "בטל משימה"}</AskBtn></p>}
    </div>}
    {problem && <p role="alert" className="as-err"><Mark kind="error"/><span>{problem}</span></p>}
  </li>;
}
