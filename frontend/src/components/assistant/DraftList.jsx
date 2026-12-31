// The drafts of work items the assistant offered in this conversation, the newest answer first. A press opens one to be
// changed and saved; the ones already saved stay here and say so.
import { useId } from "react";
import { priorityLabel } from "../../api/assistant.js";
import { Say } from "./parts.jsx";

export default function DraftList({ drafts, canOperate, onOpen }) {
  const headingId = useId();
  return <section aria-labelledby={headingId}>
    <div className="as-list-head"><h3 id={headingId}>טיוטות עבודה מהשיחה</h3></div>
    {!drafts.length ? <p className="as-empty">אין טיוטות בשיחה הזו. כשהעוזר ממליץ מה לעשות, הטיוטה של ההמלצה מחכה כאן{canOperate ? ", ואפשר לערוך אותה ולשמור כמשימה." : " לקריאה. כדי לשמור אותה כמשימה נדרשת הרשאת Operator."}</p> : <>
      <p className="as-small">{canOperate ? "טיוטה נשמרת כמשימה רק אחרי שפתחת ואישרת אותה." : "צפייה בלבד: נדרשת הרשאת Operator כדי לשמור טיוטה כמשימה."}</p>
      <ul className="as-rows">{drafts.map(d => <li key={d.key}>
        <button type="button" className="as-open" aria-haspopup="dialog" onClick={() => onOpen({ key: d.key, draft: d.draft })}><Say links={false}>{d.draft.title || "(ללא כותרת)"}</Say></button>
        <p className="as-meta">{d.saved && <><b>נשמרה כמשימה</b>, </>}עדיפות {priorityLabel(d.draft.priority)}{d.question && <>, מהשאלה: <Say links={false}>{d.question}</Say></>}</p>
      </li>)}</ul></>}
  </section>;
}
