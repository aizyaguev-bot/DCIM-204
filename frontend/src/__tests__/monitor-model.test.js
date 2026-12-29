// The Ping monitor's list and words (monitor/monitorModel.js) and the times both pages write (monitor/time.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fullStamp, span, stamp } from "../monitor/time.js";
import { FAILURES_READ, MONITOR_FILTERS, answering, bare, checkedText, consoleCell, deliveryText, emailState, endText, failsMost, failureStrip, failureText, findFailures, findRows, focusOf, headline, linkState, linkTip,
  monitorRows, monitorSearch, monitorState, pingText, placeCell, powerCell, powerRulesText, rowAt, rttText, serviceProblem, sinceOf, sortMonitorRows, stripText, stripsShown } from "../monitor/monitorModel.js";
import { deviceProblems, matchesMonitorFilter, needsAttention } from "../monitorAttention.js";

const ZONE = "Asia/Jerusalem", NOW = Date.parse("2026-12-28T07:00:00Z");      // 09:00 in the lab
const time = { timeZone: ZONE, now: NOW };

test("times are English, 24 hours, in the lab's zone: today as a time, else with the day, another year with its year", () => {
  assert.equal(stamp("2026-12-28T06:44:10Z", time), "08:44");
  assert.equal(stamp("2026-12-21T06:44:10Z", time), "21 Dec 08:44");
  assert.equal(stamp("2025-12-21T06:44:10Z", time), "21 Dec 2025", "long ago: the year says more than the hour; the tooltip has both");
  assert.equal(stamp("2026-12-28T06:44:10Z", { ...time, now: Date.parse("2027-01-02T08:00:00Z") }), "28 Dec 08:44", "in January last week's times keep their length");
  assert.equal(stamp("2025-12-28T06:44:10Z", time), "28 Dec 2025", "a year ago today is not today");
  assert.equal(stamp("2026-12-27T22:30:00Z", time), "00:30", "the lab's day, not the UTC day");
  assert.equal(stamp(Date.parse("2026-09-05T03:04:00Z") / 1000, time), "5 Sep 06:04", "seconds; the month has three letters");
  for (const none of [null, undefined, "", "nonsense", true]) assert.equal(stamp(none, time), "");
  assert.equal(stamp("2026-12-28T06:44:10Z", { timeZone: "Not/AZone", now: NOW }).length, 5, "an unknown zone falls back");
  assert.equal(fullStamp("2026-12-21T06:44:10Z", time), "21 Dec 2026, 08:44:10");
  assert.equal(fullStamp(null, time), "");
});

test("how long, in the two largest units", () => {
  assert.deepEqual([0, 45, 60, 725, 3600, 11100, 90000, 172800].map(span), ["0 s", "45 s", "1 min", "12 min", "1 h", "3 h 5 min", "1 d 1 h", "2 d"]);
  for (const none of [null, undefined, NaN, -1, "x"]) assert.equal(span(none), "");
});

const link = (device, port, status) => ({ device_id: device, device_name: device.toUpperCase(), port: String(port), status, detail: "timeout" });
const monitor = (id, status, extra = {}) => ({ id, name: `M ${id}`, server_key: id, host: `${id}.lab`, status, enabled: status !== "paused", pdu: [link("pdu1", 1, "on")], kvm: [link("kvm1", 1, "configured")], ...extra });
const STATUS = { down: ["No reply", "bad"], error: ["Check failed", "warn"], up: ["Up", "ok"], paused: ["Paused", "idle"], noaddr: ["No address", "warn"], off: ["Off", "idle"], unmonitored: ["Not monitored", "idle"] };
const server = (key, status, own, extra = {}) => ({ key, name: key.toUpperCase(), rack: "Rack-01", floor: 2, owner: "Limor Romano", feeds: [{ pduName: "PDU-Rack-01", n: 7 }], ports: [{ kvmName: "KVM-Unit-1", n: 3 }], monitor: own, status: { key: status, word: STATUS[status][0], tone: STATUS[status][1], mark: status }, ...extra });
const mapOf = servers => ({ servers, byKey: new Map(servers.map(s => [s.key, s])) });

