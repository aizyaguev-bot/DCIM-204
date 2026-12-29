import test from "node:test";
import assert from "node:assert/strict";
import {
  kindSwitch, progressInfo, executingLine, executingNote, currentPdu, resultRows, rangesText, summarizeResult, abortText,
  parseConsoleTarget, consoleTargets, errorCodeOf, classifyPollError, historyErrorText, historyRetryable,
  restoreErrorText, nextPollDelay, pollStopReason, acceptUpdate, acceptPolled, sameProposal, proposalSignature, pollNotice, createActionPoller,
  actionPoller, normalizeHistory, mergeHistory, pickNewer, historyRow, POLL_INTERVAL_MS, POLL_HIDDEN_INTERVAL_MS,
  POLL_BACKOFF_MS, POLL_MAX_MS, OFFLINE_ALERT_MS,
} from "../api/assistantActionProgress.js";
import { normalizeProposal, STATUS_LINES } from "../api/assistantActions.js";

// --- fixtures: public proposal JSON as store.to_public returns it ------------------------------------------------
const ID = "a".repeat(32);
const NAMES = { p1: "PDU 01", p2: "PDU 02", p3: "PDU 03" };

// plan({ p1: [1, 2], p2: [4] }): the impact of a proposal for these outlets of these PDUs
function plan(outlets) {
  const pdus = Object.keys(outlets), server = i => `OPT1${i + 1}`;
  const targets = pdus.flatMap((id, i) => outlets[id].map(outlet => ({ pdu_id: id, pdu_name: NAMES[id], rack: `Rack-0${i + 1}`, outlet, label: server(i), server: server(i), state: "on" })));
  return { targets, excluded: [], pdus, servers: pdus.map((_, i) => server(i)), consoles: [], warnings_he: [],
    counts: { outlets: targets.length, pdus: pdus.length, servers: pdus.length, excluded: 0 } };
}

function lab(over = {}) {
  return {
    id: ID, kind: "lab_shutdown", scope: "lab", title_he: "כיבוי חשמל לכל המעבדה", status: "executing",
    created_at: "2026-10-20T10:00:00+00:00", expires_at: "2026-10-20T10:05:00+00:00", created_by: "admin1",
    required_role: "Admin", needs_password: true, phrase: "LAB OFF", background: true, request: { kind: "lab_shutdown" },
    impact: plan({ p1: [1], p2: [4], p3: [2] }),
    progress: { done: 1, total: 3 }, result: null, restore_of: null, can_restore: false, can_execute: false,
    ...over,
  };
}

const pduResult = (id, name, ok, switched = [], failed = [], error = "", extra = {}) => ({ pdu_id: id, pdu_name: name, ok, switched, failed, error, ...extra });
// ran(outlets, status, the results of the PDUs it got to, more of the result)
const ran = (outlets, status, pdus, more = {}, over = {}) => lab({ status, impact: plan(outlets), progress: { done: pdus.length, total: Object.keys(outlets).length },
  result: { targets: [], consoles: [], pdus, ...more }, ...over });
const FIVE = { p1: [1], p2: [3, 4, 5], p3: [2] };       // 5 outlets of 3 PDUs
const first = pduResult("p1", "PDU 01", true, [1]), third = pduResult("p3", "PDU 03", true, [2]);
const states = p => resultRows(p).map(r => [r.pduName, r.state, r.text]);

function cycle(over = {}) {
  return {
    id: "b".repeat(32), kind: "server_cycle", scope: "server", title_he: "ריסט חשמל לשרת OPT11", status: "succeeded",
    created_at: "2026-10-20T11:00:00+00:00", created_by: "op1", request: { kind: "server_cycle", server: "OPT11", then_console: true },
    impact: { targets: [
      { pdu_id: "p1", pdu_name: "PDU 01", rack: "Rack-01", outlet: 1, label: "OPT11 PSU1", server: "OPT11", state: "on" },
      { pdu_id: "p2", pdu_name: "PDU 02", rack: "Rack-01", outlet: 7, label: "OPT11 PSU2", server: "OPT11", state: "on" },
    ], excluded: [], pdus: ["p1", "p2"], servers: ["OPT11"], consoles: [] },
    progress: { done: 2, total: 2 },
    result: { targets: [target("p1", 1, true, "on"), target("p2", 7, true, "on")], pdus: [],
      consoles: [{ kvm_id: "kvm1", kvm_name: "KVM 01", port: 3, label: "OPT11", console_url: "/api/kvms/kvm1/autologin?port=3" }],
      summary_he: "הפעולה הושלמה בהצלחה." },
    can_restore: false,
    ...over,
  };
}
const target = (pdu_id, outlet, ok, state_after, error = "") => ({ pdu_id, outlet, ok, state_after, error });
// The same two outlets of OPT11, for another kind or another end
const server = (kind, status, targets, more = {}) => cycle({ kind, status, result: { pdus: [], consoles: [], targets, ...more } });

// --- progress ------------------------------------------------------------------------------------------------------
test("kinds map to what they do to the power", () => {
  assert.equal(kindSwitch("lab_shutdown"), "maintenance_off");
  assert.equal(kindSwitch("batch_restore"), "maintenance_on");
  assert.equal(kindSwitch("server_cycle"), "cycle");
  for (const kind of ["open_console", "server_swap", "nope", undefined]) assert.equal(kindSwitch(kind), "none", String(kind));
});

