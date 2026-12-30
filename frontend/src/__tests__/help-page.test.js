import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { pageOfTab } from "../shell/nav.js";

// Help & About tells a new colleague which button to press, so every button and page it names must be on the site.
const src = fileURLToPath(new URL("..", import.meta.url));
const help = readFileSync(join(src, "pages/HelpPage.jsx"), "utf8");
const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "assets" ? [] : files(path);
  return /\.jsx?$/.test(entry.name) && !entry.name.startsWith("HelpPage") ? [path] : [];
});
const site = ["api", "map", "server", "shell", "scan", "ssh", "ui", "components", "pages"].flatMap(dir => files(join(src, dir))).map(path => readFileSync(path, "utf8")).join("\n");

test("every word in bold on the Help page is a word of the site", () => {
  const words = [...new Set([...help.matchAll(/<b>([^<{]+)<\/b>/g)].map(m => m[1]))];
  assert.ok(words.length >= 14, `found ${words.length}`);
  // On, Off and Cycle are made from their action ("on" -> "On"); everything else stands in the source as it is shown.
  const missing = words.filter(word => !["On", "Off", "Cycle"].includes(word) && !site.includes(word));
  assert.deepEqual(missing, []);
  assert.match(site, /\["on", "off", "cycle"\]\.map/, "On, Off and Cycle of a chosen outlet");
});

// backend server_use.py: probe() (SSH not allowed: no sign-in), source_of() (name, DNS name, address), shown() (a Viewer);
// routers/server_use.py: an Operator names an address, an Admin turns the check on.
test("it says how the site knows who uses a server: whom it asks, by what a person is known, who gives the names", () => {
  const part = help.slice(help.indexOf("How it knows who uses a server"), help.indexOf("Where the old pages went"));
  for (const said of [/the servers that SSH is allowed for/, /which SSH sessions are open/, /known by the address \(IP\) of the computer or VM they come from/, /An Operator or an Admin gives an address a name under <b>Admin<\/b>, <b>SSH<\/b>, <b>SSH use<\/b>/, /Without one it is shown as it is, or by the name the network \(DNS\) has for it/])
    assert.match(part, said);
});

test("the daily things are there, and a link goes to a page that exists", () => {
  const how = help.slice(help.indexOf("const HOW = ["), help.indexOf("\n];", help.indexOf("const HOW = [")));
  const rows = [...how.matchAll(/^ {2}\["([^"]+)", (null|\{ tab: "(\w+)".*?\}), (?:operate => )?</gm)];
  assert.deepEqual(rows.map(row => row[1]), ["Find a server", "Open its console", "Switch an outlet", "Move a server", "Remember who has a server", "Add a server", "Scan a unit",
    "Name an outlet", "Print shelf labels", "See what is down", "See which servers are free", "See what a server was installed from", "Burn a PXE image on a server", "Use the keyboard"]);
  assert.match(how, /\{operate && "its address, "\}/, "a Viewer's search finds no address (map/mapModel.js), so it is not promised");
  for (const [, what, , tab] of rows.filter(row => row[3])) assert.equal(pageOfTab(tab, {}), tab, `${what} opens ${tab}`);
});