function lab() {
  const targets = [monitor("opt2", "up"), monitor("opt10", "up", { pdu: [link("pdu1", 9, "off")] }), monitor("opt3", "down"), monitor("opt9", "error"), monitor("opt1", "paused"),
    monitor("opt4", "unconfigured", { host: "" }), monitor("dev", "up", { server_key: null, name: "Printer", pdu: [], kvm: [] }), monitor("opt5", "up", { pdu: [link("pdu9", 2, "error")] })];
  const byId = id => targets.find(t => t.id === id);
  const servers = [server("opt2", "up", byId("opt2")), server("opt10", "off", byId("opt10")), server("opt3", "down", byId("opt3")), server("opt9", "error", byId("opt9")), server("opt1", "paused", byId("opt1")),
    server("opt4", "noaddr", byId("opt4")), server("opt5", "up", byId("opt5")), server("opt7", "unmonitored", null, { rack: "Rack-04" })];
  return { targets, map: mapOf(servers) };
}

test("the list: what does not answer, then what cannot be checked, then other problems, then the rest, by name", () => {
  const { targets, map } = lab(), rows = monitorRows({ targets, map });
  assert.deepEqual(rows.map(r => [r.id, r.status.word]), [["opt3", "No reply"], ["opt4", "No address"], ["opt9", "Check failed"], ["opt10", "Off"], ["opt2", "Up"], ["opt5", "Up"], ["dev", "Up"], ["opt1", "Paused"], ["server:opt7", "Not monitored"]]);
  const ten = rows.find(r => r.id === "opt10");
  assert.deepEqual([ten.problem, ten.tone, ten.reasons], [true, "warn", ["PDU outlet off (PDU1 outlet 9)"]], "a server without power needs a look, as before");
  assert.deepEqual([rows[0].name, rows[0].rack, rows[0].floor, rows[0].owner, rows[0].tone], ["OPT3", "Rack-01", 2, "Limor Romano", "bad"]);
  assert.deepEqual([rows.find(r => r.id === "dev").name, rows.find(r => r.id === "dev").server], ["Printer", null], "a monitor that is no server is listed too");
});

test("a display name of its own is what the list shows; the server's own name still finds it", () => {
  const { targets, map } = lab();
  Object.assign(targets.find(t => t.id === "opt3"), { name: "Ariel's box", name_synced: false });
  Object.assign(targets.find(t => t.id === "opt2"), { name: "opt2 as on the label", name_synced: true });
  const rows = monitorRows({ targets, map });
  assert.deepEqual(["opt3", "opt2"].map(id => rows.find(r => r.id === id).name), ["Ariel's box", "OPT2"], "a synced name is the lab's name, as on the Lab page");
  assert.deepEqual(findRows(rows, { q: "ariel" }).map(r => r.key), ["opt3"]);
  assert.deepEqual(findRows(rows, { q: "opt3" }).map(r => r.key), ["opt3"]);
});

