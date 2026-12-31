// The maintenance of every PDU and what was done with it: two columns of the Power page's band (pages/PowerBand.jsx).
// Its helpers are also read by the app, the PDU's window and the maintenance dialog, so this file stays light.
import { Mark } from "../ui/kit.jsx";
import { ActBtn, Column, Lk } from "../map/dockParts.jsx";

export function formatMaintenanceTime(epoch) {
  if (epoch == null) return "—";
  const d = new Date(epoch * 1000);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString()} ${time}`;
}

export function maintenanceStateFor(maintenance, id) {
  return maintenance?.pdus?.[String(id)] || null;
}

// As on the other pages: "14:05" today, else "27 Dec 14:05", or only "27 Dec". The log has the whole date in its tooltip.
export const shortTime = (epoch, dayOnly = false) => {
  const d = new Date(epoch * 1000), time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return time;
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  return dayOnly ? day : `${day} ${time}`;
};

// "since 14:05 by admin: Rack rewiring"
export const maintenanceText = state => `since ${shortTime(state.started_at)}${state.started_by ? ` by ${state.started_by}` : ""}${state.reason ? `: ${state.reason}` : ""}`;

// pdus: [{ id, name, count, trouble, state, why }] (count: "24 of 24 on"; trouble: why there is no count; state: its
// maintenance or null; why: why it cannot be shut down or restored now, "" when it can). log: [{ id, at, by, what, detail,
// reason, tone }]. ready: the maintenance state was read; error: why it could not be.
export default function MaintenanceColumn({ pdus, log, ready = true, error = "", onAction, onPick }) {
  return <>
    <Column title="Every PDU" className="d-list pw-mpdus">
      <ul>{pdus.map(p => {
        const failed = p.state?.failed || [], back = (p.state?.outlets_off || []).length;
        return <li key={p.id} className="pw-mrow" data-maintenance={p.state ? "" : undefined}>
          <Lk onClick={() => onPick(p.id)}>{p.name}</Lk>
          {p.state ? <p className="k-warn k-cut" title={`In maintenance ${maintenanceText(p.state)}. ${back} to restore`}><Mark kind="error" size={11}/>In maintenance{failed.length > 0 ? <span className="k-bad">, {failed.length} failed</span> : ` since ${shortTime(p.state.started_at)}`}</p>
            : <p><span className={p.trouble ? "k-bad" : undefined}>{p.trouble || p.count}</span>{!ready && <span className="k-dim">, maintenance {error ? "not known" : "not read yet"}</span>}</p>}
          {p.state ? <ActBtn size="xs" why={p.why} aria-label={`Restore power on ${p.name}`} onClick={() => onAction("restore", p.id)}>Restore power</ActBtn>
            : <ActBtn size="xs" why={p.why} aria-label={`Shut down all outlets on ${p.name}`} onClick={() => onAction("shutdown", p.id)}>Shut down</ActBtn>}
        </li>;
      })}</ul>
    </Column>
    <Column title="What was done" className="d-list pw-mlog">
      {log.length ? <MaintenanceLog log={log}/> : <p className="k-dim">{ready ? "No PDU was ever shut down or restored here." : error ? "The log could not be read" : "Not loaded yet"}</p>}
    </Column>
  </>;
}

// The log, newest first: when, what and why, who. A refused try and a failed outlet stand out.
export function MaintenanceLog({ log }) {
  return <ol className="pw-log">{log.map(e => <li key={e.id} title={[formatMaintenanceTime(e.at), e.what, e.detail, e.reason, `by ${e.by || "unknown"}`].filter(Boolean).join(", ")}>
    <time>{shortTime(e.at)}</time>
    <span className="k-cut">{e.tone && <Mark kind={e.tone === "bad" ? "down" : "error"} size={11}/>}<b>{e.what}</b>{e.detail && <>, <span className={{ bad: "k-bad", warn: "k-warn" }[e.tone]}>{e.detail}</span></>}{e.reason && <>: <bdi>{e.reason}</bdi></>}</span>
    <span className="k-cut" dir="auto">{e.by || "unknown"}</span>
  </li>)}</ol>;
}
