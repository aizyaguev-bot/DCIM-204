// node --test src/__tests__/ssh-words.test.js
// Who is connected to a server over SSH, in the questions that cut it off: Power for a server and for one outlet, PDU
// maintenance and Remote install (server/sshWords.js, server/SshNotice.jsx), who a server was given to, and that an image is
// being burnt on it. The words of the use itself: server-use.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { outletQuestion, turnOnAllQuestion } from "../outletConfirm.js";
import { burnLine, burnLines, givenLine, givenLines, notAsked, notAskedOf, notRead, sshLine, sshLines, sshUnread, startLines, withReading } from "../server/sshWords.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const at = "2026-12-28T13:40:00+00:00", later = "2026-12-28T13:44:00+00:00", options = { timeZone: "Asia/Jerusalem", now: Date.parse("2026-12-28T13:45:00Z") };
const dana = { name: "Dana Levi", kind: "named", address: "10.7.12.33", idle_minutes: 0, connections: 1, running: ["bringup.py"] };
const entry = change => ({ state: "free", reason: "", checked_at: at, since: at, people: [], jobs: [], jobs_total: 0, ...change });
const use = (servers, change = {}) => ({ enabled: true, can_check: true, why_not: "", servers, ...change });
const lab = use({
  opt11: entry({ state: "in_use", people: [dana] }),
  opt12: entry({ state: "running", jobs: [{ name: "stress.sh", count: 1, since: at, from: "noam-vm" }], jobs_total: 1 }),
  opt13: entry(), opt14: entry({ state: "idle", people: [{ ...dana, idle_minutes: 180, running: [] }] }), opt21: entry({ state: "unknown", reason: "auth_failed" }),
});

test("one server: who is on it or what runs, nobody, or that it is not known; nothing while the option is off", () => {
  assert.deepEqual(sshLine(lab, "OPT11", options), { text: "In use over SSH by Dana Levi since 15:40, running bringup.py.", used: true });
  assert.deepEqual(sshLine(lab, "opt12", options), { text: "Running stress.sh since 15:40, left by noam-vm.", used: true });
  assert.deepEqual(sshLine(lab, "OPT13", options), { text: "Nobody is connected to it over SSH.", used: false });
  assert.equal(sshLine(lab, "OPT14 (PSU1)", options).used, true, "one feed of it is the same server; an idle session may hold work too");
  assert.deepEqual(sshLine(lab, "OPT21", options), { text: "SSH use not known: it did not accept Lab Manager's sign-in.", used: false }, "never called free");
  assert.deepEqual([sshLine(null, "OPT11"), sshLine(use(lab.servers, { enabled: false }), "OPT11"), sshLine(lab, ""), sshLine(lab, "Outlet 7")], [null, null, null, null]);
});

test("a time in a question is the lab's, on a computer in any time zone", () => {
  const zoned = timeZone => ({ ...lab, timeZone }), said = timeZone => [sshLine(zoned(timeZone), "OPT12").text, notAsked(zoned(timeZone), "OPT13")].join(" ");
  assert.match(said("Asia/Jerusalem"), /since (28 Dec )?15:40.*Read (on 28 Dec )?at 15:40/);
  assert.match(said("Asia/Tokyo"), /since (28 Dec )?22:40.*Read (on 28 Dec )?at 22:40/);
  assert.match(read("../window/LabWindowProvider.jsx"), /\{ \.\.\.stores\.use, timeZone: stores\.monitoring\?\.timezone \}/, "every question gets it with the reading");
});

test("several servers: each used one once, by its own name", () => {
  assert.deepEqual(sshLines(lab, ["OPT11 (PSU1)", "OPT13", "OPT11 (PSU2)", "OPT12", "OPT21", "OPT99"]), ["OPT11: in use, Dana Levi", "OPT12: running a job, stress.sh"]);
  assert.deepEqual([sshLines(null, ["OPT11"]), sshLines(lab, [])], [[], []]);
  assert.equal(sshUnread(lab, ["OPT11 (PSU1)", "OPT21 (PSU1)", "OPT21 (PSU2)", "OPT13", "OPT99"]), "SSH use not known: OPT21, OPT99.", "a server nobody could look at is no free one");
  assert.deepEqual([sshUnread(lab, ["OPT11", "OPT13"]), sshUnread(null, ["OPT21"]), sshUnread(use(lab.servers, { enabled: false }), ["OPT21"])], ["", "", ""]);
});

test("a server that could not be asked again: the line says how old it is", () => {
  assert.equal(notAsked(lab, "OPT13", options), "Read at 15:40, it could not be checked again now.");
  assert.equal(notAsked(lab, "OPT21", options), "Tried at 15:40, it could not be checked again now.");
  assert.equal(notAsked(use({}), "OPT13", options), "It could not be checked again now.");
  const names = ["OPT11 (PSU1)", "OPT11 (PSU2)", "OPT13", "OPT21"];
  assert.equal(notAskedOf(["opt11", "opt13", "opt21"], lab, names), "Not checked again just now, so this may be old: OPT11, OPT13.", "each once; nothing was said of OPT21 that could be old");
  assert.equal(notAskedOf([], lab, names), "");
});