test("the filters count what the shared rules count, and find by name, address, owner, place, outlet and port", () => {
  const { targets, map } = lab(), rows = monitorRows({ targets, map }), ids = show => findRows(rows, { show }).map(r => r.id).sort();
  const shared = test => targets.filter(test).map(t => t.id).sort();
  assert.deepEqual(ids("attention"), shared(needsAttention));
  assert.deepEqual(ids("device"), shared(t => matchesMonitorFilter(t, "device")));
  assert.deepEqual(ids("unlinked"), shared(t => matchesMonitorFilter(t, "unlinked")));
  assert.deepEqual(ids("down"), ["opt3"]);
  assert.deepEqual(ids("paused"), ["opt1", "server:opt7"]);
  assert.deepEqual(ids("error"), ["opt9"]);
  assert.deepEqual(ids("noaddr"), ["opt4"]);
  assert.deepEqual(ids("off"), ["opt10"]);
  assert.equal(ids("all").length, rows.length);
  assert.equal(ids("nonsense").length, rows.length);
  assert.deepEqual(findRows(rows, { q: "rack-04" }).map(r => r.key), ["opt7"]);
  assert.deepEqual(findRows(rows, { q: "opt3.lab" }).map(r => r.key), ["opt3"]);
  assert.equal(findRows(rows, { q: "limor port 3" }).length, 8);
  assert.deepEqual(findRows(rows, { q: "opt", show: "down" }).map(r => r.key), ["opt3"]);
  assert.deepEqual(MONITOR_FILTERS.filter(f => f.main).map(f => f.key), ["all", "attention", "down", "up", "paused"]);
  assert.equal(deviceProblems(targets).length, 1, "a device that could not be read is one problem, not one per server");
});

test("what was not read is a dash and is named: the failures, the places and the owners", () => {
  const page = readFileSync(new URL("../pages/MonitoringView.jsx", import.meta.url), "utf8");
  assert.match(page, /counted = !!overview && incidents != null;/);
  assert.match(page, /<b>\{counted \? failures\.length : "–"\}<\/b>/);
  assert.match(page, /<b>\{counted \? notOver : "–"\}<\/b>/);
  assert.match(page, /const missed = unreadText\(labErrors, \["locations", "owners"\]\);/);
  assert.match(page, /<p>\{missed\}<\/p><Btn size="sm" onClick=\{\(\) => readLab\(\)\}>Try again<\/Btn>/);
});

test("the headline: how many answer of the ones that are checked, the last round and the next", () => {
  const { targets, map } = lab(), rows = monitorRows({ targets, map });
  assert.deepEqual(answering(rows), { up: 3, checked: 7, all: 9 });
  const overview = { timezone: ZONE, service: "scheduled", last_completed_at: "2026-12-28T06:48:00Z", next_run_at: "2026-12-28T06:53:00Z" };
  assert.deepEqual(headline(rows, overview, { now: NOW }), { answer: "3 of 7 monitored servers answer.", rounds: "Last round 08:48, next 08:53." });
  assert.deepEqual(headline(rows.slice(0, 2), { ...overview, last_completed_at: null, service: "disabled" }, { now: NOW }), { answer: "0 of 2 servers answer.", rounds: "No round finished yet." }, "switched off: no next round is promised");
  assert.deepEqual(headline(rows.slice(4, 5), { ...overview, service: "running" }, { now: NOW }), { answer: "1 of 1 server answers.", rounds: "A round is running now." });
  assert.equal(headline([], overview, { now: NOW }).answer, "No server is monitored yet.");
  assert.deepEqual(headline(rows, null), { answer: "", rounds: "" });
});

test("what stops the checks is said in words, with the server's own reason first", () => {
  assert.match(serviceProblem({ service: "disabled" }), /switched off in the server configuration, so no checks run/);
  assert.equal(serviceProblem({ service: "overdue", error: "The loop died." }), "The monitor is overdue. The loop died.");
  assert.match(serviceProblem({ service: "not_started" }), /has not started\. Check that the Lab Manager backend is running/);
  assert.equal(serviceProblem({ service: "scheduled" }), null);
  assert.equal(serviceProblem(null), null);
});

