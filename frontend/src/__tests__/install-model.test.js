// node --test src/__tests__/install-model.test.js
// Remote install (install/installModel.js): the words for every state, the timeline, what to do when a job stops, the
// rows of the computers and the jobs, and the address.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STATE_LABELS, jobActionChange, stateWord } from "../api/pxe.js";
import { STEPS, asksAgain, computerRows, computerState, eventRows, filterRows, heldText, installAddress, installSearch, isRunning, jobRows, lastSeen,
  lengthText, nowOf, profileOf, screenAt, startRefusal, stepAt, stepsOf, stopOf, takeoverWord, whenText } from "../install/installModel.js";

const HEBREW = /[\u0590-\u05ff]/;
const STATES = Object.keys(STATE_LABELS);
const at = (h, m, s = 0) => new Date(2026, 11, 28, h, m, s).getTime() / 1000;
const NOW = new Date(2026, 11, 28, 12, 0).getTime();
// The events of a real (simulated) job, as the server sends them: newest first.
const EVENTS = [
  { at: at(9, 7, 22), from_state: "updating_urls", to_state: "ready_to_install", actor: "runner", action: "transition", detail: "2 host change(s) verified on screen", screenshot_ref: "00007.svg" },
  { at: at(9, 7, 21), from_state: "waiting_for_grub_choice", to_state: "updating_urls", actor: "admin", action: "choose_grub", detail: "Install Rocky Linux 9.4", screenshot_ref: "00006.svg" },
  { at: at(9, 7, 20), from_state: "waiting_for_grub", to_state: "waiting_for_grub_choice", actor: "runner", action: "transition", detail: "GRUB menu with 5 entries; countdown stopped", screenshot_ref: "00005.svg" },
  { at: at(9, 7, 10), from_state: "waiting_for_choice", to_state: "waiting_for_grub", actor: "admin", action: "choose_boot", detail: "UEFI: IPv4 Intel(R)", screenshot_ref: "00004.svg" },
  { at: at(9, 6, 3), from_state: "waiting_for_menu", to_state: "waiting_for_choice", actor: "runner", action: "transition", detail: "Boot menu with 6 entries", screenshot_ref: "00003.svg" },
  { at: at(9, 6, 2), from_state: "rebooting", to_state: "waiting_for_menu", actor: "runner", action: "transition", detail: "Restart detected; sending F12", screenshot_ref: "00002.svg" },
  { at: at(9, 6, 1), from_state: "rebooting", to_state: "rebooting", actor: "runner", action: "reboot", detail: "Ctrl+Alt+Delete sent through the KVM", screenshot_ref: "" },
  { at: at(9, 6, 0), from_state: "draft", to_state: "rebooting", actor: "admin", action: "start", detail: "new test cycle", screenshot_ref: "00001.svg" },
  { at: at(9, 5, 59), from_state: "", to_state: "draft", actor: "admin", action: "create", detail: "Reboot method: kvm_cad", screenshot_ref: "" },
];
const JOB = { id: "5ed6e6a565dc40958c2e5c9bd8ba2f8b", computer_key: "opt94", computer_name: "Opt94", kvm_device_id: "kvm-unit1", kvm_port: 8, reboot_method: "kvm_cad", driver: "simulated",
  state: "ready_to_install", state_label: "מוכן להתקנה", boot_choice: "UEFI: IPv4 Intel(R)", grub_choice: "Install Rocky Linux 9.4", grub_options: [{ id: "o1", label: "Install Rocky Linux 9.4" }],
  rewrite: { changes: [{ key: "inst.repo", before: "webrepo", after: "192.0.2.101" }, { key: "inst.ks", before: "webrepo", after: "192.0.2.101" }] }, events: EVENTS, created_at: at(9, 5, 59), created_by: "admin" };