test("progress text, live line, note and the current PDU while executing", () => {
  const p = lab();
  assert.deepEqual(progressInfo(p), { done: 1, total: 3, percent: 33, text: "1 מתוך 3 PDU" });
  assert.equal(executingLine(p), "מכבה חשמל: 1 מתוך 3 PDU");
  assert.equal(executingNote(p), "אי אפשר לעצור באמצע. בסיום אפשר להחזיר חשמל.");
  assert.deepEqual(currentPdu(p), { id: "p2", name: "PDU 02", rack: "Rack-02" });
  assert.equal(executingLine(lab({ progress: { done: 0, total: 0 } })), "מכבה חשמל");
  assert.equal(executingLine(lab({ impact: plan({ p1: [1, 2] }), progress: { done: 0, total: 1 } })), "מכבה חשמל", "0 of 1 says nothing");
  assert.equal(executingLine(lab({ kind: "batch_restore", progress: { done: 2, total: 3 } })), "מחזיר חשמל: 2 מתוך 3 PDU");
  assert.equal(executingLine(cycle({ status: "executing", progress: { done: 1, total: 2 } })), "מבצע ריסט: 1 מתוך 2 שקעים");
  assert.equal(executingNote(cycle()), "אי אפשר לעצור באמצע. החשמל יוחזר אוטומטית בסוף הריסט.");
  // Bad numbers never produce NaN or done > total.
  assert.equal(progressInfo(lab({ progress: { done: 9, total: 3 } })).done, 3);
  assert.deepEqual(progressInfo(lab({ progress: { done: "x", total: -1 } })), { done: 0, total: 0, percent: 0, text: "" });
  assert.equal(currentPdu(lab({ status: "succeeded" })), null);
  assert.equal(currentPdu(cycle({ status: "executing" })), null);
});

test("while it runs: a row per PDU in the order of the plan, and one that failed says so at once", () => {
  const running = pdus => ran(FIVE, "executing", pdus);
  assert.deepEqual(states(running([first])), [["PDU 01", "ok", "כובה שקע אחד"], ["PDU 02", "current", "בביצוע"], ["PDU 03", "pending", "ממתין"]]);
  const failed = running([first, pduResult("p2", "PDU 02", false, [3], [4, 5], "Outlet did not switch off")]);
  assert.deepEqual(states(failed), [["PDU 01", "ok", "כובה שקע אחד"], ["PDU 02", "failed", "כובה 1 מתוך 3"], ["PDU 03", "current", "בביצוע"]]);
  assert.equal(resultRows(failed)[1].tone, "error");
  assert.equal(resultRows(failed)[1].rack, "Rack-02");
  assert.deepEqual(resultRows(lab({ impact: plan({ p1: [1, 2] }), progress: { done: 0, total: 1 } })), [], "one PDU: the bar says it all");
});

// --- results and summaries -----------------------------------------------------------------------------------------
test("outlet numbers are written as ranges", () => {
  assert.equal(rangesText([5]), "5");
  assert.equal(rangesText([4, 5]), "4, 5");
  assert.equal(rangesText([7, 3, 4, 2, 5, 4]), "2 עד 5, 7");
  assert.equal(rangesText([]), "");
});

test("lab off succeeded: the outlets that were switched off and verified are counted", () => {
  const p = ran({ p1: [1, 2], p2: [4], p3: [2] }, "succeeded", [pduResult("p1", "PDU 01", true, [1, 2]), pduResult("p2", "PDU 02", true, [4]), third], { summary_he: "x" });
  assert.deepEqual(summarizeResult(p), { text: "כובו 4 שקעים ב־3 PDU, וכולם אומתו ככבויים.", tone: "ok", alert: false, lines: [] });
  assert.deepEqual(resultRows(p).map(r => r.text), ["כובו 2 שקעים", "כובה שקע אחד", "כובה שקע אחד"]);
  // Nothing was on in them: they still went into maintenance.
  const empty = ran({ p1: [], p2: [] }, "succeeded", [pduResult("p1", "PDU 01", true), pduResult("p2", "PDU 02", true)]);
  assert.equal(summarizeResult(empty).text, "2 PDU הוכנסו לתחזוקה. לא היו שקעים דולקים לכיבוי.");
  assert.equal(resultRows(empty)[0].text, "לא היה מה לכבות");
});

test("23 of the 24 outlets of one PDU: what was switched off is counted, and the one that stayed on is named", () => {
  const outlets = Array.from({ length: 24 }, (_, i) => i + 1);
  const p = ran({ p1: outlets }, "partial", [pduResult("p1", "PDU 01", false, outlets.filter(n => n !== 5), [5], "Outlet did not switch off")], {}, { kind: "pdu_shutdown" });
  assert.deepEqual(summarizeResult(p), { text: "בוצע חלקית: כובו 23 מתוך 24 שקעים. לא כובה: PDU 01 שקע 5.", tone: "warn", alert: true, lines: [] });
  const [row] = resultRows(p);
  assert.equal(row.text, "כובו 23 מתוך 24");
  assert.deepEqual(row.notes, ["לא כובה: שקע 5"]);
  assert.equal(row.detail, "Outlet did not switch off");
  assert.equal(historyRow(p).progress, "23 מתוך 24 שקעים");
});

test("partial lab off: the PDU with outlets that stayed on comes first, with their numbers", () => {
  const p = ran(FIVE, "partial", [first, pduResult("p2", "PDU 02", false, [3], [4, 5], "Outlet did not switch off"), third]);
  assert.equal(summarizeResult(p).text, "בוצע חלקית: כובו 3 מתוך 5 שקעים. לא כובו: PDU 02 שקעים 4, 5.");
  assert.equal(summarizeResult(p).alert, true);
  assert.deepEqual(states(p), [["PDU 02", "failed", "כובה 1 מתוך 3"], ["PDU 01", "ok", "כובה שקע אחד"], ["PDU 03", "ok", "כובה שקע אחד"]]);
  assert.deepEqual(resultRows(p)[0].notes, ["לא כובו: שקעים 4, 5"]);
});

