// node --test src/__tests__/assistant-panel.test.js
// What the assistant's panel works out by itself (components/assistant/panelModel.js): what a question is about, which
// words of an answer open something, what the named equipment is now, the drafts it offered, the state of the question
// field, what the bar's button shows while the panel is closed, and when the button is there at all.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { buildMap, serverStatus } from "../map/mapModel.js";
import { answerTexts, changeTable, closedMark, contextChip, count, deviceState, draftKey, equipmentRows, EXAMPLES, gearText, isAnswer, isolated, keptByPdu, knownThings, lacks, looseDrafts, named, nameFinder, needsText, offeredDrafts,
  placeText, questionSize, recKey, serverState, shownWarnings, storedProposals, suggestions, targetNames, textDir, textRuns, thingHref, unitPlace, unsourced } from "../components/assistant/panelModel.js";
import { CHANGED_EVENT, watchUseful } from "../components/assistant/useAssistantUseful.js";
import { parseWindow } from "../window/windowUrl.js";
import { proposalRefs } from "../api/assistantActions.js";

const STORE = "Storage-Main";
const port = (id, name, n, label) => ({ device_id: id, device_name: name, port: String(n), label });
const row = (name, rack, u, pdu = []) => ({ key: name.toLowerCase(), name, rack, slot: u, pdu, kvm: [], drawn: rack ? { rack, u, auto: false } : null, dcim_ids: [name.toLowerCase()], removed: false });
const devices = [
  { id: "p1", kind: "pdu", name: "PDU-Rack-01", ip: "192.0.2.1", rack: "Rack-01", labels: { 1: "OPT11", 2: "Opt12" } },
  { id: "p2", kind: "pdu", name: "PDU-Rack-02/10", ip: "192.0.2.2", rack: "Rack-02", labels: {} },
  { id: "k1", kind: "kvm", name: "KVM-Unit-1", ip: "192.0.2.3", rack: "Rack-01", labels: {} },
];
const lab = buildMap({
  devices, pduStatuses: { p1: { reachable: true, outlets: [{ number: 1, label: "OPT11", state: "on", watts: 90 }, { number: 2, label: "Opt12", state: "off", watts: 0 }] }, p2: { reachable: false, error: "Timed out", outlets: [] } },
  kvmStatuses: { k1: { reachable: true, ports: [] } }, maintenance: { password_mode: "account", pdus: {}, protected: {} },
  locations: { servers: [row("OPT11", "Rack-01", 1, [port("p1", "PDU-Rack-01", 1, "OPT11")]), row("Opt12", "Rack-01", 2, [port("p1", "PDU-Rack-01", 2, "Opt12")]), row("OPT21", "Rack-02", 3)],
    empty_ports: { pdu: [], kvm: [] }, racks: ["Rack-01", "Rack-02", STORE] },
  rackItems: { "Rack-01": [{ id: "u1", name: "BF3", type: "dpu", u: 1 }], [STORE]: [{ id: "s5", name: "Spare CX7", type: "nic", u: 5 }] },
  chillers: { units: [] }, owners: {}, switches: {}, engineers: [], removed: { servers: [] }, hidden: new Set(),
  monitoring: { targets: [{ id: "t1", server_key: "opt11", name: "opt11", status: "up", host: "opt11.lab", enabled: true, pdu: [], kvm: [] }] },
}, { operate: true });
const all = { lab, devices };
const find = nameFinder(knownThings(all));
const opened = value => textRuns(value, find).flatMap(run => run.parts).filter(part => part.thing).map(part => `${part.thing.kind}:${part.thing.id}`);

// ── words ──