const incident = (id, target_id, first, ended = null, extra = {}) => ({ id, target_id, name: target_id, first_failed_at: first, last_failed_at: ended || first, ended_at: ended, end_reason: ended ? "recovered" : null, failed_checks: 3, observed_seconds: 725, ...extra });
test("since when: the open failure, the end of the last one, else only the last answer", () => {
  const open = incident(2, "a", "2026-12-28T05:00:00Z"), closed = incident(1, "a", "2026-12-27T05:00:00Z", "2026-12-27T06:00:00Z");
  assert.deepEqual(sinceOf({ last_up_at: "2026-12-28T04:55:00Z" }, { key: "down" }, [open, closed]), { at: Date.parse("2026-12-28T05:00:00Z"), word: "since" });
  assert.deepEqual(sinceOf({ last_up_at: "2026-12-28T04:55:00Z" }, { key: "up" }, [closed]), { at: Date.parse("2026-12-27T06:00:00Z"), word: "since" });
  assert.equal(sinceOf({ last_up_at: "2026-12-28T04:55:00Z" }, { key: "up" }, []), null, "never failed as far as the record tells: nothing is claimed");
  assert.equal(sinceOf({}, { key: "up" }, [{ ...closed, end_reason: "address_changed" }]), null);
  assert.deepEqual(sinceOf({ last_up_at: "2026-12-28T04:55:00Z" }, { key: "down" }, []), { at: Date.parse("2026-12-28T04:55:00Z"), word: "last answered" });
  assert.deepEqual(sinceOf({}, { key: "down" }, []), { at: null, word: "never answered" });
  assert.equal(sinceOf(null, { key: "unmonitored" }, []), null);
});

test("a failure in words, and as a part of the last 24 hours", () => {
  const closed = incident(1, "a", "2026-12-28T05:00:00Z", "2026-12-28T06:30:00Z", { last_failed_at: "2026-12-28T06:25:00Z" });
  assert.deepEqual(failureText(closed, time), { open: false, length: "12 min", first: "07:00", last: "08:25", ended: "08:30", end: "reply received", n: 3, when: "07:00 to 08:30, reply received", checks: "3 failed checks, the last at 08:25" });
  const open = failureText(incident(2, "a", "2026-12-21T05:00:00Z", null, { failed_checks: 1 }), time);
  assert.deepEqual([open.open, open.when, open.checks, open.ended], [true, "Since 21 Dec 07:00, no reply yet", "1 failed check", ""]);
  assert.equal(endText({ ended_at: "x", end_reason: "address_changed" }), "address changed");
  assert.equal(endText({ ended_at: "x", end_reason: "some_new_reason" }), "some new reason");
  const strip = failureStrip([closed, incident(2, "a", "2026-12-26T05:00:00Z", "2026-12-26T06:00:00Z"), incident(3, "a", "2026-12-20T05:00:00Z")], { now: NOW });
  assert.equal(strip.length, 2, "a failure that ended before is not drawn");
  assert.deepEqual([strip[0].from, strip[0].to, strip[0].open], [0, 1, true], "an old open one fills the strip");
  assert.ok(Math.abs(strip[1].from - 22 / 24) < 1e-9 && Math.abs(strip[1].to - 23.5 / 24) < 1e-9);
  assert.deepEqual(failureStrip(null), []);
});

test("email alerts are loud only when they are switched on and do not go out", () => {
  assert.equal(emailState(null), null);
  assert.deepEqual(emailState({ enabled: false, ready: false, problems: ["SMTP host is missing"] }), { broken: false, word: "Off", why: ["SMTP host is missing"] });
  assert.deepEqual(emailState({ enabled: true, ready: false, problems: ["SMTP host is missing"] }), { broken: true, word: "Not working", why: ["SMTP host is missing"] });
  assert.equal(emailState({ enabled: true, ready: true, worker: "not_running", recent: [] }).broken, true);
  assert.equal(emailState({ enabled: true, ready: true, worker: "healthy", recent: [{ sent_at: null, error: "Refused" }] }).why[0], "An email waits for another try: Refused");
  assert.deepEqual(emailState({ enabled: true, ready: true, worker: "healthy", recent: [{ sent_at: 1, error: null }, { sent_at: 2, error: "Refused once" }] }), { broken: false, word: "On", why: [] });
  assert.deepEqual(emailState({ enabled: true, ready: false, problems: ["SMTP host is missing.", "No sender. "] }).why, ["SMTP host is missing", "No sender"], "the page puts them into sentences of its own");
  assert.equal(emailState({ enabled: true, ready: true, worker: "healthy", recent: [{ sent_at: null, error: "Refused by 10.0.0.1." }] }).why[0], "An email waits for another try: Refused by 10.0.0.1");
  assert.deepEqual([bare("The database is locked. Try again."), bare(""), bare(null), bare("No dot")], ["The database is locked. Try again", "", "", "No dot"]);
  assert.deepEqual([deliveryText({ sent_at: 1 }), deliveryText({ error: "Refused" }), deliveryText({})], ["Accepted by the mail relay", "Waits for another try: Refused", "Queued"]);
  assert.equal(powerRulesText([{ metric: "voltage", side: "below", value: 200, unit: "V" }]), "voltage below 200 V");
});

