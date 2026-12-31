// The audit log of SSH: who opened which server and when, and what an Admin changed. Never what was typed or shown.
import { httpErrorText } from "../api/ssh";
import { useSearch } from "../shell/searchContext.js";
import { Btn, cx, Mark } from "../ui/kit.jsx";
import { count, filterLog, logRows, openSessions } from "./settingsModel.js";
import { useListSearch } from "./settingsParts.jsx";

export default function LogPart({ s, accountMode, timeZone, phone, onEndAll }) {
  const { q, setQ } = useSearch(), { log } = s;
  const names = new Map((s.status?.servers || []).map(server => [server.key, server.name])), all = logRows(log.data, { names, timeZone }), list = filterLog(all, q), open = openSessions(log.data);
  const known = !!log.data && !log.error;                  // without the log nobody knows how many sessions are open
  useListSearch("Filter by person, server, reason", list.length);
  return <section className="ss-part" aria-labelledby="ss-h-log" data-part="log">
    <header className="ss-h"><h2 id="ss-h-log">Audit log{" "}{(known || all.length > 0) && <span className="ss-n">{q.trim() && list.length !== all.length ? `${list.length} of ${all.length}` : all.length}</span>}</h2>
      <p>The newest 200 SSH sessions and SSH admin actions. Keystrokes and output are never recorded.</p>
      <Btn className="ss-tail" disabled={known && !open} data-action="end-sessions" onClick={onEndAll}>{!known ? "End open sessions" : open ? `End ${count(open, "open session")}` : "No open sessions"}</Btn></header>
    {log.error && <div role="alert" className="k-note" data-tone="bad"><p>Sessions could not load: {httpErrorText(log.error, { accountMode })}{all.length > 0 && " What you see is from before."}</p><Btn size="sm" onClick={s.readLog}>Try again</Btn></div>}
    {!log.data ? !log.error && <p className="ss-none" role="status">Reading the log</p>
      : !list.length ? (known || all.length > 0) && <div className="ss-none"><p role="status">{all.length ? `Nothing in the log matches “${q.trim()}”.` : "No SSH sessions yet."}</p>{all.length > 0 && <Btn onClick={() => setQ("")}>Show the whole log</Btn>}</div>
      : phone ? <PhoneLog list={list}/> : <table className="ss-t" data-table="log">
        <colgroup>{["started", "event", "user", "server", "host", "key", "duration", "ended", "sent", "received"].map(key => <col key={key} data-c={`l-${key}`}/>)}</colgroup>
        <thead><tr>{["Started", "Event", "User", "Server", "Host", "Key", "Duration", "Ended because"].map(label => <th key={label} scope="col">{label}</th>)}{["Sent", "Received"].map(label => <th key={label} scope="col" className="ss-num">{label}</th>)}</tr></thead>
        <tbody>{list.map(row => <tr key={row.id} data-admin={!row.session || undefined}>
          <td title={row.full}>{row.started || "Unknown"}</td><td className={cx("k-cut", row.session ? "k-dim" : "ss-strong")} title={row.event}>{row.event}</td>
          <td className="k-cut" dir="auto" title={row.person && row.person !== row.user ? `${row.person} (${row.user})` : row.user}>{row.user || "Unknown"}</td>
          <td className="k-cut" dir="auto" title={row.server || undefined}><b>{row.server}</b></td><td className="k-cut k-mono k-dim" title={row.host || undefined}>{row.host}</td><td className="k-cut k-mono k-dim" title={row.signedIn || undefined}>{row.signedIn}</td>
          <td>{row.running ? <span className="ss-last ss-open"><Mark kind="up"/>Open</span> : row.duration}</td><td className={cx("ss-why", row.failed && "k-warn")}>{row.ended}</td>
          <td className="ss-num">{row.sent}</td><td className="ss-num">{row.received}</td>
        </tr>)}</tbody></table>}
  </section>;
}

function PhoneLog({ list }) {
  return <ul className="ss-rows">{list.map(row => <li key={row.id}>
    <div><b dir="auto">{row.server || row.event}</b>{row.running ? <span className="ss-last ss-open"><Mark kind="up"/>Open</span> : <span className={cx(row.failed && "k-warn")}>{row.ended}</span>}<time title={row.full}>{row.started}</time></div>
    <div className="k-dim"><span dir="auto">{row.person || row.user}</span>{row.session ? <><span className="k-mono">{row.host}</span><span className="k-mono">{row.signedIn}</span><span>{row.duration}</span>{row.sent && <span>{row.sent} sent, {row.received || "nothing"} received</span>}</> : row.server && <span>{row.event}</span>}</div>
  </li>)}</ul>;
}