test("the assistant's own texts have no long dash, no dots between their parts, no dots at the end and no exclamation mark", () => {
  const src = new URL("../", import.meta.url), panel = readdirSync(new URL("components/assistant/", src)).filter(name => /\.jsx?$/.test(name)).map(name => `components/assistant/${name}`);
  assert.ok(panel.length > 10);
  for (const file of ["api/assistant.js", "api/assistantActions.js", "api/assistantActionProgress.js", ...panel]) {
    const code = readFileSync(new URL(file, src), "utf8").replace(/(^|\s)\/\/.*$/gm, "").replaceAll('"—"', "");     // a dash alone stands for "no value"
    assert.deepEqual(code.match(/.{0,40}(?:[—·…]|\.\.\."|[א-ת]!).{0,20}/g) || [], [], file);
  }
});

test("one is a word, a kind is not said twice, and a storage rack has shelves", () => {
  assert.deepEqual([count(1, "משימה אחת", "משימות"), count(3, "משימה אחת", "משימות")], ["משימה אחת", "3 משימות"]);
  assert.deepEqual([named("PDU", "PDU-Rack-04"), named("שרת", "Opt94"), named("", "Opt94")], ["PDU-Rack-04", "שרת Opt94", "Opt94"]);
  assert.deepEqual([placeText("Rack-04", 3), placeText(STORE, 5), placeText("Rack-04", null), placeText(null, 3)], ["Rack-04, קומה 3", `${STORE}, מדף 5`, "Rack-04", ""]);
});

// ── what a question is about ──

test("the Lab page alone is not a subject: nothing is shown and nothing is sent; a selected thing and another page are", () => {
  const chip = context => { const c = contextChip(context, all); return c && [c.kind, c.word, c.name]; };
  assert.equal(chip({ tab: "lab", rack: null, detail: null }), null);
  assert.equal(chip(null), null);
  assert.deepEqual(chip({ tab: "lab", detail: { kind: "server", id: "opt11" } }), ["server", "שרת", "OPT11"]);
  assert.deepEqual(chip({ tab: "lab", detail: { kind: "pdu", id: "p1" } }), ["pdu", "PDU", "PDU-Rack-01"]);
  assert.deepEqual(chip({ tab: "lab", detail: { kind: "item", id: "u1" } }), ["item", "פריט", "BF3"]);
  assert.deepEqual(chip({ tab: "lab", rack: "Rack-02" }), ["rack", "ארון", "Rack-02"]);
  assert.deepEqual(chip({ tab: "monitoring" }), ["page", "עמוד", "ניטור"]);
  assert.deepEqual(chip({ tab: "inventory" }), ["page", "עמוד", "ציוד"]);
  assert.deepEqual(chip({ tab: "inventory", detail: { kind: "server", id: "opt99" } }), ["server", "שרת", "opt99"], "one that the site does not know keeps the name it was sent with");
});

test("four questions are suggested, and the first is about what is selected", () => {
  assert.deepEqual(suggestions(null), EXAMPLES);
  assert.equal(EXAMPLES.length, 4);
  const about = suggestions(contextChip({ tab: "lab", detail: { kind: "server", id: "opt11" } }, all));
  assert.equal(about.length, 4);
  assert.equal(about[0], "מה המצב של שרת OPT11?");
  assert.deepEqual(suggestions({ kind: "page", word: "עמוד", name: "ניטור" }), EXAMPLES, "a page is not a thing to ask the state of");
  // The site knows who uses the servers only while an Admin has the check on (SSH use).
  assert.deepEqual(suggestions(null, true), ["אילו שרתים פנויים?", ...EXAMPLES.slice(0, 3)]);
  const server = suggestions(contextChip({ tab: "lab", detail: { kind: "server", id: "opt11" } }, all), true);
  assert.deepEqual(server, ["מה המצב של שרת OPT11?", "מי מחובר לשרת OPT11?", ...EXAMPLES.slice(0, 2)]);
});

// ── names that open something ──

test("only a whole, known name opens something: never a part of another name, never a guess", () => {
  assert.deepEqual(opened("השרת OPT11 מחובר ל־PDU-Rack-01 בארון Rack-01."), ["server:opt11", "pdu:p1", "rack:Rack-01"]);
  assert.deepEqual(opened("PDU-Rack-01"), ["pdu:p1"], "the rack inside the PDU's name is not a second link");
  assert.deepEqual(opened("PDU-Rack-02/10 לא ענה"), ["pdu:p2"]);
  assert.deepEqual(opened("opt11.lab.example, OPT110, xOPT11, OPT11-old"), [], "an address and a longer name are other things");
  assert.deepEqual(opened("opt21, OPT21."), ["server:opt21", "server:opt21"], "the case of the letters does not matter");
  assert.deepEqual(opened("OPT77 ו־Rack-09"), [], "what the site does not know stays text");
  assert.deepEqual(textRuns("אין כאן שם", nameFinder(new Map())).map(run => run.text), ["אין כאן שם"]);
});

test("a text keeps every character, and its Latin parts are read left to right", () => {
  for (const value of ["השרת OPT11 (Rack-01) לא ענה ב־12:30; PDU-Rack-02/10, שקע 4.", "Rack-01", "", "שלום"]) {
    const runs = textRuns(value, find);
    assert.equal(runs.map(run => run.text).join(""), value);
    for (const run of runs) assert.equal(run.parts.map(part => part.text).join(""), run.text);
  }
  assert.deepEqual(textRuns("השרת OPT11 לא ענה", find).map(run => !!run.ltr), [false, true, false]);
});

test("two names and a number beside a name are pieces of their own, so a Hebrew sentence keeps their order", () => {
  const cut = value => textRuns(value, find).map(run => (run.ltr ? `[${run.text}]` : run.text)).join("|");
  assert.equal(cut("לא עונים: OPT11 ב-Rack-01, OPT21 ב-Rack-02."), "לא עונים: |[OPT11]| ב-|[Rack-01]|, |[OPT21]| ב-|[Rack-02]|.");
  assert.equal(cut("2 PDU, 5 שקעים"), "2 |[PDU]|, 5 שקעים", "the 5 belongs to the outlets, and the 2 is read before the PDUs");
  assert.equal(cut("0 מתוך 1 PDU כובו; 5/5 PDU"), "0 מתוך 1 |[PDU]| כובו; 5/5 |[PDU]");
  assert.equal(cut("KVM 3 לא עונה"), "[KVM 3]| לא עונה", "a number that names one stays behind it");
  assert.equal(cut("ב-PDU-Rack-01 16 שקעים פנויים, שקע 13 PDU-Rack-01"), "ב-|[PDU-Rack-01]| 16 שקעים פנויים, שקע 13 |[PDU-Rack-01]");
  assert.equal(cut("נמדדו 9 W, הכתובת 192.0.2.7 עונה"), "נמדדו |[9 W]|, הכתובת |[192.0.2.7]| עונה", "a number stays with its unit");
  assert.equal(cut("הבעלים: Dana Levi, Noa Bar"), "הבעלים: |[Dana Levi]|, |[Noa Bar]");
  assert.equal(cut("המקור אומר: no port, link or VLAN data."), "המקור אומר: |[no port, link or VLAN data]|.", "an English sentence keeps its commas");
  assert.equal(cut("הכלי propose_action השיב: Outlet is protected (24): PDU-Rack-01. נסה שוב."), "הכלי |[propose_action]| השיב: |[Outlet is protected (24): PDU-Rack-01]|. נסה שוב.",
    "a sentence of a device keeps its colons and parentheses");
  assert.equal(cut("התקבל (connection refused by host) מהמתג"), "התקבל (|[connection refused by host]|) מהמתג");
  assert.equal(cut("השגיאה: no answer (timed out)"), "השגיאה: |[no answer (timed out)]");
  assert.equal(cut("Ping monitor (HTTP), Dell R750"), "[Ping monitor (HTTP), Dell R750]", "a text without Hebrew is one piece");
});

test("a date with its time is one piece, and a name, a short amount and a date are never broken over two lines", () => {
  const runs = value => textRuns(value, find).filter(run => run.ltr).map(run => [run.text, run.whole]);
  assert.deepEqual(runs("OPT11: אירוע ping פתוח (חומרה גבוהה, מאז 2026-12-28 10:38 (לפני 51 דקות), נמדדו 26 W)."), [["OPT11", true], ["ping", true], ["2026-12-28 10:38", true], ["26 W", true]]);
  assert.deepEqual(runs("בתאריך 2026-12-28 נרשם: no port, link or VLAN data."), [["2026-12-28", true], ["no port, link or VLAN data", false]]);
  assert.deepEqual(runs("השגיאה: no answer since 2026-12-28 10:38 from the device"), [["no answer since 2026-12-28 10:38 from the device", false]], "an English sentence keeps its date inside");
  assert.deepEqual(runs(`הכתובת ${"a".repeat(26)}`), [["a".repeat(26), false]], "something very long may be broken");
  assert.equal(textRuns("מאז 2026-12-28 10:38.", find).map(run => run.text).join(""), "מאז 2026-12-28 10:38.");
});

test("a text is Hebrew as soon as it has a Hebrew letter, also when it starts with a name", () => {
  assert.deepEqual(["", "  ", "12", "OPT11 לא עונה", "OPT11 is down", null].map(textDir), ["rtl", "rtl", "rtl", "rtl", "ltr", "rtl"]);
});

test("a name is a link to the Lab page, which the site itself can read", () => {
  const at = thing => { const href = thingHref(thing); assert.match(href, /^\?tab=lab&/); const { kind, id } = parseWindow(href); return [kind, id]; };
  assert.deepEqual(at({ kind: "server", id: "opt11", name: "OPT11" }), ["server", "opt11"]);
  assert.deepEqual([at({ kind: "pdu", id: "p1" }), at({ kind: "kvm", id: "k1" })], [["dev", "p1"], ["dev", "k1"]]);
  assert.deepEqual([at({ kind: "rack", id: "Rack-01" }), at({ kind: "floor", id: `${STORE}.5` })], [["rack", "Rack-01"], ["floor", `${STORE}.5`]]);
  assert.deepEqual(at({ kind: "server", id: "opt 1&tab=admin" }), ["server", "opt 1&tab=admin"], "a name never adds to the address");
});

// ── the equipment an answer names, as it is now ──

test("named equipment shows its place and its state now; what cannot be found is text without a state", () => {
  const rows = equipmentRows([{ kind: "server", id: "opt11", label: "OPT11" }, { kind: "server", id: "opt12", label: "Opt12" }, { kind: "server", id: "opt21", label: "OPT21" }, { kind: "pdu", id: "p1", label: "x" }, { kind: "pdu", id: "p2", label: "x" },
    { kind: "rack", id: "Rack-01", label: "Rack-01" }, { kind: "item", id: "u1", label: "BF3" }, { kind: "server", id: "opt77", label: "OPT77" }, { kind: "server", id: "opt11", label: "OPT11" }], all);
  assert.deepEqual(rows.map(r => [r.name, r.thing && `${r.thing.kind}:${r.thing.id}`, r.place, r.state?.word ?? null, r.state?.tone ?? null]), [
    ["OPT11", "server:opt11", "Rack-01, קומה 1", "עונה", "ok"],
    ["Opt12", "server:opt12", "Rack-01, קומה 2", "כבוי", "idle"],
    ["OPT21", "server:opt21", "Rack-02, קומה 3", "לא מנוטר", "idle"],
    ["PDU-Rack-01", "pdu:p1", "Rack-01", "מחובר", "ok"],
    ["PDU-Rack-02/10", "pdu:p2", rows[4].place, "לא מחובר", "bad"],
    ["Rack-01", "rack:Rack-01", "2 קומות פנויות", null, null],
    ["BF3", "floor:Rack-01.1", "Rack-01, קומה 1", null, null],
    ["OPT77", null, "", null, null],
  ]);
  assert.match(rows[4].place, /Rack-02/);
});

test("only what the site really has opens: an unknown id, a name instead of an id, another kind or a strange id stays text (SEC-AI-7)", () => {
  const evil = "javascript:alert(1)", long = "x".repeat(65);
  const site = { lab, devices: [...devices, { id: evil, kind: "pdu", name: evil, rack: "Rack-01\nRack-02" }, { id: long, kind: "pdu", name: "Long", rack: evil }] };
  const opens = (kind, id) => equipmentRows([{ kind, id, label: "" }], site)[0]?.thing ?? null;
  assert.deepEqual([opens("pdu", "p1"), opens("kvm", "k1"), opens("rack", "Rack-01")].map(thing => thing.id), ["p1", "k1", "Rack-01"]);
  for (const [kind, id] of [["pdu", "404"], ["pdu", "PDU-Rack-01"], ["kvm", "p1"], ["rack", "Rack-77"], ["server", "opt77"], ["item", "ci-9"],
    ["pdu", evil], ["pdu", long], ["rack", evil], ["rack", "Rack-01\nRack-02"], ["rack", "Rack-01\n"], ["rack", ""],
    ["incident", "7"], ["work_item", "p1"], [evil, "p1"], [null, "p1"]]) assert.equal(opens(kind, id), null, `${kind} ${JSON.stringify(id)}`);
  assert.equal(equipmentRows([{ kind: "pdu", id: "p1", label: "PDU-Rack-01" }], {})[0].thing, null, "nothing opens before the list of devices is here");
  const words = `ראה ${evil} ו-Long`;
  assert.deepEqual(textRuns(words, nameFinder(knownThings(site))).flatMap(run => run.parts).filter(part => part.thing), [], "nor in a text");
});

test("every state that the map can give a server has its word in Hebrew", () => {
  const say = (monitor, more = {}) => serverState({ status: serverStatus({ monitor, ...more }) }).word;
  assert.deepEqual(["up", "down", "error", "stale", "paused", "unconfigured", "new"].map(status => say({ status, host: "192.0.2.7" })),
    ["עונה", "לא עונה", "הבדיקה נכשלה", "הבדיקה מתעכבת", "הניטור מושהה", "אין כתובת", "ממתין לבדיקה"]);
  assert.deepEqual([say(null), say(null, { read: false }), say(null, { power: { state: "off", where: "PDU 01 outlet 1" } })], ["לא מנוטר", "ממתין לקריאה", "כבוי"]);
});

test("a PDU's state is said in Hebrew, also when it reports water, heat or load itself, and when nobody asked it yet", () => {
  const say = change => { const { word, tone, mark } = deviceState({ enabled: true, reach: "online", device: { kind: "pdu" }, ...change }); return [word, tone, mark]; };
  assert.deepEqual(say({}), ["מחובר", "ok", "up"]);
  assert.deepEqual(say({ reach: "offline" }), ["לא מחובר", "bad", "down"]);
  assert.deepEqual(say({ reach: "unknown" }), ["ממתין לקריאה", "idle", "none"], "the page asked it a moment ago: that is no trouble");
  assert.deepEqual(say({ reach: "failed" }), ["אין קריאה", "warn", "error"]);
  assert.deepEqual([say({ leak: true })[0], say({ temperature: 41 })[0], say({ load: 0.86 })[0]], ["נזילת מים", "41 °C", "עומס 86%"]);
  assert.deepEqual([say({ maintenance: true })[0], say({ enabled: false })[0]], ["בתחזוקה", "מושבת"]);
  assert.deepEqual([say({ reach: "error" })[0], say({ reach: "error", device: { kind: "kvm" } })[0]], ["שגיאה", "הכניסה נכשלה"]);
});

test("an incident and a maintenance stand in the list as the server or the device they are about, once", () => {
  const rows = refs => equipmentRows(refs, all).map(r => [r.word, r.name, r.thing && `${r.thing.kind}:${r.thing.id}`, r.state?.word ?? null]);
  assert.deepEqual(rows([{ kind: "incident", id: "17", label: "OPT11" }, { kind: "server", id: "opt11", label: "OPT11" }, { kind: "incident", id: "18", label: "אירוע ping Opt12" }]),
    [["שרת", "OPT11", "server:opt11", "עונה"], ["שרת", "Opt12", "server:opt12", "כבוי"]]);
  assert.deepEqual(rows([{ kind: "incident", id: "network:opt21", label: "network:opt21" }, { kind: "incident", id: "device-api:p2", label: "device-api:p2" }, { kind: "incident", id: "power:p1:1:current:high", label: "x" }]),
    [["שרת", "OPT21", "server:opt21", "לא מנוטר"], ["PDU", "PDU-Rack-02/10", "pdu:p2", "לא מחובר"], ["PDU", "PDU-Rack-01", "pdu:p1", "מחובר"]]);
  assert.deepEqual(rows([{ kind: "maintenance", id: "p1", label: "p1" }]), [["PDU", "PDU-Rack-01", "pdu:p1", "מחובר"]]);
  assert.deepEqual(rows([{ kind: "incident", id: "19", label: "OPT77" }, { kind: "incident", id: "power:p9:1", label: "OPT11" }]), [["תקלה", "OPT77", null, null], ["תקלה", "OPT11", null, null]], "about something the site does not know: a text, never a guess");
});

test("a fact that the first text already says is not said twice and leaves its sources there; one without a source stays", () => {
  const down = "OPT11 לא עונה.", facts = [{ text: down, source_ids: ["ping", "power"] }, { text: "שקע 1 דולק.", source_ids: ["power"] }];
  assert.deepEqual(answerTexts({ summary: `נמצאה בעיה אחת. ${down}`, facts }), { summary: `נמצאה בעיה אחת. ${down}`, said: ["ping", "power"], facts: [facts[1]] });
  assert.deepEqual(answerTexts({ summary: "נמצאה בעיה אחת.", facts }), { summary: "נמצאה בעיה אחת.", said: [], facts });
  // "without a source" has to be seen, so that fact is never folded into the text
  const bare = [{ text: down, source_ids: [] }];
  assert.deepEqual(answerTexts({ summary: down, facts: bare }).facts, bare);
  assert.deepEqual([answerTexts({ summary: "", facts }).facts.length, answerTexts(null)], [2, { summary: "", said: [], facts: [] }]);
});

test("what an action covers is on its card, so with a card the server's count is left out of the text; without one it stays", () => {
  const scope = "היקף ההצעה: שרת אחד, 1 PDU, שקע אחד, 0 החרגות.", facts = [{ text: scope, source_ids: ["action_proposal:7"] }];
  const answer = { summary: `הוכנה הצעת פעולה. ${scope}`, facts };
  assert.deepEqual(answerTexts(answer, true), { summary: "הוכנה הצעת פעולה.", said: [], facts: [] });
  assert.deepEqual(answerTexts(answer), { summary: answer.summary, said: ["action_proposal:7"], facts: [] });
  // what follows the count stays, and a text that is nothing but the count is kept
  const moved = "היקף ההצעה: 4 שינויי תוויות של שקעים ויציאות, שינוי מיקום אחד בארון.";
  assert.equal(answerTexts({ summary: `הוכנה הצעה לשינוי מיקום. ${moved} שים לב: Opt12 יישאר בלי מיקום.` }, true).summary, "הוכנה הצעה לשינוי מיקום. שים לב: Opt12 יישאר בלי מיקום.");
  assert.equal(answerTexts({ summary: scope }, true).summary, scope);
});

test("an answer without a source says so; a demo answer without one only refuses or asks back", () => {
  const source = [{ id: "ping", name: "Ping" }];
  assert.deepEqual([{ mode: "llm", sources: [] }, { mode: "llm" }, { sources: [] }, { mode: "demo", sources: [] }, { mode: "llm", sources: source }, { mode: "demo", sources: source }].map(unsourced),
    [true, true, true, false, false, false]);
});

test("why no language model answered stands at the end of the answer, and is not said again as missing data", () => {
  const reason = "מודל השפה כבוי בהגדרות השרת.", mode = `התשובה הופקה במצב הדגמה ללא מודל שפה. ${reason}`, other = "אין ניטור ל-UPS.";
  const said = (message, missing_data) => lacks({ ...message, answer: { missing_data } });
  assert.deepEqual(said({ mode: "demo", demo_reason: reason }, [mode, other]), [other]);
  assert.deepEqual(said({ mode: "demo", demo_reason: reason }, [mode]), []);
  // without the reason at the end, and in an answer of a model, every line stays
  assert.deepEqual([said({ mode: "demo" }, [mode, other]), said({ mode: "llm", demo_reason: reason }, [mode, other]), lacks(null)], [[mode, other], [mode, other], []]);
});

test("before the lab's data is here nothing is said about a state", () => {
  const [server, pdu] = equipmentRows([{ kind: "server", id: "opt11", label: "OPT11" }, { kind: "pdu", id: "p1", label: "PDU-Rack-01" }], { lab: null, devices });
  assert.deepEqual([server.thing, server.state], [null, null]);
  assert.deepEqual([pdu.thing.id, pdu.state], ["p1", null]);
  assert.equal(unitPlace(null, "u1"), null);
});

// ── drafts ──

const answer = (recommendations, drafts) => ({ recommendations, work_item_drafts: drafts });
const draft = title => ({ title, description: "", rationale: "", priority: "medium", steps: [], entity_refs: [] });

test("a draft that a recommendation carries already is not offered a second time", () => {
  const a = answer([{ title: "להחליף כבל", problem: "p" }], [draft("להחליף כבל"), draft("לעדכן תווית")]);
  assert.deepEqual(looseDrafts(a).map(({ draft: d, i }) => [d.title, i]), [["לעדכן תווית", 1]]);
  assert.deepEqual(looseDrafts(null), []);
});

test("the drafts of a conversation: the newest answer first, with the question, and a saved one is marked", () => {
  const messages = [{ id: "u1", role: "user", text: "ראשונה" }, { id: "a1", role: "assistant", answer: answer([], [draft("אחת")]) },
    { id: "u2", role: "user", text: "שנייה" }, { id: "a2", role: "assistant", answer: answer([{ title: "שתיים", problem: "p" }], [draft("שלוש")]) }];
  const say = rest => offeredDrafts(messages, rest).map(d => [d.key, d.draft.title, d.question, d.saved]);
  assert.deepEqual(say({}), [[recKey("a2", 0), "שתיים", "שנייה", false], [draftKey("a2", 0), "שלוש", "שנייה", false], [draftKey("a1", 0), "אחת", "ראשונה", false]]);
  assert.deepEqual(say({ savedKeys: { [draftKey("a1", 0)]: { id: "w1" } } }).map(d => d[3]), [false, false, true]);
  assert.deepEqual(say({ items: [{ title: "שלוש", conversation_id: "c1" }], conversationId: "c1" }).map(d => d[3]), [false, true, false], "after a reload the saved list knows it");
  assert.deepEqual(say({ items: [{ title: "שלוש", conversation_id: "c2" }], conversationId: "c1" }).map(d => d[3]), [false, false, false], "the same title from another conversation is another task");
  assert.deepEqual(offeredDrafts(null), []);
});

// ── the question field, a proposal's needs, the bar's button ──

test("the count of characters shows from 80 percent, and one too many is over", () => {
  assert.deepEqual(questionSize("  שלום  ", 10), { n: 4, over: false, shown: false }, "spaces around the question do not count");
  assert.deepEqual(questionSize("x".repeat(9), 10), { n: 9, over: false, shown: true });
  assert.deepEqual(questionSize("x".repeat(10), 10), { n: 10, over: false, shown: true });
  assert.deepEqual(questionSize("x".repeat(11), 10), { n: 11, over: true, shown: true });
  assert.deepEqual(questionSize(null, 10), { n: 0, over: false, shown: false });
});

test("a stored answer gives its proposals back: from the server's list, or from the sources the server named", () => {
  const id = "4535ae4309a2437ea67d524c7c1c3e7b";
  assert.deepEqual(storedProposals({ sources: [{ id: "ping:opt11" }, { id: `action_proposal:${id}` }, { id: "action_proposal:" }, null] }), [id]);
  assert.deepEqual(storedProposals({ action_proposals: [id], sources: [{ id: "action_proposal:other" }] }), [id], "a list of the server comes first");
  assert.deepEqual([storedProposals({ sources: null }), storedProposals(null)], [[], []]);
  assert.deepEqual(proposalRefs(storedProposals({ sources: [{ id: `action_proposal:${id}` }, { id: "action_proposal:../me" }] })).ids, [id], "only an id of the server's form is ever asked for");
});

test("a press that was meant for the button before answers no question: a double click, a quick double Enter", () => {
  const since = 10_000, press = (after, detail, handledAfter = after + 2) => isAnswer({ detail, timeStamp: since + after }, since, since + handledAfter);
  assert.equal(press(900, 1), true, "a click");
  assert.equal(press(900, 0), true, "Enter on the button, or in a field of the form");
  assert.equal(press(900, 2), false, "the second press of a slow double click");
  assert.equal(press(120, 0), false, "a second Enter right after the first");
  assert.equal(press(120, 1), false, "a double tap: every tap is a first one there");
  assert.equal(press(-30, 1, 700), false, "pressed before the question stood there, and heard only after a slow drawing");
  assert.equal(isAnswer({ detail: 1 }, since, since + 900), true, "without a time of its own it counts from now");
  assert.equal(isAnswer({ detail: 1 }, since, since + 100), false);
});

test("a proposal says what it needs: the role, the password, the typed words", () => {
  assert.equal(needsText({ sw: "off", required_role: "Operator", needs_password: true, phrase: null }), "נדרשים הרשאת Operator וסיסמה");
  assert.equal(needsText({ sw: "off", required_role: "Admin", needs_password: true, phrase: "LAB OFF" }), "נדרשים הרשאת Admin, סיסמה וצירוף אישור");
  assert.equal(needsText({ sw: "none", required_role: "Operator", needs_password: false, phrase: null }), "נדרשת הרשאת Operator, ללא סיסמה");
  assert.equal(needsText(null), "");
});

test("what an action touches is said by name: servers first, a name once, and outlets nobody named only as a number", () => {
  const t = (outlet, label, server = null) => ({ pdu_id: "p1", outlet, label, server });
  assert.deepEqual(targetNames([t(1, "Outlet 1"), t(2, "Fan"), t(3, "OPT11", "OPT11"), t(4, ""), t(5, "opt11", "OPT11"), t(6, "", "OPT21"), t(7, "outlet 7")]),
    { names: [{ name: "OPT11", note: "2 שקעים" }, { name: "OPT21", note: "" }, { name: "Fan", note: "" }], bare: 3 });
  assert.deepEqual(targetNames(null), { names: [], bare: 0 });
});

test("what stays as it is stands PDU by PDU and outlet by outlet, and what is not shown at once is behind a line, none lost", () => {
  const kept = (pdu_name, outlet, label = "") => ({ pdu_id: pdu_name.toLowerCase(), pdu_name, outlet, label, reason: "protected" });
  const items = [kept("PDU-Rack-10", 2, "SW-2"), kept("PDU-Rack-02", 13, "KVM-1"), kept("PDU-Rack-02", 4, "Outlet 4"), kept("PDU-Rack-01", null), kept("PDU-Rack-02", 5, "FW-1")];
  assert.deepEqual(keptByPdu(items), { more: 0, rest: { whole: [], pdus: [] }, shown: { whole: ["PDU-Rack-01"], pdus: [
    { name: "PDU-Rack-02", outlets: [{ outlet: 4, label: "" }, { outlet: 5, label: "FW-1" }, { outlet: 13, label: "KVM-1" }] }, { name: "PDU-Rack-10", outlets: [{ outlet: 2, label: "SW-2" }] }] } });
  assert.deepEqual(keptByPdu(items, 5).more, 0, "exactly as many as fit are all shown");
  const cut = keptByPdu(items, 4), flat = ({ whole, pdus }) => [...whole, ...pdus.flatMap(p => p.outlets.map(o => `${p.name}:${o.outlet}`))];
  assert.deepEqual([flat(cut.shown), flat(cut.rest), cut.more], [["PDU-Rack-01", "PDU-Rack-02:4", "PDU-Rack-02:5"], ["PDU-Rack-02:13", "PDU-Rack-10:2"], 2]);
  assert.deepEqual(keptByPdu(null), { shown: { whole: [], pdus: [] }, rest: { whole: [], pdus: [] }, more: 0 });
});

test("a warning about an outlet is not repeated when the list of what stays as it is explains that outlet", () => {
  const unsure = "מצב שקע 1 ב־PDU-Rack-04 אינו ידוע בוודאות.", other = "המעבדה כולה תכבה מלבד השקעים המוגנים";
  const kept = (outlet, reason, pdu_name = "PDU-Rack-04") => ({ pdu_id: "p4", pdu_name, outlet, reason, label: "" });
  assert.deepEqual(shownWarnings([other, unsure], [kept(1, "unknown_state")]), [other]);
  assert.deepEqual(shownWarnings([other, unsure], [kept(2, "unknown_state"), kept(1, "protected"), kept(1, "unknown_state", "PDU-Rack-05")]), [other, unsure], "another outlet, reason or PDU does not explain it");
  assert.deepEqual(shownWarnings([unsure], null), [unsure]);
  assert.deepEqual(shownWarnings(undefined, []), []);
});

test("in a toast the Latin parts of a Hebrew text stand between isolates, and nothing else changes", () => {
  const marked = isolated("כיבוי Rack-01: 3 מתוך 5 PDU, 19 שרתים");
  assert.equal(marked, "כיבוי \u2066Rack-01\u2069: 3 מתוך 5 \u2066PDU\u2069, 19 שרתים");
  assert.equal(marked.replace(/[\u2066\u2069]/g, ""), "כיבוי Rack-01: 3 מתוך 5 PDU, 19 שרתים");
});

test("the equipment of a work item is one line of words", () => {
  assert.equal(gearText([{ kind: "server", id: "opt11", label: "OPT11" }, { kind: "pdu", id: "p1", label: "PDU-Rack-01" }, { kind: "rack", id: "Rack-01" }]), "שרת OPT11, PDU-Rack-01, ארון Rack-01");
  assert.equal(gearText([{ kind: "other", id: "x9" }, null]), "x9");
  assert.equal(gearText(undefined), "");
});

test("a change of names and places is one table: the ports, then who moves, with floors and not U numbers", () => {
  const rows = changeTable([{ kind: "kvm", device_id: "k1", device_name: "KVM-Unit-1", port: 8, before: "Opt94", after: "Opt60" }, { kind: "pdu", device_id: "p4", device_name: "PDU-Rack-04", port: 18, before: "Opt94", after: "" }],
    [{ server: "Opt94", before: { rack: "Rack-04", slot: 3 }, after: { rack: "Rack-05", slot: 4 } }, { server: "Opt60", before: { rack: "Rack-04", slot: 4 }, after: { rack: "Rack-04", slot: 4 } }, { server: "OPT21", before: { rack: "Rack-02", slot: 1 }, after: null }]);
  assert.deepEqual(rows.map(r => [r.name, r.what, r.before, r.after]), [
    ["KVM-Unit-1", "פורט 8", "Opt94", "Opt60"], ["PDU-Rack-04", "שקע 18", "Opt94", "ריק"],
    ["Opt94", "מיקום", "Rack-04, קומה 3", "Rack-05, קומה 4"], ["OPT21", "מיקום", "Rack-02, קומה 1", "בלי מיקום"],
  ], "a server that stays where it is is no change");
  assert.deepEqual(changeTable(null, undefined), []);
});

test("the bar's button shows work going on or something new, and nothing while the panel is open", () => {
  const mark = change => closedMark({ open: false, pending: false, running: false, unread: false, ...change });
  assert.deepEqual([mark({}), mark({ pending: true }), mark({ running: true }), mark({ unread: true }), mark({ running: true, unread: true })], [null, "busy", "busy", "done", "busy"]);
  assert.equal(mark({ open: true, pending: true, unread: true }), null);
});

// ── when the button is there at all ──

// A page with a clock of its own, and a server whose answers come when the test says so.
function usefulPage() {
  const page = new EventTarget(), asked = [], told = [];
  const ask = () => new Promise((resolve, reject) => asked.push({ resolve, reject }));
  const stop = watchUseful(useful => told.push(useful), { intervalMs: 1_000_000, askStatus: ask, askActions: () => Promise.resolve({ enabled: false }), page });
  const settle = () => new Promise(resolve => setTimeout(resolve));
  return { page, asked, told, stop, settle, changed: () => page.dispatchEvent(new Event(CHANGED_EVENT)) };
}
const refusal = status => Object.assign(new Error(`HTTP ${status}`), { status });

test("the button comes and goes at once when a key was saved or removed, without a reload", async t => {
  const { asked, told, stop, settle, changed } = usefulPage();
  t.after(stop);
  asked[0].resolve({ mode: "demo" }); await settle();
  assert.deepEqual(told, [false]);
  changed();
  asked[1].resolve({ mode: "llm" }); await settle();
  assert.deepEqual(told, [false, true]);
  changed();
  asked[2].resolve({ mode: "demo" }); await settle();
  assert.deepEqual(told, [false, true, false]);
  stop(); changed();
  assert.equal(asked.length, 3, "after leaving the page nothing is asked");
});

test("an old answer never replaces a newer one, and without an answer an open panel stays where it is", async t => {
  const { asked, told, stop, settle, changed } = usefulPage();
  t.after(stop);
  changed();
  asked[1].resolve({ mode: "llm" }); await settle();
  asked[0].resolve({ mode: "demo" }); await settle();
  assert.deepEqual(told, [true], "the first question was asked before the key was saved");
  // Lab Manager starts again: no connection, or a proxy's 502. That says nothing about the assistant.
  for (const err of [new TypeError("Failed to fetch"), refusal(502)]) { changed(); asked.at(-1).reject(err); await settle(); }
  assert.deepEqual(told, [true]);
  // A refusal is an answer: this person may not use it.
  changed(); asked.at(-1).reject(refusal(403)); await settle();
  assert.deepEqual(told, [true, false]);
});
