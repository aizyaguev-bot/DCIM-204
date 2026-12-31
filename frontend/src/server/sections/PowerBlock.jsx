// Power (v1 §1.3): one line per PDU outlet that carries the server's name, with its reading and why an action is refused
// there (PDU maintenance with its reason, a protected outlet, an unreachable PDU). Operators switch one feed from its
// line: act.power.request(action, opener, { scope: "feed", feedId }) always asks first (PowerConfirmDialog).
// Props: { record, can, act }.
import { ActBtn, Lk } from "../../map/dockParts.jsx";
import { BLOCK, planServerPower } from "../../components/racks/serverPower.js";
import { useLabWindow } from "../../window/labWindowContext.js";
import { blockWords, feedsWords, feedWords, momentWords, refusalWords } from "../serverText.js";
import { Section } from "./parts.jsx";

const ACTIONS = [["on", "On"], ["off", "Off"], ["cycle", "Cycle"]];

// The reason lines of one feed: maintenance (with who, when and why), protection, or a block on every action. pdu: the
// line is about the whole PDU, so two feeds on it need it once.
export function feedNotes(feed, maintenance) {
  const notes = [];
  if (feed.inMaintenance) {
    const m = maintenance?.pdus?.[String(feed.pduId)] || null;
    const why = m?.reason ? `: ${String(m.reason).trim()}` : "";
    const since = momentWords(m?.started_at);
    const who = m?.started_by ? ` by ${m.started_by}` : "";
    notes.push({ pdu: true, tone: "warn", text: `${feed.pduName} is in maintenance${why}${since || who ? ` (started${who}${since ? ` ${since}` : ""})` : ""}. Power on and cycle are refused until its power is restored.` });
  }
  if (feed.protected) notes.push({ tone: "warn", text: "Protected outlet: it is never switched off from Lab Manager." });
  const b = feed.blocked || {};
  if (!feed.inMaintenance && b.on && b.on === b.off && b.off === b.cycle) notes.push({ pdu: b.on !== BLOCK.unknown && b.on !== BLOCK.cycling, tone: b.on === BLOCK.cycling ? "warn" : "bad", text: b.on });
  return notes;
}

export default function PowerBlock({ record, can, act }) {
  const { data } = useLabWindow();
  const group = record.powerGroup, pending = act?.power?.pending || null;
  const feeds = (group?.feeds || []).map(f => { const port = record.pdu.find(p => p.device_id === f.pduId && String(p.port) === String(f.outlet)); return { ...f, watts: port?.watts ?? null, ip: port?.pduIp || "" }; });
  // A PDU that was not read yet: "Reading", not a fault, and nothing is said about the feeds together.
  const unread = f => data.pduStatuses?.[f.pduId] == null;
  const all = feeds.some(unread) ? "" : feedsWords(feeds);
  const notes = feeds.map(f => (unread(f) ? [] : feedNotes(f, data?.maintenance).map(n => ({ ...n, text: blockWords(n.text, f.pduName) }))));
  const shown = notes.map((list, i) => list.filter(n => !n.pdu || !notes.slice(i + 1).some(rest => rest.some(m => m.text === n.text))));
  return <Section title="Power" id="power">
    {all && <p className="sv-main">{all}</p>}
    {feeds.length ? <ul className="srv-feeds">
      {feeds.map((f, i) => {
        const reading = unread(f);
        const why = action => (pending ? "A power request is in progress" : reading ? `Waiting for the first reading of ${f.pduName}` : refusalWords(planServerPower(group, action, "feed", f.id).disabledReason));
        return <li key={f.id} className="srv-feed" data-feed={f.id} data-state={f.state}>
          <div className="sv-line">
            <span className="sv-facts">
              <span><Lk dir="auto" title={`Open ${f.pduName}${f.ip ? `, address ${f.ip}` : ""}`} onClick={() => act.open({ kind: "dev", id: f.pduId, port: f.outlet })}>{f.pduName}</Lk> outlet {f.outlet}</span>
              <span className="sv-value" data-reading="">{reading ? "Reading" : feedWords(f)}</span>
              {f.label !== record.name && <span className="k-dim" dir="auto">{f.label}</span>}
            </span>
            {can?.operate && <span className="srv-feed-actions">
              {ACTIONS.map(([action, word]) => <ActBtn key={action} size="sm" data-power={action} why={why(action)} aria-label={`${word}, ${f.pduName} outlet ${f.outlet}`}
                onClick={e => act.power.request(action, e.currentTarget, { scope: "feed", feedId: f.id })}>{word}</ActBtn>)}
            </span>}
          </div>
          {shown[i].map(n => <p key={n.text} className={n.tone === "bad" ? "k-bad" : "k-warn"} dir="auto">{n.text}</p>)}
        </li>;
      })}
    </ul> : record.pdu.length ? <ul className="srv-feeds">{record.pdu.map(p => <li key={`${p.device_id}:${p.port}`}>{p.device_name} outlet {p.port}</li>)}</ul>
      : <p className="k-dim">No PDU outlet carries its name, so it cannot be switched from here.</p>}
    {pending && <p role="status">Switching power</p>}
  </Section>;
}