test("every state of the server has an English word, one block of text and, but for the ends, one step", () => {
  for (const state of STATES) {
    assert.ok(stateWord(state) && !HEBREW.test(stateWord(state)), state);
    const block = nowOf({ ...JOB, state, error_code: "boot_menu_timeout" });
    assert.ok(block.title, `${state} has a title`);
    assert.ok(!HEBREW.test(block.title + block.text), state);
    assert.doesNotMatch(block.title + block.text, /undefined|null| — | · |→/, state);
  }
  assert.deepEqual(STEPS.map(s => s.state), STATES.filter(s => !["draft", "completed", "failed", "cancelled", "manual_takeover"].includes(s)), "one step per working state, in their order");
  assert.deepEqual(STEPS.filter(s => s.you).map(s => s.state), ["waiting_for_choice", "waiting_for_grub_choice", "ready_to_install"], "where the job waits for a person");
  assert.equal(stateWord("something_new"), "something_new", "a state this page does not know is shown as it is");
});

test("a refusal about a job read from the server is in English, whatever label the server sends", () => {
  assert.match(JOB.state_label, HEBREW);
  const refusal = jobActionChange(JOB, { ...JOB, state: "manual_takeover", can: {} }, "cancel");
  assert.match(refusal, /^The job for Opt94 is taken over by hand now; this is no longer possible\. Nothing was sent/);
  assert.doesNotMatch(refusal, HEBREW);
});

test("a manual restart asks the person to act; the automatic states say that nothing is needed", () => {
  assert.match(nowOf({ ...JOB, state: "rebooting", reboot_method: "manual" }).title, /^Restart the computer now$/);
  assert.equal(nowOf({ ...JOB, state: "rebooting", reboot_method: "manual" }).wait, undefined);
  for (const state of ["rebooting", "waiting_for_menu", "waiting_for_grub", "updating_urls"]) {
    assert.match(nowOf({ ...JOB, state }).text, /No action is needed\./, state);
    assert.equal(nowOf({ ...JOB, state }).wait, true, state);
  }
  assert.match(nowOf({ ...JOB, state: "install_started" }).text, /not finished until this job says it is completed/);
  assert.match(nowOf({ ...JOB, state: "draft" }, { expired: true }).text, /^The job expired\. Cancel it or wait; a new job can be created\.$/);
});

test("the timeline: done steps with their time and what was chosen, the current step, the ones to come", () => {
  const steps = stepsOf(JOB);
  assert.deepEqual(steps.map(s => s.status), ["done", "done", "done", "done", "done", "done", "now", "next", "next"]);
  assert.equal(steps[0].at, at(9, 6, 2), "a step ends when the next one begins");
  assert.equal(steps[2].detail, "UEFI: IPv4 Intel(R)");
  assert.equal(steps[4].detail, "Install Rocky Linux 9.4");
  assert.equal(steps[5].detail, "2 addresses now on 192.0.2.101");
  assert.equal(steps[6].at, null);
  assert.equal(steps[7].detail, "");
  assert.ok(stepsOf({ ...JOB, state: "completed" }).every(s => s.status === "done"));
  assert.equal(stepAt({ state: "draft" }), -1);
});

test("a job that ended early shows where: the failed step, or the state it was cancelled or taken over in", () => {
  const failed = { ...JOB, state: "failed", failed_step: "waiting_for_menu", error_code: "boot_menu_timeout", error_detail: "The operating system started; F12 was not received in time",
    install_may_have_started: false, events: [{ at: at(9, 9), from_state: "waiting_for_menu", to_state: "failed", action: "failed" }, ...EVENTS.slice(5)] };
  assert.deepEqual(stepsOf(failed).map(s => s.status).slice(0, 3), ["done", "failed", "next"]);
  assert.equal(stepsOf(failed)[1].at, at(9, 9));
  assert.deepEqual(nowOf(failed), { title: "The boot menu did not open", text: "The job failed at step 2 of 9, \"Open its boot menu\". Nothing was installed.", tone: "bad" });
  assert.doesNotMatch(nowOf({ ...failed, install_may_have_started: true }).text, /Nothing was installed/, "never promised once an entry may have booted");
  const cancelled = { ...JOB, state: "cancelled", events: [{ at: at(9, 8), from_state: "waiting_for_choice", to_state: "cancelled", action: "cancel" }, ...EVENTS.slice(4)] };
  assert.deepEqual(stepsOf(cancelled).map(s => s.status).slice(0, 4), ["done", "done", "left", "next"]);
  assert.equal(stepAt({ state: "cancelled", events: [{ from_state: "draft", to_state: "cancelled" }] }), -1, "a cancelled draft reached no step");
  assert.equal(stepAt({ state: "failed", failed_step: "install_started" }), 8);
  assert.equal(nowOf({ state: "failed", failed_step: "bogus" }).text, "The job failed. Nothing was installed.", "a step nobody knows is not named");
});