test("a PDU that got no command is 'not handled', with the reason in Hebrew; one that lost its connection is 'not known'", () => {
  // Nothing was sent to PDU 02: somebody put it into maintenance meanwhile.
  const refused = ran(FIVE, "partial", [first, pduResult("p2", "PDU 02", false, [], [], "PDU maintenance conflict"), third]);
  assert.equal(summarizeResult(refused).text, "בוצע חלקית: כובו 2 מתוך 5 שקעים. לא טופל: PDU 02.");
  assert.deepEqual(states(refused)[0], ["PDU 02", "skipped", "לא טופל"]);
  assert.deepEqual(resultRows(refused)[0].notes, ["ה-PDU הוכנס לתחזוקה או הוצא ממנה בינתיים"]);
  assert.equal(resultRows(refused)[0].detail, "", "not said twice");
  // The command was sent and nobody saw what came of it: never "nothing was switched".
  const lost = ran(FIVE, "partial", [first, pduResult("p2", "PDU 02", false, [], [3, 4, 5], "Device is unreachable")], { aborted: { reason: "unreachable", pdu_id: "p2" } });
  assert.equal(summarizeResult(lost).text, "בוצע חלקית: כובה שקע אחד מתוך 5. לא ידוע אם כובו: PDU 02 שקעים 3 עד 5. בדוק בעמוד Power. לא טופל: PDU 03.");
  assert.deepEqual(states(lost).slice(0, 2), [["PDU 02", "unknown", "לא ידוע"], ["PDU 03", "skipped", "לא טופל"]]);
  const crashed = ran(FIVE, "partial", [first, pduResult("p2", "PDU 02", false, [], [], "Action execution failed")], { aborted: { reason: "error", pdu_id: "p2" } });
  assert.match(summarizeResult(crashed).text, /לא ידוע אם כובו: PDU 02 שקעים 3 עד 5\. בדוק בעמוד Power\./);
});

test("an action that stopped early says why, and names the PDUs it never got to", () => {
  const p = ran(FIVE, "partial", [first, pduResult("p2", "PDU 02", false)], { aborted: { reason: "unreachable", pdu_id: "p2" } });
  assert.deepEqual(summarizeResult(p), { text: "בוצע חלקית: כובה שקע אחד מתוך 5. לא טופלו: PDU 02, PDU 03.", tone: "warn", alert: true,
    lines: ["PDU 02 לא היה זמין, ולכן הפעולה נעצרה."] });
  assert.deepEqual(states(p), [["PDU 02", "skipped", "לא טופל"], ["PDU 03", "skipped", "לא טופל"], ["PDU 01", "ok", "כובה שקע אחד"]]);
  const why = aborted => abortText(lab({ result: { aborted } }));
  assert.equal(why({ reason: "drift", pdu_id: "p2" }), "המצב של PDU 02 השתנה מאז ההצעה, ולכן הפעולה נעצרה.");
  assert.equal(why({ reason: "flag_off" }), "פעולות העוזר כובו בהגדרות השרת באמצע הביצוע, ולכן הפעולה נעצרה.");
  assert.equal(why({ reason: "error", pdu_id: "p3" }), "הפעולה נעצרה בגלל שגיאה ב־PDU 03.");
  assert.equal(why({ reason: "something_new" }), "הפעולה נעצרה בגלל שגיאה.");
  assert.equal(why("unreachable"), "אחד ה-PDU לא היה זמין, ולכן הפעולה נעצרה.");
  assert.equal(abortText(lab({ result: { abort_reason: "unreachable" } })), why("unreachable"));
  assert.equal(why({ reason: "unreachable", text_he: "נעצר: ה-PDU לא ענה" }), "נעצר: ה-PDU לא ענה");
  assert.equal(abortText(lab({ result: { targets: [] } })), null);
  // More PDUs than a sentence can hold: four names and a count (the table has them all).
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`q${i + 1}`, [1]]));
  const early = ran(many, "partial", [pduResult("q1", "PDU 11", true, [1])], { aborted: { reason: "flag_off" } });
  assert.match(summarizeResult(early).text, /לא טופלו: q2, q3, q4, q5 ועוד 4 PDU\.$/);
  assert.equal(resultRows(early).length, 9);
});

test("outlets left on because they were not in the proposal are reported, never hidden", () => {
  const p = ran(FIVE, "succeeded", [{ ...first, not_included: [7, 9] }, pduResult("p2", "PDU 02", true, [3, 4, 5]), third]);
  assert.deepEqual(summarizeResult(p).lines, ["דלקו ולא היו בהצעה, ולכן נשארו דולקים: PDU 01 שקעים 7, 9."]);
  // The PDU with outlets left on sorts before the plain successful ones.
  assert.deepEqual(states(p), [["PDU 01", "extra", "כובה שקע אחד"], ["PDU 02", "ok", "כובו 3 שקעים"], ["PDU 03", "ok", "כובה שקע אחד"]]);
  assert.deepEqual(resultRows(p)[0].notes, ["דלקו ולא היו בהצעה, ולכן נשארו דולקים: 7, 9"]);
  const one = ran({ p1: [1] }, "succeeded", [{ ...first, not_included: [7] }]);
  assert.deepEqual(summarizeResult(one).lines, ["דלק ולא היה בהצעה, ולכן נשאר דולק: PDU 01 שקע 7."]);
});

test("failed lab off never claims nothing was switched when some outlets were", () => {
  const none = ran(FIVE, "failed", [["p1", [1]], ["p2", [3, 4, 5]], ["p3", [2]]].map(([id, outlets]) => pduResult(id, NAMES[id], false, [], outlets, "Login failed")));
  assert.equal(summarizeResult(none).text, "הפעולה נכשלה. לא כובה אף שקע.");
  assert.equal(summarizeResult(none).tone, "error");
  assert.equal(historyRow(none).progress, "0 מתוך 5 שקעים");
  const some = ran({ p1: [1, 2], p2: [4] }, "failed", [pduResult("p1", "PDU 01", false, [1], [2])]);
  assert.equal(summarizeResult(some).text, "הפעולה נכשלה באמצע: כובה שקע אחד מתוך 3. לא כובה: PDU 01 שקע 2. לא טופל: PDU 02.");
});

