// The quiet end of the Ping monitor: when the checks run, the email alerts with their delivery log, and what a check
// does and does not say. The page itself shows the email part's trouble at its top (monitorModel.js emailState).
import { useState } from "react";
import { Btn } from "../ui/kit.jsx";
import { deliveryText, emailState, powerRulesText } from "./monitorModel.js";
import { fullStamp, stamp } from "./time.js";

export default function MonitorFoot({ overview, time }) {
  const alerts = overview.email_alerts;
  return <footer className="pm-foot">
    <section aria-label="Schedule">
      <h2 className="k-h2">Schedule</h2>
      <dl><dt>07:00 to 20:00</dt><dd>Every 5 minutes</dd><dt>20:00 to 07:00</dt><dd>Every 30 minutes</dd>
        <dt>Time zone</dt><dd>{overview.timezone}, every day</dd>
        <dt>Last round</dt><dd>{fullStamp(overview.last_completed_at, time) || "None finished yet"}</dd>
        <dt>Next round</dt><dd>{overview.service === "running" ? "Running now" : fullStamp(overview.next_run_at, time) || "Not planned"}</dd></dl>
    </section>
    {alerts && <EmailAlerts alerts={alerts} time={time}/>}
    <section aria-label="What a check says">
      <h2 className="k-h2">What a check says</h2>
      <p>No reply means that the server could not be reached, not that it crashed. An address that cannot be looked up and a check that failed on this side are listed as Check failed.</p>
      <p>A short failure between two checks can be missed. The times of a failure are the times of the checks; they do not prove that the server was down all the time between them.</p>
      <p>Need a look counts a problem of the server itself: no reply, a failed or overdue check, no address, an outlet that is off, a console port with no target. A console port without a live state and a server without a PDU or KVM link are no fault.</p>
      <p>Outlets and console ports are matched by the server's name. What they report says nothing about the operating system, the applications or a working console session.</p>
      <p>The checks run as long as the Lab Manager server runs, also when this page is closed. Ended failures are kept for 90 days.</p>
    </section>
  </footer>;
}

function EmailAlerts({ alerts, time }) {
  const [log, setLog] = useState(false);
  const state = emailState(alerts), recent = alerts.recent || [], pending = Number(alerts.pending) || 0, rules = powerRulesText(alerts.power_rules);
  return <section id="pm-email" aria-label="Email alerts" tabIndex={-1}>
    <h2 className="k-h2">Email alerts<span data-tone={state.broken ? "warn" : undefined}>{state.word}{alerts.enabled && alerts.ready ? `, worker ${String(alerts.worker || "").replaceAll("_", " ")}` : ""}</span></h2>
    {state.why.length > 0 && <p className={state.broken ? "k-warn" : undefined}>{state.broken ? "" : "Not set up yet: "}{state.why.join(". ")}.</p>}
    <p>Sent to {alerts.recipient || "nobody yet"}. One message when a server fails, one when it answers again.</p>
    <p>{alerts.minute_probes ? "Extra ping checks run every minute, day and night. An alert goes out when the failures span more than 5 minutes." : "Alerts follow the scheduled checks, so one at night can be up to 30 minutes late."}</p>
    <p>A PDU or KVM that cannot be read alerts too, when its failed checks span more than 5 minutes. Those checks follow the schedule, so this alert can be late, and it does not prove that a server lost power.</p>
    <p>{rules ? `Limits at the PDU inlets: ${rules}.` : "Electrical alerts wait for voltage, current or power limits in the server configuration."}</p>
    <Btn kind="quiet" size="sm" icon={log ? "up" : "down"} aria-expanded={log} onClick={() => setLog(l => !l)}>Delivery log, {pending} waiting</Btn>
    {log && (recent.length ? <ol className="pm-mail">{recent.map(mail => <li key={mail.id}><time dateTime={mail.created_at} title={fullStamp(mail.created_at, time)}>{stamp(mail.created_at, time)}</time><p dir="auto">{mail.subject}</p><p className={mail.error && !mail.sent_at ? "k-warn" : undefined}>{deliveryText(mail)}</p></li>)}</ol>
      : <p>No email was queued yet.</p>)}
  </section>;
}
