// Remote install (?tab=pxe): what the page says about the computers and the jobs, and the rules behind it. Pure (no React,
// no DOM). The server's own state labels are Hebrew and the page speaks English, so every state, step, stop and event has
// its words here. "Computer" is the word of the server's messages and of the confirmations; the page keeps to it.
import { blockerText, isSimulated, isTerminal, normalizeOptions, shortId, toMillis } from "../api/pxe.js";
import { placeText } from "../map/tableModel.js";

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (value == null ? "" : String(value).trim());
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });

// ── times ──
const HM = { hour: "2-digit", minute: "2-digit" };
// "09:01" today, "21 Dec 14:02" on another day, "21 Dec 2025 14:02" in another year, "" for no time.
export function whenText(value, now = Date.now()) {
  const ms = toMillis(value);
  if (!Number.isFinite(ms)) return "";
  const at = new Date(ms), today = new Date(now), time = at.toLocaleTimeString("en-GB", HM);
  if (at.toDateString() === today.toDateString()) return time;
  return `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(at.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) })} ${time}`;
}
export const secondsText = value => {
  const ms = toMillis(value);
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString("en-GB", { ...HM, second: "2-digit" }) : "";
};
// How long something took: "40 seconds", "12 minutes", "1 hour 5 minutes".
export function lengthText(from, to) {
  const seconds = Math.round((toMillis(to) - toMillis(from)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const n = (count, one) => `${count} ${one}${count === 1 ? "" : "s"}`;
  if (seconds < 90) return n(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return n(minutes, "minute");
  return `${n(Math.floor(minutes / 60), "hour")}${minutes % 60 ? ` ${n(minutes % 60, "minute")}` : ""}`;
}

// ── the way of a job ── one step per state, in the order they happen. you: the job waits for a person there.
export const STEPS = [
  { state: "rebooting", name: "Restart the computer" },
  { state: "waiting_for_menu", name: "Open its boot menu" },
  { state: "waiting_for_choice", name: "Choose the network boot entry", you: true },
  { state: "waiting_for_grub", name: "Start from the network" },
  { state: "waiting_for_grub_choice", name: "Choose the install profile", you: true },
  { state: "updating_urls", name: "Change the install addresses" },
  { state: "ready_to_install", name: "Check and start the install", you: true },
  { state: "installing", name: "Start the installer" },
  { state: "install_started", name: "Install the system" },
];
const ORDER = STEPS.map(step => step.state);
export const stepName = state => STEPS.find(step => step.state === state)?.name || "";

// A state in a word or two, for a table row and for the questions about a job.
const WORDS = {
  draft: "Not started", rebooting: "Restarting", waiting_for_menu: "Opening the boot menu", waiting_for_choice: "Waiting for the boot entry",
  waiting_for_grub: "Starting from the network", waiting_for_grub_choice: "Waiting for the install profile", updating_urls: "Changing the addresses",
  ready_to_install: "Ready to install", installing: "Starting the installer", install_started: "Installing",
  completed: "Completed", failed: "Failed", cancelled: "Cancelled", manual_takeover: "Taken over by hand",
};
export const stateWord = state => WORDS[state] || text(state);
const lower = word => word.charAt(0).toLowerCase() + word.slice(1);
// The same job with an English label inside a sentence, so that every text built from it (api/pxe.js) is English too.
export const inEnglish = job => (job && typeof job === "object" && job.state ? { ...job, state_label: lower(stateWord(job.state)) } : job);

export const METHOD_WORDS = { kvm_cad: "Ctrl+Alt+Del via KVM", manual: "Manual, I restart the computer myself", pdu_cycle: "PDU power cycle, cuts power" };
const METHOD_DONE = { kvm_cad: "Ctrl+Alt+Del via KVM", manual: "By hand", pdu_cycle: "PDU power cycle" };
export const methodDone = method => METHOD_DONE[method] || text(method);
const RESTARTS = { kvm_cad: "restart with Ctrl+Alt+Del", manual: "restart by hand", pdu_cycle: "restart by a PDU power cycle" };
export const restartText = method => RESTARTS[method] || text(method);

const newestFirst = events => asArray(events).map((event, i) => ({ event, i, at: toMillis(event?.at) }))
  .sort((a, b) => (Number.isFinite(b.at) ? b.at : 0) - (Number.isFinite(a.at) ? a.at : 0) || a.i - b.i).map(row => row.event);

// The step a job is at, or the one it stopped at; -1 before the first, STEPS.length after the last.
export function stepAt(job) {
  const state = job?.state;
  if (state === "completed") return STEPS.length;
  if (!isTerminal(state)) return ORDER.indexOf(state);
  const left = ORDER.includes(job?.failed_step) ? job.failed_step
    : newestFirst(job?.events).find(e => e?.to_state === state && e.from_state && e.from_state !== state)?.from_state;
  return ORDER.indexOf(left);
}

// The timeline: every step with done | now | failed | left | next (left: cancelled or taken over there), when it ended,
// and what was chosen there.
export function stepsOf(job) {
  const at = stepAt(job), ended = isTerminal(job?.state) && job.state !== "completed";
  const events = newestFirst(job?.events).reverse();
  const entered = state => events.find(e => e?.to_state === state && e.from_state !== state)?.at ?? null;
  const change = asArray(job?.rewrite?.changes), hosts = [...new Set(change.map(c => text(c?.after)).filter(Boolean))];
  const details = {
    rebooting: methodDone(job?.reboot_method),
    waiting_for_choice: text(job?.boot_choice),
    waiting_for_grub_choice: text(job?.grub_choice),
    updating_urls: change.length ? `${change.length === 1 ? "1 address" : `${change.length} addresses`} now on ${hosts.join(", ")}` : job?.rewrite ? "Nothing had to change" : "",
  };
  return STEPS.map((step, i) => {
    const state = i < at ? "done" : i === at ? (!ended ? "now" : job.state === "failed" ? "failed" : "left") : "next";
    const end = i + 1 < STEPS.length ? entered(ORDER[i + 1]) : entered("completed");
    return { ...step, status: state, detail: state === "next" ? "" : details[step.state] || "",
      at: state === "done" ? end : state === "failed" || state === "left" ? entered(job.state) : null };
  });
}

// ── what is happening and what to do ── { title, text, tone, wait } for the block that is always at the same place.
// wait: the job works by itself and nobody has to do anything.
const AUTO = "No action is needed.";
export function nowOf(job, { expired = false, simulated = false } = {}) {
  const name = text(job?.computer_name) || "the computer";
  switch (job?.state) {
    case "draft": return expired
      ? { title: "Not started in time", text: "The job expired. Cancel it or wait; a new job can be created.", tone: "warn" }
      : { title: "Ready to restart", text: "The job has not started. Confirm with the password to reboot the computer.", tone: null };
    case "rebooting": return job.reboot_method === "manual"
      ? { title: "Restart the computer now", text: `Restart ${name} yourself. The job watches its screen and opens the boot menu.`, tone: null }
      : { title: "Restarting the computer", text: `${job.reboot_method === "pdu_cycle" ? "Its power is cut and turned on again." : "Ctrl+Alt+Del goes through the KVM."} ${AUTO}`, tone: null, wait: true };
    case "waiting_for_menu": return { title: "Opening its boot menu", text: `F12 is pressed until the menu is on the screen. ${AUTO}`, tone: null, wait: true };
    case "waiting_for_choice": return { title: stepName(job.state), text: "Read from the computer's screen. The highlighted entry is what the computer would start on Enter.", tone: null };
    case "waiting_for_grub": return { title: "Starting from the network", text: `Waiting for the install menu (GRUB). ${AUTO}`, tone: null, wait: true };
    case "waiting_for_grub_choice": return { title: `${stepName(job.state)} (GRUB)`, text: "Read from the computer's screen. Nothing is installed yet: you check the command line first.", tone: null };
    case "updating_urls": return { title: "Changing the install addresses", text: `The entry is edited on the screen and read back. ${AUTO}`, tone: null, wait: true };
    case "ready_to_install": return { title: "Check, then start the install", text: "", tone: null };
    case "installing": return { title: "Starting the installer", text: "The install command was sent. Waiting for the installer to appear on screen.", tone: null, wait: true };
    case "install_started": return { title: "Installing", text: "Installer started, waiting for completion. The install is not finished until this job says it is completed.", tone: null, wait: true };
    case "completed": return { title: "Completed", text: `The install is completed.${job.completion_signal === "installed_os_booted" ? " The new system started after the installer's own restart." : job.completion_signal === "manual" ? " A person checked it and marked it as completed." : ""}`, tone: "ok" };
    case "cancelled": return { title: "Cancelled", text: "This job was cancelled before anything was installed.", tone: null };
    case "manual_takeover": return { title: "Taken over by hand", tone: "warn", text: simulated
      ? `Automation stopped. This was a simulation, so there is no real console. In a real job this opens the KVM console for port ${job.kvm_port ?? "?"}.`
      : "Automation stopped. Continue manually in the KVM console." };
    case "failed": { const n = stepAt(job), nothing = job.install_may_have_started ? "" : " Nothing was installed.";
      return { title: stopOf(job).what.replace(/\.$/, ""), text: `${STEPS[n] ? `The job failed at step ${n + 1} of ${STEPS.length}, "${STEPS[n].name}".` : "The job failed."}${nothing}`, tone: "bad" }; }
    default: return { title: stateWord(job?.state) || "Loading job", text: "", tone: null };
  }
}

// Why a job stopped, in plain words, and what to do about it. The server's code and its own sentence are shown as well.
const UNSAFE = ["The install entry could not be changed safely, so nothing was started.", "Choose another profile, or have the entry corrected on the network boot server."];
const STOPS = {
  reboot_timeout: ["The computer did not restart in time.", "If its system ignored Ctrl+Alt+Del, start again with another reboot method."],
  boot_menu_timeout: ["The boot menu did not open.", "Start again. If it happens again, check in its BIOS that F12 opens the boot menu."],
  user_timeout: ["Nobody answered in time, so the job stopped.", "Start again and stay on this page: the job needs your choice three times."],
  grub_timeout: ["The install menu did not appear after the network boot.", "Check the network cable and the network boot server, then start again."],
  rewrite_timeout: ["The install entry did not open for editing in time.", "Start again. If it happens again, install by hand in the console."],
  installer_timeout: ["The installer did not appear on the screen in time.", "Look at the screen to see what the computer started."],
  completion_timeout: ["The end of the install was not seen in time.", "Look at the screen: the install may still be running, or it may wait for an answer."],
  internal_error: ["Lab Manager had an error and stopped the job.", "Look at the screen, then start again. If it happens again, tell the administrator."],
  interrupted: ["Lab Manager lost the job before the install was sent.", "Start again; a stopped job never goes on by itself."],
  draft_expired: ["The job was not started in time.", "Start again."],
  kvm_disconnected: ["The console session to the KVM was lost.", "Check on the Consoles page that the KVM answers, then start again."],
  power_cycle_failed: ["The PDU did not switch the outlet.", "Check the outlet on the Power page, then start again."],
  no_pxe_entry: ["The boot menu has no network boot entry.", "Turn on network boot in the computer's BIOS, then start again."],
  no_install_entry: ["The install menu has no install entry.", "Have the menu checked on the network boot server, then start again."],
  grub_countdown_expired: ["The install menu started an entry by itself before it could be stopped.", "Look at the screen to see what the computer started."],
  rewrite_verify: ["The changed line on the screen was not as expected, so the change was discarded.", "Start again."],
  grub_password: ["The install menu asks for a password before an entry can be changed.", "Install by hand in the console, or have the menu's password removed."],
  invalid_configuration: ["The repository addresses in the server's settings are not valid.", "Ask the Lab Manager administrator to correct them."],
  installer_error: ["The installer stopped with an error.", "Read the error on the screen."],
  installer_not_started: ["The computer started an operating system instead of the installer.", "Look at the screen, then start again."],
  install_send_failed: ["The start command was not sent completely.", "Look at the screen first: the install may have started."],
  missing_linux_line: UNSAFE, ambiguous_linux_line: UNSAFE, unbalanced_quote: UNSAFE, unsupported_scheme: UNSAFE, credentials_in_url: UNSAFE,
  missing_key: UNSAFE, ambiguous_key: UNSAFE, unexpected_host: UNSAFE, unsupported_layout: UNSAFE,
};
export function stopOf(job) {
  const code = text(job?.error_code), [what, todo] = STOPS[code] || ["The job stopped.", "Look at the screen, then start again."];
  const waited = code === "reboot_timeout" && job?.reboot_method === "manual";
  return { code, detail: text(job?.error_detail && typeof job.error_detail === "object" ? job.error_detail.message || job.error_detail.detail : job?.error_detail),
    what: waited ? "The computer was not restarted in time." : what, todo: waited ? "Start again and restart the computer within a few minutes." : todo };
}

// The warning once an install may have started: "" when nothing may have started. install_sent_at tells a sent command
// from a menu entry that may have booted by itself; needs_acknowledge tells a held computer from a released one.
export function heldText(job) {
  if (!job?.install_may_have_started) return "";
  return [job.install_sent_at != null ? "The install command may already have been sent." : "No install command was sent, but the GRUB menu may have booted an entry on its own.",
    "Do not start again before you looked at the console.",
    job.needs_acknowledge === false ? "An Admin acknowledged this job: the computer is released for new installs." : "A new job for this computer needs Admin acknowledgement."].join(" ");
}

// ── events ── newest first: { at, who, what, detail }
const ACTIONS = {
  create: "Created the job", start: "Started the job", reboot: "Restart", choose_boot: "Chose the network boot entry", choose_grub: "Chose the install profile",
  menu_changed: "The menu on the screen changed", highlight_mismatch: "The choice was not made", refresh_screenshot: "Read the screen again",
  install_blocked: "Did not start the install", install_sent: "Sent the install command", install: "Started the install", installer_reboot: "The installer restarted the computer",
  failed: "The job failed", cancel: "Cancelled the job", takeover: "Took over by hand", complete: "Marked the install as completed", acknowledge: "Acknowledged the job",
  expired: "Not started in time", denied: "The password was refused", reconnected: "Opened the console session again", passive_monitor: "Went on without the screen",
};
export function eventRows(events) {
  return newestFirst(events).map((e, i) => {
    const moved = e?.action === "transition";
    const what = moved ? (e.to_state === "completed" ? "Completed" : stepName(e.to_state) || stateWord(e.to_state)) : ACTIONS[e?.action] || text(e?.action) || stateWord(e?.to_state);
    let detail = text(e?.detail && typeof e.detail === "object" ? e.detail.message || JSON.stringify(e.detail) : e?.detail);
    if (e?.action === "create") detail = detail.replace(/^Reboot method: (\w+)$/, (all, method) => `Reboot method: ${methodDone(method)}`);
    if (e?.action === "denied") detail = { start: "To start the job", install: "To start the install", complete: "To mark it as completed" }[detail] || detail;
    detail = detail.replace(/^(\d+) host change\(s\) verified on screen$/, (all, n) => `${n} address change${n === "1" ? "" : "s"} checked on the screen`);
    if (detail === what) detail = "";
    return { key: e?.id ?? `${e?.at}-${i}`, at: e?.at ?? null, who: !e?.actor || e.actor === "runner" ? "Lab Manager" : text(e.actor), what, detail };
  });
}
// When the picture of the screen was taken: the newest event that has one.
export const screenAt = job => newestFirst(job?.events).find(e => e?.screenshot_ref)?.at ?? null;

export function profileOf(job) {
  if (job?.grub_choice_label) return text(job.grub_choice_label);
  const choice = job?.grub_choice ?? job?.choice;
  return normalizeOptions(job?.grub_options ?? job?.options).find(o => String(o.id) === String(choice))?.label || text(choice);
}
export function kvmOf(job, kvmNames) {
  const name = job?.kvm_device_name || kvmNames?.[job?.kvm_device_id] || (job?.kvm_device_id != null ? `KVM ${job.kvm_device_id}` : "KVM");
  return job?.kvm_port != null ? `${name} port ${job.kvm_port}` : name;
}

// ── the computers ──
// Where it stands: { word, tone, jobId } of the last column. There is room for a few words: the whole label is in its title.
const SHORT = { driver_unavailable: "No driver", not_allowlisted: "Not enabled" };
export function computerState(c) {
  if (c?.active_job_id != null) {
    const held = asArray(c.blockers).includes("needs_acknowledge");
    return { word: held ? "Needs an Admin" : `Job ${shortId(c.active_job_id)} is open`, tone: held ? "warn" : "ok", jobId: c.active_job_id };
  }
  const why = asArray(c?.blockers).map(b => SHORT[b] || blockerText(b)).filter(Boolean);
  if (why.length) return { word: why.join(", "), tone: asArray(c.blockers).every(b => b === "run_limit") ? null : "warn", jobId: null };
  return c?.eligible === false ? { word: "Not possible now", tone: "warn", jobId: null } : { word: "Ready", tone: null, jobId: null };
}
// The last time it answered, from the ping monitor: what a person looks at before reinstalling it.
export function lastSeen(server, now = Date.now()) {
  const monitor = server?.monitor, key = server?.status?.key;
  if (!server || !monitor) return "Not monitored";
  if (monitor.status === "up") return `Answered ${whenText(monitor.checked_at, now)}`.trim();
  if (!monitor.host) return "No address";
  const last = whenText(monitor.last_up_at, now);
  return last ? `Last answer ${last}` : key === "pending" ? "Not checked yet" : "No answer yet";
}
// The button that stops the automation: a simulated job has no console to open.
export const takeoverWord = job => (isSimulated(job) ? "Manual takeover (simulation)" : "Open console (manual takeover)");

export const portText = k => `${k.device_name} port ${k.port}`;
export const outletText = p => `${p.device_name} outlet ${p.outlet}`;
export const kvmKey = k => `${k.device_id}:${k.port}`;

// One row per computer the server offers, with what the lab knows about it (nothing is claimed while the lab is not read
// yet: map.ready). A removed server is not offered.
export function computerRows(computers, map, { isRemoved = () => false, now = Date.now() } = {}) {
  return asArray(computers).filter(c => c?.key && !isRemoved(c.name)).map(c => {
    const server = map?.byKey?.get(c.key) || null;
    const row = { key: c.key, name: text(c.name) || c.key, computer: c, server, place: (server && placeText(server)) || text(c.rack), owner: text(server?.owner),
      address: text(server?.address), seen: map?.ready ? lastSeen(server, now) : "", mark: server?.status?.mark || "none",
      ports: asArray(c.kvm).map(portText), outlets: asArray(c.pdu).map(outletText), state: computerState(c), blocked: asArray(c.blockers).map(blockerText).filter(Boolean).join(", ") };
    row.text = [row.name, row.key, row.place, row.owner, row.address, ...row.ports, ...row.outlets, row.state.word, row.blocked].join(" ").toLowerCase();
    return row;
  }).sort((a, b) => natural(a.name, b.name));
}
export function filterRows(rows, q) {
  const words = text(q).toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? rows.filter(row => words.every(word => row.text.includes(word))) : rows;
}

// Why "Reboot and open boot menu" cannot be pressed, or "" when it can.
const WHY_NOT = { needs_acknowledge: "an Admin has to acknowledge its last job first", active_job: "a job for it is already open",
  driver_unavailable: "Lab Manager has no working driver for the KVM screens", not_allowlisted: "it is not enabled for remote install", kvm_port_busy: "another job uses its KVM port" };
export function startRefusal({ computer, kvm, method, passwordMode }) {
  if (!computer) return "Choose a computer first.";
  const why = asArray(computer.blockers).map(b => WHY_NOT[b] || blockerText(b)).filter(Boolean);
  if (computer.eligible === false) return `This computer cannot be installed remotely right now${why.length ? `: ${why.join(", ")}.` : "."}`;
  if (computer.active_job_id != null) return "This computer already has an active job.";
  if (!kvm) return "Choose the KVM port this computer is connected to.";
  if (!method) return "Choose a reboot method.";
  if (method === "pdu_cycle" && !asArray(computer.pdu).length) return "No PDU outlet is mapped to this computer.";
  return passwordMode === "unavailable" ? "Remote install requires a configured password." : "";
}

// ── the jobs ── the running ones (drafts are not running) and the others, newest first as the server sends them.
export const isRunning = job => !!job && job.state !== "draft" && !isTerminal(job.state);
export function jobRows(jobs, now = Date.now()) {
  return asArray(jobs).map(job => {
    const held = job.needs_acknowledge === true;
    return { id: job.id, name: text(job.computer_name), word: held ? `${stateWord(job.state)}, needs an Admin` : stateWord(job.state), at: whenText(job.created_at, now), by: text(job.created_by),
      tone: held || job.state === "manual_takeover" ? "warn" : job.state === "failed" ? "bad" : isRunning(job) ? "ok" : null, running: isRunning(job),
      why: job.state === "failed" ? stopOf(job).what : "" };
  });
}

// ── the address ── ?tab=pxe&server=<key> has that computer chosen, ?tab=pxe&show=<job id> is that job.
export function installAddress(search) {
  const params = new URLSearchParams(search || ""), show = params.get("show") || "";
  return { job: /^[0-9a-f]{8,64}$/i.test(show) ? show : null, computer: text(params.get("server")).slice(0, 200).toLowerCase() };
}
export function installSearch({ job = null, computer = "" } = {}) {
  const params = new URLSearchParams({ tab: "pxe" });
  if (computer) params.set("server", computer);
  if (job) params.set("show", String(job));
  return `?${params}`;
}
