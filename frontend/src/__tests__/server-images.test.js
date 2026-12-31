// node --test src/__tests__/server-images.test.js
// Which PXE image a server was installed from, and burning one: the requests and the words (api/serverImages.js), the page
// "PXE images" (pages/imagesModel.js), and what the Lab page makes of them (map/mapModel.js, map/tableModel.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { burnBlock, burnText, burnWord, cellOf, detailsOf, entryName, factsOf, foundImage, heldBy, imageOf, imagesFor, leftOutText, mainCard, menuErrorText, menuGroups, plainSystem, portOf, refusedAsUsed, serverImagesApi, showsImage, startText, tellsImage, whyText, wordsOf } from "../api/serverImages.js";
import { assignedOf } from "../api/assignments.js";
import { useOf } from "../api/serverUse.js";
import { EVENT_LABELS } from "../api/ssh.js";
import { buildMap, findInMap, foundBy, searchWords, seenUse, serverText } from "../map/mapModel.js";
import { columnsFor as tableColumns, csvTable } from "../map/tableModel.js";
import { burnRows, changedSettings, columnsFor, firstDown, imageCell, imageRows, imagesSearch, mayBeBurnt, menuNote, menuRows, mergedServers, noteOf, toldBurn } from "../pages/imagesModel.js";
import { pageOfTab } from "../shell/nav.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const now = Date.parse("2026-12-30T10:00:00Z"), at = { timeZone: "Asia/Jerusalem", now };       // 12:00 in the lab
const ago = hours => new Date(now - hours * 3600000).toISOString();
const card = change => ({ name: "eno1", mac: "b8:3f:d2:00:11:22", up: true, speed: 25000, address: "10.7.1.11", main: true, switch: "sw-lab-2", port: "Eth1/7", pxe: "", file: "", ...change });
const entry = change => ({ name: "OPT11", read_at: ago(1), tried_at: ago(1), reason: "", image: "RHEL 9.4 dev", how: "installer", several: [], installed_at: ago(24 * 50), os: "Red Hat Enterprise Linux 9.4 (Plow)",
  kernel: "5.14.0-427.el9.x86_64", model: "Dell PowerEdge R760", bios: "2.1.5 03/14/2026", boot: "uefi", serial: "7XK2P34", host: "opt11.lab.example", running_since: ago(30), lldp: true,
  seen: "5e1f0c0a1b2c", repo: "http://192.0.2.10/repo/rhel94", kickstart: "http://192.0.2.10/ks/dev.ks", nics: [card(), card({ name: "eno2", mac: "b8:3f:d2:00:11:23", up: false, speed: null, main: false, switch: "", port: "" })], ...change });
const bare = change => ({ name: "OPT11", read_at: null, tried_at: null, reason: "waiting", image: "", how: "", several: [], installed_at: null, os: "", ...change });
const image = (id, title, group, repo, name = title) => ({ id, name, title, group, why: "", repo: `http://192.0.2.10/repo/${repo}` });
const MENU = [image("a", "RHEL 9.4 dev", "RHEL", "rhel94"), image("b", "RHEL 8.10", "RHEL", "rhel810"), image("c", "Rocky 9", "Others", "rocky9")];
const answer = (servers, change = {}) => ({ can_read: true, why_not: "", reading: false, read_at: ago(1), servers, menu: { images: MENU, others: [], reading: false, read_at: ago(1), tried_at: ago(1), error: "", pasted: false }, burns: [], ...change });
const burn = change => ({ id: "b1", server: "opt11", name: "OPT11", image: "Rocky 9", state: "installing", reason: "", detail: "", by: "Dana Levi", started_at: ago(0.5), restart_at: ago(0.4), ended_at: null, can_cancel: false, busy: true, ...change });
const ended = change => burn({ state: "done", ended_at: ago(0.5), busy: false, ...change });
const one = (change, rest) => imageOf(answer({ opt11: entry(change) }, rest), "OPT11", at);
const none = (change, rest) => imageOf(answer({ opt11: bare(change) }, rest), "OPT11", at);

// ── the requests ──

test("the requests go to /api/server-images and say why one was refused", async t => {
  const calls = [], replies = [], before = globalThis.fetch;
  t.after(() => { globalThis.fetch = before; });
  globalThis.fetch = async (url, { method, body }) => { calls.push([method, url, body ? JSON.parse(body) : undefined]); return replies.shift() || new Response("{}"); };
  await serverImagesApi.get(); await serverImagesApi.readAll(); await serverImagesApi.read("s-0a/1b"); await serverImagesApi.readMenu(); await serverImagesApi.settings();
  await serverImagesApi.saveSettings({ menu_path: "grub/grub.cfg" }); await serverImagesApi.cancel("opt11");
  assert.deepEqual(calls, [["GET", "/api/server-images", undefined], ["POST", "/api/server-images/read", undefined], ["POST", "/api/server-images/s-0a%2F1b/read", undefined], ["POST", "/api/server-images/menu", undefined],
    ["GET", "/api/server-images/settings", undefined], ["PUT", "/api/server-images/settings", { menu_path: "grub/grub.cfg" }], ["POST", "/api/server-images/opt11/burn/cancel", undefined]]);
  replies.push(new Response(JSON.stringify({ detail: "It did not answer" }), { status: 409 }), new Response("<html>", { status: 502 }));
  await assert.rejects(serverImagesApi.read("opt11"), e => e.status === 409 && e.message === "It did not answer");
  await assert.rejects(serverImagesApi.read("opt11"), e => e.status === 502 && e.message === "The request failed (502).");
});

// ── the words ──

