// The past actions (the panel's "פעולות" view): the last 20 the server lets this person see, their own and for an Admin
// everybody's. A line opens to the whole of it: a proposal that still waits is confirmed or cancelled right here, a
// finished one shows its results. A list read before a newer answer of the poller never replaces it.
import { useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { formatAsOf } from "../../api/assistant.js";
import { listProposals, normalizeProposal } from "../../api/assistantActions.js";
import { actionPoller, HISTORY_LIMIT, HISTORY_TEXT, historyErrorText, historyRetryable, historyRow, mergeHistory, normalizeHistory, pickNewer, progressInfo, proposalId } from "../../api/assistantActionProgress.js";
import { cx } from "../../ui/kit.jsx";
import { Bar } from "./ActionProgress.jsx";
import ActionProposalCard, { statusTone } from "./ActionProposalCard.jsx";
import { buttonText } from "./panelModel.js";
import { ActionsContext, Loading, Problem, Say, WorkBtn } from "./parts.jsx";

function Row({ item, proposal, open, onToggle }) {
  const base = useId(), button = useRef(null);
  const row = historyRow(item), progress = progressInfo(item);
  return <li>
    <div className="as-row">
      <div>
        <button ref={button} type="button" className="as-open" aria-expanded={open} aria-controls={open ? `${base}-more` : undefined} onClick={onToggle}><span id={`${base}-title`}><Say links={false}>{row.title}</Say></span></button>
        <p className="as-meta">על ידי <bdi dir="auto">{row.by}</bdi>, <bdi>{formatAsOf(row.createdAt)}</bdi>{row.progress && progress.total !== 1 && <>, <Say links={false}>{row.progress}</Say></>}</p>
      </div>
      <span className="as-state" data-tone={statusTone(row.status)}>{buttonText(row.chip.label)}</span>
    </div>
    {row.running && !open && <Bar progress={progress} label={`התקדמות: ${row.title}`}/>}
    {open && proposal && <div id={`${base}-more`}><ActionProposalCard proposal={proposal} row={{ ref: button, id: `${base}-title` }}/></div>}
  </li>;
}

export default function ActionHistory() {
  const { proposals, version, created, peek } = useContext(ActionsContext);
  const headingId = useId();
  const [items, setItems] = useState(null);                       // null: not read yet
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);                       // { text, retry }
  const [open, setOpen] = useState(() => new Set(created ? [created] : []));
  const seq = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const load = useCallback(async () => {
    const mine = ++seq.current, isNow = () => mounted.current && mine === seq.current;
    setLoading(true); setError(null);
    try {
      const fresh = mergeHistory(normalizeHistory(await listProposals(HISTORY_LIMIT)), id => actionPoller.get(id)?.proposal || null);
      if (!isNow()) return;
      setItems(list => { const known = new Map((list || []).map(x => [proposalId(x), x])); return fresh.map(x => pickNewer(known.get(proposalId(x)) || null, x)); });
      fresh.filter(x => x.status === "pending").forEach(x => peek(x, { read: false }));      // counted on the view's button
    } catch (err) { if (isNow()) setError({ text: historyErrorText(err), retry: historyRetryable(err) }); } finally { if (isNow()) setLoading(false); }
  }, [peek]);
  useEffect(() => { load(); }, [load, version]);
  // One made from another one (its restore, the same request again) opens by itself.
  useEffect(() => { if (created) setOpen(ids => new Set(ids).add(created)); }, [created]);

  // Whatever the poller learns about one of them, from any place, is shown here.
  useEffect(() => actionPoller.onAny(state => {
    if (!state?.proposal) return;
    setItems(list => {
      const at = list ? list.findIndex(x => proposalId(x) === state.id) : -1, next = at < 0 ? null : pickNewer(list[at], state.proposal);
      return !next || next === list[at] ? list : list.map((x, i) => (i === at ? next : x));
    });
  }), []);
  // The running ones are asked about every 2 s while this is shown; later the poller goes on more slowly by itself.
  const running = (items || []).filter(x => x.status === "executing"), runningKey = running.map(proposalId).join(",");
  useEffect(() => {
    const offs = running.map(p => actionPoller.watch(p, () => {}));
    return () => offs.forEach(off => off());
  }, [runningKey]);                              // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(item, id) {
    if (!open.has(id)) peek(item);
    setOpen(ids => { const next = new Set(ids); if (!next.delete(id)) next.add(id); return next; });
  }

  return <section aria-labelledby={headingId}>
    <div className="as-list-head"><h3 id={headingId}>{HISTORY_TEXT.heading}</h3><span className="k-sp"/><WorkBtn size="sm" kind="quiet" onClick={load} busy={loading} doing={items ? "טוען" : ""}>{HISTORY_TEXT.refresh}</WorkBtn></div>
    {error && <Problem tone={error.retry ? "bad" : "warn"} onAction={error.retry ? load : null} busy={loading}>{items ? `לא ניתן לרענן את הרשימה; מוצגת הרשימה האחרונה שנטענה. ${error.text}` : error.text}</Problem>}
    {!items && !error && <Loading>טוען פעולות</Loading>}
    {items && !items.length && <p className="as-empty">{HISTORY_TEXT.empty}</p>}
    {items?.length > 0 && <ul className={cx("as-rows", "as-past")}>{items.map(item => {
      const id = proposalId(item);
      return <Row key={id} item={item} proposal={proposals[id] || normalizeProposal(item)} open={open.has(id)} onToggle={() => toggle(item, id)}/>;
    })}</ul>}
  </section>;
}