test("batch restore says power came back, and names the outlets that are still off", () => {
  const outlets = { p1: [1, 2], p2: [4] }, on = pduResult("p1", "PDU 01", true, [1, 2]);
  const ok = ran(outlets, "succeeded", [on, pduResult("p2", "PDU 02", true, [4])], {}, { kind: "batch_restore" });
  assert.equal(summarizeResult(ok).text, "הודלקו 3 שקעים ב־2 PDU, וכולם אומתו כדולקים.");
  assert.deepEqual(resultRows(ok).map(r => r.text), ["הודלקו 2 שקעים", "הודלק שקע אחד"]);
  const part = ran(outlets, "partial", [on, pduResult("p2", "PDU 02", false, [], [4], "Timeout")], {}, { kind: "batch_restore" });
  assert.equal(summarizeResult(part).text, "בוצע חלקית: הודלקו 2 מתוך 3 שקעים. לא הודלק: PDU 02 שקע 4.");
  assert.deepEqual(resultRows(part)[0].notes, ["לא הודלק: שקע 4"]);
});

test("server reset: success names the server, a feed left off is an alert with its PDU and outlet", () => {
  assert.equal(summarizeResult(cycle()).text, "OPT11 אותחל: החשמל נותק והוחזר ב־2 שקעים.");
  assert.deepEqual(resultRows(cycle()).map(r => [r.pduName, r.outlet, r.who, r.text]),
    [["PDU 01", 1, "OPT11", "אותחל ואומת"], ["PDU 02", 7, "OPT11", "אותחל ואומת"]]);
  const left = server("server_cycle", "partial", [target("p1", 1, true, "on"), target("p2", 7, false, "off", "Outlet did not switch on")]);
  assert.deepEqual(summarizeResult(left), { text: "החשמל לא הוחזר ל־OPT11. נשאר כבוי: PDU 02 שקע 7. הדלק אותו בעמוד Power.", tone: "error", alert: true, lines: [] });
  assert.deepEqual(states(left), [["PDU 02", "off", "נשאר כבוי"], ["PDU 01", "ok", "אותחל ואומת"]]);
  assert.equal(resultRows(left)[0].detail, "Outlet did not switch on");
  // It never went off: the reset failed, and every outlet was read back as on.
  const stayed = server("server_cycle", "failed", [target("p1", 1, false, "on", "Outlet did not switch off"), target("p2", 7, false, "on", "Outlet did not switch off")]);
  assert.equal(summarizeResult(stayed).text, "הריסט נכשל. כל השקעים דולקים עכשיו.");
});

test("server off: unverified outlets are not reported as switched", () => {
  const p = server("server_off", "partial", [target("p1", 1, true, "off"), target("p2", 7, false, "unknown", "Outlet state could not be verified")]);
  assert.equal(summarizeResult(p).text, "בוצע חלקית: כובה שקע אחד מתוך 2. לא ידוע אם כובה: PDU 02 שקע 7. בדוק בעמוד Power.");
  assert.deepEqual(resultRows(p).map(r => [r.state, r.text, r.notes]), [["unknown", "לא אומת", ["ייתכן שהמצב השתנה"]], ["ok", "כבוי ואומת", []]]);
  const all = server("server_off", "succeeded", [target("p1", 1, true, "off"), target("p2", 7, true, "off")]);
  assert.equal(summarizeResult(all).text, "כובו 2 שקעים של OPT11, וכולם אומתו ככבויים.");
  const nothing = server("server_on", "failed", []);
  assert.equal(summarizeResult(nothing).text, "הפעולה נכשלה. לא ידוע אם הודלקו: PDU 01 שקע 1; PDU 02 שקע 7. בדוק בעמוד Power.");
  // The server refused before anything was sent: "maybe the state changed" would be wrong.
  const refused = server("server_off", "failed", [target("p1", 1, false, "unknown", "Outlet is protected"), target("p2", 7, false, "on", "PDU is in maintenance mode")]);
  assert.equal(summarizeResult(refused).text, "הפעולה נכשלה. לא כובה אף שקע.");
  assert.deepEqual(resultRows(refused).map(r => [r.state, r.text, r.notes]), [["skipped", "לא טופל", ["השקע מוגן"]], ["skipped", "לא טופל", ["ה-PDU בתחזוקה"]]]);
});

test("refused, expired and cancelled proposals: one sentence, and the reasons of a refusal once", () => {
  const refused = summarizeResult(lab({ status: "refused", result: { summary_he: "המצב השתנה; יש לבקש הצעה חדשה.", details: ["השקע 4 ב-PDU 02 כבר כבוי", "English"] } }));
  assert.equal(refused.text, STATUS_LINES.refused);
  assert.deepEqual(refused.lines, ["השקע 4 ב-PDU 02 כבר כבוי"]);
  assert.equal(summarizeResult(lab({ status: "expired" })).text, "ההצעה פגה ולא בוצעה.");
  assert.equal(summarizeResult(lab({ status: "cancelled" })).text, "ההצעה בוטלה. לא בוצעה שום פעולה.");
  assert.equal(summarizeResult(lab({ status: "executing" })), null);
  assert.equal(summarizeResult(lab({ status: "pending" })), null);
});

test("Lab Manager was started again in the middle: the PDU it was at is not known, the later ones were not touched", () => {
  const p = ran(FIVE, "interrupted", [first], {}, { can_restore: true });
  assert.equal(summarizeResult(p).text, "Lab Manager הופעל מחדש באמצע הביצוע, ולכן הפעולה נקטעה. כובה שקע אחד מתוך 5. לא ידוע אם כובו: PDU 02 שקעים 3 עד 5. בדוק בעמוד Power. "
    + "לא טופל: PDU 03. PDU שכובה נשאר בתחזוקה.");
  assert.equal(summarizeResult(p).alert, true);
  assert.deepEqual(states(p), [["PDU 02", "unknown", "לא ידוע"], ["PDU 03", "skipped", "לא טופל"], ["PDU 01", "ok", "כובה שקע אחד"]]);
  assert.match(summarizeResult(cycle({ status: "interrupted", result: null })).text, /לא ידוע אם דולקים: PDU 01 שקע 1; PDU 02 שקע 7\. בדוק בעמוד Power\.$/);
});

