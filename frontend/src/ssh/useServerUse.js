// What "SSH use" of the SSH settings holds: the server's answers (the option with the last round, and the addresses people
// connect from), the names that are being typed, and every save. The rules are serverUseModel.js, the requests
// api/serverUse.js.
import { useCallback, useEffect, useRef, useState } from "react";
import { serverUseApi } from "../api/serverUse.js";
import { toMillis } from "../api/ssh.js";
import { useLiveReload } from "../api/useLiveReload.js";
import { pollWhileVisible } from "../api/visiblePolling.js";

const NOTHING = { data: null, error: "" }, IDLE = { busy: null, error: "" };
const DOMAINS = ["use", "other", "devices", "removed"];  // the rounds and names, the sign-in keys, the list of servers
const ROUND_MS = 2500;                                   // how often a round that runs is looked at

// open: the part is shown. Without it only the option is read, for the list of parts.
export function useServerUse({ open }) {
  const [use, setUse] = useState(NOTHING), [book, setBook] = useState(NOTHING);
  const [option, setOption] = useState(IDLE), [round, setRound] = useState(IDLE);   // busy: what is being saved now
  const [drafts, setDrafts] = useState({});              // address -> { text, start }: a name that is being typed, and what it was then
  // An answer that was asked for before a save, or before a newer question, never replaces what is shown.
  const turns = useRef({ use: 0, book: 0 });
  const read = useCallback(async (name, load, set) => {
    const turn = ++turns.current[name];
    try { const data = await load(); if (turn === turns.current[name]) set({ data, error: "" }); }
    catch (error) { if (turn === turns.current[name]) set(old => ({ data: old.data, error: error.message })); }
  }, []);
  const keep = (name, set, data) => { turns.current[name]++; set({ data, error: "" }); };
  const refresh = () => Promise.all([read("use", serverUseApi.get, setUse), open && read("book", async () => (await serverUseApi.addresses()).addresses || [], setBook)]);
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => { latest.current(); }, [open]);
  const { during } = useLiveReload(DOMAINS, () => latest.current());

  // The change feed tells when a round ended; how far it is, and that the next one began, is looked up while the part is open.
  const { data } = use, checking = open && !!data?.checking, next = open && data?.enabled && data.can_check && !data.checking ? toMillis(data.next_at) : null;
  useEffect(() => (checking ? pollWhileVisible(() => latest.current(), ROUND_MS) : undefined), [checking]);
  useEffect(() => {
    if (next == null) return undefined;
    const timer = setTimeout(() => { if (!document.hidden) latest.current(); }, Math.min(Math.max(0, next - Date.now()), 3600000) + 1500);
    return () => clearTimeout(timer);
  }, [next]);

  // { enabled } or { interval_minutes }: the answer is the state of the option, so nothing has to be read again.
  async function set(patch) {
    if (option.busy) return;
    setOption({ busy: patch, error: "" }); setRound(IDLE);
    try { keep("use", setUse, await during(() => serverUseApi.set(patch))); setOption(IDLE); }
    catch (error) { setOption({ busy: null, error: error.message }); latest.current(); }
  }
  async function checkAll() {
    if (round.busy) return;
    setRound({ busy: true, error: "" });
    try { await during(serverUseApi.checkAll); await latest.current(); setRound(IDLE); }
    catch (error) { setRound({ busy: null, error: error.message }); latest.current(); }
  }

  const withEntry = entry => setBook(old => ({ data: (old.data || []).map(a => (a.address === entry.address ? entry : a)), error: "" }));
  // seen: the name this page showed when Save was pressed. Somebody else may have typed one a moment ago, so the list is read
  // again first: another name than that is shown, not replaced. The answer: whether it was saved.
  const saveName = (address, name, seen) => during(async () => {
    const list = (await serverUseApi.addresses()).addresses || [], now = list.find(a => a.address === address)?.name ?? "";
    keep("book", setBook, list);
    if (now !== seen && now !== name) return false;
    if (now !== name) { const { address: entry } = await serverUseApi.saveAddress({ address, name }); turns.current.book++; withEntry(entry); }
    return true;
  });
  // The server works out the states again at once, so the last round's result changes too.
  const saveCounts = async (address, counts) => {
    await during(async () => { const { address: entry } = await serverUseApi.saveAddress({ address, counts }); turns.current.book++; withEntry(entry); });
    await latest.current();
  };
  const draft = useCallback((address, value) => setDrafts(({ [address]: _, ...others }) => (value ? { ...others, [address]: value } : others)), []);

  return { use, book, option, round, drafts, draft, set, checkAll, saveName, saveCounts, refresh };
}