test("every reason of the server for not finding the menu has words of its own", () => {
  const backend = read("../../../backend/app/server_images.py");
  const known = [...new Set([backend.match(/^REASONS = \((.+)\)$/m)[1], ...[...backend.matchAll(/MenuError\("\w+"/g)].map(String)].join().match(/"\w+"/g))].map(reason => reason.slice(1, -1));
  assert.ok(known.length >= 6 && known.includes("no_part"), known.join());
  const said = known.map(menuErrorText);
  assert.equal(new Set(said).size, said.length);
  for (const text of said) { assert.notEqual(text, menuErrorText("something new")); assert.match(text, /^[A-Z][^·—→…]*[^.]$/, text); }
  assert.deepEqual([menuErrorText(""), menuErrorText(null)], ["", ""]);
  assert.equal(EVENT_LABELS.image_menu_changed, "PXE menu settings saved");
});

test("how an image is known has words for each way the server knows it", () => {
  const backend = read("../../../backend/app/server_images.py"), ways = [...backend.matchAll(/\("(\w+)", lambda own, digest/g)].map(found => found[1]);
  assert.deepEqual(ways, ["installer", "kickstart", "repo"]);
  assert.equal(new Set(ways.map(how => factsOf(one({ how }), at).how)).size, 3);
  for (const how of ways) assert.match(factsOf(one({ how }), at).how, /^It[^.]* image$/);
  assert.equal(factsOf(one({ how: "system" }), at).how, "");
});

// ── what a page may say of one server ──

test("nothing is said before the images were read, nor of a server the answer does not have", () => {
  for (const images of [null, undefined, {}, answer({}), answer({ opt12: entry({ name: "OPT12" }) })]) assert.equal(imageOf(images, "OPT11"), null);
  assert.equal(imageOf(answer({ opt11: bare() }, { can_read: false, why_not: "SSH is switched off for this site." }), "OPT11"), null, "SSH is off and it was never read: no page has a word of it");
  const before = imageOf(answer({ opt11: entry() }, { can_read: false, why_not: "SSH is switched off for this site." }), "OPT11");
  assert.deepEqual([before.image, before.why], ["RHEL 9.4 dev", "SSH is switched off for this site"], "what was read before stays, with the reason why it cannot be read again");
});

test("what is known from before says so wherever it stands, and is in doubt when the server answers as another one", () => {
  const silent = one({ reason: "unreachable", read_at: ago(26), tried_at: ago(1) }), changed = one({ reason: "host_key_changed", read_at: ago(26), tried_at: ago(1) }), refused = one({ reason: "auth_failed", read_at: ago(26), tried_at: ago(1) });
  assert.deepEqual([silent, changed, refused, one(), one({ reason: "waiting" }), none({ reason: "unreachable" })].map(found => [found.note, found.doubt]), [["It did not answer, this is from 29 Dec 10:00", false], ["Its host key changed, this is from 29 Dec 10:00", true],
    ["It did not accept Lab Manager's sign-in, this is from 29 Dec 10:00", true], ["", false], ["", false], ["", false]]);
  assert.deepEqual([factsOf(silent, at).dim, factsOf(changed, at).dim, imageCell(silent).tone, imageCell(changed).tone], [false, true, "", "dim"]);
  assert.equal(cellOf(changed), "RHEL 9.4 dev. Its host key changed, this is from 29 Dec 10:00");
});

test("a server that Lab Manager has no address for is told from one that is only not read yet", () => {
  const images = answer({ opt11: entry() }), without = imageOf(images, "OPT12", { ...at, hasAddress: false });
  assert.equal(imageOf(images, "OPT12", at), null, "it has an address: the answer is from before it was added");
  assert.deepEqual([without.reason, imageCell(without), tellsImage(without, true), showsImage(without, true)], ["no_address", { text: "Lab Manager has no address for it", tone: "warn", note: "" }, false, false]);
  assert.equal(imageOf({ ...images, can_read: false, why_not: "SSH is off." }, "OPT12", { hasAddress: false }), null);
  const targets = lab(LAB).monitoring.targets.filter(target => target.name !== "OPT14"), { opt14: _gone, ...rest } = LAB.servers, seen = change => buildMap(lab({ ...LAB, servers: rest }, change), { operate: true }).byKey.get("opt14").image;
  assert.deepEqual([seen({ monitoring: { timezone: "Asia/Jerusalem", targets } })?.reason, seen({ monitoring: null })], ["no_address", null], "the monitors not read yet: nothing is said");
});

test("a server is found by its key, by a name with an ending, and by the name in its entry", () => {
  const images = answer({ opt11: entry(), "s-77": entry({ name: "Dell R760 lab", image: "Rocky 9" }) });
  assert.deepEqual([imageOf(images, "OPT11").key, imageOf(images, "Opt11 (PSU2)").image], ["opt11", "RHEL 9.4 dev"]);
  assert.deepEqual([imageOf(images, "dell r760 LAB").key, imageOf(images, "dell r760 LAB").image], ["s-77", "Rocky 9"], "the key a reading of it takes");
});

test("a known image, only the system, several that fit, and nothing: never a guess", () => {
  const facts = image => { const { title, dim, lines, trouble, read: when } = factsOf(image, at); return [title, dim, lines, trouble, when]; };
  assert.deepEqual(facts(one()), ["RHEL 9.4 dev", false, ["Installed on 10 Nov at 12:00"], "", "Read at 11:00"]);
  assert.deepEqual(facts(one({ image: "Red Hat Enterprise Linux 9.4 (Plow)", how: "system" })), ["Red Hat Enterprise Linux 9.4 (Plow)", true, ["Its PXE image is not known", "Installed on 10 Nov at 12:00"], "", "Read at 11:00"]);
  assert.deepEqual(facts(one({ image: "Red Hat Enterprise Linux 9.4 (Plow)", how: "system", several: ["RHEL 9.4 dev", "RHEL 9.4 test", "RHEL 9.4"] }))[2][0], "Its PXE image is RHEL 9.4 dev, RHEL 9.4 test or RHEL 9.4");
  assert.deepEqual(facts(one({ image: "Red Hat Enterprise Linux 9.4 (Plow)", how: "system", several: ["RHEL 9.4 a", "RHEL 9.4 b"], more: 3 }))[2][0], "Its PXE image is RHEL 9.4 a, RHEL 9.4 b or one of 3 more");
  assert.deepEqual(facts(one({ image: "", how: "system", os: "", installed_at: null })), ["Not known", true, ["Its PXE image is not known"], "", "Read at 11:00"]);
  assert.deepEqual(facts(none()), ["Not read yet", true, [], "", ""]);
  assert.deepEqual([one({ how: "system" }).known, none().known, one().known], [false, false, true]);
});

test("why it could not be read stands beside what is known from before", () => {
  const facts = image => { const { title, trouble, read: when } = factsOf(image, at); return [title, trouble, when]; };
  assert.deepEqual(facts(none({ reason: "refused", tried_at: ago(1) })), ["Not read yet", "Its SSH port is closed, tried at 11:00", ""]);
  assert.deepEqual(facts(one({ reason: "unreachable", read_at: ago(26), tried_at: ago(1) })), ["RHEL 9.4 dev", "It did not answer, tried at 11:00", "Read on 29 Dec at 10:00"]);
  assert.equal(facts(one({ reason: "waiting" }))[1], "", "waiting for its turn is no trouble");
});

test("a server that was never read: an Operator finds the button for it in its window, a Viewer reads nothing about it", () => {
  const tried = none({ reason: "unreachable", tried_at: ago(1) });
  assert.deepEqual([tellsImage(none(), true), tellsImage(none(), false), tellsImage(tried, false), tellsImage(one(), false), tellsImage(null, true)], [true, false, false, true, false]);
  assert.deepEqual([showsImage(none(), true), showsImage(tried, true), showsImage(tried, false), showsImage(one(), false), showsImage(null, true)], [false, true, false, true, false], "in the band its recent activity stays until it was read or tried");
  const dock = read("../map/DockServer.jsx");
  assert.equal(dock.match(/showsImage\(server\.image, can\.operate\)/g).length, 2, "the column, and the history in More that gave it its place");
  assert.match(read("../server/sections/ImageBlock.jsx"), /return tellsImage\(server\?\.image, can\.operate\) \?/);
});

test("nobody waits for a reading: the live reload goes on, and the page shows what the server says of it", () => {
  for (const path of ["../pages/ImagesPage.jsx", "../server/sections/ImageBlock.jsx"]) assert.doesNotMatch(read(path), /during\(/, path);
  assert.match(read("../pages/ImagesPage.jsx"), /waits = images\.reading \|\| sent\.all, menuWaits = images\.menu\.reading \|\| sent\.menu,/);
});

test("the band is narrow: its times have no words around them", () => {
  const short = factsOf(one({ installed_at: ago(24 * 400) }), { ...at, short: true });
  assert.deepEqual([short.lines, short.read], [["Installed 25 Nov 2025"], "Read 11:00"]);
  assert.equal(factsOf(one({ how: "system" }), { ...at, short: true }).lines[0], "PXE image not known");
});

test("in one line, for a list and a file", () => {
  assert.deepEqual([cellOf(one()), cellOf(one({ image: "Ubuntu 24.04", how: "system", os: "Ubuntu 24.04" })), cellOf(none()), cellOf(null)], ["RHEL 9.4 dev", "Ubuntu 24.04, image not known", "Not known", "Not known"]);
  assert.deepEqual([plainSystem("Red Hat Enterprise Linux 9.4 (Plow)"), plainSystem("Ubuntu 24.04.1 LTS"), plainSystem(null)], ["Red Hat Enterprise Linux 9.4", "Ubuntu 24.04.1 LTS", ""]);
});

test("the rest that a server told, for its window; a Viewer is sent none of it", () => {
  const details = Object.fromEntries(detailsOf(one(), at));
  assert.deepEqual(details, { System: "Red Hat Enterprise Linux 9.4 (Plow), kernel 5.14.0-427.el9.x86_64", Computer: "Dell PowerEdge R760, S/N 7XK2P34, BIOS 2.1.5 03/14/2026", "Host name": "opt11.lab.example, running since 29 Dec 06:00",
    Repository: "http://192.0.2.10/repo/rhel94", Kickstart: "http://192.0.2.10/ks/dev.ks", eno1: "b8:3f:d2:00:11:22, 25 Gb/s, on sw-lab-2, port Eth1/7", eno2: "b8:3f:d2:00:11:23, no link" });
  const viewer = imageOf(answer({ opt11: { name: "OPT11", read_at: ago(1), tried_at: ago(1), reason: "", image: "RHEL 9.4 dev", how: "installer", several: [], installed_at: ago(500), os: "Red Hat Enterprise Linux 9.4 (Plow)" } }), "OPT11");
  assert.deepEqual(detailsOf(viewer, at), [["System", "Red Hat Enterprise Linux 9.4 (Plow)"]]);
  assert.deepEqual([mainCard(viewer), portOf(mainCard(viewer)), wordsOf(viewer)], [null, "", ["pxe image RHEL 9.4 dev", "Red Hat Enterprise Linux 9.4 (Plow)"]]);
  assert.deepEqual([portOf(mainCard(one())), portOf(card({ port: "" })), portOf(null)], ["sw-lab-2, port Eth1/7", "sw-lab-2", ""]);
  assert.equal(mainCard(one({ nics: [card({ name: "a", main: false, up: false }), card({ name: "b", main: false })] })).name, "b", "without its own address: the first card with a link");
  assert.equal(Object.fromEntries(detailsOf(one({ nics: [card({ speed: 100, switch: "" })] }), at)).eno1, "b8:3f:d2:00:11:22, 100 Mb/s");
});

test("what a text found in the image of a server", () => {
  const has = q => value => !!value && String(value).toLowerCase().includes(q), found = (change, q) => foundImage(one(change), has(q));
  assert.deepEqual([found({}, "9.4 dev"), found({}, "pxe image"), found({}, "plow"), found({}, "00:11:23"), found({}, "eth1/7"), found({}, "opt11.lab"), found({}, "7xk2"), found({}, "nothing")],
    ["PXE image RHEL 9.4 dev", "PXE image RHEL 9.4 dev", "System Red Hat Enterprise Linux 9.4 (Plow)", "MAC b8:3f:d2:00:11:23", "Switch sw-lab-2, port Eth1/7", "Host name opt11.lab.example", "Dell PowerEdge R760, S/N 7XK2P34", ""]);
  assert.equal(found({ how: "system", image: "Red Hat", several: ["RHEL 9.4 dev", "RHEL 9.4"] }, "9.4 dev"), "Its PXE image is RHEL 9.4 dev or RHEL 9.4");
});

test("the menu keeps its own order and groups; what stands in no group comes first, not under the heading before it", () => {
  const titles = images => menuGroups(images).map(({ group, images: list }) => [group, list.map(found => found.title)]);
  assert.deepEqual(titles(MENU), [["RHEL", ["RHEL 9.4 dev", "RHEL 8.10"]], ["Others", ["Rocky 9"]]]);
  assert.deepEqual(titles([...MENU, image("d", "Fedora 41", "", "f41")]), [["", ["Fedora 41"]], ["RHEL", ["RHEL 9.4 dev", "RHEL 8.10"]], ["Others", ["Rocky 9"]]]);
  assert.deepEqual([menuGroups(null), menuGroups([{ title: "One" }])[0].group], [[], ""]);
});

test("two entries with one title have names of their own; under its group's heading the group is not said twice", () => {
  const twice = [image("a", "Development", "RHEL 9.4", "rhel94", "RHEL 9.4, Development"), image("b", "Development", "RHEL 8.10", "rhel810", "RHEL 8.10, Development"), image("c", "Rocky 9", "Others", "rocky9"), image("d", "Test", "Others", "t2", "Test (2)")];
  assert.deepEqual(twice.map(entryName), ["Development", "Development", "Rocky 9", "Test (2)"]);
  const servers = { opt11: entry({ image: "RHEL 8.10, Development" }), opt12: entry({ name: "OPT12", image: "RHEL 8.10, Development" }), opt13: entry({ name: "OPT13", image: "RHEL 9.4, Development" }) };
  const images = { ...answer(servers), menu: { ...LAB.menu, images: twice } };
  assert.deepEqual(menuRows(buildMap(lab(images)), images).groups.map(({ group, images: list }) => [group, list.map(found => [found.name, found.n])]), [["RHEL 9.4", [["Development", 1]]], ["RHEL 8.10", [["Development", 2]]], ["Others", [["Rocky 9", 0], ["Test (2)", 0]]]]);
});

test("the entries that are left out are named, so that nobody takes the list for the whole menu", () => {
  assert.deepEqual([leftOutText([]), leftOutText(undefined)], ["", ""]);
  assert.equal(leftOutText(["Ubuntu 24.04", "Local disk"]), "Left out, because no repository and no kickstart file was found there: Ubuntu 24.04, Local disk");
  assert.match(leftOutText(Array.from({ length: 11 }, (_, n) => `Entry ${n}`)), /Entry 6, Entry 7 and 3 more$/);
});

// ── the lab's model: the map, its search, the table and the page ──

function lab(images, change = {}) {
  const names = ["OPT11", "OPT12", "OPT13", "OPT14"];
  return { devices: [], kvmStatuses: {}, pduStatuses: {}, owners: {}, assigned: {}, rackItems: {}, use: { enabled: false, servers: {} }, images,
    locations: { servers: names.map(name => ({ key: name.toLowerCase(), name, rack: "Rack-01", slot: Number(name[4]), kvm: [], pdu: [], drawn: { rack: "Rack-01", u: Number(name[4]), auto: false } })), racks: ["Rack-01"] },
    monitoring: { timezone: "Asia/Jerusalem", targets: names.map(name => ({ id: name, server_key: name.toLowerCase(), name, host: `${name.toLowerCase()}.lab`, status: "up", enabled: true, pdu: [], kvm: [] })) }, ...change };
}
const LAB = answer({ opt11: entry(), opt12: entry({ name: "OPT12", host: "opt12.lab.example", image: "Rocky 9", installed_at: ago(24 * 2), os: "Rocky Linux 9.4", nics: [card({ switch: "sw-lab-10", port: "Eth1/2" })] }),
  opt13: entry({ name: "OPT13", host: "opt13.lab.example", image: "Red Hat Enterprise Linux 9.4 (Plow)", how: "system", installed_at: null, several: ["RHEL 9.4 dev", "RHEL 8.10"], nics: [] }), opt14: bare({ name: "OPT14", reason: "auth_failed", tried_at: ago(1) }) });
const map = buildMap(lab(LAB), { operate: true }), keys = list => list.map(item => item.key);

test("the search of the Lab page finds a server by its image, its MAC and its switch port, and says so", () => {
  const find = q => keys(findInMap(map, { q }).servers);
  assert.deepEqual([find("rocky 9"), find("pxe image rocky"), find("sw-lab-10"), find("b8:3f:d2:00:11:23")], [["opt12"], ["opt12"], ["opt12"], ["opt11"]]);
  assert.deepEqual([foundBy(map.byKey.get("opt12"), "rocky 9"), foundBy(map.byKey.get("opt12"), "sw-lab-10"), foundBy(map.byKey.get("opt13"), "8.10")],
    ["PXE image Rocky 9", "Switch sw-lab-10, port Eth1/2", "Its PXE image is RHEL 9.4 dev or RHEL 8.10"]);
  assert.deepEqual(keys(findInMap(buildMap(lab(null)), { q: "rocky" }).servers), [], "not read: nothing is found by it");
  assert.ok(searchWords("rocky 9").length, "the words the page shares with the Lab page");
});

test("the file of the table has the image as soon as one was read, the table itself has no column for it", () => {
  const lines = csvTable(map.servers, true).replace(/^\ufeff/, "").trim().split(/\r?\n/).map(line => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(cell => cell[1].replace(/^"|"$/g, "")));
  const column = lines[0].indexOf("PXE image");
  assert.ok(column > 0);
  assert.deepEqual(lines.slice(1).map(cells => cells[column]), ["RHEL 9.4 dev", "Rocky 9", "Red Hat Enterprise Linux 9.4 (Plow), image not known", "Not known"]);
  for (const images of [null, answer({ opt11: bare(), opt12: bare({ name: "OPT12", reason: "unreachable", tried_at: ago(1) }) })]) assert.doesNotMatch(csvTable(buildMap(lab(images)).servers, true), /PXE image/, "nothing was read yet");
  assert.ok(!tableColumns(true, true, true).some(one => one.key === "image"));
});

test("the page's table: known, only the system, and why one could not be read", () => {
  const rows = imageRows(map, { options: at });
  assert.deepEqual(rows.map(row => [row.name, row.cell.text, row.cell.tone, row.installed, row.system, row.port]), [
    ["OPT11", "RHEL 9.4 dev", "", "10 Nov 12:00", "Red Hat Enterprise Linux 9.4", "sw-lab-2, port Eth1/7"],
    ["OPT12", "Rocky 9", "", "28 Dec 12:00", "Rocky Linux 9.4", "sw-lab-10, port Eth1/2"],
    ["OPT13", "One of RHEL 9.4 dev, RHEL 8.10", "dim", "", "Red Hat Enterprise Linux 9.4", ""],
    ["OPT14", "It did not accept Lab Manager's sign-in", "warn", "", "", ""]]);
  assert.deepEqual([imageCell(null), imageCell(none())], [{ text: "Not read yet", tone: "dim", note: "" }, { text: "Not read yet", tone: "dim", note: "" }]);
  assert.deepEqual(imageCell(one({ reason: "unreachable", read_at: ago(26) })), { text: "RHEL 9.4 dev", tone: "", note: "It did not answer, this is from 29 Dec 10:00" }, "what is known stays, the trouble is told under it");
  assert.equal(imageCell(one({ image: "", how: "system", os: "" })).text, "Not known");
  assert.equal(imageCell(one({ how: "system", several: ["A", "B"], more: 2 })).text, "One of A, B and 2 more");
});

test("the page's table: every column sorts, the newest first by its date, and what is not known stands last both ways", () => {
  const order = (sort, down) => keys(imageRows(map, { sort, down, options: at }));
  assert.deepEqual(columnsFor(true).map(([key]) => [key, firstDown(key)]), [["name", false], ["image", false], ["installed", true], ["os", false], ["port", false]]);
  assert.deepEqual(columnsFor(false).map(([key]) => key), ["name", "image", "installed", "os"], "a Viewer is not told the switch port, so there is no empty column for it");
  assert.deepEqual([order("name", true), order("image", false), order("image", true)], [["opt14", "opt13", "opt12", "opt11"], ["opt11", "opt12", "opt13", "opt14"], ["opt12", "opt11", "opt13", "opt14"]]);
  assert.deepEqual([order("installed", true), order("installed", false)], [["opt12", "opt11", "opt13", "opt14"], ["opt11", "opt12", "opt13", "opt14"]]);
  assert.deepEqual([order("os", true), order("port", false)], [["opt12", "opt11", "opt13", "opt14"], ["opt11", "opt12", "opt13", "opt14"]], "sw-lab-2 comes before sw-lab-10");
});

test("the page's search is that of the Lab page, and its address keeps the text", () => {
  const rows = q => keys(imageRows(map, { q, options: at }));
  assert.deepEqual([rows("rocky"), rows("opt11"), rows("rack-01 opt13"), rows("no such thing"), rows("")], [["opt12"], ["opt11"], ["opt13"], [], ["opt11", "opt12", "opt13", "opt14"]]);
  assert.deepEqual([imagesSearch("?tab=images", "rhel 9"), imagesSearch("?tab=images&q=rhel", ""), imagesSearch("", "b8:3f")], ["?tab=images&q=rhel+9", "?tab=images", "?tab=images&q=b8:3f"]);
  assert.equal(pageOfTab("images", {}), "images");
});

test("the line under the title counts what is known, and when it was read", () => {
  assert.equal(noteOf(map, LAB, at), "The image of 2 of 4 servers is known, read at 11:00");
  assert.equal(noteOf(map, { ...LAB, read_at: null }, at), "The image of 2 of 4 servers is known");
  const { opt11, opt12 } = LAB.servers, from = reason => ({ ...LAB, servers: { ...LAB.servers, opt11: { ...opt11, reason, read_at: ago(26) }, opt12 } });
  const line = images => { const made = buildMap(lab(images)); return [noteOf(made, images, at), menuRows(made, images).groups[0].images[0].n]; };
  assert.deepEqual(line(from("unreachable")), ["The image of 2 of 4 servers is known, read at 11:00. 1 server could not be read again", 1]);
  assert.deepEqual(line(from("host_key_changed")), ["The image of 1 of 4 servers is known, read at 11:00. 1 server could not be read again", 0], "it may have been installed anew: it counts for nothing");
});

test("the menu of the page: how many servers have an image, its search, and what stands of it", () => {
  const { n, groups } = menuRows(map, LAB);
  assert.deepEqual([n, groups.map(({ group, images }) => [group, images.map(image => [image.name, image.n])])], [3, [["RHEL", [["RHEL 9.4 dev", 1], ["RHEL 8.10", 0]]], ["Others", [["Rocky 9", 1]]]]], "a server that can have one of two counts for none");
  const both = { ...LAB, menu: { ...LAB.menu, images: [{ ...MENU[0], on: "" }, { ...MENU[1], on: "uefi" }, { ...MENU[2], on: "bios" }] } };
  assert.deepEqual(menuRows(map, both).groups.flatMap(({ images }) => images.map(image => image.only)), ["", "Only for servers that start with UEFI", "Only for servers that start with BIOS"]);
  const fits = boot => imagesFor(both.menu, { boot }).map(image => image.id).join("");
  assert.deepEqual([fits("uefi"), fits("bios"), fits(undefined), imagesFor(null, null).length], ["ab", "ac", "abc", 0]);
  assert.deepEqual([menuRows(map, LAB, "rocky").n, menuRows(map, LAB, "others").n, menuRows(map, LAB, "opt11").n, menuRows(map, null).n], [1, 1, 0, 0]);
  const menu = LAB.menu;
  assert.deepEqual(menuNote(menu, at), { text: "3 images, read at 11:00", error: "" });
  assert.deepEqual(menuNote({ ...menu, pasted: true }, at).text, "3 images, pasted by an Admin");
  const failed = { images: [], read_at: null, tried_at: ago(1), error: "no_file", pasted: false };
  assert.deepEqual([menuNote(failed, at), menuNote({ ...failed, tried_at: null, error: "" }, at).text], [{ text: "", error: "No menu was found on the PXE server, tried at 11:00" }, "It was not read yet"]);
  assert.equal(menuNote({ ...menu, error: "no_answer" }, at).error, "The PXE server did not answer, tried at 11:00. What you see is from before");
  assert.deepEqual([menuNote({ ...failed, reading: true }, at), menuNote({ ...menu, error: "no_answer", reading: true }, at)], [{ text: "", error: "" }, { text: "3 images, read at 11:00", error: "" }], "while it is read, the trouble of the last time is not news");
  const older = { ...menu, images: MENU.map(entry => ({ ...entry, why: "older" })) }, rows = menuRows(map, { ...LAB, menu: older }).groups.flatMap(group => group.images);
  assert.deepEqual([menuNote(older, at).error, menuNote({ ...older, reading: true }, at).error, rows.map(row => row.why)], ["An earlier version of the site read it. It must be read again before an image is burnt", "", ["", "", ""]], "said once, not at every image");
});

test("of the settings only what was changed is sent, so that two Admins do not undo each other's work", () => {
  const saved = { pxe_server: "", menu_path: "grub/grub.cfg", menu_text: "", default_server: "192.0.2.10", burn_servers: { opt12: "10.0.0.12", opt11: "10.0.0.11" }, addresses: { opt11: "10.0.0.11", opt12: "10.0.0.12", opt13: "10.0.0.13", opt21: "10.0.0.21" } };
  assert.deepEqual(changedSettings(saved, { pxe_server: "", menu_path: " grub/grub.cfg ", menu_text: "", burn_servers: new Set(["opt11", "opt12"]) }), {});
  assert.deepEqual(changedSettings(saved, { pxe_server: " 192.0.2.20 ", menu_path: "", menu_text: "", burn_servers: new Set(["opt12", "opt11"]) }), { pxe_server: "192.0.2.20", menu_path: "" });
  assert.deepEqual(changedSettings(saved, { pxe_server: "", menu_path: "grub/grub.cfg", menu_text: "", burn_servers: new Set(["opt12"]) }), { burn_servers: ["opt12"] });
  // Another Admin allowed opt21 and took back opt12 while this form was open: both stay as they made them. The one that is new
  // here counts with the address this form knew of it, also when it has another one by now: the server refuses that.
  const allowed = (...keys) => Object.fromEntries(keys.map(key => [key, saved.addresses[key]])), moved = { ...saved.addresses, opt13: "10.0.0.99", opt31: "10.0.0.31" };
  assert.deepEqual(mergedServers({ burn_servers: allowed("opt11", "opt21"), addresses: moved }, saved, new Set(["opt11", "opt12", "opt13"])), allowed("opt11", "opt21", "opt13"));
  assert.deepEqual([mergedServers(saved, saved, new Set(["opt12"])), mergedServers(saved, { burn_servers: {}, addresses: {} }, new Set())], [allowed("opt12"), saved.burn_servers]);
  assert.deepEqual(mergedServers({ burn_servers: {}, addresses: moved }, { burn_servers: {}, addresses: saved.addresses }, new Set(["opt31", "gone"])), { opt31: "10.0.0.31", gone: "" }, "one that came to the lab since, and one that left it");
  const page = read("../pages/ImagesPage.jsx");
  assert.match(page, /burn_servers: mergedServers\(await serverImagesApi\.settings\(\), saved, form\.burn_servers\)/);
  assert.match(read("../server/BurnAction.jsx"), /saveSettings\(\{ burn_servers: \{ \.\.\.now\.burn_servers, \[image\.key\]: now\.addresses\[image\.key\] \?\? "" \} \}\)/);
  assert.match(page, /server\.image && server\.image\.reason !== "no_address"/, "a server without an address could not be saved");
});

// ── burning ──

test("every reason of the server for not burning has words of its own", () => {
  const backend = read("../../../backend/app/server_images.py"), script = backend.slice(backend.indexOf('BURN = r"""'), backend.indexOf("main </dev/null", backend.indexOf('BURN = r"""')));
  const known = new Set([...script.matchAll(/\bfail ([a-z_0-9]+)/g), ...backend.matchAll(/BurnFailure\("([a-z_0-9]+)"/g), ...backend.matchAll(/end_burn\(self\.factory, burn, "(?:failed|unknown)", "([a-z_0-9]+)"/g)].map(found => found[1]));
  assert.ok(known.size > 25 && known.has("no_space") && known.has("in_use") && known.has("old_system"), [...known].join());
  const other = burnText(ended({ state: "failed", reason: "something_new" }), at);
  for (const reason of known) {
    const said = burnText(ended({ state: "failed", reason }), at);
    assert.match(said, /^Not burnt: (?:[a-z/]|Lab Manager|Secure Boot)[^·—→…]*[^.]$/, said);
    if (reason !== "no_answer") assert.notEqual(said, other, reason);
  }
  assert.equal(burnText(ended({ state: "failed", reason: "no_space", detail: "210 95" }), at), "Not burnt: /boot has 95 MB free and the installer needs 210 MB");
  assert.equal(burnText(ended({ state: "failed", reason: "in_use", detail: "Dana Levi, rsync" }), at), "Not burnt: it is in use, by Dana Levi, rsync");
  const router = read("../../../backend/app/routers/server_images.py"), whys = [...router.match(/^WHY = \{([\s\S]*?)\}$/m)[1].matchAll(/"(\w+)": "/g)].map(found => found[1]);
  assert.deepEqual(whys, ["variables", "no_kickstart", "unsafe", "address", "two_disks", "some", "older"]);
  for (const why of whys) { assert.match(whyText(why), /^[A-Z]/); assert.notEqual(whyText(why), whyText("something_new"), why); }
  assert.equal(whyText(""), "");
  for (const event of ["burn_started", "burn_cancelled", "burn_done", "burn_failed", "burn_unknown", "burn_servers_changed"]) assert.ok(EVENT_LABELS[event], event);
});

test("how a burn stands, in a sentence of its own", () => {
  const said = change => burnText(burn(change), at);
  assert.deepEqual([said({ state: "checking", restart_at: null }), said({ state: "copying", restart_at: null }), said({ state: "restarting" }), said({})],
    ["The server is being checked, nothing is changed yet", "The installer is being copied to it", "It restarts into the installer", "The installer runs since 11:36, about 45 minutes in all"]);
  assert.deepEqual([said({ state: "cancelled" }), said({ state: "cancelled", busy: false })], ["It is being cancelled", "The burn was cancelled before the restart"]);
  assert.deepEqual([said({ restart_at: ago(1.5) }), said({ restart_at: ago(26) }), said({ restart_at: null })], ["No new system has answered since 10:30, longer than an installation takes: look at its screen",
    "No new system has answered since 29 Dec 10:00, longer than an installation takes: look at its screen", "The installer runs, about 45 minutes in all"]);
  assert.equal(burnText(ended({ reason: "new_host_key" }), at), "It is burnt. The new system has a new host key, so Lab Manager does not connect to it yet. What to do about it stands in the SSH settings, under Host keys");
  assert.equal(burnText(ended(), at), "It was burnt at 11:30");
  assert.deepEqual([burnWord(burn()), burnWord(ended()), burnWord({ state: "?" })], ["Installing", "Burnt", "Not known"]);
});

test("what a burn may have left on a server is said for as long as it may be there", () => {
  const lost = ended({ state: "unknown", reason: "unreachable", left: 2 }), short = { ...at, short: true };
  assert.equal(burnText(lost, at), "How the burn ended is not known: it did not answer. Its next start may still be the installer, which erases it: to keep the system it had, choose that one in its boot menu. Lab Manager takes this back when that system answers again. It asks for a day, and after that when an Operator presses Read again");
  assert.equal(burnText(lost, short), "How the burn ended is not known. Its next start may still be the installer");
  assert.equal(burnText(ended({ state: "failed", reason: "unreachable", left: 1 }), at), "Not burnt: it did not answer. The installer still stands in its boot menu, but does not start by itself. Lab Manager takes it out when the server answers again. It asks for a day, and after that when an Operator presses Read again");
  assert.equal(burnText(ended({ state: "cancelled", left: 1 }), short), "The burn was cancelled before the restart. The installer still stands in its boot menu");
  for (const left of [0, undefined, 7]) assert.equal(burnText(ended({ state: "cancelled", left }), at), "The burn was cancelled before the restart");
  const days = { ...lost, ended_at: ago(24 * 9) };
  assert.deepEqual([one({}, { burns: [days] }).last?.id, one({}, { burns: [{ ...days, left: 0 }] }).last], ["b1", null]);
  const later = ended({ id: "b2", state: "failed", reason: "unreachable", ended_at: ago(24 * 8) }), again = one({}, { burns: [later, days] }).last;
  assert.deepEqual([again.id, again.left], ["b2", 2], "a second try that failed takes nothing back");
  assert.deepEqual([startText(one({}, { burns: [later, days] })), startText(one({}, { burns: [{ ...days, left: 1 }] })), startText(one({}, { burns: [burn(), days] })), startText(one()), startText(null)],
    ["Rocky 9 was to be burnt on it. Its next start may still be the installer, which erases it: to keep the system it had, choose that one in its boot menu", "", "", "", ""], "only what a start would do");
  const router = read("../../../backend/app/routers/server_images.py");
  assert.match(router, /if n < SHOWN_BURNS or burn\["busy"\] or burn\["left"\]\]/, "also when many newer ones were burnt");
});

test("a server whose image is being burnt is no fault and in no doubt, and the pages say what comes", () => {
  const images = answer({ opt11: entry({ reason: "unreachable", read_at: ago(3), tried_at: ago(0.1) }) }, { burns: [burn(), ended({ id: "b0", image: "RHEL 8.10" })] }), seen = imageOf(images, "OPT11", at);
  assert.deepEqual([seen.burn.id, seen.last, seen.note, seen.doubt, imageCell(seen)], ["b1", null, "", false, { text: "Burning Rocky 9", tone: "burn", note: "" }]);
  const made = buildMap(lab({ ...LAB, servers: { ...LAB.servers, opt11: images.servers.opt11 }, burns: images.burns }, { monitoring: { timezone: "Asia/Jerusalem", targets: [{ id: "OPT11", server_key: "opt11", name: "OPT11", host: "opt11.lab", status: "down", enabled: true, pdu: [], kvm: [] }] } }), { operate: true });
  const server = made.byKey.get("opt11");
  assert.deepEqual([server.status.word, server.problem, server.reasons], ["Burning", false, []], "it does not answer ping for a while, and that is as it must be");
  assert.deepEqual([keys(findInMap(made, { q: "burning rocky" }).servers), foundBy(server, "burning rocky")], [["opt11"], "Burning Rocky 9"]);
  assert.equal(menuRows(made, { ...LAB, burns: images.burns }).groups[0].images[0].n, 0, "what is being replaced counts for nothing");
  const free = { state: "free", reason: "", checked_at: ago(0.2), people: [], jobs: [] }, using = { enabled: true, can_check: true, servers: { opt11: free, opt12: free } };
  const both = buildMap(lab({ ...LAB, burns: images.burns }, { use: using, assigned: {} }), { operate: true }), burnt = both.byKey.get("opt11"), other = both.byKey.get("opt12");
  assert.deepEqual([burnt.use.word, seenUse(burnt), other.use.word, seenUse(other)?.state, keys(findInMap(both, { show: "free" }).servers)], ["Not in use", null, "Free", "free", ["opt12"]], "nobody is told that it is free");
  assert.doesNotMatch(serverText(burnt), /\b(free|not in use)\b/);
});

test("after a burn: the image from here, and for a day why one did not work", () => {
  const images = (change, last) => answer({ opt11: entry(change) }, { burns: [last] });
  const fresh = imageOf(images({ image: "Rocky 9", how: "burnt", os: "", before_burn: true, installed_at: ago(0.5), reason: "host_key_changed", read_at: ago(30), tried_at: ago(0.2) }, ended({ reason: "new_host_key" })), "OPT11", at), told = factsOf(fresh, at);
  assert.deepEqual([fresh.last.id, fresh.note, fresh.doubt, told.title, told.lines, told.how, told.read], ["b1", "", false, "Rocky 9", ["Installed at 11:30"], "It was burnt from this site", ""], "the last reading is from the system before: it says nothing of this one");
  assert.equal(imageOf(images({ reason: "host_key_changed", read_at: ago(0.2) }, ended({ reason: "new_host_key" })), "OPT11", at).last, null, "it was read since, so the key of that time was put right");
  const failed = ended({ state: "failed", reason: "no_curl" });
  assert.deepEqual([imageOf(images({}, failed), "OPT11", at).last?.id, imageOf(images({}, { ...failed, ended_at: ago(25) }), "OPT11", at).last, imageOf(images({}, ended()), "OPT11", at).last], ["b1", null, null]);
  assert.deepEqual([tellsImage(imageOf(answer({ opt11: bare() }, { burns: [failed] }), "OPT11", at), false), showsImage(imageOf(answer({ opt11: bare() }, { burns: [burn()] }), "OPT11", at), false)], [true, true]);
});

test("a burn whose end nobody knows: what was read before it is in doubt, for as long as the server was not read again", () => {
  const lost = ended({ state: "unknown", reason: "unreachable", ended_at: ago(50) }), seen = one({ before_burn: true, seen: undefined, reason: "unreachable", read_at: ago(60) }, { burns: [lost] }), told = factsOf(seen, at);
  assert.deepEqual([seen.last, seen.doubt, seen.note, told.title, told.dim], [null, true, "A burn was started on it since, this is from 28 Dec 00:00", "RHEL 9.4 dev", true]);
  assert.deepEqual([told.trouble, told.read], ["A burn was started on it after it was read. It did not answer, tried at 11:00", "Read on 28 Dec at 00:00"]);
  assert.deepEqual([imageCell(seen).tone, imageCell(seen).note], ["dim", seen.note]);
  assert.equal(factsOf(one({ before_burn: true, reason: "" }, { burns: [lost] }), at).trouble, "A burn was started on it after it was read");
  const again = one({ before_burn: true, reason: "unreachable" }, { burns: [burn(), lost] });
  assert.deepEqual([again.started, again.note, again.doubt], [false, "", false], "the next one is under way");
});

test("why nothing can be burnt on a server now, or that it can", () => {
  const images = answer({ opt11: entry({ burnable: true }), opt12: entry({ name: "OPT12", burnable: false }) }), block = (name, change = {}, who) => { const all = { ...images, ...change }; return burnBlock(imageOf(all, name, at), all, who); };
  assert.deepEqual([block("OPT11"), block("OPT12"), block("OPT12", {}, { admin: true }), block("OPT13")], ["", "An Admin has not allowed burning on this server", "", "What is on it is not known to Lab Manager yet"]);
  assert.equal(block("OPT11", { burns: [burn()] }), "An image is being burnt on it now");
  assert.equal(block("OPT11", { can_read: false, why_not: "SSH is off." }), "SSH is off");
  const menu = change => ({ menu: { ...images.menu, images: [], ...change } });
  assert.deepEqual([block("OPT11", menu()), block("OPT11", menu({ reading: true })), block("OPT11", menu({ error: "no_answer" })), block("OPT11", menu({ images: [{ ...MENU[0], why: "variables" }] }))],
    ["The PXE menu was not read yet, so there is no list of images", "The PXE menu is being read", "The PXE server did not answer, so there is no list of images", "No image of the PXE menu can be burnt from here"]);
  assert.equal(block("OPT11", menu({ images: [{ ...MENU[0], why: "variables" }, { ...MENU[1], why: "older" }] })), "An earlier version of the site read the menu. Have it read again");
  // Only what the dialog shows is erased, so it must be known which computer that is, and since the last burn.
  const now = change => block("OPT11", { servers: { opt11: change } });
  assert.deepEqual([now(entry({ burnable: true, seen: "" })), now(entry({ burnable: true, seen: undefined, before_burn: true })), now(bare({ burnable: true })), now(entry({ burnable: false, seen: "" }))],
    ["It did not say which computer it is. Its SSH user must be root", "It was not read since the last burn. Have it read first", "It was not read yet. Have it read first", "An Admin has not allowed burning on this server"]);
  assert.equal(burnBlock(imageOf(images, "OPT14", { ...at, hasAddress: false }), images), "Lab Manager has no address for it");
});

test("the dialog of a burn names everybody who has the server, and what was said to it counts for them alone", () => {
  const assigned = assignedOf({ opt11: { name: "Dana Levi", since: "2026-12-28", until: "", rev: "r7" } }, "opt11", now), using = change => useOf({ enabled: true, can_check: true, servers: { opt11: { state: "free", reason: "", people: [], jobs: [], ...change } } }, "OPT11");
  const noam = { name: "Noam Bar", kind: "named", address: "10.7.12.40", idle_minutes: 0, running: [] }, busy = using({ state: "in_use", people: [noam] }), idle = using({ state: "idle", people: [{ ...noam, idle_minutes: 300 }] });
  const held = given => heldBy({ image: one(), ...given }, at).map(line => [line.tell, line.who, line.must]);
  assert.deepEqual([held({}), held({ use: using() }), held({ use: null, assigned: null })], [[], [], []], "nobody has it");
  assert.deepEqual(held({ assigned, use: busy }), [["assigned:r7", "Dana Levi", true], ["used", "Noam Bar", true]]);
  assert.deepEqual(heldBy({ image: one(), assigned, use: busy }, at).map(line => line.text), ["Assigned to Dana Levi since 28 Dec", "In use over SSH by Noam Bar"]);
  assert.deepEqual(held({ use: idle }), [["", undefined, undefined]], "good to know; the server is not asked to spare it");
  // The server knows an assignment that this page has under another name of it: whose it is, and which one, comes with the image.
  const known = one({ assigned: { name: "Dana Levi", rev: "r7" } });
  assert.deepEqual([held({ image: known }), heldBy({ image: known }, at)[0].text, held({ image: known, assigned: { ...assigned, rev: "r8" } })], [[["assigned:r7", "Dana Levi", true]], "Assigned to Dana Levi", [["assigned:r8", "Dana Levi", true]]]);
  const tried = one({}, { burns: [ended({ state: "failed", reason: "in_use", detail: "Noam Bar, rsync" })] });
  assert.deepEqual(heldBy({ image: tried }, at), [{ tell: "used", text: "Somebody was on it at the last try: Noam Bar, rsync", who: "Noam Bar, rsync", must: false }], "they may have gone: the server looks again by itself");
  assert.deepEqual([heldBy({ image: tried, use: busy }, at).length, heldBy({ image: tried, refused: true }, at).map(line => line.must)], [1, [true]]);
  const router = read("../../../backend/app/routers/server_images.py");
  assert.ok(router.includes('"somebody uses it"') && router.includes('f"assigned:{given[\'rev\']}"'));
  assert.deepEqual([refusedAsUsed("Nothing was done: it is assigned to Dana Levi and somebody uses it. Say that it may be erased all the same."), refusedAsUsed("The PXE menu changed meanwhile. Choose the image again.")], [true, false]);
  assert.deepEqual(heldBy({ image: one(), refused: true }, at).map(line => [line.tell, line.text, line.must]), [["used", "Somebody uses it", true]], "the server knew it before this page");
});

test("the page's list of burns: those under way first, then the newest", () => {
  const list = [ended({ id: "1" }), burn({ id: "2" }), ...["3", "4", "5"].map(id => ended({ id }))];
  assert.deepEqual([burnRows({ burns: list }, 2).rows.map(row => row.id), burnRows({ burns: list }, 2).more, burnRows(null)], [["2", "1", "3"], 2, { rows: [], more: 0 }]);
  assert.deepEqual([mayBeBurnt(answer({ opt11: entry({ burnable: true }), opt12: entry() })), mayBeBurnt(null)], [1, 0]);
  const fresh = ended({ reason: "new_host_key" }), server = last => ({ image: { last } });
  assert.deepEqual([toldBurn(fresh, server(fresh)).reason, toldBurn(fresh, server(null)).reason, toldBurn(fresh, undefined).reason], ["new_host_key", "", ""], "what to do about its host key stands there until it is done");
  assert.equal(toldBurn(ended({ state: "failed", reason: "no_curl" }), server(null)).reason, "no_curl");
  const why = menuRows(map, { ...LAB, menu: { ...LAB.menu, images: [{ ...MENU[0], why: "no_kickstart" }, MENU[1]] } }).groups[0].images.map(image => image.why);
  assert.deepEqual(why, ["It has no kickstart file, so its installer would wait at the screen", ""]);
});

test("a burn asks for the server's name and the password, and the password never stands in the page's state", () => {
  const dialog = read("../server/BurnAction.jsx");
  assert.match(dialog, /if \(form\.name\.trim\(\)\.toLowerCase\(\) !== name\.toLowerCase\(\)\) return refuse/);
  assert.match(dialog, /if \(!password\) return refuse/);
  assert.match(dialog, /if \(must\.length && !agreed\) return refuse/);
  // Whoever says that an assigned server may be erased has not said that nobody needs to look who is on it.
  assert.match(dialog, /serverImagesApi\.burn\(image\.key, \{ image: chosen\.id, name: form\.name\.trim\(\), seen, although: \[\.\.\.\(agreed \? must : \[\]\), \.\.\.\(also \? offered : \[\]\)\]\.map\(one => one\.tell\), password \}\)/);
  assert.match(dialog, /agreed = must\.length > 0 && form\.agreed === linesOf\(must\), also = offered\.length > 0 && form\.also === linesOf\(offered\);/);
  assert.match(dialog, /if \(e\.status === 400 \|\| e\.status === 409\) \{ if \(refusedAsUsed\(e\.message\)\) setRefused\(true\); act\.reload\(\["use", "owners"\]\); \}/, "a page that is behind learns what is so now");
  assert.match(dialog, /image\?\.boot === "bios" && <p className="dlg-note">/);
  assert.match(dialog, /secret\.current\.value = "";/);
  assert.doesNotMatch(dialog, /password: ""|put\(\{ password/);
  assert.match(dialog, /kind="danger" data-action="start-burn"/);
});