test("a reset cut by a restart: Lab Manager gives the power back when it runs again, and the page says what came of it", () => {
  const cut = more => server("server_cycle", "interrupted", [], more);
  const back = cut({ recovery_targets: [target("p1", 1, true, "on"), target("p2", 7, true, "on")], pending_on: [] });
  assert.match(summarizeResult(back).text, /כל השקעים דולקים עכשיו\.$/);
  assert.deepEqual(states(back), [["PDU 01", "ok", "דולק שוב"], ["PDU 02", "ok", "דולק שוב"]]);
  const off = cut({ recovery_targets: [target("p1", 1, true, "on"), target("p2", 7, false, "off", "Outlet did not switch on")], pending_on: [{ pdu_id: "p2", outlet: 7 }] });
  assert.match(summarizeResult(off).text, /נשאר כבוי: PDU 02 שקע 7\. הדלק אותו בעמוד Power\.$/);
  assert.equal(summarizeResult(off).tone, "error");
  // The card holds the page's copy of the proposal, the history the server's own: both say the same.
  for (const p of [back, off]) assert.deepEqual(summarizeResult(normalizeProposal(p)), summarizeResult(p));
});

// --- consoles ------------------------------------------------------------------------------------------------------
test("console buttons need a final status, the exact URL form, a matching kvm id and a known KVM", () => {
  const devices = [{ id: "kvm1", kind: "kvm", name: "KVM 01" }, { id: "pdu9", kind: "pdu" }];
  assert.deepEqual(parseConsoleTarget("/api/kvms/kvm1/autologin?port=3"), { deviceId: "kvm1", port: 3 });
  for (const bad of ["https://evil.example/api/kvms/kvm1/autologin?port=3", "/api/kvms/kvm1/autologin?port=3&x=1", "/api/kvms//autologin?port=1",
    "/api/kvms/kvm1/autologin?port=0", "javascript:alert(1)", null, "/api/kvms/%E0%A4%A/autologin?port=1"]) {
    assert.equal(parseConsoleTarget(bad), null, String(bad));
  }
  const entry = cycle().result.consoles[0];
  assert.deepEqual(consoleTargets(cycle(), devices),
    { buttons: [{ key: "kvm1:3", entry, deviceId: "kvm1", port: 3, kvmName: "KVM 01", label: "OPT11", inUse: false }], invalid: 0, unknown: 0 });
  const one = cycle();
  assert.equal(consoleTargets(one, devices).buttons[0].entry, one.result.consoles[0]);   // the server's object, for onOpenConsole(entry)
  assert.deepEqual(consoleTargets(cycle(), []), { buttons: [], invalid: 0, unknown: 1 });          // unknown KVM
  assert.deepEqual(consoleTargets(cycle(), undefined), { buttons: [], invalid: 0, unknown: 1 });   // no device list: no button
  assert.deepEqual(consoleTargets(cycle(), [{ id: "kvm1", kind: "pdu" }]).buttons, []);            // not a KVM
  assert.deepEqual(consoleTargets(cycle({ status: "executing" }), devices), { buttons: [], invalid: 0, unknown: 0 });
  const spoofed = cycle({ result: { ...cycle().result, consoles: [{ kvm_id: "kvm2", kvm_name: "KVM 02", port: 3, console_url: "/api/kvms/kvm1/autologin?port=3" }] } });
  assert.deepEqual(consoleTargets(spoofed, devices), { buttons: [], invalid: 1, unknown: 0 });
  const wrongPort = cycle({ result: { ...cycle().result, consoles: [{ kvm_id: "kvm1", port: 4, console_url: "/api/kvms/kvm1/autologin?port=3" }] } });
  assert.equal(consoleTargets(wrongPort, devices).invalid, 1);
});

// --- errors --------------------------------------------------------------------------------------------------------
test("poll errors: retry on network/5xx, stop on session, permission, flag and missing proposal", () => {
  assert.equal(classifyPollError({ code: "network" }), "retry");
  assert.equal(classifyPollError({ code: "timeout" }), "retry");
  assert.equal(classifyPollError({ status: 502 }), "retry");
  assert.equal(classifyPollError({ status: 429 }), "retry");
  assert.equal(classifyPollError({ status: 401 }), "session");
  assert.equal(classifyPollError({ status: 403, code: "forbidden" }), "forbidden");
  assert.equal(classifyPollError({ status: 403, apiCode: "disabled", code: "x" }), "disabled");
  assert.equal(classifyPollError({ status: 403, data: { code: "disabled" } }), "disabled");
  assert.equal(classifyPollError({ status: 404 }), "gone");
  assert.equal(classifyPollError(undefined), "retry");
  assert.equal(errorCodeOf({ serverCode: "busy", code: "network" }), "busy");
});

test("history and restore error texts are Hebrew and specific", () => {
  assert.equal(historyErrorText({ status: 403 }), "דרושה הרשאת Operator כדי לראות פעולות.");
  assert.equal(historyErrorText({ status: 403, code: "disabled" }), "ביצוע פעולות מהעוזר כבוי בהגדרות השרת.");
  assert.equal(historyErrorText({ code: "network" }), "אין חיבור לשרת. בדוק את החיבור ונסה שוב.");
  assert.equal(historyErrorText({ status: 500 }), "השרת נכשל בטעינת הפעולות. נסה שוב בעוד מעט.");
  assert.equal(historyErrorText({ status: 418, message: "418: teapot" }), "טעינת הפעולות נכשלה (HTTP 418).");
  assert.equal(historyRetryable({ status: 403 }), false);
  assert.equal(historyRetryable({ status: 503 }), true);
  assert.equal(restoreErrorText({ message: "יש כבר הצעה פתוחה" }), "יש כבר הצעה פתוחה");
  assert.equal(restoreErrorText({ status: 409, code: "busy" }), "יש כבר הצעה פתוחה או פעולה שרצה כרגע. סיים או בטל אותה ונסה שוב.");
  assert.equal(restoreErrorText({ status: 403, code: "forbidden" }), "החזרת חשמל לארון או למעבדה דורשת הרשאת Admin.");
  assert.equal(restoreErrorText({ status: 403, code: "password_mode" }), "החזרת חשמל לארון או למעבדה זמינה רק כשחשבונות המשתמש פעילים.");
  assert.match(restoreErrorText({ code: "network" }), /^החיבור לשרת נקטע/);
  assert.equal(restoreErrorText({ status: 400, message: "400: Invalid" }), "יצירת הצעת ההחזרה נכשלה (HTTP 400).");
});

