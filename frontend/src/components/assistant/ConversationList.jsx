// The saved conversations: a press opens one, and one can be deleted after a question in its place. chat: useAssistantChat.
import { useEffect, useId, useRef } from "react";
import { errorText, formatAsOf } from "../../api/assistant.js";
import { count } from "./panelModel.js";
import { AskBtn, Loading, Problem, Say, WorkBtn } from "./parts.jsx";

export default function ConversationList({ chat, onOpen }) {
  const { loading, error, list } = chat.saved;
  const headingId = useId(), headingRef = useRef(null), listRef = useRef(null);
  useEffect(() => { chat.loadSaved(); }, []);      // eslint-disable-line react-hooks/exhaustive-deps

  // The line that took its place gets the focus, or the heading.
  async function remove(id, at) {
    if (!(await chat.remove(id))) return;
    requestAnimationFrame(() => { const lines = listRef.current?.querySelectorAll(".as-open") || []; (lines[Math.min(at, lines.length - 1)] || headingRef.current)?.focus(); });
  }

  return <section aria-labelledby={headingId}>
    <div className="as-list-head"><h3 id={headingId} ref={headingRef} tabIndex={-1}>שיחות קודמות</h3><span className="k-sp"/><WorkBtn size="sm" kind="quiet" onClick={chat.loadSaved} busy={loading} doing={list ? "טוען" : ""}>רענון</WorkBtn></div>
    {chat.shared && <p className="as-small">מצב סיסמה משותפת: השיחות משותפות לכל המשתמשים.</p>}
    {error && <Problem onAction={chat.loadSaved} busy={loading}>{errorText(error)}</Problem>}
    {loading && !list && <Loading>טוען שיחות</Loading>}
    {list && !list.length && <p className="as-empty">אין עדיין שיחות שמורות.</p>}
    {list?.length > 0 && <ul ref={listRef} className="as-rows">{list.map((c, i) => <li key={c.id} className="as-row">
      <div>
        {/* While the question stands under it, the title is as wide as the row: a double click on the bin ends here. */}
        <button type="button" className="as-open" aria-current={c.id === chat.conversationId ? "true" : undefined} onClick={e => { if (e.detail < 2) onOpen(c.id); }}><Say links={false}>{c.title}</Say></button>
        <p className="as-meta">{c.id === chat.conversationId && <><b>השיחה הנוכחית</b>, </>}<bdi>{formatAsOf(c.updated_at)}</bdi>{c.message_count != null && <>, {count(c.message_count, "הודעה אחת", "הודעות")}</>}</p>
      </div>
      <AskBtn kind="quiet" size="sm" square icon="trash" question="למחוק?" yes="מחק" onYes={() => remove(c.id, i)} aria-label={`מחק את השיחה: ${c.title}`} title="מחק"/>
    </li>)}</ul>}
  </section>;
}
