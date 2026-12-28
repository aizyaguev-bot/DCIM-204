// The conversation: what the server says about the assistant, the question on its way, the messages on screen and the
// saved conversations. The conversations live on the server, per user; the browser keeps only the id of the last one.
// The panel keeps this hook while it is closed, so a question goes on: Stop, a new conversation, another user and the
// end of the session are what ends it.
import { useEffect, useRef, useState } from "react";
import { ANSWER_MODES, contextKey, DEFAULT_MAX_CHARS, errorText, getConversation, getStatus, isRetryable, knownRacks, listConversations, mergeContext, normalizeAnswer, normalizeConversations,
  normalizeMessages, normalizeSources, rateLimitText, resetConversation, sendMessage, shouldReloadStatus } from "../../api/assistant.js";
import { contextChip, pageContext, questionSize, storedProposals } from "./panelModel.js";

const CONVERSATION_KEY = "dcim-assistant-conversation";
const NO_LIST = { loading: false, error: null, list: null };
const GONE = "השיחה הזו כבר לא קיימת בשרת. לחיצה על \"נסה שוב\" תשלח את השאלה בשיחה חדשה.";

function readConversation(userKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(CONVERSATION_KEY) || "null");
    return saved && saved.user === userKey && typeof saved.id === "string" && saved.id ? saved.id : null;
  } catch { return null; }
}
function writeConversation(userKey, id) {
  try {
    if (id) localStorage.setItem(CONVERSATION_KEY, JSON.stringify({ user: userKey, id }));
    else localStorage.removeItem(CONVERSATION_KEY);
  } catch { /* private mode: not remembered */ }
}

