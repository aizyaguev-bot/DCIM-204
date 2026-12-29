// Remote install (?tab=pxe): choose a computer, restart it into its network boot menu, pick what its screen offers, check
// the command line, start the install. This file holds the jobs, the requests and the questions; what they look like is in
// install/ (InstallList.jsx without an open job, JobView.jsx with one). A job has its own address (&show=<job id>), a
// chosen computer too (&server=<its key>).
import { useEffect, useMemo, useRef, useState } from "react";
import PxeConfirmDialog from "../components/PxeConfirmDialog";
import { useConfirm } from "../components/ConfirmDialog";
import { useAccounts } from "../accounts";
import { isRemovedServer } from "../api/removedServers.js";
import { asList, canFlags, errorText, isSimulated, isTerminal, jobActionChange, pxeApi, REBOOT_METHOD_LABELS, rebootMethods, shortId, stateLabel, takeoverConsole } from "../api/pxe";
import { asksAgain, computerRows, filterRows, installAddress, installSearch, jobRows, kvmKey, kvmOf, portText, profileOf, restartText, startRefusal, takeoverWord, whenText } from "../install/installModel.js";
import { ComputerTable, JobTable, RunningJob, StartPanel } from "../install/InstallList.jsx";
import JobView from "../install/JobView.jsx";
import { buildMap } from "../map/mapModel.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn, IconBtn, Page } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import { unreadText } from "../window/unreadText.js";
import SshNotice from "../server/SshNotice.jsx";
import "../install/install.css";

const POLL_MS = 1500;
const LIST_MS = 10000;
const COMPUTERS_MS = 30000;
// "Rack-04, floor 3, owner Limor Romano": where it stands and whose it is, wherever somebody decides about it.
const whereabouts = row => [row?.place, row?.whose].filter(Boolean).join(", ");
const isPhone = () => window.matchMedia("(max-width: 1000px)").matches;