test("every stop code of the server has a plain sentence and an advice; the server's own code and sentence stay", () => {
  const runner = readFileSync(new URL("../../../backend/app/pxe/runner.py", import.meta.url), "utf8"), rewrite = readFileSync(new URL("../../../backend/app/pxe/rewrite.py", import.meta.url), "utf8");
  const codes = new Set([...runner.matchAll(/_fail\(db, job, "(\w+)"/g), ...rewrite.matchAll(/RewriteError\("(\w+)"/g), ...runner.matchAll(/RewriteError\("(\w+)"/g)].map(m => m[1]));
  for (const code of Object.values(JSON.parse(/TIMEOUT_CODES = (\{[\s\S]*?\})/.exec(runner)[1].replace(/\s+/g, " ")))) codes.add(code);
  assert.ok(codes.size > 20, String(codes.size));
  for (const code of codes) {
    const stop = stopOf({ error_code: code, error_detail: "detail of the server" });
    assert.notEqual(stop.what, "The job stopped.", `${code} has words of its own`);
    assert.ok(stop.todo.endsWith("."), code);
    assert.deepEqual([stop.code, stop.detail], [code, "detail of the server"]);
    assert.doesNotMatch(stop.what + stop.todo, / — | · |→|!/, code);
  }
  assert.equal(stopOf({ error_code: "brand_new" }).what, "The job stopped.");
  assert.match(stopOf({ error_code: "reboot_timeout", reboot_method: "manual" }).todo, /restart the computer within a few minutes/);
});

test("the warning after an install may have started tells a sent command from a menu that booted by itself, and a held computer from a released one", () => {
  assert.equal(heldText({ install_may_have_started: false, install_sent_at: null, needs_acknowledge: false }), "");
  assert.equal(heldText(null), "");
  const sent = "The install command may already have been sent.", grub = "No install command was sent, but the GRUB menu may have booted an entry on its own.";
  const held = "A new job for this computer needs Admin acknowledgement.", released = "An Admin acknowledged this job: the computer is released for new installs.";
  const cases = [[{ install_sent_at: 5, needs_acknowledge: true }, sent, held], [{ install_sent_at: 5, needs_acknowledge: false }, sent, released],
    [{ install_sent_at: null, needs_acknowledge: true }, grub, held], [{ install_sent_at: null, needs_acknowledge: false }, grub, released],
    // An older server that does not say whether the computer is held: the careful words.
    [{ install_sent_at: 0 }, sent, held], [{}, grub, held]];
  for (const [job, first, last] of cases) assert.equal(heldText({ ...job, install_may_have_started: true }), `${first} Do not start again before you looked at the console. ${last}`);
});

test("the events are newest first, in words, and Lab Manager is named instead of the runner", () => {
  const rows = eventRows([...EVENTS].reverse());
  assert.deepEqual(rows.slice(0, 2).map(r => [r.who, r.what, r.detail]), [["Lab Manager", "Check and start the install", "2 address changes checked on the screen"], ["admin", "Chose the install profile", "Install Rocky Linux 9.4"]]);
  assert.deepEqual(rows.at(-1), { key: `${at(9, 5, 59)}-8`, at: at(9, 5, 59), who: "admin", what: "Created the job", detail: "Reboot method: Ctrl+Alt+Del via KVM" });
  assert.equal(eventRows([{ action: "transition", from_state: "updating_urls", to_state: "ready_to_install", detail: "1 host change(s) verified on screen" }])[0].detail, "1 address change checked on the screen");
  assert.equal(eventRows([{ action: "denied", detail: "install", actor: "op" }])[0].detail, "To start the install");
  assert.deepEqual(eventRows(undefined), []);
  assert.equal(screenAt(JOB), at(9, 7, 22));
  assert.equal(screenAt({ events: [] }), null);
});

test("the rows of the computers: what the lab knows is joined, a removed server is not offered, the filter needs every word", () => {
  const server = { key: "opt94", name: "Opt94", rack: "Rack-04", floor: 3, owner: "Limor Romano", address: "192.0.2.94", status: { key: "up", mark: "up" }, monitor: { host: "192.0.2.94", status: "up", checked_at: new Date(2026, 11, 28, 8, 53).toISOString() } };
  const map = { ready: true, byKey: new Map([["opt94", server]]) };
  const c = (key, name, more) => ({ key, name, rack: "Rack-01", kvm: [{ device_id: "k1", device_name: "KVM-Unit-1", port: 8 }], pdu: [{ device_id: "p4", device_name: "PDU-Rack-04", outlet: 18 }], eligible: true, blockers: [], active_job_id: null, ...more });
  const rows = computerRows([c("opt106", "Opt106"), c("opt94", "Opt94"), c("gone", "Gone")], map, { isRemoved: name => name === "Gone", now: NOW });
  assert.deepEqual(rows.map(r => r.name), ["Opt94", "Opt106"], "natural order, without the removed one");
  assert.deepEqual([rows[0].place, rows[0].owner, rows[0].address, rows[0].seen], ["Rack-04, floor 3", "Limor Romano", "192.0.2.94", "Answered 08:53"], "the lab's place wins over the KVM's rack");
  assert.deepEqual([rows[1].place, rows[1].seen, rows[1].address], ["Rack-01", "Not monitored", ""], "a computer the lab does not know keeps the server's rack");
  assert.deepEqual(filterRows(rows, "rack-04 limor").map(r => r.key), ["opt94"]);
  assert.deepEqual(filterRows(rows, "outlet 18 zzz"), []);
  assert.equal(filterRows(rows, "  ").length, 2);
  assert.deepEqual(computerRows(null, map), []);
  const early = computerRows([c("opt94", "Opt94")], { ready: false, byKey: new Map() })[0];
  assert.deepEqual([early.seen, early.place], ["", ""], "before the lab was read nothing is claimed, not even the rack of its KVM");
});

test("whose a computer is: nobody's only when the owners were read, and no server of the lab says nothing", () => {
  const c = { key: "opt94", name: "Opt94", kvm: [], pdu: [] }, whose = (server, ready = true) => computerRows([c], { ready, byKey: new Map(server ? [["opt94", server]] : []) }, { now: NOW })[0].whose;
  assert.equal(whose({ owner: "Limor Romano", noOwner: false }), "owner Limor Romano");
  assert.equal(whose({ owner: "", noOwner: true }), "no owner");
  assert.equal(whose({ owner: "", noOwner: false }), "owner not known", "the owners could not be read");
  assert.deepEqual([whose(null), whose(null, false)], ["", "owner not known"], "not on the map, and a map that was not read");
  const list = readFileSync(new URL("../install/InstallList.jsx", import.meta.url), "utf8"), page = readFileSync(new URL("../pages/RemoteInstallView.jsx", import.meta.url), "utf8");
  assert.match(list, /\[row\.place, row\.whose\]/);
  assert.match(page, /const whereabouts = row => \[row\?\.place, row\?\.whose\]/, "the question before a restart says it too");
  assert.match(page, /note=\{unreadText\(errors, \["locations", "monitoring", "owners"\]\)\}/);
});

test("the open job is read again until it ends, also when its first read failed; one that is gone is not", () => {
  assert.deepEqual([asksAgain({ state: "waiting_for_choice" }), asksAgain({ state: "draft" }), asksAgain({ state: "completed" }), asksAgain({ state: "failed" }, { status: 502 })], [true, true, false, false]);
  assert.equal(asksAgain(null), false, "its first read is still under way: a second one would only get in its way");
  assert.deepEqual([asksAgain(null, { status: 502 }), asksAgain(null, new TypeError("Failed to fetch")), asksAgain(null, { status: 404 })], [true, true, false]);
  const page = readFileSync(new URL("../pages/RemoteInstallView.jsx", import.meta.url), "utf8"), view = readFileSync(new URL("../install/JobView.jsx", import.meta.url), "utf8");
  assert.match(page, /const active = selectedId != null && asksAgain\(current, jobError\);/);
  assert.match(view, /if \(!job\) return error \? <p role="alert"[^\n]*\{onReload && <Btn size="sm" onClick=\{onReload\}>Try again<\/Btn>\}/);
});

test("when a computer was last seen; unknown is never a claim", () => {
  const seen = (monitor, key = "down") => lastSeen({ monitor, status: { key } }, NOW);
  assert.equal(seen({ host: "a", status: "down", last_up_at: new Date(2026, 11, 21, 14, 2).toISOString() }), "Last answer 21 Dec 14:02");
  assert.equal(seen({ host: "a", status: "down" }), "No answer yet");
  assert.equal(seen({ host: "a", status: "pending" }, "pending"), "Not checked yet");
  assert.equal(seen({ host: "", status: "unconfigured" }, "noaddr"), "No address");
  assert.equal(lastSeen(null), "Not monitored");
  assert.equal(whenText(at(9, 1), NOW), "09:01");
  assert.equal(whenText(new Date(2025, 5, 2, 7, 5).getTime() / 1000, NOW), "2 Jun 2025 07:05");
  assert.equal(whenText(null), "");
  assert.equal(lengthText(at(9, 0), at(9, 0, 40)), "40 seconds");
  assert.equal(lengthText(at(9, 0), at(10, 5)), "1 hour 5 minutes");
  assert.equal(lengthText(null, at(9, 0)), "");
});

test("the state of a computer: ready, an open job, an Admin is needed, or the server's reasons", () => {
  assert.deepEqual(computerState({ eligible: true, blockers: [], active_job_id: null }), { word: "Ready", tone: null, jobId: null });
  assert.deepEqual(computerState({ eligible: false, blockers: ["active_job"], active_job_id: "5ed6e6a5cafe" }), { word: "Job 5ed6e6a5 is open", tone: "ok", jobId: "5ed6e6a5cafe" });
  assert.equal(computerState({ eligible: false, blockers: ["needs_acknowledge"], active_job_id: "x" }).word, "Needs an Admin");
  assert.deepEqual(computerState({ eligible: false, blockers: ["run_limit"], active_job_id: null }), { word: "Another install is running", tone: null, jobId: null });
  assert.equal(computerState({ eligible: false, blockers: ["not_allowlisted", "kvm_port_busy"], active_job_id: null }).word, "Not enabled, KVM port in use");
  assert.equal(computerState({ eligible: false, blockers: ["driver_unavailable"], active_job_id: null }).word, "No driver");
});

test("why the start is refused: the first missing thing, in the order a person fixes it", () => {
  const computer = { key: "a", eligible: true, blockers: [], active_job_id: null, kvm: [{}], pdu: [] }, kvm = { device_id: "k", port: 1 };
  assert.equal(startRefusal({ computer: null }), "Choose a computer first.");
  assert.equal(startRefusal({ computer: { ...computer, eligible: false, blockers: ["run_limit"] }, kvm, method: "manual" }), "This computer cannot be installed remotely right now: another install is running.");
  assert.equal(startRefusal({ computer: { ...computer, eligible: false, blockers: ["needs_acknowledge"], active_job_id: "x" }, kvm, method: "manual" }), "This computer cannot be installed remotely right now: an Admin has to acknowledge its last job first.");
  assert.equal(startRefusal({ computer: { ...computer, eligible: false, blockers: ["active_job"], active_job_id: "x" }, kvm, method: "manual" }), "This computer cannot be installed remotely right now: a job for it is already open.");
  assert.equal(startRefusal({ computer: { ...computer, eligible: false, blockers: ["not_allowlisted", "driver_unavailable"] }, kvm, method: "manual" }),
    "This computer cannot be installed remotely right now: it is not enabled for remote install, Lab Manager has no working driver for the KVM screens.");
  assert.equal(startRefusal({ computer: { ...computer, active_job_id: "x" }, kvm, method: "manual" }), "This computer already has an active job.");
  assert.equal(startRefusal({ computer, kvm: null, method: "manual" }), "Choose the KVM port this computer is connected to.");
  assert.equal(startRefusal({ computer, kvm, method: "" }), "Choose a reboot method.");
  assert.equal(startRefusal({ computer, kvm, method: "pdu_cycle" }), "No PDU outlet is mapped to this computer.");
  assert.equal(startRefusal({ computer, kvm, method: "manual", passwordMode: "unavailable" }), "Remote install requires a configured password.");
  assert.equal(startRefusal({ computer, kvm, method: "kvm_cad", passwordMode: "account" }), "");
});

test("the jobs: running ones apart, a held one says it needs an Admin; the profile is the entry's own text", () => {
  const rows = jobRows([JOB, { ...JOB, id: "b", state: "failed", needs_acknowledge: true, error_code: "installer_error" }, { ...JOB, id: "c", state: "draft" }, { ...JOB, id: "d", state: "completed" }], NOW);
  assert.deepEqual(rows.map(r => [r.word, r.tone, r.running]), [["Ready to install", "ok", true], ["Failed, needs an Admin", "warn", false], ["Not started", null, false], ["Completed", null, false]]);
  assert.equal(rows[1].why, "The installer stopped with an error.");
  assert.equal(isRunning({ state: "draft" }), false);
  assert.equal(profileOf(JOB), "Install Rocky Linux 9.4");
  assert.equal(profileOf({ grub_choice: "o1", grub_options: JOB.grub_options }), "Install Rocky Linux 9.4", "an id is turned into the entry's text");
});

test("the address keeps a job or a computer, and nothing else gets through", () => {
  assert.deepEqual(installAddress("?tab=pxe&show=5ed6e6a565dc40958c2e5c9bd8ba2f8b&server=Opt94"), { job: "5ed6e6a565dc40958c2e5c9bd8ba2f8b", computer: "opt94" });
  assert.deepEqual(installAddress("?tab=pxe&show=../../x"), { job: null, computer: "" });
  assert.equal(installSearch({ job: "5ed6e6a5" }), "?tab=pxe&show=5ed6e6a5");
  assert.equal(installSearch({ computer: "a b" }), "?tab=pxe&server=a+b");
  assert.equal(installSearch(), "?tab=pxe");
});

test("the button that stops the automation promises a console only when there is one", () => {
  assert.equal(takeoverWord({ driver: "raritan" }), "Open console (manual takeover)");
  assert.equal(takeoverWord({ driver: "simulated" }), "Manual takeover (simulation)");
  const files = ["../install/JobView.jsx", "../pages/RemoteInstallView.jsx"].map(path => readFileSync(new URL(path, import.meta.url), "utf8"));
  for (const source of files) { assert.match(source, /takeoverWord\((job|current)\)/); assert.doesNotMatch(source, /Open console \(manual takeover\)/); }
});