test("who a server was given to, for one and for several, whatever is known over SSH", () => {
  const now = new Date(2026, 11, 29, 14, 0).getTime(), given = { opt11: { name: "Eden Levi", since: "2026-12-20", until: "2026-12-31" }, opt12: { name: "Noam Bar", since: "2026-12-20", until: "2026-12-28" }, "dell r760 lab": { name: "$& Lab", since: "", until: "" } };
  assert.deepEqual(["OPT11 (PSU1)", "opt12", "Dell R760 LAB", "OPT13", "Outlet 7", ""].map(name => givenLine(given, name, now)),
    ["It is assigned to Eden Levi until 31 Dec.", "It is assigned to Noam Bar, due back 28 Dec.", "It is assigned to $& Lab.", "", "", ""]);
  assert.deepEqual(givenLines(given, ["OPT11 (PSU1)", "OPT13", "OPT12", "OPT11 (PSU2)", "Dell R760 LAB"], now), ["OPT11 to Eden Levi until 31 Dec", "OPT12 to Noam Bar, due back 28 Dec", "Dell R760 LAB to $& Lab"], "each once");
  assert.deepEqual([givenLine(null, "OPT11"), givenLines(null, ["OPT11"]), givenLines({}, ["OPT11"])], ["", [], []]);
});

test("a list that was not read is said in the question: no word about it would say that nobody is there", () => {
  const data = change => ({ use: lab, assigned: {}, ...change });
  assert.deepEqual([undefined, { data: {} }, { data: data(), errors: { use: "an old error" } }, { data: data({ use: { enabled: false } }), errors: {} }].map(l => notRead(l)), ["", "", "", ""], "read, or an option that is off");
  assert.equal(notRead({ data: data({ use: null }), errors: { use: "The request failed (503)." } }), "Who uses it over SSH could not be read.");
  assert.equal(notRead({ data: data({ use: null, assigned: null }), errors: {} }), "Who uses it over SSH was not read yet. Whether it is assigned to somebody was not read yet.");
  assert.equal(notRead({ data: data({ use: null, assigned: null }), errors: { use: "x", assigned: "x" } }, true), "Who uses these servers over SSH could not be read. Which of these servers are assigned could not be read.");
  assert.deepEqual([notRead({ data: data({ images: null }), errors: { images: "x" } }), notRead({ data: data({ images: null }) }, true), notRead({ data: data({ images: undefined }) })],
    ["Whether an image is being burnt on it could not be read.", "Whether an image is being burnt on them was not read yet.", ""], "without accounts no image is burnt from here");
});

test("a server on which an image is being burnt: the question says so, and what comes of a cut in the middle", () => {
  const burn = change => ({ id: "b1", server: "opt11", name: "OPT11", image: "RHEL 9.4 dev", state: "installing", reason: "", started_at: at, restart_at: at, ended_at: null, busy: true, ...change });
  const read = { name: "OPT11", read_at: at, reason: "", image: "Rocky 9", how: "repo" }, data = (...burns) => ({ use: { timeZone: "Asia/Jerusalem" }, images: { can_read: true, servers: { opt11: read, opt12: { ...read, name: "OPT12" } }, burns } });
  assert.equal(burnLine(data(burn()), "OPT11 (PSU2)", options), "RHEL 9.4 dev is being burnt on it. The installer runs since 15:40, about 45 minutes in all. If that is interrupted now, the server may be left without a system.");
  assert.equal(burnLine(data(burn({ state: "copying", restart_at: null })), "OPT11", options), "RHEL 9.4 dev is being burnt on it. The installer is being copied to it.", "its own system is still there");
  assert.deepEqual([burnLine(data(burn({ busy: false, state: "done", ended_at: later })), "OPT11", options), burnLine(data(burn()), "OPT12", options), burnLine(data(burn()), "", options), burnLine(null, "OPT11"), burnLine({ images: null }, "OPT11")], ["", "", "", "", ""]);
  assert.deepEqual(burnLines(data(burn()), ["OPT11 (PSU1)", "OPT12", "OPT11 (PSU2)", "Outlet 7", ""], options), ["OPT11: RHEL 9.4 dev. The installer runs since 15:40, about 45 minutes in all"], "each once");
  assert.deepEqual([burnLines(data(), ["OPT11"]), burnLines(null, ["OPT11"])], [[], []]);
  // One that ended, and nobody could take back what it left: the question that starts the server is the one that sets it off.
  const lost = data(burn({ busy: false, state: "unknown", reason: "unreachable", ended_at: later, left: 2 }));
  assert.equal(burnLine(lost, "OPT11", options), "RHEL 9.4 dev was to be burnt on it. Its next start may still be the installer, which erases it: to keep the system it had, choose that one in its boot menu.");
  assert.deepEqual([startLines(lost, ["OPT11 (PSU1)", "OPT12", "OPT11 (PSU2)", "Outlet 7", ""]), burnLines(lost, ["OPT11"], options)], [["OPT11: RHEL 9.4 dev"], []]);
  assert.deepEqual([startLines(data(burn()), ["OPT11"]), startLines(null, ["OPT11"]), startLines({ images: null }, ["OPT11"])], [[], [], []]);
});