// --- polling rules -------------------------------------------------------------------------------------------------
test("poll delay: 2 s visible, 5 s hidden, backoff on failures, none when not executing or after 15 minutes", () => {
  const base = { status: "executing", startedAt: 0, now: 1000 };
  assert.equal(nextPollDelay({ ...base }), POLL_INTERVAL_MS);
  assert.equal(POLL_INTERVAL_MS, 2000);
  assert.equal(nextPollDelay({ ...base, visible: false }), POLL_HIDDEN_INTERVAL_MS);
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(failures => nextPollDelay({ ...base, failures })), [2000, 4000, 8000, 15000, 15000, 15000]);
  assert.deepEqual(POLL_BACKOFF_MS, [2000, 4000, 8000, 15000]);
  for (const status of ["pending", "succeeded", "partial", "failed", "refused", "interrupted", "expired", "cancelled", "ready", undefined]) {
    assert.equal(nextPollDelay({ ...base, status }), null, String(status));
  }
  assert.equal(nextPollDelay({ ...base, now: POLL_MAX_MS - 1 }), 2000);
  assert.equal(nextPollDelay({ ...base, now: POLL_MAX_MS }), null);
  assert.equal(POLL_MAX_MS, 15 * 60 * 1000);
  assert.equal(pollStopReason({ status: "failed" }), "final");
  assert.equal(pollStopReason({ status: "pending" }), "idle");
  assert.equal(pollStopReason({ status: "executing", startedAt: 0, now: POLL_MAX_MS }), "timeout");
  assert.equal(pollStopReason({ status: "executing", startedAt: 0, now: 5 }), null);
});

test("stale copies never replace newer state", () => {
  const exec1 = lab({ progress: { done: 1, total: 3 } });
  const exec2 = lab({ progress: { done: 2, total: 3 } });
  const done = lab({ status: "succeeded", progress: { done: 3, total: 3 } });
  const pending = lab({ status: "pending", progress: { done: 0, total: 0 } });
  assert.equal(acceptUpdate(null, exec1), true);
  assert.equal(acceptUpdate(pending, exec1), true);
  assert.equal(acceptUpdate(exec1, exec2), true);
  assert.equal(acceptUpdate(exec2, exec1), false);          // progress never goes back
  assert.equal(acceptUpdate(exec2, done), true);
  assert.equal(acceptUpdate(done, exec2), false);           // final never goes back to running
  assert.equal(acceptUpdate(done, pending), false);
  assert.equal(acceptUpdate(exec1, pending), false);
  assert.equal(acceptUpdate(exec1, { ...exec2, id: "c".repeat(32) }), false);
  assert.equal(acceptUpdate(exec1, { ...exec2, status: "bogus" }), false);
  assert.equal(acceptUpdate(exec1, null), false);
  assert.equal(acceptUpdate(exec1, { status: "executing" }), false);
  // A poll answer may move executing back to pending (busy refusal), but never final back to running.
  assert.equal(acceptPolled(exec2, pending), true);
  assert.equal(acceptPolled(exec2, exec1), true);
  assert.equal(acceptPolled(done, exec2), false);
  assert.equal(sameProposal(exec1, lab({ progress: { done: 1, total: 3 } })), true);
  assert.equal(sameProposal(exec1, exec2), false);
});

test("poll notices: short reconnect note, an alert after a minute offline, stop reasons", () => {
  assert.equal(pollNotice(null), null);
  assert.equal(pollNotice({ stopReason: "final", failures: 0 }), null);
  assert.equal(pollNotice({ stopReason: null, failures: 0 }), null);
  const short = pollNotice({ stopReason: null, failures: 2, offlineSince: 0 }, 10_000);
  assert.equal(short.text, "החיבור לשרת נקטע. הפעולה ממשיכה לרוץ בשרת, והחיבור מתחדש מעצמו.");
  assert.equal(short.alert, false);
  const long = pollNotice({ stopReason: null, failures: 6, offlineSince: 0 }, OFFLINE_ALERT_MS);
  assert.equal(long.text, "אין חיבור כבר דקה. מצב הפעולה לא ידוע כאן. בדוק בעמוד Power.");
  assert.equal(long.alert, true);
  assert.equal(long.action, "retry");
  assert.equal(pollNotice({ stopReason: "timeout" }).action, "check");
  assert.equal(pollNotice({ stopReason: "gone" }).text, "ההצעה כבר לא קיימת בשרת. מצב הפעולה לא ידוע כאן. בדוק בעמוד Power.");
  assert.match(pollNotice({ stopReason: "session" }).text, /^ההתחברות לאתר פגה/);
});

// --- the shared poller with a fake clock --------------------------------------------------------------------------
function fakeClock() {
  let time = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => time,
    setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { fn, at: time + ms, ms }); return id; },
    clearTimer: id => { timers.delete(id); },
    pending: () => [...timers.values()].map(t => t.ms),
    // Runs the earliest timer (advancing the clock to it), then lets the poll's promise settle.
    async tick() {
      const [id, t] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0] || [];
      if (!id) return false;
      timers.delete(id);
      time = t.at;
      t.fn();
      await new Promise(r => setImmediate(r));
      return true;
    },
    advance(ms) { time += ms; },
  };
}