test("a row's cells: since when, what else is wrong, the answer time, power and console, each with its explanation", () => {
  const { targets, map } = lab(), rows = monitorRows({ targets, map, incidents: [incident(2, "opt3", "2026-12-21T05:00:00Z")] }), row = id => rows.find(r => r.id === id);
  assert.deepEqual([pingText(row("opt3"), time).word, pingText(row("opt3"), time).rest], ["No reply", " since 21 Dec 07:00"]);
  assert.equal(pingText(row("opt3"), time).tip, "No ping reply\nFirst failed check 21 Dec 07:00");
  assert.equal(pingText({ ...row("opt3"), since: { at: null, word: "never answered" } }, time).rest, ", never answered");
  const last = pingText({ ...row("opt3"), since: { at: Date.parse("2026-12-28T04:55:00Z"), word: "last answered" } }, time);
  assert.deepEqual([last.rest, last.tip.split("\n")[1]], [" since 06:55", "Last answered 06:55"], "the tooltip says that this is the last answer, not the first failed check");
  assert.deepEqual([pingText(row("opt2"), time).word, pingText(row("opt2"), time).rest], ["Up", ""], "no failure is recorded: nothing is claimed");
  const overdue = last => pingText({ status: { key: "stale", word: "Check overdue", detail: "" }, reasons: [], since: null, target: { last_result: last, checked_at: "2026-12-28T04:48:00Z", rtt_ms: 0.44 } }, time);
  assert.deepEqual([overdue("down").rest, overdue("up").rest, overdue("up").tip], [", was no reply", "", "Checked 06:48, answered in 0.4 ms"], "an overdue check does not hide that the last one failed");
  const feed = { ...row("opt2"), problem: true, target: monitor("opt2", "up", { pdu: [link("pdu1", 1, "on"), link("pdu2", 1, "off")], kvm: [link("kvm1", 1, "empty")] }) };
  assert.equal(pingText(feed, time).rest, ", an outlet is off, its console port has no target");
  assert.deepEqual(checkedText({ target: { checked_at: "2026-12-28T06:48:00Z", rtt_ms: 0.44 } }, time), { time: "08:48", rtt: "0.4 ms" });
  assert.deepEqual(checkedText({ target: null }, time), { time: "", rtt: "" });
  assert.deepEqual([rttText(12.4), rttText(null), rttText(undefined)], ["12 ms", "", ""]);

  const on = { power: { state: "on", watts: 46 }, ports: [{ kvmId: "k", kvmName: "KVM-Unit-1", n: 13, inUse: true }] };
  assert.deepEqual([powerCell({ target: targets[0], server: on }, time).text, powerCell({ target: targets[0], server: on }, time).tone], ["46 W", null]);
  assert.deepEqual([powerCell({ target: targets[0], server: { power: { state: "unknown", watts: null } } }, time).text, powerCell({ target: targets[0], server: { power: { state: "unknown", watts: null } } }, time).tone], ["No reading", "dim"], "unknown is never 0");
  assert.equal(powerCell({ target: feed.target, server: on }, time).tone, "warn", "one of two feeds is off");
  const half = powerCell({ target: targets[0], server: { power: { state: "on", watts: 20, off: 1 }, feeds: [{ n: 7 }, { n: 8 }] } }, time);
  assert.deepEqual([half.short, half.tone], ["1 of 2 off", "warn"], "also when the PDU says it before the next check does");
  assert.equal(powerCell({ target: targets[0], server: on }, time).short, "46 W");
  assert.deepEqual([consoleCell({ target: targets[0], server: on }, time).text, consoleCell({ target: targets[0], server: on }, time).inUse, consoleCell({ target: targets[0], server: on }, time).short], ["KVM 1 port 13", true, "Port 13"]);
  assert.deepEqual([consoleCell({ target: null, server: null }, time).text, consoleCell({ target: null, server: null }, time).tone], ["No port", "dim"]);
  assert.equal(linkTip([{ ...link("pdu1", 9, "error"), checked_at: "2026-12-28T06:48:00Z" }], "pdu", time), "PDU1 outlet 9: Could not be read. timeout Checked 08:48.");
  assert.equal(linkTip([], "kvm", time), "No KVM port carries its name");
});