// The list: its filter is the search box of the bar. choice: { key, kvm, method }, kept by the page so that a look at a
// job does not lose it.
function InstallList({ config, rows, note, loading, computersError, jobs, jobsError, choice, onPick, onChoice, onReload, onOpenJob, onStart }) {
  const { q, setQ } = useSearch();
  const visible = useMemo(() => filterRows(rows, q), [rows, q]);
  const all = useMemo(() => jobRows(jobs), [jobs]), running = all.filter(j => j.running);
  const row = rows.find(r => r.key === choice.key) || null;
  // A selection the search hides cannot be started: its line is not on screen.
  const hidden = !!row && !visible.includes(row);
  const methods = rebootMethods(config), method = methods.some(m => m.id === choice.method) ? choice.method : methods[0]?.id || "";
  const ports = row?.computer.kvm || [], kvm = ports.length === 1 ? ports[0] : ports.find(k => kvmKey(k) === choice.kvm) || null;
  const refusal = startRefusal({ computer: row?.computer, kvm, method, passwordMode: config?.password_mode });
  const root = useRef(null);
  const show = key => requestAnimationFrame(() => root.current?.querySelector(`[data-row="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" }));
  // On a phone the chosen computer takes the place of the list.
  const pick = key => { onPick(key); if (isPhone()) requestAnimationFrame(() => { window.scrollTo(0, 0); document.getElementById("pi-start-title")?.focus(); }); };
  // From the search box: the arrows go through the computers it found, Enter chooses the first one.
  const onKey = e => {
    if (!visible.length || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return false;
    e.preventDefault();
    const i = visible.findIndex(r => r.key === choice.key), step = e.key === "ArrowDown" ? 1 : -1;
    const next = e.key === "Enter" ? visible[Math.max(0, i)] : visible[i < 0 ? 0 : Math.max(0, Math.min(visible.length - 1, i + step))];
    if (e.key === "Enter") pick(next.key); else onPick(next.key);
    show(next.key);
    return true;
  };
  usePageSearch({ id: "pxe", placeholder: "Filter by name, rack, owner, address", found: q.trim() ? visible.length : null, onKey });
  useEffect(() => { if (choice.key && rows.length) show(choice.key); }, [rows.length > 0]);
  return <div className="pi pi-list-view" ref={root} data-chosen={row ? "" : undefined}>
    <ComputerTable rows={visible} total={rows.length} loading={loading} error={computersError} note={note} chosen={choice.key} onPick={pick} onOpenJob={onOpenJob} onReload={onReload}/>
    <div className="pi-side">
      {running.map(j => <RunningJob key={j.id} job={j} onOpen={onOpenJob}/>)}
      <StartPanel row={row} hidden={hidden} running={running} onOpenJob={onOpenJob} kvm={kvm} kvmChoice={choice.kvm} method={method} refusal={refusal} config={config}
        onKvm={value => onChoice({ ...choice, kvm: value })} onMethod={value => onChoice({ ...choice, method: value })} onClearSearch={() => setQ("")} onOther={() => onPick("")}
        onStart={() => { if (row && !refusal && !hidden) onStart({ computer: row.computer, kvm, method, facts: whereabouts(row) }); }}/>
      <JobTable jobs={all.filter(j => !j.running)} loading={jobs === null} error={jobsError} onOpen={onOpenJob}/>
    </div>
  </div>;
}

// visit: App counts every way to this page, also while it is open already.
export default function RemoteInstallView({ config, onOpenConsole, kvmNames, visit = 0 }) {
  const confirm = useConfirm();
  const { canAdmin } = useAccounts();
  const { data, can: role, act: lab, errors, reload } = useLabData("all");
  const { setQ } = useSearch();
  const [choice, setChoice] = useState(() => ({ key: installAddress(window.location.search).computer, kvm: "", method: "kvm_cad" }));
  const [computers, setComputers] = useState(null);
  const [computersError, setComputersError] = useState("");
  const [jobs, setJobs] = useState(null);
  const [jobsError, setJobsError] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [job, setJob] = useState(null);
  const [jobError, setJobError] = useState(null);        // why the open job could not be read: the error itself
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [consoleTarget, setConsoleTarget] = useState(null);
  const [installSent, setInstallSent] = useState(null);   // "id:version" after a successful install request
  const [now, setNow] = useState(() => Date.now());
  const busyRef = useRef(false);
  const selectedRef = useRef(null);
  const jobSeq = useRef(0);
  const jobsSeq = useRef(0);
  const computersSeq = useRef(0);
  // The start dialog's job: {id, resumed?, starting?}. A draft this dialog created is cancelled when the dialog
  // is left without starting it; a resumed draft (created elsewhere, started from its job panel) never is.
  const draftRef = useRef(null);
  const jobVersion = useRef(null);   // {id, version} of the job shown in the panel
  const autoSelected = useRef(!!installAddress(window.location.search).job);   // an address that names a job opens that one
  const mounted = useRef(true);

  // Leaving with an unstarted draft releases its computer; a confirmed start still in flight is kept.
  function releaseDraft(opts) {
    const draft = draftRef.current;
    if (draft?.id == null || draft.starting || draft.resumed) return;
    draftRef.current = null;
    pxeApi.cancel(draft.id, opts).catch(() => {});
  }

  useEffect(() => {
    mounted.current = true;
    // A reload or closed tab never unmounts React; keepalive lets the cancel outlive the page.
    const onPageHide = () => releaseDraft({ keepalive: true });
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      mounted.current = false;
      releaseDraft();
    };
  }, []);

  async function loadComputers() {
    const seq = ++computersSeq.current;
    try {
      const data = asList(await pxeApi.computers(), "computers");
      if (mounted.current && seq === computersSeq.current) { setComputers(data); setComputersError(""); }
    } catch (e) { if (mounted.current && seq === computersSeq.current) setComputersError(errorText(e)); }
  }

  async function loadJobs() {
    const seq = ++jobsSeq.current;
    try {
      const data = asList(await pxeApi.jobs(), "jobs");
      if (!mounted.current || seq !== jobsSeq.current) return;
      setJobs(data); setJobsError("");
      // The dialog's draft was started or closed elsewhere: never cancel it on close or pagehide.
      const draft = draftRef.current;
      const row = draft?.id != null && !draft.starting ? data.find(j => String(j.id) === String(draft.id)) : null;
      if (row && row.state !== "draft" && draftRef.current === draft) draftRef.current = null;
      // A finished job is no longer polled; reload it when someone else changes it (e.g. an Admin acknowledge).
      const shown = jobVersion.current;
      const listed = shown && data.find(j => String(j.id) === String(shown.id));
      if (listed && listed.version !== shown.version && String(selectedRef.current) === String(shown.id)) loadJob(shown.id);
      if (!autoSelected.current) {
        autoSelected.current = true;
        const active = data.find(j => !isTerminal(j.state) && j.state !== "draft");
        // An address that names a computer keeps the list, unless the job that runs is that computer's own.
        const wanted = installAddress(window.location.search).computer;
        if (active && selectedRef.current == null && (!wanted || wanted === active.computer_key)) {
          window.history.replaceState(window.history.state, "", installSearch({ job: active.id }));
          selectJob(active.id);
        }
      }
    } catch (e) { if (mounted.current && seq === jobsSeq.current) setJobsError(errorText(e)); }
  }

  async function loadJob(id = selectedRef.current) {
    if (id == null) return;
    const seq = ++jobSeq.current;
    const stillSelected = () => mounted.current && seq === jobSeq.current && String(selectedRef.current) === String(id);
    try {
      const data = await pxeApi.job(id);
      if (stillSelected()) { jobVersion.current = { id: data?.id ?? id, version: data?.version }; setJob(data); setJobError(null); }
    } catch (e) {
      if (stillSelected()) setJobError(e);
    }
  }

  function selectJob(id) {
    selectedRef.current = id;
    jobVersion.current = null;
    jobSeq.current++;
    setSelectedId(id); setJob(null); setJobError(null); setActionError(""); setNotice(""); setConsoleTarget(null);
    if (id != null) loadJob(id);
  }

  // A job opened from the list is a step of its own: Back returns to the list, and the address can be shared.
  function openJob(id) {
    if (id == null) return;
    if (String(selectedRef.current) !== String(id)) window.history.pushState({ ...window.history.state, pxeList: true }, "", installSearch({ job: id }));
    setQ("");
    selectJob(id);
  }

  // Back to the list. computer: that one is chosen there (a new install after this job).
  function closeJob(computer = "") {
    if (window.history.state?.pxeList && !computer) { window.history.back(); return; }
    const { pxeList, ...state } = window.history.state || {};
    window.history.replaceState(state, "", installSearch({ computer }));
    if (computer) setChoice({ key: computer, kvm: "", method: "kvm_cad" });
    selectJob(null);
  }

  // Another computer starts without a console port, and never with a power cycle.
  function pick(key) {
    if (key === choice.key) return;
    window.history.replaceState(window.history.state, "", installSearch({ computer: key }));
    setChoice(old => ({ key, kvm: "", method: old.method === "pdu_cycle" ? "kvm_cad" : old.method }));
  }

  // After a Back, and when the page is asked for again while it is open: it is what the address says.
  function followAddress() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") !== "pxe") return;
    const address = installAddress(window.location.search);
    if (String(selectedRef.current ?? "") !== String(address.job ?? "")) selectJob(address.job);
    if (!address.job) setChoice(old => (old.key === address.computer ? old : { key: address.computer, kvm: "", method: "kvm_cad" }));
  }
  useEffect(() => { window.addEventListener("popstate", followAddress); return () => window.removeEventListener("popstate", followAddress); }, []);
  const asked = useRef(visit);
  useEffect(() => { if (asked.current === visit) return; asked.current = visit; followAddress(); }, [visit]);

  useEffect(() => {
    const first = installAddress(window.location.search).job;
    if (first) selectJob(first);
    loadComputers(); loadJobs();
    const lists = setInterval(() => { if (!document.hidden) loadJobs(); }, LIST_MS);
    const comps = setInterval(() => { if (!document.hidden) loadComputers(); }, COMPUTERS_MS);
    return () => { clearInterval(lists); clearInterval(comps); };
  }, []);

  const current = job && String(job.id) === String(selectedId) ? job : null;
  const active = selectedId != null && asksAgain(current, jobError);

  useEffect(() => {
    if (selectedId == null || !active) return;
    let inFlight = false;
    const tick = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try { await loadJob(selectedId); } finally { inFlight = false; }
    };
    const timer = setInterval(tick, POLL_MS);
    const onVisible = () => { if (!document.hidden) tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [selectedId, active]);

  useEffect(() => {
    if (!active || !current?.deadline_at) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, current?.deadline_at]);

  const lastState = useRef(null);
  useEffect(() => {
    const state = current?.state;
    if (state && lastState.current && state !== lastState.current) { loadJobs(); if (isTerminal(state)) loadComputers(); }
    lastState.current = state || null;
  }, [current?.state]);

  async function act(fn, { conflict } = {}) {
    if (!current || busyRef.current) return;
    const id = current.id;
    busyRef.current = true;
    setBusy(true); setActionError(""); setNotice("");
    try {
      await fn(id);
      await loadJob(id);
    } catch (e) {
      if (e.status === 409) { await loadJob(id); setActionError(conflict || e.detail || "The job state changed. It has been reloaded."); }
      else setActionError(errorText(e));
      if ([403, 404, 502].includes(e.status)) loadJob(id);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function choose(kind, optionId) {
    const version = current.version;
    act(id => (kind === "boot" ? pxeApi.chooseBoot : pxeApi.chooseGrub)(id, optionId, version),
      { conflict: "The screen changed before your choice was applied. The options were reloaded: check them and choose again." });
  }

  function refreshShot() {
    act(id => pxeApi.refreshShot(id));
  }

  // A question about the job shown. When it is answered the job is read again: one that no longer offers the action (it
  // moved on, finished or was taken over meanwhile) is refused, nothing is sent, and the panel shows the job as it is now.
  function askAboutJob(shown, flag, question) {
    return confirm({ ...question, targets: [`${shown.computer_name} (#${shortId(shown.id)}), ${stateLabel(shown)}`],
      revalidate: async () => {
        const refusal = jobActionChange(shown, await pxeApi.job(shown.id), flag);
        if (refusal) loadJob(shown.id);
        return refusal;
      } });
  }

  async function cancel() {
    const shown = current;
    if (!shown || busyRef.current) return;
    if (!(await askAboutJob(shown, "cancel", { title: `Cancel the job for ${shown.computer_name} (#${shortId(shown.id)})?`,
      action: "Cancel job", impact: "The automation stops before anything is installed, and the job closes as cancelled." }))) return;
    act(id => pxeApi.cancel(id));
  }

  async function acknowledge() {
    const shown = current;
    if (!shown || busyRef.current) return;
    if (!(await askAboutJob(shown, "acknowledge", { title: `Acknowledge the failed job for ${shown.computer_name} (#${shortId(shown.id)})?`,
      action: "Acknowledge", tone: "primary", impact: `This allows a new install job for ${shown.computer_name}.` }))) return;
    act(async id => { await pxeApi.acknowledge(id); loadComputers(); loadJobs(); });
  }

  async function takeover() {
    const jobBefore = current;
    if (!jobBefore || busyRef.current) return;
    if (!(await askAboutJob(jobBefore, "takeover", isSimulated(jobBefore)
      ? { title: "Stop the simulated job?", action: "Stop the job", impact: "No real console is opened in simulation." }
      : { title: "Stop the automation and continue manually in the KVM console?", action: "Stop and open the console",
        impact: `Lab Manager stops working on ${jobBefore.computer_name}'s screen; its KVM console opens for you to continue by hand.` }))) return;
    act(async id => {
      const result = await pxeApi.takeover(id);
      if (!mounted.current) return;
      const decision = takeoverConsole(jobBefore, result);
      if (decision.simulated) {
        // The manual_takeover state text already explains the simulation.
        setConsoleTarget(null);
      } else if (decision.open) {
        setConsoleTarget(decision.open);
        onOpenConsole(decision.open.deviceId, decision.open.port);
      } else {
        setConsoleTarget(null);
        setNotice("Automation stopped. Open the console from the Consoles page.");
      }
    });
  }

  function openConsole(target) {
    if (!current || isSimulated(current) || !target) return;
    onOpenConsole(target.deviceId, target.port);
  }

  function openStart(selection) {
    draftRef.current = null;
    setDialog({ kind: "start", ...selection, kvmLabel: portText(selection.kvm) });
  }

  // Starts a draft created elsewhere (the API, another tab or user) from its job panel; closing does not cancel it.
  function resumeStart(jobData) {
    if (!jobData || busyRef.current || dialog) return;
    draftRef.current = { id: jobData.id, resumed: true };
    setDialog({ kind: "start", resumed: true, jobId: jobData.id, createdBy: jobData.created_by || "",
      computer: { key: jobData.computer_key, name: jobData.computer_name }, facts: whereabouts(rows.find(r => r.key === jobData.computer_key)),
      kvmLabel: kvmOf(jobData, kvmNames), method: jobData.reboot_method });
  }

  // After a failed start: which draft the dialog may retry (and, unless resumed, cancel on close).
  // A 409 means the job id may be stale (started elsewhere, expired, closed): keep it only while it is still a startable draft.
  async function draftAfterFailure(id, resumed, err) {
    if (err?.status === 404) return null;
    if (err?.status !== 409) return { id, resumed };
    try {
      const data = await pxeApi.job(id);
      return data?.state === "draft" && canFlags(data).start ? { id, resumed } : null;
    } catch {
      return null;
    }
  }

  async function submitStart(password, reason) {
    const { computer, kvm, method } = dialog;
    // A resumed dialog always starts its own job and never creates one, even after loadJobs dropped draftRef.
    const resumed = dialog.resumed === true;
    let id = resumed ? dialog.jobId : draftRef.current?.id;
    try {
      if (id == null) {
        const created = await pxeApi.createJob({ computer_key: computer.key, kvm_device_id: kvm.device_id, kvm_port: kvm.port, reboot_method: method });
        id = created?.id;
      }
      draftRef.current = { id, starting: true, resumed };
      await pxeApi.start(id, password, reason);
    } catch (e) {
      if (id != null) draftRef.current = await draftAfterFailure(id, resumed, e);
      if (!mounted.current) releaseDraft();
      // Another install may be running (run limit) or the computer was taken: show the current blockers.
      else if (e?.status === 409) { loadComputers(); loadJobs(); }
      throw e;
    }
    draftRef.current = null;
    openJob(id);
    loadJobs(); loadComputers();
  }

  async function submitInstall(password) {
    const id = current.id;
    const sentKey = `${id}:${current.version}`;
    if (installSent === sentKey) return;
    try {
      await pxeApi.install(id, password, current.rewrite_hash ?? current.rewrite?.hash);
      setInstallSent(sentKey);
    } catch (e) {
      if (e.status !== 409) throw e;
      await loadJob(id);
      setActionError("The screen changed since the summary was shown. Review the reloaded summary before starting the install.");
      return;
    }
    await loadJob(id);
  }

  async function submitComplete(password) {
    const id = current.id;
    try {
      await pxeApi.complete(id, password);
    } catch (e) {
      if (e.status !== 409) throw e;
      setActionError("The job state changed. It has been reloaded.");
    }
    await loadJob(id);
  }

  function closeDialog(submitted) {
    const wasStart = dialog?.kind === "start";
    setDialog(null);
    if (!wasStart || submitted) return;
    const draft = draftRef.current;
    draftRef.current = null;
    if (draft?.id == null || draft.resumed || draft.starting) return;
    // Cancel only while it is still this dialog's unstarted draft: someone may have started it from its job panel.
    pxeApi.job(draft.id)
      .then(data => data?.state === "draft" ? pxeApi.cancel(draft.id) : null)
      .catch(() => {})
      .finally(() => { if (mounted.current) { loadJobs(); loadComputers(); if (String(selectedRef.current) === String(draft.id)) loadJob(draft.id); } });
  }

  const map = useMemo(() => buildMap(data, { operate: role.operate }), [data, role.operate]);
  const rows = useMemo(() => computerRows(computers, map, { isRemoved: name => isRemovedServer(name, data?.hidden) }), [computers, map, data?.hidden]);
  const passwordMode = config?.password_mode;
  const simulated = config?.driver === "simulated";
  const open = selectedId != null, can = canFlags(current);
  const banners = <>
    {simulated && <p role="status" className="k-note pi-sim">Simulation mode: jobs run against a simulated computer. No KVM, PDU or real computer is touched.</p>}
    {config?.available === false && <p role="alert" className="k-note pi-gap" data-tone="warn">No install can start now: this Lab Manager server has no working driver for the KVM screens. Tell the lab administrator.</p>}
    {passwordMode === "unavailable" && <p role="alert" className="k-note pi-gap" data-tone="warn">Remote install requires a configured password. Ask a lab administrator to enable accounts or set the Lab Manager password.</p>}
  </>;

  return <>
    {!open ? <Page name="pxe" title="Remote install" note={`Reinstall a computer through its KVM screen.${config?.new_repo_host ? ` Install URLs are rewritten to ${config.new_repo_host}.` : ""}`}
      tools={<Btn onClick={() => { loadComputers(); loadJobs(); }}>Refresh list</Btn>}>
      {banners}
      <InstallList config={config} rows={rows} loading={computers === null} note={unreadText(errors, ["locations", "monitoring", "owners"])} computersError={computersError} jobs={jobs} jobsError={jobsError} choice={choice}
        onPick={pick} onChoice={setChoice} onReload={() => { loadComputers(); reload(); }} onOpenJob={openJob} onStart={openStart}/>
    </Page> : <Page name="pxe" className="pi-open-job" title={current ? <>Install on <bdi>{current.computer_name}</bdi></> : "Remote install"}
      note={current ? <span dir="auto" title={`Job ${current.id}`}>{[whereabouts(rows.find(r => r.key === current.computer_key)), `${kvmOf(current, kvmNames)}, ${restartText(current.reboot_method)}`, `Job ${shortId(current.id)}${current.created_by ? ` by ${current.created_by}` : ""}, ${whenText(current.created_at)}`].filter(Boolean).join(". ")}</span> : null}
      tools={<><IconBtn kind="quiet" icon="back" label="Back to the computers" className="pi-back" onClick={() => closeJob()}/>
        {current && can.takeover && current.state !== "failed" && <Btn icon="console" disabled={busy} onClick={takeover}>{takeoverWord(current)}</Btn>}
        {current && can.cancel && <Btn disabled={busy} onClick={cancel}>Cancel job</Btn>}</>}>
      {banners}
      <JobView job={current} error={jobError ? errorText(jobError) : ""} onReload={jobError?.status === 404 ? null : () => loadJob()} now={now} busy={busy} actionError={actionError} notice={notice} canAdmin={canAdmin}
        consoleTarget={consoleTarget} installSent={!!current && installSent === `${current.id}:${current.version}`} kvmNames={kvmNames}
        onChoose={choose} onRefreshShot={refreshShot} onTakeover={takeover} onOpenConsole={openConsole} onAcknowledge={acknowledge} onStart={resumeStart}
        onInstall={() => { if (!busyRef.current) setDialog({ kind: "install" }); }} onComplete={() => setDialog({ kind: "complete" })}
        onAgain={closeJob} onLab={key => lab.goTo("lab", { target: { kind: "server", id: key } })}/>
    </Page>}

    {dialog?.kind === "start" && <PxeConfirmDialog title="Reboot and open boot menu" confirmLabel="Reboot" busyLabel="Starting" requireReason
      danger={dialog.method === "pdu_cycle"} passwordMode={passwordMode} onSubmit={submitStart} onClose={closeDialog}>
      <p><strong dir="auto">{dialog.computer.name}</strong><br/>{[dialog.facts, dialog.kvmLabel].filter(Boolean).join(", ")}</p>
      {dialog.resumed && <p title={`Job ${dialog.jobId}`}>Starts the existing job #{shortId(dialog.jobId)}{dialog.createdBy ? `, created by ${dialog.createdBy}` : ""}.</p>}
      <p>Reboot method: <strong>{REBOOT_METHOD_LABELS[dialog.method] || dialog.method}</strong></p>
      {dialog.method === "pdu_cycle" && <p className="k-bad">Power to the computer's PDU outlets will be cut and restored. The computer is not shut down cleanly.</p>}
      <SshNotice lab={{ data, errors }} name={dialog.computer.name}/>
      <p>Nothing is installed at this step. You will choose the boot entry and confirm the install separately.</p>
      <p dir="rtl" lang="he">הפעולה מאתחלת את המחשב ופותחת את תפריט האתחול. נדרשת סיסמה לאישור.</p>
    </PxeConfirmDialog>}
    {dialog?.kind === "install" && current && <PxeConfirmDialog title="Start install" confirmLabel="Start install" busyLabel="Starting the install" danger
      passwordMode={passwordMode} onSubmit={submitInstall} onClose={closeDialog}>
      <p><strong dir="auto">{current.computer_name}</strong><br/>{kvmOf(current, kvmNames)}, <span dir="auto">{profileOf(current)}</span></p>
      <p className="k-bad">The installer may erase the disk and overwrite the operating system and all data on this computer, depending on the profile. This cannot be undone or cancelled once sent.</p>
      <SshNotice lab={{ data, errors }} name={current.computer_name}/>
      <p dir="rtl" lang="he">ההתקנה עלולה לדרוס את מערכת ההפעלה והמידע במחשב. נדרשת סיסמה לאישור.</p>
    </PxeConfirmDialog>}
    {dialog?.kind === "complete" && current && <PxeConfirmDialog title="Mark as completed" confirmLabel="Mark as completed" busyLabel="Saving"
      passwordMode={passwordMode} onSubmit={submitComplete} onClose={closeDialog}>
      <p><strong dir="auto">{current.computer_name}</strong></p>
      <p>Confirm only after you have checked that the install finished successfully on this computer.</p>
    </PxeConfirmDialog>}
  </>;
}