function setup(replies) {
  const clock = fakeClock();
  const calls = [];
  const poller = createActionPoller({
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    fetchProposal: async id => {
      calls.push(id);
      const r = replies.shift();
      if (!r) throw Object.assign(new Error("no reply"), { code: "network" });
      if (r.error) throw r.error;
      return r;
    },
  });
  return { clock, calls, poller };
}

test("poller: polls every 2 s while executing, hands each newer copy to the view, stops on a final status", async () => {
  const final = lab({ status: "partial", progress: { done: 3, total: 3 }, result: { targets: [], pdus: [], consoles: [] } });
  const { clock, calls, poller } = setup([lab({ progress: { done: 2, total: 3 } }), final]);
  const seen = [];
  const any = [];
  poller.onAny(s => any.push(s.proposal.status));
  const off = poller.watch(lab(), s => seen.push(s));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].proposal.progress.done, 1);
  assert.equal(seen[0].polling, true);
  assert.deepEqual(clock.pending(), [2000]);
  await clock.tick();
  assert.deepEqual(calls, [ID]);
  assert.equal(seen.at(-1).proposal.progress.done, 2);
  assert.deepEqual(clock.pending(), [2000]);
  await clock.tick();
  assert.equal(seen.at(-1).proposal.status, "partial");
  assert.equal(seen.at(-1).stopReason, "final");
  assert.equal(seen.at(-1).polling, false);
  assert.deepEqual(clock.pending(), []);
  assert.equal(await clock.tick(), false);
  assert.ok(any.includes("partial"));
  off();
});

test("poller: no polling for pending; starts when a newer executing copy arrives (execute 202)", async () => {
  const { clock, poller } = setup([lab({ status: "succeeded", progress: { done: 3, total: 3 } })]);
  poller.watch(lab({ status: "pending", progress: { done: 0, total: 0 } }), () => {});
  assert.deepEqual(clock.pending(), []);
  assert.equal(poller.update(lab({ progress: { done: 0, total: 3 } })), true);
  assert.deepEqual(clock.pending(), [2000]);
  await clock.tick();
  assert.equal(poller.get(ID).proposal.status, "succeeded");
  // A stale pending copy from the chat answer cannot bring the card back.
  assert.equal(poller.update(lab({ status: "pending" })), false);
  assert.equal(poller.get(ID).proposal.status, "succeeded");
  // The same content again is not an update (no render loop with a parent that copies objects).
  assert.equal(poller.update(JSON.parse(JSON.stringify(poller.get(ID).proposal))), false);
});

test("poller: a slimmer copy of the same state (the parent's normalized copy) keeps the raw server copy", async () => {
  const raw = lab({ status: "partial", progress: { done: 2, total: 3 }, result: { targets: [], consoles: [],
    pdus: [pduResult("p1", "PDU 01", true, [1]), pduResult("p2", "PDU 02", false)], aborted: { reason: "unreachable", pdu_id: "p2" } } });
  const { clock, poller } = setup([raw]);
  poller.watch(lab(), () => {});
  await clock.tick();
  assert.equal(poller.get(ID).proposal, raw);
  const slim = { ...raw, _received_at: 5, result: { targets: [], consoles: [], pdus: raw.result.pdus, summary_he: "" } };
  assert.equal(proposalSignature(slim) === proposalSignature(raw), false);   // the abort flag is part of the signature
  const sameView = { ...raw, _received_at: 5, sw: "maintenance_off" };
  assert.equal(proposalSignature(sameView), proposalSignature(raw));
  assert.equal(poller.update(sameView), false);
  assert.equal(poller.get(ID).proposal, raw);
  // A real change (restore created and finished: can_restore false) is taken.
  assert.equal(poller.update({ ...raw, can_restore: true }), true);
});

test("poller: keeps going slower with no visible view (panel closed) and a new view sees the cached state", async () => {
  const { clock, poller } = setup([lab({ progress: { done: 2, total: 3 } }), lab({ status: "succeeded", progress: { done: 3, total: 3 } })]);
  const off = poller.watch(lab(), () => {});
  assert.deepEqual(clock.pending(), [2000]);
  off();
  assert.deepEqual(clock.pending(), [5000]);
  await clock.tick();
  assert.equal(poller.get(ID).proposal.progress.done, 2);
  assert.deepEqual(clock.pending(), [5000]);
  await clock.tick();
  assert.equal(poller.get(ID).proposal.status, "succeeded");
  // Reopening the panel with the old executing copy shows the final state, without a request.
  let state;
  poller.watch(lab(), s => { state = s; });
  assert.equal(state.proposal.status, "succeeded");
  assert.deepEqual(clock.pending(), []);
});

test("poller: network loss backs off 2/4/8/15 s, flags a minute offline, recovers on the next answer", async () => {
  const net = () => ({ error: Object.assign(new Error("x"), { code: "network" }) });
  const { clock, poller } = setup([net(), net(), net(), net(), net(), net(), lab({ progress: { done: 3, total: 3 }, status: "succeeded" })]);
  let state;
  poller.watch(lab(), s => { state = s; });
  const delays = [];
  for (let i = 0; i < 6; i += 1) {
    delays.push(clock.pending()[0]);
    await clock.tick();
  }
  assert.deepEqual(delays, [2000, 2000, 4000, 8000, 15000, 15000]);
  assert.equal(state.failures, 6);
  assert.equal(state.offlineSince, 2000);
  // 2 + 4 + 8 + 15 + 15 = 44 s after the first failure: still the short note; from 60 s the alert (the view re-renders then).
  assert.equal(clock.now() - state.offlineSince, 44_000);
  assert.equal(pollNotice(state, clock.now()).alert, false);
  assert.equal(pollNotice(state, state.offlineSince + OFFLINE_ALERT_MS).alert, true);
  await clock.tick();
  assert.equal(state.failures, 0);
  assert.equal(state.offlineSince, null);
  assert.equal(state.proposal.status, "succeeded");
});

