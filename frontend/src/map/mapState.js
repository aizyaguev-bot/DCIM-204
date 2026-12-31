// The Lab page's own part of the address. What is selected is the open window (window/windowUrl.js: srv=, open=dev:,
// open=rack:, open=floor:); this file holds how the page is looked at. Pure, so node --test imports it.
//
//   ?tab=lab[&view=table][&under=connections][&show=<filter>][&sort=[-]<column>][&q=<text>]
//     view   the map (no parameter) or the table of the same servers
//     under  what the map draws under each server: its unit (no parameter) or its connections
//     show   one filter of the status line (mapModel.js FILTERS)
//     sort   the order of the table: one of its columns (tableModel.js COLUMNS), with "-" from its end
import { FILTERS } from "./mapModel.js";
import { COLUMNS } from "./tableModel.js";

export const LAB_PARAMS = ["view", "under", "show", "sort", "q"];

// An order as an address says it, here and on Equipment: "power", or "-power" from the largest. "": the lab's own order.
export const sortText = sort => (sort?.key ? `${sort.dir === -1 ? "-" : ""}${sort.key}` : "");
export const sortOf = text => { const key = (text || "").replace(/^-/, ""); return { key, dir: key && text[0] === "-" ? -1 : 1 }; };

export function parseLabState(search) {
  const params = new URLSearchParams(search || "");
  const show = params.get("show") || "", sort = sortOf(params.get("sort"));
  return {
    view: params.get("view") === "table" ? "table" : "map",
    under: params.get("under") === "connections" ? "connections" : "units",
    show: FILTERS.some(f => f.key === show) ? show : "",
    sort: COLUMNS.some(c => c.key === sort.key && c.sort) ? sort : sortOf(""),
    q: (params.get("q") || "").slice(0, 200),
  };
}

// The address's search part with this state; every other parameter (the tab, the open window) stays as it is.
export function labSearch(search, state) {
  const params = new URLSearchParams(search || "");
  for (const name of LAB_PARAMS) params.delete(name);
  if (state.view === "table") params.set("view", "table");
  if (state.under === "connections") params.set("under", "connections");
  if (state.show) params.set("show", state.show);
  if (state.sort?.key) params.set("sort", sortText(state.sort));
  if (state.q?.trim()) params.set("q", state.q.trim());
  const out = params.toString().replace(/%3A/gi, ":");
  return out ? `?${out}` : "";
}
