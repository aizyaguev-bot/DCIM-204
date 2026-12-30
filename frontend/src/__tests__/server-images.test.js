// node --test src/__tests__/server-images.test.js
// Which PXE image a server was installed from: the requests and the words (api/serverImages.js), the page "PXE images"
// (pages/imagesModel.js), and what the Lab page makes of them (map/mapModel.js, map/tableModel.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cellOf, detailsOf, entryName, factsOf, foundImage, imageOf, mainCard, menuErrorText, menuGroups, plainSystem, portOf, serverImagesApi, tellsImage, wordsOf } from "../api/serverImages.js";
import { EVENT_LABELS } from "../api/ssh.js";
import { buildMap, findInMap, foundBy, searchWords } from "../map/mapModel.js";
import { columnsFor, csvTable } from "../map/tableModel.js";
import { changedSettings, COLUMNS, firstDown, imageCell, imageRows, imagesSearch, menuNote, menuRows, noteOf } from "../pages/imagesModel.js";
import { pageOfTab } from "../shell/nav.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const now = Date.parse("2026-12-30T10:00:00Z"), at = { timeZone: "Asia/Jerusalem", now };       // 12:00 in the lab
const ago = hours => new Date(now - hours * 3600000).toISOString();
const card = change => ({ name: "eno1", mac: "b8:3f:d2:00:11:22", up: true, speed: 25000, address: "10.7.1.11", main: true, switch: "sw-lab-2", port: "Eth1/7", pxe: "", file: "", ...change });
const entry = change => ({ name: "OPT11", read_at: ago(1), tried_at: ago(1), reason: "", image: "RHEL 9.4 dev", how: "installer", several: [], installed_at: ago(24 * 50), os: "Red Hat Enterprise Linux 9.4 (Plow)",
  kernel: "5.14.0-427.el9.x86_64", model: "Dell PowerEdge R760", bios: "2.1.5 03/14/2026", boot: "uefi", serial: "7XK2P34", host: "opt11.lab.example", running_since: ago(30), lldp: true,
  repo: "http://192.0.2.10/repo/rhel94", kickstart: "http://192.0.2.10/ks/dev.ks", nics: [card(), card({ name: "eno2", mac: "b8:3f:d2:00:11:23", up: false, speed: null, main: false, switch: "", port: "" })], ...change });
const bare = change => ({ name: "OPT11", read_at: null, tried_at: null, reason: "waiting", image: "", how: "", several: [], installed_at: null, os: "", ...change });
const MENU = [{ id: "a", title: "RHEL 9.4 dev", group: "RHEL", repo: "http://192.0.2.10/repo/rhel94" }, { id: "b", title: "RHEL 8.10", group: "RHEL", repo: "http://192.0.2.10/repo/rhel810" }, { id: "c", title: "Rocky 9", group: "Others", repo: "http://192.0.2.10/repo/rocky9" }];
const answer = (servers, change = {}) => ({ can_read: true, why_not: "", reading: false, read_at: ago(1), servers, menu: { images: MENU, read_at: ago(1), tried_at: ago(1), error: "", pasted: false }, ...change });
const one = (change, rest) => imageOf(answer({ opt11: entry(change) }, rest), "OPT11");
const none = (change, rest) => imageOf(answer({ opt11: bare(change) }, rest), "OPT11");

// ── the requests ──

test("the requests go to /api/server-images and say why one was refused", async t => {
  const calls = [], replies = [], before = globalThis.fetch;
  t.after(() => { globalThis.fetch = before; });
  globalThis.fetch = async (url, { method, body }) => { calls.push([method, url, body ? JSON.parse(body) : undefined]); return replies.shift() || new Response("{}"); };
  await serverImagesApi.get(); await serverImagesApi.readAll(); await serverImagesApi.read("s-0a/1b"); await serverImagesApi.readMenu(); await serverImagesApi.settings();
  await serverImagesApi.saveSettings({ menu_path: "grub/grub.cfg" });
  assert.deepEqual(calls, [["GET", "/api/server-images", undefined], ["POST", "/api/server-images/read", undefined], ["POST", "/api/server-images/s-0a%2F1b/read", undefined], ["POST", "/api/server-images/menu", undefined],
    ["GET", "/api/server-images/settings", undefined], ["PUT", "/api/server-images/settings", { menu_path: "grub/grub.cfg" }]]);
  replies.push(new Response(JSON.stringify({ detail: "It did not answer" }), { status: 409 }), new Response("<html>", { status: 502 }));
  await assert.rejects(serverImagesApi.read("opt11"), e => e.status === 409 && e.message === "It did not answer");
  await assert.rejects(serverImagesApi.read("opt11"), e => e.status === 502 && e.message === "The request failed (502).");
});

// ── the words ──

