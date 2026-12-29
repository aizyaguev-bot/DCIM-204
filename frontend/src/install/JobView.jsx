// Remote install with a job open: the computer's screen large at the left, and in the column at the right what is
// happening, what to do now (always at that place) and the way of the job as a timeline.
import { useEffect, useRef, useState } from "react";
import { canFlags, choiceKind, formatCountdown, highlightSegments, isExpired, isSimulated, isTerminal, normalizeOptions, screenshotUrl, takeoverConsole } from "../api/pxe.js";
import { Btn, cx, Icon, Mark } from "../ui/kit.jsx";
import { eventRows, heldText, kvmOf, lengthText, nowOf, profileOf, screenAt, secondsText, stepsOf, stopOf, takeoverWord, whenText } from "./installModel.js";

const words = value => (value && typeof value === "object" ? value.message || value.detail || value.code || JSON.stringify(value) : String(value ?? ""));
const ARM_MS = 400;             // as in the questions: a press that was meant for what stood here before does not count

// The options read from the computer's screen, in the order they have there. A press marks one, the recommended one is
// marked at first; the button under them sends it, because only a new start takes it back.
function Choices({ job, kind, busy, onChoose }) {
  const options = normalizeOptions(kind === "boot" ? job.boot_options ?? job.options : job.grub_options ?? job.options, job.highlight_row);
  const shown = options.map(o => o.id).join("|"), since = useRef(0), [marked, setMarked] = useState(null), [sent, setSent] = useState(false);
  useEffect(() => { since.current = performance.now(); setMarked(null); setSent(false); }, [job.id, shown, kind]);
  if (!options.length) return <p className="k-warn">No options were read from the screen yet. Refresh the screenshot or wait.</p>;
  const able = options.filter(o => o.selectable), mark = able.find(o => o.id === marked) || able.find(o => o.recommended), word = kind === "boot" ? "Boot from this entry" : "Use this profile";
  return <><ul className="pi-choices" aria-label="Options on screen">{options.map(o => {
    const notes = [o.recommended && "Recommended", !o.selectable && (kind === "boot" ? "Not a network boot entry" : "Not an install entry"), o.highlighted && "Highlighted on screen"].filter(Boolean)
      .map((note, i) => (i ? note.charAt(0).toLowerCase() + note.slice(1) : note));
    return <li key={String(o.id)}><button type="button" aria-pressed={o === mark} disabled={busy || !o.selectable}
      onClick={() => setMarked(o.id)}><b dir="auto" className="k-mono">{o.label}</b>{notes.length > 0 && <small>{notes.join(", ")}</small>}</button></li>;
  })}</ul>
  <div className="pi-go"><Btn kind="go" disabled={busy || !mark} aria-label={mark ? `${word}, ${mark.label}` : undefined} title={mark ? undefined : "Choose one of them first"}
    onClick={() => { if (performance.now() - since.current < ARM_MS) return; setSent(true); onChoose(kind, mark.id); }}>{sent && busy ? "Sending" : word}</Btn></div></>;
}

// What the person checks before the install: the computer, its console port, the profile and every changed address.
function Summary({ job, busy, sent, kvmNames, onInstall }) {
  const rewrite = job.rewrite || {}, changes = Array.isArray(rewrite.changes) ? rewrite.changes : [], warnings = rewrite.warnings ?? job.warnings ?? [];
  const hash = job.rewrite_hash ?? rewrite.hash;
  return <>
    <dl className="k-dl"><dt>Computer</dt><dd><b dir="auto">{job.computer_name}</b></dd><dt>Console port</dt><dd>{kvmOf(job, kvmNames)}</dd><dt>Install profile</dt><dd dir="auto">{profileOf(job) || "–"}</dd></dl>
    {changes.length > 0 && <table className="pi-changes"><caption className="k-sr">Addresses that change</caption><thead><tr><th scope="col">Address in</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
      <tbody>{changes.map((c, i) => <tr key={i} className="k-mono"><th scope="row">{c.key}</th><td>{c.before}</td><td><b>{c.after}</b></td></tr>)}</tbody></table>}
    {warnings.length > 0 && <div role="alert" className="k-note" data-tone="warn"><ul className="pi-warnings">{warnings.map((w, i) => <li key={i} dir="auto">{words(w)}</li>)}</ul></div>}
    <p>Starting the install boots the installer with this command line. Depending on the selected profile, it may <b className="k-bad">erase the disk and overwrite the operating system and all data</b> on this computer.</p>
    {!hash && <p role="alert" className="k-warn">The server did not provide the rewrite fingerprint. Refresh the job before starting.</p>}
    {sent && <p role="status">The install command was sent. Waiting for the job to update.</p>}
    <div className="pi-go"><Btn kind="go" disabled={busy || sent || !hash} onClick={onInstall}>Start install</Btn></div>
  </>;
}

