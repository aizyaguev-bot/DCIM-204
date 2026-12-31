// The lab assistant's panel: beside the page under the bar, the whole screen on a phone (Hebrew, right to left). App.jsx
// holds its open state and the bar has its button; App also gives it the page and the selection a question is about
// (context), the site's PDUs and KVMs (devices), and the ways out of it: navigate = goTo(tab, { target }), openDetail,
// onOpenConsole(kvmId, port), onDataChanged. Conversations, proposals and work items live on the server, per user.
// This part stays while the panel is closed, so an answer, or an action that runs, is followed to its end: the bar's
// button shows it, and an action that ended is said in a toast.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAccounts } from "../../accounts.jsx";
import { errorText, sourceStatusLabel } from "../../api/assistant.js";
import { summarizeResult } from "../../api/assistantActionProgress.js";
import { dataResultView, isDataKind } from "../../api/assistantActions.js";
import { answerToSpeech } from "../../api/speech.js";
import { buildMap } from "../../map/mapModel.js";
import { Btn, IconBtn, Mark } from "../../ui/kit.jsx";
import { useLabData, useLabWindow } from "../../window/labWindowContext.js";
import ActionHistory from "./ActionHistory.jsx";
import AnswerView from "./AnswerView.jsx";
import Composer from "./Composer.jsx";
import ConversationList from "./ConversationList.jsx";
import DraftEditor from "./DraftEditor.jsx";
import DraftList from "./DraftList.jsx";
import { closedMark, contextChip, isolated, knownThings, nameFinder, offeredDrafts, suggestions, textDir } from "./panelModel.js";
import { ActionsContext, Fold, LabContext, Loading, Problem, Say, ThingsContext, useSteady } from "./parts.jsx";
import useAssistantActions from "./useAssistantActions.js";
import useAssistantChat from "./useAssistantChat.js";
import useAssistantFrame, { EscapeContext } from "./useAssistantFrame.js";
import useWorkItems from "./useWorkItems.js";
import WorkItemsList from "./WorkItemsList.jsx";
import "./assistant.css";

export default function AssistantPanel({ open, onOpenChange, context, navigate, openDetail, devices, onOpenConsole, onDataChanged }) {
  const { mode, user, canOperate, canAdmin } = useAccounts();
  const { act } = useLabWindow();
  const userKey = mode === "accounts" ? `user:${user?.username ?? ""}` : "legacy";
  const [draft, setDraft] = useState(null);                       // { key, draft }: open in the editor
  const panelRef = useRef(null), inputRef = useRef(null), link = useRef(null);

  const frame = useAssistantFrame({ open, onOpenChange, tab: context?.tab, panelRef, inputRef });
  const chat = useAssistantChat({ open: frame.shown, userKey, context, devices, link });
  const actions = useAssistantActions({
    open: frame.shown, canOperate, devices, onDataChanged, placeProposal: chat.placeProposal,
    onOpenConsole: onOpenConsole && ((id, port) => { const outcome = onOpenConsole(id, port); return typeof outcome?.then === "function" ? outcome.then(frame.coverBy) : frame.coverBy(outcome); }),
    onFinished: p => { const end = isDataKind(p) ? dataResultView(p) : summarizeResult(p); if (end) act.toast?.(isolated(`${p.title_he}: ${end.text}`), { tone: end.tone === "ok" ? "ok" : "error" }); },
  });
  link.current = { take: actions.take, restore: actions.restore };
  const work = useWorkItems({ open: frame.shown });

  // Nothing of one user, or of a session that ended, stays for the next.
  const leave = useRef(null);
  leave.current = ended => {
    if (ended) { chat.forget(); onOpenChange(false); }
    actions.reset(); work.clear(); setDraft(null);
  };
  const was = useRef(userKey);
  useEffect(() => { if (was.current !== userKey) { was.current = userKey; leave.current(false); } }, [userKey]);
  useEffect(() => {
    const end = () => leave.current(true);
    window.addEventListener("dcim-session-expired", end);
    return () => window.removeEventListener("dcim-session-expired", end);
  }, []);

  // While it is closed the bar's button says what goes on (assistant.css draws it, the line below says it).
  const mark = closedMark({ open: frame.shown, pending: !!chat.pending, running: actions.running, unread: chat.unread });
  useEffect(() => {
    const root = document.documentElement;
    if (mark) root.dataset.assistantMark = mark; else delete root.dataset.assistantMark;
    return () => { delete root.dataset.assistantMark; };
  }, [mark]);

  return <>
    <p role="status" dir="rtl" lang="he" className="k-sr">{!mark ? "" : actions.running ? "פעולה בביצוע" : chat.pending ? "תשובה בהכנה" : "התשובה של עוזר המעבדה מוכנה"}</p>
    {frame.shown && <EscapeContext.Provider value={frame.escapes}>
      <Panel {...{ frame, chat, actions, work, context, navigate, openDetail, devices, act, canOperate, canAdmin, panelRef, inputRef, onDraft: setDraft }} onClose={() => onOpenChange(false)}/>
    </EscapeContext.Provider>}
    {draft && <DraftEditor key={draft.key} draft={draft.draft} conversationId={chat.conversationId || undefined} onCancel={() => setDraft(null)}
      onSaved={item => { setDraft(null); chat.keepDraft(draft.key, item); chat.setNotice({ text: `המשימה "${item?.title || draft.draft.title}" נשמרה.`, work: true }); }}/>}
  </>;
}

