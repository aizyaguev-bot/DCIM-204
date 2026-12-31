// Where everything is (pure, no React, no DOM). One bar for the whole site: Lab | Equipment | Power | Admin. This file
// holds the pages and their addresses, which old address opens which page, and what each role sees in the menus.
//
//   ?tab=lab                          the lab: map or table, with what is selected (map/mapState.js, window/windowUrl.js)
//   ?tab=inventory[&type=&show=&q=]   Equipment: every record in one list
//   ?tab=images[&q=]                  PXE images: what every server was installed from, the PXE menu, the burns
//   ?tab=power, consoles, scan, monitoring, pxe, changelog, account, ssh, admin&section=<id>, assistant
//   ?tab=display                      the TV page (App.jsx shows it alone)
export const PAGES = ["lab", "inventory", "power", "consoles", "images", "pxe", "scan", "monitoring", "twin", "admin", "changelog", "account", "ssh"];
export const ADMIN_SECTIONS = ["users", "engineers", "ssh", "assistant", "help"];

// Pages that are gone: the dashboard and the racks are the Lab page now. twin: the 3D page while it is switched off.
const TO_LAB = ["dashboard", "racks", "dcim"];
export function pageOfTab(tab, { twin = false, fallback = "lab" } = {}) {
  if (TO_LAB.includes(tab) || (tab === "twin" && !twin)) return "lab";
  if (tab === "manage") return "inventory";
  if (tab === "assistant") return "admin";
  return PAGES.includes(tab) ? tab : fallback;
}

// During a Back to another page the one that is about to go is drawn once more, with that page's address: what it writes into
// its own address (a text, a filter) would be written over it.
export function leavesFor(page, { history, location } = window) {
  const tab = history.state?.tab || new URLSearchParams(location.search).get("tab");
  return !!tab && pageOfTab(tab, { twin: true }) !== page;
}

// An old address of the dashboard or the racks as the Lab page's address, or null for any other address.
//   ?tab=racks&rack=Rack-05          -> ?tab=lab&open=rack:Rack-05      (an add-server request keeps rack= and shelf=)
//   ?tab=racks&item=<unit id>        -> ?tab=lab&open=unit:<unit id>
// An open window (srv=, open=, sec=) and every other parameter stay.
export function labAddress(search, { twin = false } = {}) {
  const params = new URLSearchParams(search || "");
  const tab = params.get("tab");
  if (!(TO_LAB.includes(tab) || (tab === "twin" && !twin))) return null;
  const rack = params.get("rack"), item = params.get("item"), windowOpen = params.has("srv") || params.has("open");
  const adding = (params.get("add") || "").toLowerCase() === "server";
  const next = new URLSearchParams({ tab: "lab" });
  for (const [name, value] of params) {
    if (["tab", "select", "item"].includes(name) || (name === "rack" && !adding)) continue;
    next.append(name, value);
  }
  if (!windowOpen && !adding && item) next.set("open", `unit:${item}`);
  else if (!windowOpen && !adding && rack) next.set("open", `rack:${rack}`);
  return `?${next.toString().replace(/%3A/gi, ":")}`;
}

// The Equipment menu's lists: the same page (?tab=inventory) with its type or view chosen.
export const LISTS = [
  { id: "server", label: "Servers", icon: "server", search: { type: "server" } },
  { id: "unit", label: "Units", icon: "box", search: { type: "unit" } },
  { id: "pdu", label: "PDUs", icon: "bolt", search: { type: "pdu" } },
  { id: "kvm", label: "KVMs", icon: "console", search: { type: "kvm" } },
  { id: "rack", label: "Racks", icon: "racks", search: { type: "rack" } },
  { id: "cooling", label: "Cooling units", icon: "snow", search: { type: "cooling" } },
];
export const DELETED = { id: "deleted", label: "Deleted items", icon: "history", search: { show: "deleted" } };

// The tools that share the Equipment menu. accounts: the site has user accounts, without which it signs in to no server.
// remoteInstall: only where the server has it switched on.
export function toolPages({ canOperate = false, remoteInstall = false, accounts = false } = {}) {
  return [
    { id: "consoles", label: "Consoles", icon: "console" },
    { id: "scan", label: "Scan & Track", icon: "scan" },
    { id: "monitoring", label: "Ping monitor", icon: "pulse" },
    ...(accounts ? [{ id: "images", label: "PXE images", icon: "download" }] : []),
    ...(canOperate && remoteInstall ? [{ id: "pxe", label: "Remote install", icon: "install" }] : []),
  ];
}

// The Admin menu, each entry for the roles that use it. accounts: the site has user accounts.
export function adminPages({ canOperate = false, canAdmin = false, accounts = false } = {}) {
  return [
    ...(accounts && canAdmin ? [{ id: "users", label: "Users", icon: "users" }] : []),
    ...(canAdmin ? [{ id: "engineers", label: "Engineers", icon: "user" }] : []),
    ...(canOperate ? [{ id: "ssh", label: "SSH", icon: "ssh" }] : []),
    ...(canAdmin ? [{ id: "assistant", label: "AI assistant", icon: "chat" }] : []),
    { id: "help", label: "Help & About", icon: "help" },
  ];
}

// Which entry of the bar is the current one.
export function barEntry(page) {
  if (["lab", "power", "twin"].includes(page)) return page;
  if (["inventory", "consoles", "images", "pxe", "scan", "monitoring"].includes(page)) return "equipment";
  return ["admin", "changelog"].includes(page) ? "admin" : "";
}

const TITLES = { lab: "Lab", inventory: "Equipment", power: "Power", consoles: "Consoles", images: "PXE images", pxe: "Remote install", scan: "Scan & Track", monitoring: "Ping monitor",
  twin: "3D twin", changelog: "What’s new", account: "Account", ssh: "SSH terminal", admin: "Admin" };
export function pageTitle(page, section = "") {
  const sub = page === "admin" ? adminPages({ canOperate: true, canAdmin: true, accounts: true }).find(p => p.id === section)?.label : null;
  return `${sub || TITLES[page] || "Lab"} · Lab Manager`;
}