function Line({ title, value, changes, side }) {
  return <div className="pi-line"><h3 className="k-h3">{title}</h3><code dir="ltr">{highlightSegments(value, changes, side).map((s, i) => (s.changed ? <mark key={i} data-side={side}>{s.text}</mark> : <span key={i}>{s.text}</span>))}</code></div>;
}

function Steps({ job }) {
  return <section className="pi-steps" aria-labelledby="pi-steps-title"><h2 id="pi-steps-title" className="k-sr">Install progress</h2>
    <ol>{stepsOf(job).map(step => <li key={step.state} data-status={step.status} aria-current={step.status === "now" ? "step" : undefined}>
      <i aria-hidden="true">{step.status === "done" ? <Icon name="check" size={13}/> : step.status === "failed" ? <Mark kind="down" size={14}/> : null}</i>
      <span><b>{step.name}</b><span className="k-sr">{{ done: ", done", now: ", now", failed: ", failed here", left: ", stopped here", next: ", to come" }[step.status]}</span>{step.detail && <small dir="auto" title={step.detail}>{step.detail}</small>}</span>
      {step.at != null && <time>{secondsText(step.at)}</time>}
    </li>)}</ol></section>;
}

function Screen({ job, busy, onRefresh }) {
  const [failed, setFailed] = useState(""), seq = job.screenshot_seq, src = screenshotUrl(job.id, seq);
  const missing = seq === 0 || seq == null || failed === src, live = canFlags(job).refresh_screenshot, taken = whenText(screenAt(job));
  return <section className="pi-screen" aria-label="Latest screenshot">
    {missing ? <div className="pi-blank">No screenshot yet.</div> : <img key={src} src={src} alt={`Screen of ${job.computer_name || "the computer"}`} onError={() => setFailed(src)}/>}
    <div className="pi-under"><p>Screen of <bdi>{job.computer_name}</bdi>{taken && !missing && <>, read at <time>{secondsText(screenAt(job))}</time></>}{isTerminal(job.state) && !missing && ", the last one of this job"}</p>
      <Btn size="sm" onClick={onRefresh} disabled={busy || !live} title={live ? undefined : isTerminal(job.state) ? "The job ended and its console session is closed." : "There is no console session yet."}>Refresh screenshot</Btn></div>
  </section>;
}

const FEW = 8;
function Events({ events }) {
  const [all, setAll] = useState(false), rows = eventRows(events), shown = all ? rows : rows.slice(0, FEW);
  return <section className="pi-events" aria-labelledby="pi-events-title">
    <h2 id="pi-events-title" className="k-h2">Events</h2>
    {rows.length === 0 ? <p className="k-dim">No events yet.</p> : <ol>{shown.map(e => <li key={e.key}><time title={whenText(e.at)}>{secondsText(e.at)}</time><span dir="auto" className="k-cut" title={e.who}>{e.who}</span><p><b>{e.what}</b>{e.detail && <> <span dir="auto">{e.detail}</span></>}</p></li>)}</ol>}
    {rows.length > FEW && <Btn size="sm" onClick={() => setAll(a => !a)}>{all ? "Show fewer events" : `Show all ${rows.length} events`}</Btn>}
  </section>;
}

