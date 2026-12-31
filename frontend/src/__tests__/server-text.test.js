import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BLOCK, planServerPower } from "../components/racks/serverPower.js";
import { blockWords, conflictWords, eventDetail, eventTime, feedWords, feedsWords, fullTime, momentWords, newerSwitch, offWords, perKeyWords, placeWords, plain, plainLabel, refusalWords, shownAgain, switchWords } from "../server/serverText.js";

// The words of the server window: the models' own texts without separators, and what is unknown said as unknown.

test("separators, arrows and dashes of the models become plain words", () => {
  assert.equal(plain("Rack-04 · floor 3"), "Rack-04, floor 3");
  assert.equal(plain("Rack-04 · floor 3 → Rack-05 · floor 4"), "Rack-04, floor 3 to Rack-05, floor 4");
  assert.equal(plain("by Eden Levi — moved out"), "by Eden Levi: moved out");
  assert.equal(plain(null), "");
  assert.equal(plainLabel("Choose ports…"), "Choose ports");
  assert.equal(plain("Portia tray: Rack-05 · floor 3 → Storage-Main · shelf 2"), "Portia tray: Rack-05, floor 3 to Main storage, shelf 2", "the server's sentences name Main storage by its key");
  for (const record of [{ rack: "Rack-04", drawn: { rack: "Rack-04", u: 3 }, pdu: [], kvm: [] }, { rack: null, drawn: null, pdu: [], kvm: [] }]) assert.doesNotMatch(placeWords(record), /[·→—…]/);
});

test("an outlet's reading: a missing one is never 0 and never off", () => {
  assert.equal(feedWords({ state: "on", watts: 46 }), "On, 46 W");
  assert.equal(feedWords({ state: "on", watts: 0 }), "On, 0 W");
  assert.equal(feedWords({ state: "on", watts: null }), "On");
  assert.equal(feedWords({ state: "off", watts: 0 }), "Off");
  assert.equal(feedWords({ state: "cycling", watts: 0 }), "Cycling");
  assert.equal(feedWords({ state: "unknown" }), "No reading");
  assert.equal(feedWords(), "No reading");
});

test("several feeds together: a sum only when every feed was read", () => {
  const on = watts => ({ state: "on", watts });
  assert.equal(feedsWords([on(46)]), "", "one feed says it itself");
  assert.equal(feedsWords([on(46), on(40)]), "2 feeds, 86 W in all");
  assert.equal(feedsWords([on(46), { state: "off" }]), "2 feeds, one is off");
  assert.equal(feedsWords([{ state: "off" }, { state: "off" }]), "2 feeds, both off");
  assert.equal(feedsWords([{ state: "off" }, { state: "off" }, { state: "off" }]), "3 feeds, all off");
  assert.equal(feedsWords([{ state: "off" }, { state: "off" }, on(40)]), "3 feeds, 2 are off");
  assert.equal(feedsWords([{ state: "unknown" }, {}]), "2 feeds, no reading");
  assert.equal(feedsWords([on(46), { state: "unknown" }]), "2 feeds, one without a reading");
  assert.equal(feedsWords([on(46), { state: "cycling", watts: 0 }]), "2 feeds, one is cycling");
  assert.equal(feedsWords([on(46), on(null)]), "2 feeds", "no sum over a feed without watts");
  assert.equal(feedsWords(null), "");
});

test("a server that is off: several feeds are said together, only when every one of them is off", () => {
  const off = { state: "off" };
  assert.equal(offWords([off], "PDU-Rack-04 outlet 2 is off"), "PDU-Rack-04 outlet 2 is off");
  assert.equal(offWords([off, off], "PDU-Rack-04 outlet 2 is off"), "Both feeds are off");
  assert.equal(offWords([off, off, off], "PDU-Rack-04 outlet 2 is off"), "All 3 feeds are off");
  assert.equal(offWords([off, { state: "unknown" }], "PDU-Rack-04 outlet 2 is off"), "PDU-Rack-04 outlet 2 is off", "an outlet nobody could read is not off");
});

test("a switch port, and what each feed's name has", () => {
  assert.equal(switchWords({ switch: "leaf-1", port: "12" }), "leaf-1, port 12");
  assert.equal(switchWords({ switch: "leaf-1", port: "" }), "leaf-1");
  assert.equal(switchWords({ switch: "", port: 12 }), "Port 12");
  assert.equal(switchWords(null), "");
  assert.equal(typeof perKeyWords({ keys: [] }, {}), "string");
});