// userKey: whose conversations these are (another account in this browser never sees them); context: App's page and
// selection; link: a ref to { take(raw), restore(raw) } of the actions hook, both raw proposals -> their ids.
export default function useAssistantChat({ open, userKey, context, devices, link }) {
  const [status, setStatus] = useState(undefined);              // undefined: not read yet
  const [statusError, setStatusError] = useState(null);
  const [conversationId, setConversationId] = useState(() => readConversation(userKey));
  const [loadedId, setLoadedId] = useState(null);               // the conversation whose messages are on screen
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [saved, setSaved] = useState(NO_LIST);                  // the list of conversations
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(null);                 // { question, startedAt }
  const [failed, setFailed] = useState(null);                   // { err, question, wait }
  const [rateUntil, setRateUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [extra, setExtra] = useState(null);                     // what a page adds to the context by an event
  const [without, setWithout] = useState(null);                 // the context the person took off the question
  const [savedKeys, setSavedKeys] = useState({});               // the drafts saved from this conversation
  const [notice, setNotice] = useState(null);                   // { text, work }
  const [unread, setUnread] = useState(false);                  // an answer came while the panel was closed

  const epoch = useRef(0);                                      // another conversation: late answers are dropped
  const asking = useRef(null);                                  // the AbortController of the question on its way
  const statusSeq = useRef(0), savedSeq = useRef(0), statusAt = useRef(null);
  const latest = useRef(null);
  latest.current = { status, conversationId, open };

  // ── what the server says about the assistant ── read again when it failed, is over a minute old, or an answer came
  // in another mode than it says (a key was added, the daily budget is used up)
  async function loadStatus() {
    const seq = ++statusSeq.current;
    setStatusError(null);
    try {
      const data = await getStatus();
      if (seq !== statusSeq.current) return;
      statusAt.current = Date.now();
      setStatus(data && typeof data === "object" ? data : {});
    } catch (err) { if (seq === statusSeq.current) setStatusError(err); }
  }
  useEffect(() => {
    if (open && (status === undefined || shouldReloadStatus({ status, statusError, loadedAt: statusAt.current, opened: true }))) loadStatus();
  }, [open]);                                    // eslint-disable-line react-hooks/exhaustive-deps

  // ── one conversation ──
  function clear() {
    epoch.current += 1;
    asking.current?.abort();
    asking.current = null;
    setPending(null); setFailed(null); setMessages([]); setLoadedId(null); setLoadError(null); setLoading(false); setSavedKeys({}); setNotice(null); setUnread(false);
  }
  async function load(id) {
    clear();
    const mine = epoch.current;
    setLoadedId(id); setLoading(true);
    try {
      const data = await getConversation(id);
      if (mine !== epoch.current) return;
      const raw = (Array.isArray(data) ? data : Array.isArray(data?.messages) ? data.messages : []).filter(m => m && typeof m === "object" && !Array.isArray(m) && (m.role === "user" || m.role === "assistant"));
      setMessages(normalizeMessages(data).map((m, i) => {
        const ids = m.role === "assistant" ? link.current?.restore(storedProposals(raw[i])) : null;
        return ids?.length ? { ...m, proposalIds: ids } : m;
      }));
    } catch (err) {
      if (mine !== epoch.current) return;
      if (err.status === 404) { setConversationId(null); setLoadedId(null); setNotice({ text: "השיחה הקודמת כבר לא קיימת בשרת. אפשר להתחיל שיחה חדשה." }); } else setLoadError(err);
    } finally { if (mine === epoch.current) setLoading(false); }
  }
  useEffect(() => { writeConversation(userKey, conversationId); }, [userKey, conversationId]);
  useEffect(() => { if (open && conversationId && loadedId !== conversationId && !pending) load(conversationId); }, [open, conversationId, loadedId, pending]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setUnread(false); }, [open]);

  // ── another user, or the end of the session: nothing of the last one stays ──
  const user = useRef(userKey);
  useEffect(() => {
    if (user.current === userKey) return;
    user.current = userKey;
    clear();
    savedSeq.current += 1;
    setInput(""); setConversationId(readConversation(userKey)); setSaved(NO_LIST);
  }, [userKey]);                                 // eslint-disable-line react-hooks/exhaustive-deps
  function forget() {
    clear();
    statusSeq.current += 1; savedSeq.current += 1; statusAt.current = null;
    writeConversation(userKey, null);
    setInput(""); setConversationId(null); setStatus(undefined); setStatusError(null); setSaved(NO_LIST);
  }
  useEffect(() => () => { epoch.current += 1; statusSeq.current += 1; savedSeq.current += 1; asking.current?.abort(); }, []);

  // ── what a question is about ── a page may add its own selection by an event; a change of App's context ends that
  useEffect(() => {
    const onContext = e => setExtra(e?.detail && typeof e.detail === "object" ? e.detail : null);
    window.addEventListener("dcim-assistant-context", onContext);
    return () => window.removeEventListener("dcim-assistant-context", onContext);
  }, []);
  const page = pageContext(context), pageKey = contextKey(page);
  useEffect(() => { setExtra(null); }, [pageKey]);
  const merged = mergeContext(page, extra, { racks: knownRacks(devices) }), mergedKey = contextKey(merged);
  // What the question field shows is what is sent: no word about a context, no context.
  const asked = merged && mergedKey !== without && contextChip(merged, { devices }) ? merged : null;

  // ── a question ──
  const maxChars = Number.isInteger(status?.limits?.max_chars) && status.limits.max_chars > 0 ? status.limits.max_chars : DEFAULT_MAX_CHARS;
  const notInstalled = statusError?.status === 404;
  const blocked = notInstalled || status?.enabled === false;
  const wait = Math.max(0, Math.ceil((rateUntil - now) / 1000));
  const size = questionSize(input, maxChars);
  const canSend = !pending && !blocked && size.n > 0 && !size.over && wait === 0;
  useEffect(() => {
    if (!pending && rateUntil <= Date.now()) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (!pending && t >= rateUntil) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [pending, rateUntil]);

  async function send(text, { retry = false } = {}) {
    const question = String(text ?? "").trim();
    if (!question || pending || blocked || question.length > maxChars || rateUntil > Date.now()) return;
    const mine = epoch.current, controller = new AbortController();
    asking.current = controller;
    if (!retry) {
      setMessages(list => [...list, { id: `local-${Date.now()}`, role: "user", text: question, created_at: new Date().toISOString() }]);
      setInput("");
    }
    setFailed(null); setNotice(null); setPending({ question, startedAt: Date.now() });
    try {
      const res = await sendMessage({ conversationId: latest.current.conversationId, message: question, context: asked }, { signal: controller.signal });
      if (mine !== epoch.current) return;
      const id = typeof res?.conversation_id === "string" && res.conversation_id ? res.conversation_id : latest.current.conversationId;
      latest.current.conversationId = id;
      setConversationId(id); setLoadedId(id);
      const proposalIds = link.current?.take(res?.action_proposals) || [];
      setMessages(list => [...list, {
        proposalIds, id: res?.message_id ? String(res.message_id) : `local-a-${Date.now()}`, role: "assistant",
        answer: normalizeAnswer(res?.answer), sources: normalizeSources(res?.sources), mode: ANSWER_MODES.includes(res?.mode) ? res.mode : null,
        demo_reason: typeof res?.demo_reason === "string" ? res.demo_reason : null, elapsed_ms: Number.isFinite(res?.elapsed_ms) ? res.elapsed_ms : null, created_at: new Date().toISOString(),
      }]);
      setSaved(s => (s.list ? { ...s, list: null } : s));        // read again when it is shown next
      if (!latest.current.open) setUnread(true);
      if (shouldReloadStatus({ status: latest.current.status, answerMode: res?.mode })) loadStatus();
    } catch (err) {
      if (mine !== epoch.current) return;
      const waits = err.status === 429 ? err.retryAfter || 60 : null;
      if (waits) setRateUntil(Date.now() + waits * 1000);
      if (err.status === 404 && latest.current.conversationId) { latest.current.conversationId = null; setConversationId(null); setLoadedId(null); }
      setFailed({ err, question, wait: waits });
      if (!latest.current.open) setUnread(true);
    } finally {
      if (mine === epoch.current) { setPending(null); if (asking.current === controller) asking.current = null; }
    }
  }
  // "Send" becomes "Stop" in its place: the second press of a double click stops nothing.
  const stop = () => { if (pending && Date.now() - pending.startedAt > 500) asking.current?.abort(); };
  const failure = failed && {
    text: failed.err.status === 404 ? GONE : failed.err.status === 429 ? rateLimitText(failed.wait) : errorText(failed.err),
    again: isRetryable(failed.err) || failed.err.status === 404 ? () => send(failed.question, { retry: true }) : null,
    close: () => setFailed(null),
  };

  // ── the saved conversations ──
  async function loadSaved() {
    const seq = ++savedSeq.current;
    setSaved(s => ({ ...s, loading: true, error: null }));
    try {
      const list = normalizeConversations(await listConversations());
      if (seq === savedSeq.current) setSaved({ loading: false, error: null, list });
    } catch (err) { if (seq === savedSeq.current) setSaved(s => ({ ...s, loading: false, error: err })); }
  }
  function start() { clear(); setConversationId(null); }
  function openConversation(id) { setConversationId(id); if (id !== loadedId || loadError) load(id); }
  // Resolves to true when it is gone.
  async function remove(id) {
    try { await resetConversation(id); } catch (err) { if (err.status !== 404) { setSaved(s => ({ ...s, error: err })); return false; } }
    setSaved(s => ({ ...s, error: null, list: (s.list || []).filter(c => c.id !== id) }));
    if (id === latest.current.conversationId) start();
    setNotice({ text: "השיחה נמחקה." });
    return true;
  }

  // A proposal made from another one stands right after it. false: no message shows that one.
  function placeProposal(sourceId, id, insert) {
    if (!messages.some(m => m.proposalIds?.includes(sourceId))) return false;
    setMessages(list => list.map(m => (m.proposalIds?.includes(sourceId) ? { ...m, proposalIds: insert(m.proposalIds, sourceId, id) } : m)));
    return true;
  }

  return {
    status, statusError, loadStatus, notInstalled, blocked, demo: status?.mode === "demo", shared: status?.legacy_shared_history === true,
    conversationId, messages, loading, loadError, reload: () => load(conversationId), empty: !messages.length && !loading && !loadError && !pending,
    input, setInput, size, maxChars, canSend, wait, pending, elapsed: pending ? Math.max(0, Math.floor((now - pending.startedAt) / 1000)) : 0, failure,
    asked, merged, dropContext: () => setWithout(mergedKey), send, stop,
    saved, loadSaved, start, openConversation, remove, forget, placeProposal,
    savedKeys, keepDraft: (key, item) => setSavedKeys(keys => ({ ...keys, [key]: item || true })), notice, setNotice, unread,
  };
}