test("every reason of the server for not finding the menu has words of its own", () => {
  const backend = read("../../../backend/app/server_images.py");
  const known = [...new Set([...backend.matchAll(/(?:MenuError\(|worst = )"(\w+)"/g)].map(found => found[1]))];
  assert.ok(known.length >= 5, known.join());
  const said = known.map(menuErrorText);
  assert.equal(new Set(said).size, said.length);
  for (const text of said) { assert.notEqual(text, menuErrorText("something new")); assert.match(text, /^[A-Z][^·—→…]*[^.]$/, text); }
  assert.deepEqual([menuErrorText(""), menuErrorText(null)], ["", ""]);
  assert.equal(EVENT_LABELS.image_menu_changed, "PXE menu settings saved");
});

test("how an image is known has words for each way the server knows it", () => {
  const backend = read("../../../backend/app/server_images.py"), ways = [...backend.matchAll(/^ {4,}(?:for how, fits in \()?\("(\w+)", lambda image/gm)].map(found => found[1]);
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

test("a server that was never read: an Operator finds the button for it in its details, a Viewer reads nothing about it", () => {
  assert.deepEqual([tellsImage(none(), true), tellsImage(none(), false), tellsImage(none({ reason: "unreachable", tried_at: ago(1) }), false), tellsImage(one(), false), tellsImage(null, true)], [true, false, false, true, false]);
  const dock = read("../map/DockServer.jsx");
  assert.equal(dock.match(/tellsImage\(server\.image, can\.operate\)/g).length, 2, "the column, and the history in More that gave it its place");
  assert.match(read("../server/sections/ImageBlock.jsx"), /return tellsImage\(server\?\.image, can\.operate\) \?/);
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

test("the menu keeps its own order and groups, and two entries with one title are told apart", () => {
  assert.deepEqual(menuGroups(MENU).map(({ group, images }) => [group, images.map(image => image.title)]), [["RHEL", ["RHEL 9.4 dev", "RHEL 8.10"]], ["Others", ["Rocky 9"]]]);
  const twice = [MENU[0], { ...MENU[0], id: "z", repo: "http://192.0.2.10/repo/other" }, MENU[2]];
  assert.deepEqual(twice.map(image => entryName(image, twice)), ["RHEL 9.4 dev (http://192.0.2.10/repo/rhel94)", "RHEL 9.4 dev (http://192.0.2.10/repo/other)", "Rocky 9"]);
  assert.deepEqual([menuGroups(null), menuGroups([{ title: "One" }])[0].group], [[], ""]);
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
  assert.ok(!columnsFor(true, true, true).some(one => one.key === "image"));
});

test("the page's table: known, only the system, and why one could not be read", () => {
  const rows = imageRows(map, { options: at });
  assert.deepEqual(rows.map(row => [row.name, row.cell.text, row.cell.tone, row.installed, row.system, row.port]), [
    ["OPT11", "RHEL 9.4 dev", "", "10 Nov 12:00", "Red Hat Enterprise Linux 9.4", "sw-lab-2, port Eth1/7"],
    ["OPT12", "Rocky 9", "", "28 Dec 12:00", "Rocky Linux 9.4", "sw-lab-10, port Eth1/2"],
    ["OPT13", "One of RHEL 9.4 dev, RHEL 8.10", "dim", "", "Red Hat Enterprise Linux 9.4", ""],
    ["OPT14", "It did not accept Lab Manager's sign-in", "warn", "", "", ""]]);
  assert.deepEqual([imageCell(null), imageCell(none())], [{ text: "Not read yet", tone: "dim", title: "" }, { text: "Not read yet", tone: "dim", title: "" }]);
  assert.deepEqual(imageCell(one({ reason: "unreachable" })), { text: "RHEL 9.4 dev", tone: "", title: "It did not answer the last time" }, "what is known stays, the trouble is told beside it");
  assert.equal(imageCell(one({ image: "", how: "system", os: "" })).text, "Not known");
});

test("the page's table: every column sorts, the newest first by its date, and what is not known stands last both ways", () => {
  const order = (sort, down) => keys(imageRows(map, { sort, down, options: at }));
  assert.deepEqual(COLUMNS.map(([key]) => [key, firstDown(key)]), [["name", false], ["image", false], ["installed", true], ["os", false], ["port", false]]);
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
});

test("the menu of the page: how many servers have an image, its search, and what stands of it", () => {
  const { n, groups } = menuRows(map, LAB);
  assert.deepEqual([n, groups.map(({ group, images }) => [group, images.map(image => [image.name, image.n])])], [3, [["RHEL", [["RHEL 9.4 dev", 1], ["RHEL 8.10", 0]]], ["Others", [["Rocky 9", 1]]]]], "a server that can have one of two counts for none");
  assert.deepEqual([menuRows(map, LAB, "rocky").n, menuRows(map, LAB, "others").n, menuRows(map, LAB, "opt11").n, menuRows(map, null).n], [1, 1, 0, 0]);
  const menu = LAB.menu;
  assert.deepEqual(menuNote(menu, at), { text: "3 images, read at 11:00", error: "" });
  assert.deepEqual(menuNote({ ...menu, pasted: true }, at).text, "3 images, pasted by an Admin");
  assert.deepEqual(menuNote({ images: [], read_at: null, tried_at: ago(1), error: "no_file", pasted: false }, at), { text: "It was not read yet", error: "No menu was found on the PXE server, tried at 11:00" });
  assert.equal(menuNote({ ...menu, error: "no_answer" }, at).error, "The PXE server did not answer, tried at 11:00. What you see is from before");
});

test("of the settings only what was changed is sent, so that two Admins do not undo each other's work", () => {
  const saved = { pxe_server: "", menu_path: "grub/grub.cfg", menu_text: "", default_server: "192.0.2.10" };
  assert.deepEqual(changedSettings(saved, { pxe_server: "", menu_path: " grub/grub.cfg ", menu_text: "" }), {});
  assert.deepEqual(changedSettings(saved, { pxe_server: " 192.0.2.20 ", menu_path: "", menu_text: "" }), { pxe_server: "192.0.2.20", menu_path: "" });
});

test("this version reads and shows, and has no button that installs an image", () => {
  const pages = ["../api/serverImages.js", "../pages/ImagesPage.jsx", "../pages/imagesModel.js", "../server/sections/ImageBlock.jsx", "../map/DockServer.jsx"].map(read).join("\n");
  assert.doesNotMatch(pages, /burn/i);
  assert.doesNotMatch(read("../../../backend/app/routers/server_images.py"), /burn|kexec|efibootmgr/i);
});
