// The assistant's actions: every proposal shown anywhere in the panel, by id and always in its newest server state, and
// what can be done with one. The panel keeps this hook while it is closed, so a running action is followed to its end.
// Nothing is switched here: executing happens only in ActionConfirmDialog, after the person confirmed there.
import { useEffect, useRef, useState } from "react";
import { configBlockText, consoleTarget, createProposal, dataChangeFinished, displayStatus, getConfig, getProposal, insertAfterId, isDataKind, isFinal, mergeProposal, normalizeProposal,
  proposalRefs, remainingSeconds } from "../../api/assistantActions.js";
import { actionPoller } from "../../api/assistantActionProgress.js";
import { useSteady } from "./parts.jsx";

actionPoller.configure({ fetchProposal: id => getProposal(id) });
if (typeof window !== "undefined") window.addEventListener("dcim-session-expired", () => actionPoller.stopAll("session"));

// onOpenConsole(kvmId, port): App's; it must run inside the click. onDataChanged(): the site's names and places changed.
// onFinished(proposal): an action ended while the panel was closed. placeProposal: the chat hook's.
export default function useAssistantActions({ open, canOperate, devices, onOpenConsole, onDataChanged, onFinished, placeProposal }) {
  const [config, setConfig] = useState(undefined);              // undefined: not read yet, null: there are no actions
  const [proposals, setProposals] = useState({});
  const [created, setCreated] = useState(null);                 // the last one made from another one
  const [version, setVersion] = useState(0);                    // the list of past actions is read again when it changes
  const [, setTick] = useState(0);
  const map = useRef(proposals);                                // as last written: updates come from many places
  const epoch = useRef(0);                                      // another user, the end of the session: late answers are dropped
  const told = useRef(new Set());                               // the changes the site was told about
  const fresh = useRef(null);                                   // created, and not on screen yet
  const latest = useRef(null);
  latest.current = { open, onDataChanged, onFinished };
  const isNow = mine => mine === epoch.current;

  // Read once per user; a server without actions (404) or any failure means no actions in the panel.
  useEffect(() => {
    if (!open || config !== undefined) return;
    const mine = epoch.current;
    getConfig().then(data => { if (isNow(mine)) setConfig(data && typeof data === "object" ? data : null); }, () => { if (isNow(mine)) setConfig(null); });
  }, [open, config]);

  // One proposal, raw or normalized. An older copy never replaces a newer one (mergeProposal).
  function update(raw, mine = epoch.current) {
    const p = isNow(mine) ? normalizeProposal(raw) : null;
    if (!p) return null;
    const before = map.current[p.id], next = mergeProposal(before, p);
    if (next === before) return before;
    map.current = { ...map.current, [p.id]: next };
    setProposals(map.current);
    if (before && before.status !== next.status) setVersion(v => v + 1);
    if (before?.status === "executing" && next.status !== "executing") {
      if (!latest.current.open) latest.current.onFinished?.(next);
      // Power was given back: the action that had switched it off is read again, so it does not offer that once more.
      if (next.restore_of) getProposal(next.restore_of).then(source => update(source, mine)).catch(() => {});
    }
    // Names or places changed: the site's tables are read again, once per proposal and also with the panel closed.
    if (before && isDataKind(next) && dataChangeFinished(before.status, next.status) && !told.current.has(next.id)) {
      told.current.add(next.id);
      try { Promise.resolve(latest.current.onDataChanged?.()).catch(() => {}); } catch { /* the page shows its own failures */ }
    }
    return next;
  }
  const updateNow = useRef(update);
  updateNow.current = update;
  useEffect(() => actionPoller.onAny(state => { if (state?.proposal) updateNow.current(state.proposal); }), []);

  function reset() {
    epoch.current += 1;
    actionPoller.stopAll();
    map.current = {};
    told.current = new Set();
    setProposals({}); setCreated(null); setConfig(undefined);
  }
  useEffect(() => () => { epoch.current += 1; actionPoller.stopAll(); }, []);

  // The proposals of a new answer -> their ids.
  function take(raw) { const list = proposalRefs(raw).proposals; list.forEach(p => update(p)); return list.map(p => p.id); }
  // The ones a stored message refers to: shown again, and those not finished read once more.
  function restore(raw) {
    const { ids, proposals: known } = proposalRefs(raw), mine = epoch.current;
    known.forEach(p => update(p));
    for (const id of ids) {
      if (isFinal(known.find(p => p.id === id)?.status)) continue;
      getProposal(id).then(fresh => update(fresh, mine)).catch(() => {});
    }
    return ids;
  }

  // The server answered that it runs, or that it is done: the shared poller follows it from here.
  function executed(p, mine = epoch.current) {
    const next = update(p, mine);
    if (!next) return;
    actionPoller.update(next);
    setVersion(v => v + 1);
  }
  // A proposal made from another one (its restore, or the same request again) stands right after it.
  async function createFrom(source, request) {
    const mine = epoch.current, p = normalizeProposal(await createProposal(request));
    if (!p || !isNow(mine)) return p;
    fresh.current = p.id;
    update(p, mine);
    placeProposal(source.id, p.id, insertAfterId);
    setCreated(p.id);
    setVersion(v => v + 1);
    return p;
  }
  // The new one takes the focus once, when it is drawn: it is what the person asked for.
  function isFresh(id) { if (fresh.current !== id) return false; fresh.current = null; return true; }

  // Inside the click: only an autologin address of a KVM the site knows, matching the entry (SEC-ACT-18). A port marked
  // in use asks first; the outcome is then a promise.
  function openConsole(entry) {
    if (!canOperate) return "denied";
    const target = consoleTarget(entry, devices);
    if (!target || !onOpenConsole) return "invalid";
    const settle = outcome => (["popup", "inline", "denied", "cancelled"].includes(outcome) ? outcome : "popup");
    const outcome = onOpenConsole(target.deviceId, target.port);
    return typeof outcome?.then === "function" ? outcome.then(settle) : settle(outcome);
  }

  // A past action from the list: known here from now on, and read again when it is not over.
  function peek(raw, { read = true } = {}) {
    const p = update(raw) || normalizeProposal(raw), mine = epoch.current;
    if (read && p && !isFinal(p.status)) getProposal(p.id).then(next => update(next, mine)).catch(() => {});
  }

  // How many wait for this person's decision; counted again when the next one runs out of time.
  const all = Object.values(proposals);
  const left = all.filter(p => p.kind !== "open_console" && p.can_execute && displayStatus(p) === "pending").map(p => remainingSeconds(p));
  const next = left.length ? Math.min(...left.filter(s => s !== null)) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(next)) return undefined;
    const timer = setTimeout(() => setTick(n => n + 1), Math.max(1, next) * 1000 + 200);
    return () => clearTimeout(timer);
  }, [next]);

  const steady = useSteady({ take, restore, reset, update, executed, openConsole, peek, isFresh, epoch: () => epoch.current,
    restoreRun: source => createFrom(source, { kind: "batch_restore", restore_of: source.id }), repropose: source => createFrom(source, source.request) });
  return { ...steady, config, enabled: config?.enabled === true, blockedText: configBlockText(config), proposals, created, version, waiting: left.length, running: all.some(p => p.status === "executing") };
}
