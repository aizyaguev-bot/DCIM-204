// The in-app question before any power switch (never window.confirm), opened by server/useServerPower.js: which server,
// which outlets of which PDU, what each is now and what happens to it. Cancel has the focus. A server with several feeds
// can be switched whole or by one feed; feeds that disagree (action null) get both buttons. When the server loses its
// power, it says whom that cuts off: somebody on its console, its owner, who it was given to, who is connected over SSH. The PDUs are read again right before the switch: an
// outlet that was renamed or switched elsewhere in the last moment switches nothing. When an outlet fails, the dialog
// stays and says what happened to each. Words: powerText.js; which outlets and why not: serverPower.js.
import { useRef, useState } from "react";
import { api } from "../../api/client.js";
import DialogFrame from "../../server/DialogFrame.jsx";
import { plain, refusalWords } from "../../server/serverText.js";
import SshNotice, { StartNotices } from "../../server/SshNotice.jsx";
import { Btn, Mark } from "../../ui/kit.jsx";
import { changedMeanwhile, CONSEQUENCE, feedChange, feedName, feedStays, feedTitle, noticeWords, outletName, outletNote, resultTitle, resultWords, scopeNote } from "./powerText.js";
import { planServerPower, powerErrorText, serverDisplayName, otherFeeds } from "./serverPower.js";

const TITLE = { on: "Power on", off: "Power off", cycle: "Power cycle" };
const BUSY = { on: "Powering on", off: "Powering off", cycle: "Power cycling" };
// The action buttons only work once the dialog has been on screen for ARM_MS and a pointer or key press started inside
// it: the second click of a double click (or a double tap) on a row switch lands on the button that appears under the
// pointer, and must never switch a server off.
export const ARM_MS = 400;

async function readNow(targets) {
  const ids = [...new Set(targets.map(t => t.pduId))];
  const readings = await Promise.all(ids.map(id => api.getPduStatus(id)));
  return Object.fromEntries(ids.map((id, i) => [id, readings[i]]));
}

const Feed = ({ feed, server, what, ...rest }) => <li className="power-feed" {...rest}>
  <span><b dir="auto">{outletName(feed)}</b>{outletNote(feed, server) && <small dir="auto">{outletNote(feed, server)}</small>}</span><span dir="auto">{what}</span></li>;