test("a row's place: the floor of its server; a monitor added by hand has the rack that was typed for it", () => {
  const { targets, map } = lab(), rows = monitorRows({ targets, map });
  assert.equal(placeCell(rows.find(r => r.id === "opt3")), "Rack-01, floor 2");
  assert.equal(placeCell({ server: null, target: { rack: "Storage-Main" } }), "Main storage", "by its name, not its key");
  assert.deepEqual([placeCell({ server: null, target: { rack: "" } }), placeCell({ server: null, target: null })], ["", ""], "no place is not invented");
});

test("a link's word: colour only for something to look at; a KVM without a live state is no fault", () => {
  assert.deepEqual(linkState("kvm", "configured"), { word: "Set up, no live state", tone: null });
  for (const [kind, status] of [["pdu", "unknown"], ["kvm", "unknown"], ["pdu", "pending"], ["kvm", "disabled"]]) assert.equal(linkState(kind, status).tone, null, `${kind} ${status}`);
  assert.deepEqual([linkState("pdu", "off").tone, linkState("kvm", "empty").tone, linkState("pdu", "error").tone, linkState("kvm", "stale").tone], ["warn", "warn", "bad", "warn"]);
  assert.deepEqual([linkState("pdu", "on").word, linkState("pdu", "off").word, linkState("pdu", "unknown").word], ["On", "Off", "No reading"]);
  assert.equal(linkState("pdu", "a new word").word, "No reading", "an unknown state is not guessed");
});

test("the order: what needs a look first, or a column in both directions with the empty cells last", () => {
  const { targets, map } = lab(), rows = monitorRows({ targets, map }), by = (key, dir) => sortMonitorRows(rows, { key, dir }).map(r => r.id);
  assert.equal(sortMonitorRows(rows, null), rows);
  assert.equal(sortMonitorRows(rows, { key: "nonsense", dir: 1 }), rows);
  assert.deepEqual(by("name", 1).slice(0, 4), ["opt1", "opt2", "opt3", "opt4"]);
  assert.equal(by("name", -1)[0], "dev", "Printer");
  assert.deepEqual([by("address", 1).slice(-2), by("address", -1).slice(-2)], [["opt4", "server:opt7"], ["opt4", "server:opt7"]], "no address goes last both ways");
});