export default function JobView({ job, error, now, busy, actionError, notice, consoleTarget, installSent, kvmNames, canAdmin, onChoose, onInstall, onRefreshShot, onOpenConsole, onComplete, onAcknowledge, onTakeover, onStart, onAgain, onLab, onReload }) {
  if (!job) return error ? <p role="alert" dir="auto" className="k-note" data-tone="bad">{error} {onReload && <Btn size="sm" onClick={onReload}>Try again</Btn>}</p> : <p role="status">Reading the job</p>;
  const can = canFlags(job), kind = choiceKind(job.state), simulated = isSimulated(job), ended = isTerminal(job.state);
  const countdown = ended ? null : formatCountdown(job.deadline_at, now), expired = isExpired(job.deadline_at, now);
  const target = simulated ? null : consoleTarget || (job.state === "manual_takeover" ? takeoverConsole(job).open || null : null);
  const startable = job.state === "draft" && can.start && !expired, state = nowOf(job, { expired: job.state === "draft" && !startable, simulated });
  const stop = job.state === "failed" ? stopOf(job) : null, held = stop || job.state === "manual_takeover" ? heldText(job) : "", rewrite = job.rewrite || {}, checking = job.state === "ready_to_install" && can.install;
  const took = job.state === "completed" ? lengthText(job.created_at, job.updated_at) : "";
  return <div className="pi pi-job" data-state={job.state}>
    <div className="pi-side">
      <section className="k-card pi-now" aria-labelledby="pi-now-what" data-tone={state.tone || undefined} data-wait={state.wait ? "" : undefined}>
        <h2>{state.tone === "bad" ? <Mark kind="down" size={16}/> : state.tone === "ok" ? <Icon name="check" size={18}/> : null}<span id="pi-now-what" aria-live="polite">{state.title}</span>
          {countdown && <time className={cx(expired && "k-bad")} title="Time left for this step">{countdown} left</time>}</h2>
        {state.text && <p role={stop ? "alert" : undefined}>{state.text}{took && ` It took ${took}.`}</p>}
        {stop && <div className="pi-todo"><h3 className="k-h3">What to do now</h3><p>{stop.todo}</p></div>}
        {held && <p role={stop ? "alert" : undefined} dir="auto" className="k-note" data-tone={job.needs_acknowledge === false ? undefined : "warn"}>{held}</p>}
        {stop && (stop.code || stop.detail) && <p className="pi-code" dir="auto">{stop.code && <span className="k-mono">{stop.code}</span>}{stop.code && stop.detail && " "}{stop.detail && <span>{stop.detail}</span>}</p>}
        {error && <p role="alert" dir="auto" className="k-note" data-tone="warn">Job could not refresh: {error}. The view may be out of date.</p>}
        {actionError && <p role="alert" dir="auto" className="k-note" data-tone="bad">{actionError}</p>}
        {notice && <p role="status" dir="auto" className="k-note">{notice}</p>}
        {kind && (kind === "boot" ? can.choose_boot : can.choose_grub) && <Choices job={job} kind={kind} busy={busy} onChoose={onChoose}/>}
        {checking && <Summary job={job} busy={busy} sent={installSent} kvmNames={kvmNames} onInstall={onInstall}/>}
        <div className="pi-go">
          {startable && <Btn kind="go" disabled={busy} onClick={() => onStart(job)}>Reboot and open boot menu</Btn>}
          {target && <Btn kind="go" icon="console" onClick={() => onOpenConsole(target)}>Open console</Btn>}
          {can.complete && <Btn disabled={busy} onClick={onComplete}>Mark as completed</Btn>}
          {can.takeover && job.state === "failed" && !target && <Btn icon="console" disabled={busy} onClick={onTakeover}>{takeoverWord(job)}</Btn>}
          {can.acknowledge && canAdmin && <Btn disabled={busy} onClick={onAcknowledge}>Acknowledge (Admin)</Btn>}
          {ended && job.needs_acknowledge !== true && <Btn kind={target || job.state === "completed" ? "" : "go"} onClick={() => onAgain(job.computer_key)}><span className="k-cut" dir="auto">{`New install on ${job.computer_name}`}</span></Btn>}
          {job.state === "completed" && <Btn onClick={() => onLab(job.computer_key)}>Show it in the lab</Btn>}
        </div>
      </section>
      <Steps job={job}/>
    </div>
    <div className="pi-main">
      {checking && <section className="k-card pi-lines" aria-label="Command line"><Line title="Before" value={rewrite.before} changes={rewrite.changes} side="before"/><Line title="After, sent to the installer" value={rewrite.after} changes={rewrite.changes} side="after"/></section>}
      <Screen job={job} busy={busy} onRefresh={onRefreshShot}/>
      <Events events={job.events}/>
    </div>
  </div>;
}
