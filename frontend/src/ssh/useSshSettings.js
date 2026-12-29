// What the SSH settings page holds: the server's answers (the status, an Admin's exact settings, the Lab Manager key, the
// log), the changes that are not saved yet, and every save. The rules are settingsModel.js, the requests api/ssh.js.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { httpErrorText, normalizeSessions, sshApi, sshStatusStore } from "../api/ssh";
import { withoutRemoved } from "../api/removedServers.js";
import { useLiveReload } from "../api/useLiveReload.js";
import { useSshStatus } from "../components/SshButton";
import { useRemovedServers } from "../removedServers.jsx";
import { afterModeChange, blockersOf, changesOf, cleanEdits, hasEdits, lastResults, NO_EDITS, payloadOf, refusedLines, savedSettings, serverRows, skippedText, viewOf, withEdit } from "./settingsModel.js";

const NOTHING = { data: null, error: null, loading: false };
const CONFLICT = "These SSH settings changed in another window. The page shows the new values with your changes on top; review and save again.";
const DOMAINS = ["other", "devices", "removed"];        // SSH itself, the names on outlets and ports, removed servers

// Changes that are not saved yet outlive a visit to another page (to correct an address, say), for the same person only.
let parked = { who: "", edits: NO_EDITS };

// who: the signed-in person. withKey, withLog: the part that shows the Lab Manager key, or the log, is open. timeZone: the lab's.
export function useSshSettings({ admin, accountMode, who = "", withKey = false, withLog = false, timeZone, act }) {
  const snapshot = useSshStatus(), live = snapshot.data, revision = live?.config_revision || "";
  const { hidden } = useRemovedServers();
  const [exact, setExact] = useState({ revision: "", data: null });          // an Admin's saved settings, word for word
  const [key, setKey] = useState(NOTHING), [log, setLog] = useState(NOTHING);
  const [edits, setEdits] = useState(() => (admin && parked.who === who ? parked.edits : NO_EDITS));
  const [busy, setBusy] = useState(false), [asked, setAsked] = useState(false);     // asked: Save was pressed with a mistake in it
  const [result, setResult] = useState({});                                  // of the table's save: { error, refused, mode }
  const [setting, setSetting] = useState({ busy: "", kind: "", message: "", error: "" });   // of a setting that is saved by itself
  const [notice, setNotice] = useState("");
  const turns = useRef({ exact: 0, key: 0, log: 0 }), reading = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // The status and the exact settings of the same revision belong together: while a newer one is still being read the page
  // stays on the older pair. Settings that cannot be read leave the status alone.
  const pair = useRef({ status: null, config: null, ready: false });
  if (live && (!admin || !revision || exact.revision === revision)) pair.current = { status: live, config: admin ? exact.data : null, ready: true };
  else if (live && !pair.current.ready) pair.current = { status: live, config: null, ready: false };
  const { status, config, ready } = pair.current;
  const all = useMemo(() => (status?.servers || []).filter(s => s?.key), [status]);
  const shown = useMemo(() => withoutRemoved(all, hidden, s => s.name), [all, hidden]);
  const saved = useMemo(() => savedSettings(status, config), [status, config]);

  // ── reading ──
  const read = useCallback(async (name, load, set) => {
    const turn = ++turns.current[name];
    set(old => ({ ...old, loading: true }));
    try { const data = await load(); if (turn === turns.current[name]) set({ data, error: null, loading: false }); }
    catch (error) { if (turn === turns.current[name]) set(old => ({ data: old.data, error, loading: false })); }
  }, []);
  const readLog = useCallback(() => (admin ? read("log", async () => normalizeSessions(await sshApi.sessions()), setLog) : null), [admin, read]);
  const readExact = useCallback(async of => {
    const turn = ++turns.current.exact, data = await sshApi.config().catch(() => null);
    if (turn === turns.current.exact) setExact({ revision: of, data });
  }, []);
  const keyReady = !!(admin && status?.key_exists && status.installed !== false), wantKey = keyReady && withKey;
  const readKey = useCallback(() => read("key", () => sshApi.key(), setKey), [read]);
  const refresh = useCallback(async () => {
    reading.current++;
    try {
      const others = Promise.all([readLog(), wantKey ? readKey() : null]);
      await sshStatusStore.refresh({ force: true });
      const now = sshStatusStore.getSnapshot();
      if (admin && !now.error && now.data?.config_revision) await readExact(now.data.config_revision);
      await others;
    } finally { reading.current--; }
  }, [admin, readLog, readExact, readKey, wantKey]);
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    latest.current();
    // After a test in the other tab this page shows how it went.
    const seen = () => { if (!document.hidden) latest.current(); };
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);
  const { during } = useLiveReload(DOMAINS, () => latest.current());
  // The log also has what was changed under SSH use, which the settings themselves know nothing of.
  const logOpen = useRef(withLog);
  useEffect(() => { if (withLog && !logOpen.current) readLog(); logOpen.current = withLog; }, [withLog, readLog]);
  useLiveReload(["use"], () => (logOpen.current ? readLog() : null));
  // The status was read by somebody else (a dialog after a conflict) and has a newer revision.
  useEffect(() => { if (admin && revision && exact.revision !== revision && !reading.current) readExact(revision); }, [admin, revision, exact.revision, readExact]);
  useEffect(() => {
    if (wantKey) readKey();
    else if (!keyReady) { turns.current.key++; setKey(NOTHING); }
  }, [wantKey, keyReady, status?.public_key_fingerprint, readKey]);

  // ── changes that are not saved yet ──
  const now = useRef({});
  now.current = { saved, all, shown, edits, status };
  useEffect(() => { parked = { who, edits }; }, [who, edits]);
  useEffect(() => {
    if (!ready || !hasEdits(now.current.edits)) return;
    const change = afterModeChange(saved, now.current.edits, all);
    if (change) { setEdits(change.edits); setAsked(false); if (change.said) setResult({ error: change.said, mode: true }); }
    else setEdits(old => cleanEdits(saved, old, all));
  }, [ready, saved, all]);
  const clearSetting = useCallback(() => setSetting(old => (old.busy || !old.kind ? old : { busy: "", kind: "", message: "", error: "" })), []);
  const edit = useCallback((server, patch) => { setResult({}); clearSetting(); setEdits(old => withEdit(now.current.saved, old, now.current.all, server, patch)); }, [clearSetting]);
  const discard = useCallback(() => { setEdits(NO_EDITS); setAsked(false); setResult({}); }, []);
  const dirty = hasEdits(edits), view = useMemo(() => viewOf(saved, edits, all), [saved, edits, all]);
  const check = useMemo(() => (dirty ? payloadOf(saved, edits, all, shown) : { ok: true, errors: {} }), [dirty, saved, edits, all, shown]);
  const results = useMemo(() => lastResults(log.data, { timeZone }), [log.data, timeZone]);
  const rows = useMemo(() => serverRows({ servers: shown, saved, view, results, errors: check.errors }), [shown, saved, view, results, check]);

  // The whole table in one request, with the revision it was made from. Somebody saved in between: their values are read,
  // these changes stay on top of them.
  async function save() {
    const { saved: from, all: servers, shown: here, edits: mine, status: seen } = now.current;
    if (!hasEdits(mine) || busy || setting.busy || !ready) return false;
    const { ok, payload } = payloadOf(from, mine, servers, here);
    if (!ok) { setAsked(true); setResult({ error: "Fix the highlighted fields." }); return false; }
    setBusy(true); setResult({});
    try {
      const answer = await during(() => sshApi.saveConfig(payload, seen.config_revision));
      parked = { who, edits: NO_EDITS };
      await refresh();
      setEdits(NO_EDITS); setAsked(false);
      const refused = refusedLines(answer?.skipped);
      if (mounted.current) setResult(refused.length ? { refused } : {});
      act.toast("SSH settings saved.");
    } catch (error) {
      if (error.status === 409 || error.status === 412) { await refresh(); setResult(old => (old.mode ? old : { error: CONFLICT })); }
      else { if (error.status === 400) refresh(); setResult({ error: httpErrorText(error, { accountMode }) }); }
    } finally { setBusy(false); }
    return true;
  }
  // One setting on its own (the sign-in keys, "Allow every server"): only that field is sent, so neither it nor the table
  // can undo the other.
  async function saveSetting(kind, patch, said) {
    if (setting.busy || busy) return;
    setSetting({ busy: kind, kind, message: "", error: "" });
    try {
      const answer = await during(() => sshApi.saveConfig(patch, now.current.status?.config_revision));
      await refresh();
      setSetting({ busy: "", kind, message: said + skippedText(answer?.skipped), error: "" });
    } catch (error) {
      if (error.status === 409 || error.status === 412) await refresh();
      setSetting({ busy: "", kind, message: "", error: httpErrorText(error, { accountMode }) });
    }
  }

  return {
    status, config, ready, saved, source: saved.source, servers: shown, rows, results, view, edits, dirty, errors: check.errors, asked, busy, result, setting, notice, log, key, keyReady,
    blockers: useMemo(() => blockersOf({ status, config, protocol: window.location.protocol, admin }), [status, config, admin]),
    changes: useMemo(() => changesOf(saved, edits, all), [saved, edits, all]),
    error: snapshot.error ? httpErrorText(snapshot.error, { accountMode }) : "", loading: snapshot.loading || log.loading,
    edit, discard, save, saveSetting, refresh, readKey, readLog, setNotice, gotKey: data => { turns.current.key++; setKey({ data, error: null, loading: false }); }, clearSetting,
  };
}