test("the question for one outlet says it for a server, and is told whether that one loses its power or starts", () => {
  const device = { id: "p1", name: "PDU 01" }, outlets = [["OPT11", 1], ["OPT13", 2], ["Outlet 3", 3], ["switch", 4]].map(([label, number]) => ({ number, label, state: "on", watts: 40 }));
  const ask = (number, action, ssh = (name, what) => `${name}: ${what}`) => outletQuestion({ device, shown: { reachable: true, outlets }, number, action, ssh }).note;
  assert.deepEqual([ask(1, "off"), ask(1, "cycle"), ask(2, "off"), ask(1, "on")], ["OPT11: off", "OPT11: cycle", "OPT13: off", "OPT11: on"]);
  assert.deepEqual([ask(3, "off"), ask(1, "off", null)], [null, null], "an outlet without a name, a caller without the lab data");
  const all = starts => turnOnAllQuestion({ device, status: { outlets }, numbers: [1, 3, 2], reread: async () => null, starts }).note;
  assert.deepEqual([all(names => names.join()), all(undefined)], ["OPT11,OPT13", null], "all outlets at once: its servers");
});

test("a fresh reading of one server takes the place of its old one, never of a newer one", () => {
  const fresh = entry({ checked_at: later, state: "in_use", people: [dana] }), had = lab.servers;
  assert.equal(sshLine(withReading(lab, "opt13", fresh), "OPT13", options).used, true);
  assert.equal(lab.servers.opt13.state, "free", "the lab data itself is not changed");
  assert.equal(withReading(use({ ...had, opt13: { ...fresh } }), "opt13", entry()).servers.opt13.state, "in_use");
  assert.equal(withReading(lab, "opt13", null), lab);
  assert.equal(withReading(null, "opt13", fresh), null);
  assert.equal(sshLine(withReading(use({ opt13: entry({ checked_at: null, state: "unknown", reason: "waiting" }) }), "opt13", fresh), "OPT13", options).used, true, "never read before");
});

test("the lines stand in every question that cuts servers off, and ask the servers again", () => {
  const line = read("../server/SshNotice.jsx");
  assert.match(line, /const key = left\.shift\(\), answer = await serverUseApi\.check\(key\)\.catch\(\(\) => null\);/);
  assert.equal(line.match(/ now = useAskAgain\(use, /g).length, 2, "one server, and the servers of a whole PDU");
  assert.equal(line.match(/role="status"/g).length, 2);
  assert.match(line, /now\.waiting\.length > 0 \? " Checking again now\." : now\.failed\.length > 0 && ` \$\{notAsked\(use, name\)\}`/);
  assert.match(read("../components/ConfirmDialog.jsx"), /^ +\{note\}$/m, "the question for one outlet");
  const pdu = read("../components/MaintenanceDialog.jsx");
  assert.match(pdu, /const cut = shutdown \? named\.map\(o => o\.label\)\.filter\(isServerLabel\) : \[\];/);
  assert.match(pdu, /!late && !unreachable && cut\.length > 0 && <SshNotices lab=\{lab\} names=\{cut\}\/>/);
  // What gives a server power says only what its start may do to it.
  assert.match(pdu, /!late && !shutdown && <StartNotices lab=\{lab\} names=\{named\.map\(o => o\.label\)\.filter\(isServerLabel\)\}\/>/);
  assert.match(line, /sshNote = lab => \(name, action\) => \(action === "on" \? <StartNotices lab=\{lab\} names=\{\[name\]\}\/> : <SshNotice lab=\{lab\} name=\{name\}\/>\);/);
  assert.match(read("../components/racks/PowerConfirmDialog.jsx"), /\{loses \? <SshNotice lab=\{lab\} name=\{serverName\}\/> : <StartNotices lab=\{lab\} names=\{\[serverName\]\}\/>\}/);
  for (const path of ["../pages/PowerPage.jsx", "../devices/PduWindow.jsx"]) assert.match(read(path), /starts[=:] ?\{?names => <StartNotices lab=\{lab\} names=\{names\}\/>/, path);
  assert.equal(read("../pages/RemoteInstallView.jsx").match(/<SshNotice lab=\{\{ data, errors \}\} name=\{/g).length, 2, "the reboot and the install");
  for (const path of ["../pages/PowerPage.jsx", "../devices/PduWindow.jsx", "../map/DockDevice.jsx"]) assert.match(read(path), /outletQuestion\(\{[^}]*ssh: sshNote\(lab\),/, path);
  // With the lab's data goes what could not be read, and both kinds of question say it, and who a server was given to.
  for (const part of [/\{given && <p /, /given\.length > 0 && list\("Assigned now:", given/, /\{burning && <p className="power-note k-warn"/, /burning\.length > 0 && list\("An image is being burnt now:", burning/]) assert.match(line, part);
  assert.equal(line.match(/\{missed && <p /g).length, 2);
});