test("poller: stops on 404/403/401 without retrying, and after 15 minutes; refresh polls again", async () => {
  const { clock, poller, calls } = setup([{ error: Object.assign(new Error("x"), { status: 404 }) }]);
  let state;
  poller.watch(lab(), s => { state = s; });
  await clock.tick();
  assert.equal(state.stopReason, "gone");
  assert.deepEqual(clock.pending(), []);
  assert.equal(calls.length, 1);

  const t = setup(Array.from({ length: 500 }, () => lab({ progress: { done: 1, total: 3 } })));
  let st;
  t.poller.watch(lab(), s => { st = s; });
  let n = 0;
  while (await t.clock.tick()) n += 1;
  assert.equal(st.stopReason, "timeout");
  assert.ok(n >= 440 && n <= 451, `polled ${n} times`);
  assert.ok(t.clock.now() <= POLL_MAX_MS + 2000);
  assert.equal(pollNotice(st).action, "check");
  t.poller.refresh(ID);                  // "בדוק מצב"
  assert.equal(st.polling, true);
  await new Promise(r => setImmediate(r));
  assert.equal(st.stopReason, null);
  assert.deepEqual(t.clock.pending(), [2000]);
});

test("poller: an answer that arrives after stopAll (sign-out) or for a forgotten view is ignored", async () => {
  let release;
  const clock = fakeClock();
  const poller = createActionPoller({ now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    fetchProposal: () => new Promise(r => { release = r; }) });
  let state;
  poller.watch(lab(), s => { state = s; });
  await clock.tick();                    // request in flight
  poller.stopAll("session");
  assert.equal(state.stopReason, "session");
  release(lab({ status: "succeeded", progress: { done: 3, total: 3 } }));
  await new Promise(r => setImmediate(r));
  assert.equal(state.proposal.status, "executing");
  assert.deepEqual(clock.pending(), []);
  // Signing in again remounts the view: polling resumes.
  poller.watch(lab(), s => { state = s; });
  assert.equal(state.stopReason, null);
  assert.deepEqual(clock.pending(), [2000]);
});

test("poller: one request at a time per proposal, shared by every view", async () => {
  const { clock, poller, calls } = setup([lab({ progress: { done: 2, total: 3 } })]);
  const a = [];
  const b = [];
  poller.watch(lab(), s => a.push(s.proposal.progress.done));
  poller.watch(lab(), s => b.push(s.proposal.progress.done));
  assert.deepEqual(clock.pending(), [2000]);
  await clock.tick();
  assert.equal(calls.length, 1);
  assert.equal(a.at(-1), 2);
  assert.equal(b.at(-1), 2);
});

test("the app-wide poller exists and has no fetch until configured", () => {
  assert.equal(typeof actionPoller.watch, "function");
  assert.equal(typeof actionPoller.onAny, "function");
  assert.equal(typeof actionPoller.configure, "function");
});

// --- history -------------------------------------------------------------------------------------------------------
test("history: accepts {items} or a list, newest first, unique ids, at most 20, raw objects kept", () => {
  const items = Array.from({ length: 25 }, (_, i) => ({ id: `id${i}`, status: "succeeded", created_at: `2026-10-20T10:${String(i).padStart(2, "0")}:00Z`, extra: { keep: i } }));
  const list = normalizeHistory({ items: [...items, items[3], null, "x", { status: "failed" }] });
  assert.equal(list.length, 20);
  assert.equal(list[0].id, "id24");
  assert.equal(list[0], items[24]);   // the same server object
  assert.equal(new Set(list.map(x => x.id)).size, 20);
  assert.deepEqual(normalizeHistory([items[1], items[2]]).map(x => x.id), ["id2", "id1"]);
  assert.deepEqual(normalizeHistory(null), []);
  assert.deepEqual(normalizeHistory({ detail: "x" }), []);
});

test("history: a list read before a poll answer never overwrites the newer copy", () => {
  const newer = lab({ status: "succeeded", progress: { done: 3, total: 3 } });
  const older = lab();
  const other = cycle();
  const merged = mergeHistory([older, other], id => (id === ID ? newer : null));
  assert.equal(merged[0], newer);
  assert.equal(merged[1], other);
  assert.equal(pickNewer(newer, older), newer);
  assert.equal(pickNewer(older, newer), newer);
  assert.equal(pickNewer(null, older), older);
});

test("history row: title, status, who, when, and how far it is or how much was switched", () => {
  const done = ran(FIVE, "succeeded", [first, pduResult("p2", "PDU 02", true, [3, 4, 5]), third]);
  assert.deepEqual(historyRow(done), { id: ID, title: "כיבוי חשמל לכל המעבדה", status: "succeeded", label: "בוצע", by: "admin1",
    createdAt: "2026-10-20T10:00:00+00:00", running: false, progress: "5 שקעים" });
  const running = historyRow(lab());
  assert.equal(running.running, true);
  assert.equal(running.progress, "1 מתוך 3 PDU");
  assert.equal(historyRow(lab({ status: "pending" })).progress, "");
  assert.equal(historyRow(lab({ status: "refused" })).progress, "", "nothing ran");
  assert.equal(historyRow(ran(FIVE, "interrupted", [first])).progress, "1 מתוך 5 שקעים");
  assert.equal(historyRow(server("server_cycle", "interrupted", [])).progress, "", "nobody knows");
  assert.equal(historyRow(ran({ p1: [1] }, "succeeded", [first])).progress, "", "one outlet: the title says it");
  assert.equal(historyRow({ id: "x" }).title, "פעולה מהעוזר");
  assert.equal(historyRow({ id: "x" }).by, "לא ידוע");
  assert.equal(historyRow({ id: "x" }).status, "unknown");
});