test("the time beside an event: today only the clock, another year with the year", () => {
  const now = new Date(2026, 11, 28, 12, 0).getTime();
  assert.equal(eventTime(new Date(2026, 11, 28, 9, 5).getTime(), now), "09:05");
  assert.equal(eventTime(new Date(2026, 11, 21, 14, 5).getTime(), now), "21 Dec 14:05");
  assert.equal(eventTime(new Date(2025, 11, 21, 14, 5).getTime(), now), "21 Dec 2025 14:05");
  assert.equal(eventTime(null, now), "");
  assert.equal(eventTime(NaN, now), "");
});

test("a moment inside a sentence: today, this year, another year, whatever form the API sends", () => {
  const now = new Date(2026, 11, 28, 12, 0).getTime(), at = new Date(2026, 11, 28, 9, 5);
  for (const value of [at.getTime(), at.getTime() / 1000, at.toISOString()]) assert.equal(momentWords(value, now), "today at 09:05");
  assert.equal(momentWords(new Date(2026, 11, 21, 14, 5).getTime(), now), "on 21 Dec at 14:05");
  assert.equal(momentWords(new Date(2025, 11, 21, 14, 5).getTime(), now), "on 21 Dec 2025 at 14:05");
  for (const unknown of [null, undefined, "", "soon"]) assert.equal(momentWords(unknown, now), "");
  assert.equal(fullTime(at.getTime()), "28 Dec 2026, 09:05", "always in English, whatever language the browser has");
});

test("a server that was removed and is shown again says so; one that is still removed, or never was, does not", () => {
  const at = new Date(); at.setHours(14, 9, 0, 0);
  assert.equal(shownAgain({ active: false, record: { removed_at: at.getTime() / 1000 } }), "Removed today at 14:09, but its name is on new ports now, so it shows again.");
  assert.equal(shownAgain({ active: false, record: {} }), "Removed, but its name is on new ports now, so it shows again.");
  assert.deepEqual([shownAgain({ active: true, record: { removed_at: 1 } }), shownAgain(null)], ["", ""]);
});

test("a switch port that somebody else saved while its form was open is named, on every feed", () => {
  const of = (...ports) => ({ perKey: Object.fromEntries(ports.map(([name, port], i) => [`feed${i}`, { switch: name, port }])) });
  const from = of(["leaf-1", "8"]), typed = { switch: "leaf-2", port: "3" };
  assert.equal(newerSwitch(from, of(["leaf-1", "8"]), typed), "", "nothing changed");
  assert.equal(newerSwitch(from, of(["spine-9", "44"]), typed), "Its switch port is spine-9, port 44 now: somebody else changed it meanwhile.");
  assert.equal(newerSwitch(of(), of(["spine-9", "44"]), { switch: "", port: "" }), "Its switch port is spine-9, port 44 now: somebody else changed it meanwhile.", "it had none");
  assert.equal(newerSwitch(from, of(), typed), "It has no switch port now: somebody else changed it meanwhile.");
  assert.equal(newerSwitch(from, null, { switch: "", port: "" }), "", "both cleared it");
  assert.equal(newerSwitch(from, of(["spine-9", "44"]), { switch: " spine-9 ", port: "44" }), "", "the same value replaces nothing");
  assert.equal(newerSwitch(of(["leaf-1", "8"], ["leaf-1", "8"]), of(["leaf-1", "8"], ["spine-9", "44"]), typed), "Its feeds have leaf-1, port 8 and spine-9, port 44 now: somebody else changed it meanwhile.", "saving sets both feeds, so the second one counts");
});

test("why nothing is switched on an outlet: a sentence about its PDU, never the bare rule", () => {
  assert.equal(blockWords(BLOCK.unknown, "PDU-Rack-04"), "PDU-Rack-04 gave no reading for this outlet, so it is not switched.");
  assert.equal(blockWords(BLOCK.cycling, "PDU-Rack-04"), "This outlet is being power-cycled now. It can be switched again when that has ended.");
  assert.equal(blockWords(BLOCK.offline, "PDU-Rack-04"), "PDU-Rack-04 does not answer, so nothing is switched there.");
  assert.equal(blockWords(BLOCK.noStatus, "PDU-Rack-04"), "Lab Manager could not read PDU-Rack-04, so nothing is switched there.");
  assert.equal(blockWords(BLOCK.disabled, "PDU-Rack-04"), BLOCK.disabled, "every other reason stays as it is");
});