test("the address keeps the view, the filter, the open server and the text, and leaves the rest alone", () => {
  assert.deepEqual(monitorState("?tab=monitoring"), { view: "servers", show: "all", focus: "" });
  assert.deepEqual(monitorState("?tab=monitoring&view=failures&show=down&focus=opt3"), { view: "failures", show: "down", focus: "opt3" });
  assert.deepEqual(monitorState("?view=x&show=y"), { view: "servers", show: "all", focus: "" }, "a made-up value reads as nothing");
  assert.equal(monitorSearch("?tab=monitoring&keep=1", { view: "servers", show: "down", focus: "opt3", q: " a b " }), "?tab=monitoring&keep=1&show=down&focus=opt3&q=a+b");
  assert.equal(monitorSearch("?tab=monitoring&show=down&focus=opt3&q=a&view=failures", { view: "servers", show: "all", focus: "" }), "?tab=monitoring");
  const { targets, map } = lab(), rows = monitorRows({ targets, map });
  assert.deepEqual([rowAt(rows, "opt3").id, rowAt(rows, "dev").name, rowAt(rows, "opt7").id, rowAt(rows, ""), rowAt(rows, "gone")], ["opt3", "Printer", "server:opt7", null, null]);
  assert.deepEqual(rows.map(r => rowAt(rows, focusOf(r)) === r).includes(false), false, "every row has an address of its own");
});

test("an open server that is renamed elsewhere stays open under its new name; one that is removed does not", () => {
  const before = lab(), mine = before.targets.find(t => t.id === "opt3");
  mine.id = "m3";                                               // as in the lab: a monitor's id is no server's name
  const last = { focus: "opt3", id: rowAt(monitorRows(before), "opt3").id };
  const own = { ...mine, server_key: "opt30", name: "OPT30" };  // the monitor keeps its id
  const targets = before.targets.map(t => (t === mine ? own : t)), servers = before.map.servers.map(s => (s.key === "opt3" ? { ...s, key: "opt30", name: "OPT30", monitor: own } : s));
  const renamed = monitorRows({ targets, map: mapOf(servers) });
  assert.deepEqual([rowAt(renamed, "opt3"), rowAt(renamed, "opt3", last).name, focusOf(rowAt(renamed, "opt3", last))], [null, "OPT30", "opt30"]);
  assert.equal(rowAt(renamed, "opt2", last).name, "OPT2", "only for the address it was open under");
  assert.equal(rowAt(renamed, "", last), null, "a closed panel stays closed");
  assert.equal(rowAt(monitorRows({ targets: targets.filter(t => t !== own), map: mapOf(servers.filter(s => s.key !== "opt30")) }), "opt3", last), null, "removed: the page says so");
});

test("the failures: found by name, address, place and end; who fails most; the strips only when they are complete", () => {
  const list = [incident(3, "a", "2026-12-28T05:00:00Z"), incident(2, "b", "2026-12-27T20:00:00Z", "2026-12-27T21:00:00Z", { end_reason: "paused", host: "b.lab", rack: "Rack-04" }), incident(1, "a", "2026-12-20T05:00:00Z", "2026-12-20T06:00:00Z")];
  assert.deepEqual(findFailures(list, { open: true }).map(i => i.id), [3]);
  assert.deepEqual(findFailures(list, { q: "rack-04 b.lab paused" }).map(i => i.id), [2]);
  assert.equal(findFailures(list).length, 3);
  assert.deepEqual(findFailures(null), []);
  assert.deepEqual(failsMost(list), [{ target_id: "a", name: "a", n: 2, seconds: 1450, open: true }, { target_id: "b", name: "b", n: 1, seconds: 725, open: false }]);
  assert.equal(failsMost(list, 1).length, 1);
  assert.equal(stripsShown(list, { now: NOW }), true);
  assert.equal(stripsShown(list.slice(2), { now: NOW }), false, "nothing failed in the last 24 hours: no empty strips");
  assert.equal(stripsShown(Array.from({ length: FAILURES_READ }, (_, i) => incident(i, "a", "2026-12-28T05:00:00Z")), { now: NOW }), false, "a full list that does not reach back 24 hours could hide a failure");
  assert.deepEqual([stripText([]), stripText([{}]), stripText([{}, {}])], ["No failure recorded in the last 24 hours", "1 failure in the last 24 hours", "2 failures in the last 24 hours"]);
});