function Panel({ frame, chat, actions, work, context, navigate, openDetail, devices, act, canOperate, canAdmin, panelRef, inputRef, onDraft, onClose }) {
  const base = useId(), tabRefs = useRef({}), place = useRef({});            // place: where the conversation was read, while another view is looked at
  const [tab, setTab] = useState("chat");                         // chat | drafts | work | actions
  const [past, setPast] = useState(false);                        // the saved conversations stand in place of the open one
  const { data, ready, can } = useLabData("all");
  const lab = useMemo(() => (ready ? buildMap(data, { operate: can.operate }) : null), [data, ready, can.operate]);

  // ── the names that open something ── the same find() as long as the names are the same: a long conversation is not
  // drawn again at every reading of the lab
  const things = useMemo(() => knownThings({ lab, devices }), [lab, devices]);
  const thingsKey = [...things].map(([name, t]) => `${name}\t${t.kind}\t${t.id}`).join("\n");
  const find = useMemo(() => nameFinder(things), [thingsKey]);    // eslint-disable-line react-hooks/exhaustive-deps
  const { open: openThing, draft: openDraft } = useSteady({
    open: thing => frame.leaveTo(() => {
      const target = { kind: thing.kind, id: thing.id };
      if (thing.kind === "pdu" || thing.kind === "kvm") openDetail(target);
      else if (context?.tab === "lab") act.open(target);
      else navigate("lab", { target });
    }),
    draft: onDraft,
  });
  const thingsValue = useMemo(() => ({ find, open: openThing }), [find, openThing]);
  const labValue = useMemo(() => ({ lab, devices }), [lab, devices]);
  const actionsValue = useMemo(() => ({ ...actions, devices, canOperate, canAdmin }), [actions.proposals, actions.config, actions.version, actions.created, devices, canOperate, canAdmin]);      // eslint-disable-line react-hooks/exhaustive-deps

  // ── the four things it holds ──
  const drafts = useMemo(() => offeredDrafts(chat.messages, { savedKeys: chat.savedKeys, items: work.items, conversationId: chat.conversationId }), [chat.messages, chat.savedKeys, work.items, chat.conversationId]);
  const tabs = [["chat", "שיחה", 0], ["drafts", "טיוטות", drafts.filter(d => !d.saved).length], ["work", "משימות עבודה", work.openCount], actions.enabled && canOperate && ["actions", "פעולות", actions.waiting]].filter(Boolean);
  const at = tabs.some(([id]) => id === tab) ? tab : "chat";
  const { notice, setNotice } = chat;
  // What was just done is said in the view the person is in, and is over with it.
  const show = id => { setTab(id); setPast(false); setNotice(null); };
  function onTabKey(e) {
    const i = tabs.findIndex(([id]) => id === at), next = { ArrowLeft: i + 1, ArrowRight: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const [id] = tabs[(next + tabs.length) % tabs.length];
    show(id);
    tabRefs.current[id]?.focus();
  }
  function startNew() { chat.start(); show("chat"); requestAnimationFrame(frame.focusIn); }
  function openConversation(id) { setNotice(null); chat.openConversation(id); setPast(false); requestAnimationFrame(frame.rest); }

  const chip = contextChip(chat.asked, { lab, devices });
  const said = <div role="status" className="as-said">{notice && <div className="as-notice"><p><Say links={false}>{notice.text}</Say></p>{notice.work && at !== "work" && <Btn size="sm" onClick={() => show("work")}>הצג משימות עבודה</Btn>}<IconBtn kind="quiet" size="sm" icon="close" label="סגור הודעה" onClick={() => setNotice(null)}/></div>}</div>;
  return <aside id="assistant-panel" data-assistant-panel="" ref={panelRef} className="as" dir="rtl" lang="he" tabIndex={-1} aria-labelledby={`${base}-title`}
    role={frame.sheet ? "dialog" : "complementary"} aria-modal={frame.sheet && !frame.under ? "true" : undefined} data-sheet={frame.sheet ? "" : undefined} data-under={frame.under ? "" : undefined} inert={frame.under ? "" : undefined}>
    <header className="as-top">
      <div className="as-head">
        <h2 id={`${base}-title`}>עוזר המעבדה</h2>
        {chat.demo && !chat.blocked && <span className="as-flag">הדגמה</span>}
        <span className="k-sp"/>
        <Btn kind="quiet" size="sm" icon="history" className="as-word" aria-pressed={past} onClick={() => { show("chat"); setPast(!past || at !== "chat"); }}><span>שיחות קודמות</span></Btn>
        <Btn kind="quiet" size="sm" icon="plus" className="as-word" onClick={startNew} disabled={!chat.messages.length && !chat.conversationId && !chat.pending && !chat.failure}><span>שיחה חדשה</span></Btn>
        <IconBtn kind="quiet" size="sm" icon="close" label="סגור את עוזר המעבדה" title="סגירה (Esc)" onClick={onClose}/>
      </div>
      <div role="tablist" aria-label="תצוגות העוזר" className="as-tabs" onKeyDown={onTabKey}>
        {tabs.map(([id, label, n]) => <button key={id} ref={el => { tabRefs.current[id] = el; }} type="button" role="tab" id={`${base}-tab-${id}`} className="k-tg" aria-selected={at === id} aria-controls={at === id ? `${base}-view` : undefined}
          tabIndex={at === id ? 0 : -1} onClick={() => show(id)}>{label}{n > 0 && <b>{n}</b>}{id === "actions" && actions.running && <><i className="as-run"/><span className="k-sr">(פעולה בביצוע)</span></>}</button>)}
      </div>
    </header>
    <div className="as-says">
      {chat.statusError && <Problem onAction={chat.loadStatus}>{chat.notInstalled ? "העוזר אינו מותקן בשרת הזה. נדרש עדכון של גרסת השרת." : `לא ניתן לבדוק את מצב העוזר: ${errorText(chat.statusError)}`}</Problem>}
      {chat.status?.enabled === false && <Problem tone="warn">העוזר כבוי בהגדרות השרת.</Problem>}
      {at === "actions" && actions.blockedText && <Problem tone="warn" live="note">{actions.blockedText}</Problem>}
    </div>
    <ThingsContext.Provider value={thingsValue}><LabContext.Provider value={labValue}><ActionsContext.Provider value={actionsValue}>
      <div role="tabpanel" id={`${base}-view`} aria-labelledby={`${base}-tab-${at}`} className="as-view">
        {at === "chat" && !past ? <Chat use={data?.use?.enabled === true} chat={chat} chip={chip} place={place.current} inputRef={inputRef} onDraft={openDraft} said={said}/>
          : <><div className="as-scroll">
            {at === "chat" ? <ConversationList chat={chat} onOpen={openConversation}/>
              : at === "drafts" ? <DraftList drafts={drafts} canOperate={canOperate} onOpen={openDraft}/>
              : at === "work" ? <WorkItemsList work={work} canOperate={canOperate}/> : <ActionHistory/>}
          </div>{said}</>}
      </div>
    </ActionsContext.Provider></LabContext.Provider></ThingsContext.Provider>
  </aside>;
}

// ── the conversation ──
function Chat({ chat, chip, use, place, inputRef, onDraft, said }) {
  const { messages, pending, failure, loading, loadError, wait } = chat;
  const logRef = useRef(null);
  const last = messages[messages.length - 1], failed = !!failure;
  // A new answer is read from its question on; while one is on its way, or after a failure, the end is what matters.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || !last) return;
    if (place.id === last.id && place.count === messages.length && !pending && !failed) { log.scrollTop = place.top; return; }
    const list = log.querySelectorAll("[data-message]"), answer = list[list.length - 1], question = list[list.length - 2];
    if (pending || failed || answer?.dataset.role !== "assistant") { log.scrollTop = log.scrollHeight; return; }
    const from = question?.dataset.role === "user" && question.offsetHeight < log.clientHeight / 4 ? question : answer;
    log.scrollTop += from.getBoundingClientRect().top - log.getBoundingClientRect().top - 12;
  }, [last?.id, messages.length, !!pending, failed]);             // eslint-disable-line react-hooks/exhaustive-deps
  const onScroll = e => { Object.assign(place, { id: last?.id ?? null, count: messages.length, top: e.currentTarget.scrollTop }); };
  const speakText = useMemo(() => { const said = [...messages].reverse().find(m => m.role === "assistant"); return said ? answerToSpeech(said.answer) : ""; }, [messages]);

  return <>
    <div ref={logRef} role="log" aria-live="polite" aria-relevant="additions" aria-label="השיחה עם העוזר" aria-busy={!!pending || loading} className="as-scroll" onScroll={onScroll}>
      {loading && <Loading>טוען את השיחה</Loading>}
      {loadError && <Problem onAction={chat.reload}>{`השיחה לא נטענה: ${errorText(loadError)}`}</Problem>}
      {chat.empty && !chat.blocked && <Hello chat={chat} chip={chip} use={use}/>}
      {messages.map(m => (m.role === "user"
        ? <div key={m.id} data-message="" data-role="user" className="as-q" dir={textDir(m.text)}><span className="k-sr">השאלה שלך: </span><Say links={false}>{m.text}</Say></div>
        : <article key={m.id} data-message="" data-role="assistant" aria-label="תשובת העוזר"><AnswerView message={m} savedKeys={chat.savedKeys} onDraft={onDraft}/></article>))}
      {pending && <Loading>קורא את נתוני המעבדה <small aria-hidden="true">{chat.elapsed} שנ׳</small></Loading>}
      {failure && <Problem action={wait ? `נסה שוב (${wait})` : "נסה שוב"} onAction={failure.again} busy={!!pending || wait > 0} onClose={failure.close}>{failure.text}</Problem>}
    </div>
    {said}
    <Composer chat={chat} chip={chip} inputRef={inputRef} speakText={speakText}/>
  </>;
}