test("why a button or a menu item is refused: a few words, for every rule of serverPower.js", () => {
  const said = rule => refusalWords(`PDU-Rack-04 outlet 2: ${BLOCK[rule]}`);
  assert.deepEqual(["maintenance", "offline", "noStatus", "unknown", "protected"].map(said), ["PDU-Rack-04 is in maintenance", "PDU-Rack-04 does not answer",
    "PDU-Rack-04 could not be read", "Outlet 2 gave no reading", "Outlet 2 is protected and is never switched off from here"]);
  assert.match(said("disabled"), /^PDU-Rack-04 is disabled\. An Admin /);
  assert.match(said("protectionInvalid"), /^The list of protected outlets is not valid/);
  // The reason planServerPower builds is the one these words are for.
  const feed = { id: "p:2", pduId: "p", pduName: "PDU-Rack-04", outlet: 2, label: "Opt60", state: "off", blocked: { on: BLOCK.maintenance, off: null, cycle: BLOCK.maintenance } };
  assert.equal(refusalWords(planServerPower({ name: "Opt60", feeds: [feed] }, "on").disabledReason), "PDU-Rack-04 is in maintenance");
  assert.equal(refusalWords("Opt60 is already on"), "Opt60 is already on");
  assert.equal(refusalWords(null), "");
});

test("the second line of an event", () => {
  assert.equal(eventDetail({ kind: "incident", detail: "3 failed checks · last failed 14:05 · Reply received 14:09" }), "3 failed checks, last failed 14:05, reply received 14:09");
  assert.equal(eventDetail({ kind: "unit", detail: "Rack-05 · floor 3 → Rack-06 · floor 1 · QA" }), "From Rack-05, floor 3 to Rack-06, floor 1, QA");
  assert.equal(eventDetail({ kind: "unit", detail: "Rack-05 · floor 3 → Rack-05 · floor 1 · Moved with its server in DCIM or 3D Twin" }), "From Rack-05, floor 3 to Rack-05, floor 1, with its server");
  assert.equal(eventDetail({ kind: "unit", detail: "Rack-05 · floor 3 → Rack-05 · floor 1 · Edited in DCIM or 3D Twin" }), "From Rack-05, floor 3 to Rack-05, floor 1");
  assert.equal(eventDetail({ kind: "removal", detail: "by Eden Levi — moved out" }), "By Eden Levi: moved out");
  assert.equal(eventDetail({ kind: "removal" }), "");
});

test("an address is saved against the monitor that is shown: one that somebody saved in the last moment is told, not replaced", () => {
  const row = readFileSync(new URL("../server/sections/OwnerNetworkBlock.jsx", import.meta.url), "utf8"), editor = readFileSync(new URL("../server/sections/parts.jsx", import.meta.url), "utf8");
  assert.match(row, /const from = refused\.current\?\.revision > \(monitor\?\.revision \?\? -1\) \? refused\.current : monitor;/, "after a refusal: the monitor it found");
  assert.match(row, /host: next, from: from \? \{ id: from\.id, revision: from\.revision \} : null \}\)/, "without a monitor: only when there is still none");
  assert.match(row, /if \(e\.now\) \{ refused\.current = e\.now; act\.reload\(\["monitoring"\]\); \} throw e;/, "the editor keeps the typed text and shows the reason");
  assert.match(editor, /catch \(err\) \{\n      running\(false\);\n      setState\(\{ busy: false, error: err\.message \|\| String\(err\) \}\);/);
  assert.match(editor, /saved !== before && !state\.busy && !state\.error && <p role="status"[^\n]*It was changed meanwhile: \{saved \|\| "nothing is set"\} now\. Saving replaces it\./, "a change that arrives while one is typing is said as well");
});

test("a name on two floors: where it is, and that the server is not switched as a whole", () => {
  assert.equal(conflictWords(null), "");
  assert.equal(conflictWords({ text: "Its outlets are on two floors: Rack-01 · floor 2 and Rack-04 · floor 3. Whole-server power is off until this is fixed." }),
    "Its outlets are on two floors: Rack-01, floor 2 and Rack-04, floor 3. The server cannot be switched as a whole until this is fixed.");
});