// onConfirm({ action, scope, feedId, plan }) resolves to one result per feed ({ ok, error?, notAttempted? }) or throws
// when the outlet mapping changed meanwhile. onClose(done, results, action, scope): done is true after an all-ok switch.
// inUse, owners: somebody has its console open; whose server it is. lab: useLabWindow()'s value, for who else has it (SshNotice).
export default function PowerConfirmDialog({ serverName, group, action, scope: initialScope = "server", feedId = null,
  allowScopeChoice = false, inUse = false, owners = [], lab = null, onConfirm, onClose }) {
  const [scope, setScope] = useState(action === "cycle" ? "feed" : initialScope);
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);   // { results: [], error: "" }
  const busyRef = useRef(false);
  const cancelRef = useRef(null);
  const openedAt = useRef(null);
  if (openedAt.current === null) openedAt.current = performance.now();
  const touched = useRef(false);
  const mark = () => { touched.current = true; };
  function armed(e) {
    if (!touched.current || e.detail > 1) return false;
    const now = performance.now();
    const at = e.timeStamp > 0 && e.timeStamp <= now + 1000 ? e.timeStamp : now;
    return at - openedAt.current >= ARM_MS;
  }

  const feed = group?.feeds.find(f => f.id === feedId) || null;
  const multi = (group?.feeds.length || 0) > 1;
  const server = serverDisplayName(serverName);
  const choice = allowScopeChoice && action !== "cycle" && feed && multi;
  const actions = action ? [action] : ["on", "off"];
  const scopeOf = a => (a === "cycle" ? "feed" : scope);
  const plans = Object.fromEntries(actions.map(a => [a, planServerPower(group, a, scopeOf(a), feedId)]));
  const feedOnly = a => scopeOf(a) === "feed" && multi && !!feed;
  // Off / Cycle of one feed while another feed is on leaves the server running: it does not lose its power then.
  const losesPower = a => !plans[a].disabledReason && (!feedOnly(a) || !otherFeeds(group, feedId).powered.length);
  const both = { on: scope === "feed" ? "Power on this feed" : "Power on all feeds", off: scope === "feed" ? "Power off this feed" : "Power off all feeds" };
  const loses = actions.find(a => CONSEQUENCE[a] && losesPower(a)), notice = loses && noticeWords({ inUse, owners });

  async function confirm(a, e) {
    if (busyRef.current || !armed(e)) return;
    const plan = plans[a];
    if (plan.disabledReason) return;
    busyRef.current = true; setBusy(a);
    try {
      const changed = changedMeanwhile(plan.targets, await readNow(plan.targets));
      if (changed) throw new Error(changed);
      const results = await onConfirm({ action: a, scope: scopeOf(a), feedId, plan });
      if ((results || []).every(r => r.ok)) { busyRef.current = false; onClose(true, results, a, scopeOf(a)); return; }
      setResult({ results, error: "" });
    } catch (err) {
      setResult({ results: [], error: plain(powerErrorText(err)) });
    } finally {
      busyRef.current = false; setBusy(null);
    }
    requestAnimationFrame(() => cancelRef.current?.focus());
  }

  const frame = { "data-dialog": "power", role: "alertdialog", initialRef: cancelRef, busyRef, onClose: () => onClose(false), onPointerDownCapture: mark, onKeyDownCapture: mark };
  if (result) return <DialogFrame {...frame} title={resultTitle(result)} sub={<bdi>{server}</bdi>} actions={<Btn ref={cancelRef} onClick={() => onClose(false)}>Close</Btn>}>
    <div role="alert" className="power-result">
      {result.error && <p dir="auto">{result.error}</p>}
      {result.results.length > 0 && <ul className="power-feeds">{result.results.map(r => <Feed key={`${r.pduId}:${r.outlet}`} feed={r} server={server} data-ok={r.ok ? "" : undefined}
        what={<><Mark kind={r.ok ? "up" : r.notAttempted ? "none" : "down"}/>{plain(resultWords(r))}</>}/>)}</ul>}
    </div>
  </DialogFrame>;
  return <DialogFrame {...frame}
    title={!action ? <>Power <bdi>{server}</bdi></> : feedOnly(action) ? feedTitle(TITLE[action], feed, server) : <>{TITLE[action]} <bdi>{server}</bdi>?</>}
    actions={<>
      <Btn ref={cancelRef} disabled={!!busy} onClick={() => onClose(false)}>Cancel</Btn>
      {actions.map(a => <Btn key={a} kind={a === "on" ? "go" : "danger"} className="power-confirm" data-action={a}
        disabled={!!busy || (!!plans[a].disabledReason && !plans[a].noop)} aria-disabled={plans[a].noop ? "true" : undefined}
        onClick={e => confirm(a, e)}>{busy === a ? BUSY[a] : action ? TITLE[a] : both[a]}</Btn>)}
    </>}>
    {choice && <fieldset className="power-scope" disabled={!!busy}>
      <legend className="k-sr">What to switch</legend>
      <label className="dlg-check"><input type="radio" name="power-scope" checked={scope === "server"} onChange={() => setScope("server")}/>Whole server, {group.feeds.length} feeds</label>
      <label className="dlg-check"><input type="radio" name="power-scope" checked={scope === "feed"} onChange={() => setScope("feed")}/><span>Only this feed, <bdi>{feedName(feed, server)}</bdi></span></label>
    </fieldset>}
    {actions.map(a => {
      const plan = plans[a], note = !plan.disabledReason && feedOnly(a) ? scopeNote(server, group, feedId, a) : null;
      return <div key={a} className="power-plan" data-plan={a}>
        {!action && <h3 className="power-plan-title">{both[a]}</h3>}
        {plan.targets.length + plan.skipped.length > 0 && <ul className="power-feeds">
          {plan.targets.map(f => <Feed key={f.id} feed={f} server={server} what={feedChange(f, a)}/>)}
          {plan.skipped.map(s => <Feed key={s.feed.id} feed={s.feed} server={server} what={feedStays(s.feed)} data-skipped=""/>)}</ul>}
        {plan.noop ? <p dir="auto" className="power-noop">{plan.disabledReason}</p>
          : plan.disabledReason ? <p role="alert" dir="auto" className="dlg-note" data-tone="bad">{plain(refusalWords(plan.disabledReason))}</p>
          : note && <p dir="auto" className={note.last ? "power-consequence" : "power-note"} data-last-feed={note.last ? "" : undefined}>{note.text}</p>}
      </div>;
    })}
    {loses && <p className="power-consequence" dir="auto">{CONSEQUENCE[loses](server)}</p>}
    {notice && <p className="power-note" dir="auto" data-power-notice="">{notice}</p>}
    {loses ? <SshNotice lab={lab} name={serverName}/> : <StartNotices lab={lab} names={[serverName]}/>}
  </DialogFrame>;
}
