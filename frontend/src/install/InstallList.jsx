// Remote install without an open job: the computers in one table, the chosen one with its options and the start beside
// it, and the earlier jobs. The table is the big thing; the next step is always in the column at the right.
import { rebootMethods } from "../api/pxe.js";
import { Btn, cx, Mark, Name } from "../ui/kit.jsx";
import { METHOD_WORDS, kvmKey, outletText, portText } from "./installModel.js";

const COLUMNS = [["name", "Computer"], ["place", "Place"], ["owner", "Owner"], ["address", "Address"], ["seen", "Last seen"], ["console", "Console port"], ["outlet", "Outlet"], ["state", "State"]];
const Dash = () => <span className="k-dim">–</span>;

// The whole line chooses. The radio button in it is for the keyboard (the arrows go through the computers) and for
// screen readers; a computer that cannot be installed can be chosen too, and the panel then says why.
export function ComputerTable({ rows, total, loading, error, note, chosen, onPick, onOpenJob, onReload }) {
  return <section className="pi-list" aria-labelledby="pi-list-title">
    <h2 id="pi-list-title" className="k-sr">Computers</h2>
    {error && <p role="alert" dir="auto" className="k-note pi-gap" data-tone="bad">Computers could not load: {error} <Btn size="sm" onClick={onReload}>Try again</Btn></p>}
    {note && <p role="status" dir="auto" className="k-note pi-gap" data-tone="warn">{note}</p>}
    {rows.length > 0 ? <table className="k-table pi-table">
      <thead><tr>{COLUMNS.map(([key, label]) => <th key={key} scope="col" data-c={key}>{label}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.key} data-row={row.key} data-on={row.key === chosen ? "true" : undefined} onClick={e => { if (!e.target.closest("[data-own], label")) onPick(row.key); }}>
        <th scope="row" data-c="name"><label><input type="radio" className="k-sr" name="pxe-computer" aria-label={`Select ${row.name}`} checked={row.key === chosen} onChange={() => onPick(row.key)}/><Name as="b">{row.name}</Name></label></th>
        <td data-c="place" title={row.place || undefined}>{row.place || <Dash/>}</td>
        <td data-c="owner" dir="auto" title={row.owner || undefined}>{row.owner || <Dash/>}</td>
        <td data-c="address" className="k-mono" title={row.address || undefined}>{row.address || <Dash/>}</td>
        <td data-c="seen" title={row.server?.status?.detail || undefined}>{row.seen ? <span><Mark kind={row.mark}/>{row.seen}</span> : <Dash/>}</td>
        <td data-c="console" title={row.ports.join(", ") || undefined}>{row.ports.length ? <>{row.ports[0]}{row.ports.length > 1 && <span className="k-dim"> +{row.ports.length - 1}</span>}</> : <span className="k-warn">No KVM port</span>}</td>
        <td data-c="outlet" title={row.outlets.join(", ") || undefined}>{row.outlets.length ? <>{row.outlets[0]}{row.outlets.length > 1 && <span className="k-dim"> +{row.outlets.length - 1}</span>}</> : <Dash/>}</td>
        <td data-c="state" title={row.blocked || row.state.word}>{row.state.jobId != null
          ? <button type="button" className="k-lk" data-own="" title={`Job ${row.state.jobId}`} onClick={() => onOpenJob(row.state.jobId)}><span className={row.state.tone === "warn" ? "k-warn" : "k-ok"}>{row.state.word}</span></button>
          : <span className={row.state.tone === "warn" ? "k-warn" : "k-dim"}>{row.state.word}</span>}</td>
      </tr>)}</tbody>
    </table> : !error && <p className="k-empty pi-none" role="status">{loading ? "Loading computers…" : total ? "No computers match the search." : "No computers are mapped to a KVM port."}</p>}
  </section>;
}

// A job that runs now: only one runs at a time, so this is what everybody waits for.
export function RunningJob({ job, onOpen }) {
  return <section className="k-note pi-running" data-tone="ok" aria-label="Running job">
    <p><Name as="b">{job.name}</Name>{job.word}</p><Btn size="sm" kind="go" onClick={() => onOpen(job.id)}>Open the job</Btn>
  </section>;
}

const HELP = {
  kvm_cad: () => "Sent through the KVM. The operating system decides whether to restart.",
  manual: () => "After you confirm, restart the computer yourself. The job watches the screen for the BIOS and opens the boot menu.",
  pdu_cycle: computer => (computer.pdu || []).length ? computer.pdu.map(outletText).join(", ") : "No PDU outlet is mapped to this computer.",
};

