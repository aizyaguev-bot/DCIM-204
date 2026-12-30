// node --test src/__tests__/shell-nav.test.js
// The site's one bar (shell/nav.js): which page an address opens, old addresses included, and what each role sees.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADMIN_SECTIONS, adminPages, barEntry, DELETED, labAddress, LISTS, pageOfTab, PAGES, pageTitle, toolPages } from "../shell/nav.js";
import { parseAddServer, parseWindow } from "../window/windowUrl.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const ids = list => list.map(item => item.id);

test("every address opens a page: the Dashboard, Racks and the switched-off 3D page are the Lab page now", () => {
  for (const tab of ["lab", "dashboard", "racks", "dcim", "twin", null, "", "bogus"]) assert.equal(pageOfTab(tab), "lab", String(tab));
  assert.equal(pageOfTab("twin", { twin: true }), "twin", "the 3D page comes back with its switch");
  assert.equal(pageOfTab("manage"), "inventory");
  assert.equal(pageOfTab("assistant"), "admin");
  for (const page of PAGES.filter(p => p !== "twin")) assert.equal(pageOfTab(page), page);
  assert.equal(pageOfTab("bogus", { fallback: "power" }), "power", "the account's start page when the address names none");
  assert.equal(pageOfTab(null, { fallback: pageOfTab("racks") }), "lab", "a start page saved before the redesign (Racks) still works");
});

test("an old Racks or Dashboard address keeps what it showed: the rack, the unit, an open window, Add server", () => {
  const cases = {
    "?tab=dashboard": "?tab=lab",
    "?tab=dcim": "?tab=lab",
    "?tab=racks&rack=Rack-05": "?tab=lab&open=rack:Rack-05",
    "?tab=racks&rack=Storage+shelf": "?tab=lab&open=rack:Storage+shelf",
    "?tab=racks&item=ci-12": "?tab=lab&open=unit:ci-12",
    "?tab=racks&rack=Rack-05&item=ci-12": "?tab=lab&open=unit:ci-12",
    "?tab=racks&rack=Rack-05&srv=opt11&sec=units": "?tab=lab&srv=opt11&sec=units",
    "?tab=racks&open=dev:pdu5": "?tab=lab&open=dev:pdu5",
    "?tab=twin&select=srv%3Aopt12": "?tab=lab",
    "?tab=racks&q=bf3": "?tab=lab&q=bf3",
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(labAddress(from), to, from);
  const adding = labAddress("?tab=racks&rack=Rack-05&add=server&shelf=2");
  assert.deepEqual(parseAddServer(adding), { kind: "add-server", rack: "Rack-05", shelf: 2 }, "the printed or shared Add server link");
  assert.equal(parseWindow(adding), null);
  for (const kept of ["", "?tab=lab", "?tab=inventory&type=server", "?tab=power", "?tab=admin&section=ssh", "?srv=opt11", "?tab=display"]) assert.equal(labAddress(kept), null, kept);
  assert.equal(labAddress("?tab=twin&select=srv%3Aopt12", { twin: true }), null, "the 3D page keeps its address while it is switched on");
});

test("the Admin menu is Users, Engineers, SSH, AI assistant and Help & About, each for the roles that use it", () => {
  const menu = who => adminPages(who).map(p => p.label);
  assert.deepEqual(menu({ canOperate: true, canAdmin: true, accounts: true }), ["Users", "Engineers", "SSH", "AI assistant", "Help & About"]);
  assert.deepEqual(menu({ canOperate: true, canAdmin: true }), ["Engineers", "SSH", "AI assistant", "Help & About"], "without accounts there are no users to manage");
  assert.deepEqual(menu({ canOperate: true, accounts: true }), ["SSH", "Help & About"]);
  assert.deepEqual(menu({ accounts: true }), ["Help & About"]);
  assert.deepEqual(ids(adminPages({ canOperate: true, canAdmin: true, accounts: true })), ADMIN_SECTIONS);
});

test("the Equipment menu: every kind of record, the tools, and Deleted items for Operators", () => {
  assert.deepEqual(LISTS.map(l => l.label), ["Servers", "Units", "PDUs", "KVMs", "Racks", "Cooling units"]);
  assert.deepEqual(ids(toolPages({ canOperate: true, remoteInstall: true })), ["consoles", "scan", "monitoring", "pxe"]);
  assert.deepEqual(ids(toolPages({ canOperate: true, remoteInstall: false })), ["consoles", "scan", "monitoring"], "Remote install only where it is switched on");
  assert.deepEqual(ids(toolPages({ canOperate: false, remoteInstall: true })), ["consoles", "scan", "monitoring"], "and only for the roles that may use it");
  assert.deepEqual(ids(toolPages({ accounts: true })), ["consoles", "scan", "monitoring", "images"], "PXE images for every role, where the site has accounts: without them it signs in to no server");
  const bar = read("../shell/TopBar.jsx");
  assert.match(bar, /\.\.\.\(canOperate \? \["-", list\(DELETED\)\] : \[\]\)/);
  assert.deepEqual(DELETED.search, { show: "deleted" });
});

test("the bar marks where you are, and every page has a title of its own", () => {
  assert.deepEqual(PAGES.map(p => [p, barEntry(p)]).filter(([, e]) => !e).map(([p]) => p), ["account", "ssh"], "the account page and a terminal belong to no menu");
  assert.equal(barEntry("twin"), "twin");
  assert.deepEqual(["lab", "inventory", "consoles", "scan", "monitoring", "images", "pxe", "power", "admin", "changelog"].map(barEntry), ["lab", "equipment", "equipment", "equipment", "equipment", "equipment", "equipment", "power", "admin", "admin"]);
  const titles = PAGES.map(p => pageTitle(p));
  assert.equal(new Set(titles).size, titles.length);
  assert.equal(pageTitle("admin", "ssh"), "SSH · Lab Manager");
  assert.equal(pageTitle("bogus"), "Lab · Lab Manager");
});

test("the bar: real links that open in a new tab with Ctrl, the display and the assistant, and no Hebrew in the site's own words", () => {
  const bar = read("../shell/TopBar.jsx");
  assert.match(bar, /if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.shiftKey\) return; e\.preventDefault\(\); go\(id\);/);
  assert.match(bar, /aria-current=\{entry === id \? "page" : undefined\}/);
  assert.match(bar, /href=\{TV\} target="_blank" rel="noopener"/);
  assert.match(bar, /\{assistant && <Btn[^>]*aria-expanded=\{assistant\.open\}/, "the assistant's button only when there is an assistant");
  assert.match(bar, /if \(e\.key !== "\/" \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey \|\| typing\(e\.target\) \|\| otherModalOpen\(null\)\) return;/, "the / key never steals a letter from a field or a dialog");
  for (const file of ["../shell/TopBar.jsx", "../shell/SearchResults.jsx", "../shell/nav.js", "../App.jsx"]) assert.doesNotMatch(read(file), /[\u0590-\u05ff]/, file);
});