function Hello({ chat, chip, use }) {
  const sources = Array.isArray(chat.status?.sources) ? chat.status.sources : [];
  return <div className="as-hello">
    <p>שאל בעברית על מצב המעבדה: תקלות, ציוד מושפע, קיבולת ותחזוקה. כל תשובה מבוססת על נתוני המערכת ומציינת מקורות וזמני עדכון.</p>
    <p>העוזר קורא נתונים בלבד. הוא אינו מפעיל ציוד ואינו שומר משימות בלי אישורך.</p>
    <div className="as-tries" role="group" aria-label="שאלות לדוגמה">{suggestions(chip, use).map(q => <button key={q} type="button" disabled={chat.wait > 0} onClick={() => chat.send(q)}><Say links={false}>{q}</Say></button>)}</div>
    {sources.length > 0 && <Fold title={`מקורות הנתונים של העוזר (${sources.length})`}><ul className="as-sources">{sources.map((s, i) => <li key={i}><Mark kind={s?.status === "ok" ? "up" : "error"}/><div><b><bdi dir="auto">{String(s?.name ?? "")}</bdi></b> <span data-tone={s?.status === "ok" ? undefined : "warn"}>{sourceStatusLabel(s?.status)}</span>
      {s?.note && <small><bdi dir="auto">{String(s.note)}</bdi></small>}</div></li>)}</ul></Fold>}
  </div>;
}