// The next step: how the chosen computer restarts, and the start. row: computerRows(); hidden: the search hides its line;
// running: the jobs whose blocks stand above it (they have the main button, and the one of this computer opens there).
export function StartPanel({ row, hidden, running, kvm, kvmChoice, method, refusal, config, onKvm, onMethod, onStart, onOpenJob, onClearSearch, onOther }) {
  const computer = row?.computer, ports = computer?.kvm || [];
  return <section className="k-card pi-start" aria-labelledby="pi-start-title" data-empty={row ? undefined : ""}>
    <h2 id="pi-start-title" tabIndex={-1}>New install{row && <><span className="k-sr"> on </span><Name as="b">{row.name}</Name></>}</h2>
    {!row ? <ol className="pi-how">
      <li><b>Choose</b> a computer in the list and how it restarts.</li>
      <li><b>Restart</b> it. The job opens its network boot menu through the KVM.</li>
      <li><b>Pick</b> the boot entry and the install profile that its screen shows.</li>
      <li><b>Check</b> the new command line, then start the install.</li>
    </ol> : <>
      <p className="pi-facts">{[row.place, row.owner ? `owner ${row.owner}` : row.server ? "no owner" : ""].filter(Boolean).join(", ")}{row.seen && <br/>}<span className="pi-seen">{row.seen && <Mark kind={row.mark}/>}{row.seen}{row.address && <> <span className="k-mono">{row.address}</span></>}</span></p>
      <div className="pi-part"><span className="k-h3" id="pi-port">Console port</span>
        {ports.length > 1 ? <><select className="k-in" aria-labelledby="pi-port" aria-describedby="pi-port-hint" value={kvmChoice} onChange={e => onKvm(e.target.value)} required>
          <option value="">Choose a console port</option>
          {ports.map(k => <option key={kvmKey(k)} value={kvmKey(k)}>{portText(k)}{k.model ? ` (${k.model})` : ""}</option>)}
        </select><p id="pi-port-hint" className="k-warn">This computer appears on several console ports. Choose the one it is actually connected to.</p></>
          : <p className="pi-value">{kvm ? <>{portText(kvm)}{kvm.model && <> <span className="k-dim">{kvm.model}</span></>}</> : "None"}</p>}</div>
      <fieldset className="pi-part pi-methods"><legend className="k-h3">Reboot method</legend>
        {rebootMethods(config).map(m => { const off = m.id === "pdu_cycle" && !(computer.pdu || []).length; return <label key={m.id} data-off={off ? "" : undefined}>
          <input type="radio" name="pxe-method" value={m.id} checked={method === m.id} disabled={off} onChange={() => onMethod(m.id)}/>
          <span>{METHOD_WORDS[m.id] || m.label}{HELP[m.id] && <small>{HELP[m.id](computer)}</small>}</span></label>; })}
      </fieldset>
      {method === "pdu_cycle" && (computer.pdu || []).length > 0 && <p role="alert" className="k-note" data-tone="bad">PDU power cycle cuts power to {computer.pdu.map(outletText).join(", ")} and turns it back on. The computer is not shut down cleanly: unsaved work and open sessions are lost.</p>}
    </>}
    {hidden && <p id="pxe-hidden-note" role="status" dir="auto" className="k-note" data-tone="warn">The selected computer ({row.name}) is hidden by the search. Clear the search to review and start it. <button type="button" className="k-lk" onClick={onClearSearch}>Clear search</button></p>}
    <div className="pi-go"><Btn kind="go" disabled={!!refusal || hidden} aria-describedby={hidden ? "pxe-hidden-note" : refusal ? "pi-why" : undefined} onClick={onStart}>Reboot and open boot menu</Btn>
      {row && <Btn className="pi-phone" onClick={onOther}>Choose another computer</Btn>}</div>
    {refusal && !hidden ? <p id="pi-why" className={cx("pi-foot", row && "k-warn")}>{refusal}</p> : row && !hidden && <p className="pi-foot">Nothing is installed at this step.</p>}
    {refusal && !hidden && row?.state.jobId != null && !running.some(j => j.id === row.state.jobId) && <div className="pi-go"><Btn kind={running.length ? "" : "go"} onClick={() => onOpenJob(row.state.jobId)}>Open its job</Btn></div>}
  </section>;
}

export function JobTable({ jobs, loading, error, onOpen }) {
  return <section className="pi-jobs" aria-labelledby="pi-jobs-title">
    <h2 id="pi-jobs-title" className="k-h2">Earlier jobs</h2>
    {error && <p role="alert" dir="auto" className="k-note" data-tone="bad">History could not refresh: {error}</p>}
    {jobs.length > 0 ? <div className="k-table-wrap pi-jobs-wrap"><table className="k-table">
      <thead><tr><th scope="col">Computer</th><th scope="col">Result</th><th scope="col">Started</th><th scope="col">By</th></tr></thead>
      <tbody>{jobs.map(j => <tr key={j.id} onClick={() => onOpen(j.id)}>
        <th scope="row"><button type="button" className="pi-open" title={`Job ${j.id}`} onClick={e => { e.stopPropagation(); onOpen(j.id); }}><Name as="b">{j.name}</Name></button></th>
        <td className={j.tone === "bad" ? "k-bad" : j.tone === "warn" ? "k-warn" : undefined} title={j.why || undefined}>{j.word}</td><td className="k-num">{j.at}</td><td dir="auto" className="k-cut" title={j.by || undefined}>{j.by}</td>
      </tr>)}</tbody>
    </table></div> : !error && <p className="k-dim" role="status">{loading ? "Loading jobs…" : "No jobs yet."}</p>}
  </section>;
}
