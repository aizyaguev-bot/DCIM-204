// The Power page: every outlet of the lab on one screen. A line with the total and the filters, one strip per PDU with
// its outlets by number (PowerStrips.jsx), and at the bottom the band with what a person decides from, or everything
// about the chosen outlet or PDU (PowerBand.jsx). What is chosen is in the address, so a link opens it and Back closes it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { useMediaQuery } from "../components/racks/hooks.js";
import { deviceMap } from "../devices/deviceModel.js";
import { buildMap } from "../map/mapModel.js";
import { outletQuestion, turnOnAllQuestion, turnOnAllSummary } from "../outletConfirm.js";
import { sshNote } from "../server/SshNotice.jsx";
import { NEEDS_OPERATOR, outletsToTurnOn } from "../outletRules.js";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { copyText } from "../ui/copyText.js";
import { Btn, cx, IconBtn, MenuBtn, Page, Toggle, Updated } from "../ui/kit.jsx";
import { useLabData } from "../window/labWindowContext.js";
import { unreadText } from "../window/unreadText.js";
import { otherModalOpen } from "../window/useWindowFocus.js";
import { countOutlets, FILTERS, findOutlets, focusSearch, MAINTENANCE, outletId, outletName, parsePower, pickOf, powerSearch, stepOutlet, totalText, whole } from "./powerModel.js";
import PowerBand from "./PowerBand.jsx";
import PowerStrips from "./PowerStrips.jsx";
import "./power.css";

// Typing keeps its keys; an empty name field lets the arrows walk on.
const typing = el => !!el?.closest?.("input, textarea, select, [contenteditable=true]") && !(el.id === "pw-name" && !el.value);
const write = (method, state, search) => window.history[method](state, "", `${window.location.pathname}${search}${window.location.hash}`);
// The outlet's cell, or the PDU's head; the first takes the keyboard, of the other its name.
const placeOf = id => document.querySelector(`[data-o="${CSS.escape(id)}"], [data-pdu="${CSS.escape(id)}"] > .pw-l`);
const focusAt = (id, still = true) => { const at = placeOf(id); (at?.querySelector("h2 button") || at)?.focus({ preventScroll: still }); };
// Another page's address during a Back: this page is about to go.
const elsewhere = () => { const tab = window.history.state?.tab || new URLSearchParams(window.location.search).get("tab"); return !!tab && tab !== "power"; };

// What is chosen, in the address (focus=). The first choice is a history step and the next ones replace it, so Back
// closes it instead of walking through every outlet that was looked at. powerFocus in the entry's state: it is the choice's
// own step, also after the page was loaded again.
function useChoice() {
  const [focus, setFocus] = useState(() => parsePower(window.location.search).focus);
  const choose = useCallback(next => {
    const search = focusSearch(window.location.search, next), { labWindow, kvmConsole, ...state } = window.history.state || {};
    if (parsePower(window.location.search).focus) write("replaceState", window.history.state, search);
    else {
      if (!state.tab) write("replaceState", { ...state, tab: "power" }, window.location.search);     // Back returns to this page
      write("pushState", { ...state, tab: "power", powerFocus: true }, search);
    }
    setFocus(next);
  }, []);
  const close = useCallback(() => {
    const { powerFocus, ...state } = window.history.state || {};
    if (powerFocus) { window.history.back(); return "back"; }
    write("replaceState", state, focusSearch(window.location.search, ""));
    setFocus("");
    return "replaced";
  }, []);
  return { focus, setFocus, choose, close };
}

// visit: App counts every way to this page (Power in the bar), also while it is open already.
export default function PowerPage({ lastUpdated = null, maintenanceError = "", visit = 0 }) {
  const lab = useLabData("all");
  const { data, can, act, errors } = lab;
  const phone = useMediaQuery("(max-width: 1180px)");       // strips under each other and a sheet: phones and tablets (power.css)
  // Without the list of servers its outlets still have their names, their readings and their switches.
  const map = useMemo(() => (errors.locations ? deviceMap(data, can) : buildMap(data, { operate: can.operate })), [data, can, !errors.locations]);
  const confirm = useConfirm();

  const { focus, setFocus, choose, close } = useChoice();
  const [show, setFilter] = useState(() => parsePower(window.location.search).show);
  const [seen, setSeen] = useState(visit);                  // asked for again: the page is what the address says now
  if (seen !== visit) { const here = parsePower(window.location.search); setSeen(visit); setFocus(here.focus); setFilter(here.show); }
  const [at, setAt] = useState(0);                          // the result the keyboard is on
  const [typeIn, setTypeIn] = useState(0);                  // counts up: the name field takes the cursor
  const [running, setRunning] = useState({});               // { [outlet id]: the power action that runs }
  const [busyAll, setBusyAll] = useState("");               // the PDU whose outlets are being turned on
  const [reading, setReading] = useState(false);
  const drafts = useRef(new Map());                         // names being typed, by outlet
  const { q: text, setQ, focus: toSearch } = useSearch();
  const found = useMemo(() => (map.ready ? findOutlets(map, { q: text, show }) : null), [map, text, show]);
  const hits = useMemo(() => (found ? new Set(found.map(h => h.id)) : null), [found]);
  const pick = useMemo(() => (map.ready ? pickOf(map, focus) : null), [map, focus]);
  const counts = useMemo(() => countOutlets(map), [map]);

  // ── leaving the choice for a filter or a search: the Back that closes it must not bring the old filter back ──
  const holding = useRef(false);
  const [synced, setSynced] = useState(0);
  const clearChoice = useCallback(() => { if (close() === "back") holding.current = true; }, [close]);
  const setShow = useCallback(next => { setQ(""); setFilter(next); if (parsePower(window.location.search).focus) clearChoice(); }, [setQ, clearChoice]);
  usePageSearch({ id: "power", placeholder: "Find outlet, server, owner, PDU", found: text.trim() && found ? found.length : null, onKey: onSearchKey, hold: holding });
  // Closing gives the focus back to the outlet or the PDU that was open, unless it is somewhere else by now.
  const closeBand = useCallback(() => {
    const at = document.activeElement;
    if (at === document.body || at?.closest(".pw-dock")) focusAt(focus);
    close();
  }, [close, focus]);
  const typed = useRef(text);
  useEffect(() => {
    if (text === typed.current) return;
    typed.current = text;
    setAt(0);
    if (!text.trim()) return;
    setFilter("");
    if (focus) clearChoice();
  }, [text]);                                               // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (elsewhere()) return;
    const next = powerSearch(window.location.search, { show, q: text });
    if (next !== window.location.search) write("replaceState", window.history.state, next);
  }, [show, text, synced]);
  useEffect(() => {
    const onPop = () => {
      if (elsewhere()) return;
      const here = parsePower(window.location.search);
      setFocus(here.focus);
      if (holding.current) { holding.current = false; setSynced(n => n + 1); } else setFilter(here.show);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setFocus]);

  // Phone: what is chosen stays visible above the sheet (power.css keeps the room for it), and after the sheet is closed
  // the page stays there: the browser's own Back would scroll to where the first outlet was tapped.
  const lookedAt = useRef("");
  useEffect(() => {
    const id = focus || lookedAt.current;
    lookedAt.current = focus;
    if (!phone || !id) return undefined;
    const timer = setTimeout(() => placeOf(id)?.scrollIntoView({ block: "nearest" }), focus ? 0 : 60);
    return () => clearTimeout(timer);
  }, [phone, focus, map.ready]);

  // The keyboard follows what took the place of the button it was on: into the maintenance view or a filter's list, and
  // back to the button that belongs to it.
  const view = pick ? (pick.kind === "maintenance" ? "maintenance" : "chosen") : found ? `show-${show}` : "";
  const viewed = useRef(null);
  useEffect(() => {
    if (!map.ready) return;
    const from = viewed.current;
    viewed.current = view;
    if (from == null || from === view || document.activeElement !== document.body) return;       // null: the page has only just opened
    const to = view === "maintenance" ? ".pw-mrow button" : view.startsWith("show-") ? ".pw-all button" : view ? "" : from === "maintenance" ? "[data-action=history]" : from.startsWith("show-") ? `[data-filter="${from.slice(5)}"]` : "";
    if (to) document.querySelector(to)?.focus({ preventScroll: true });
  }, [view, map.ready]);

  // mouse: a click on an outlet without a name puts the cursor into its name field; the arrow keys only look. key: Enter
  // on the outlet that is chosen already goes on to the band (its name field, else its first button).
  const select = useCallback((next, { mouse = false, key = false } = {}) => {
    typed.current = "";
    setQ("");
    if (next !== focus) choose(next);
    if (mouse && !phone) setTypeIn(n => n + 1); else setTypeIn(0);
    if (key && next === focus) document.querySelector(".pw-dock :is(#pw-name, .d-rail .k-btn)")?.focus();
    // Chosen from a list that is gone now: the keyboard goes on from the outlet itself.
    else requestAnimationFrame(() => { if (document.activeElement === document.body) focusAt(next); });
  }, [focus, choose, setQ, phone]);

  // ── the keyboard: the arrows walk the outlets, Enter goes to the name, Escape goes back one step ──
  function onSearchKey(e) {
    if (e.key === "Escape") { e.preventDefault(); if (text) setQ(""); else e.currentTarget.blur(); return true; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && found?.length) { e.preventDefault(); setAt(i => Math.max(0, Math.min(found.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))); return true; }
    if (e.key === "Enter" && found?.length) { e.preventDefault(); e.currentTarget.blur(); select(found[Math.min(at, found.length - 1)].id); return true; }
    return false;
  }
  const keys = useRef(null);
  keys.current = e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || otherModalOpen(null) || document.querySelector(".k-pop")) return;
    if (/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key) && !phone && (e.target === document.body || e.target.id === "pw-name" || e.target.closest?.("[data-pdus]"))) {
      const cell = e.target.closest?.("[data-o]")?.dataset.o, from = pick?.pdu ? pick : cell ? pickOf(map, cell) : null;
      const next = stepOutlet(map, from?.pdu ? { pduId: from.pdu.id, n: from.o?.n } : null, e.key);
      if (!next) return;
      e.preventDefault();
      const id = outletId(next.pduId, next.n);
      select(id);
      focusAt(id, false);                     // at once: the next key may come before the next frame
    } else if (e.key === "Escape") {
      if (focus) closeBand(); else if (show) setShow(""); else return;
      e.preventDefault();
    }
  };
  useEffect(() => {
    const onKey = e => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── what is done here ── An outlet is switched after a question that names it and reads it again (outletConfirm.js).
  async function power(pdu, o, action) {
    const id = outletId(pdu.id, o.n), name = outletName(o, map.byKey.get(o.serverKey));
    const accepted = await confirm(outletQuestion({ device: pdu.device, shown: pdu.status, before: data.pduStatuses?.[pdu.id], number: o.n, action, ssh: sshNote(lab), reread: () => api.getPduStatus(pdu.id) }));
    if (!accepted) return;
    setRunning(r => ({ ...r, [id]: action }));
    try {
      const result = await act.app.outletAction(pdu.device, o.n, action, true);
      act.toast(result?.ok === false ? result.error : `${pdu.name} outlet ${o.n}${name ? ` (${name})` : ""} is ${action === "cycle" ? "cycled" : action}.`, { tone: result?.ok === false ? "error" : "ok" });
    } finally { setRunning(({ [id]: _, ...rest }) => rest); }
  }
  const guards = useRef(null);
  guards.current = id => (!can.operate ? NEEDS_OPERATOR : data.maintenance?.pdus?.[id] ? "The PDU is in maintenance now" : "");
  async function turnOnAll(pdu) {
    const numbers = outletsToTurnOn(pdu.status);
    const accepted = await confirm(turnOnAllQuestion({ device: pdu.device, status: pdu.status, numbers, reread: () => api.getPduStatus(pdu.id), blocked: () => guards.current(pdu.id) }));
    if (!accepted) return;
    setBusyAll(pdu.id);
    try {
      const results = await act.app.turnOnAll(pdu.device, numbers);
      if (!results?.length) return;
      const said = turnOnAllSummary(pdu.device, pdu.status, results);
      act.toast(said.text, { tone: said.tone === "error" ? "error" : "ok" });
    } finally { setBusyAll(""); }
  }
  async function copyLink(id, name) {
    const link = `${window.location.origin}/${focusSearch("?tab=power", id)}`;
    act.toast(await copyText(link) ? `Copied the link to ${name}.` : `The browser did not allow copying. The link: ${link}`, { timeout: 8000 });
  }
  async function refresh() { setReading(true); try { await act.app.refresh(); } finally { setReading(false); } }

  // ── the page ──
  if (!map.ready || !map.pdus.length) return <Page title="Power" name="power" className="pw pw-wait">
    {!map.ready && errors.locations ? <div role="alert" className="k-note" data-tone="bad">The lab could not be read: {errors.locations} <Btn size="sm" onClick={() => lab.reload()}>Try again</Btn></div>
      : !map.ready || map.known.devices === false ? <p role="status" className="k-empty">Reading the PDUs</p>
      : <div className="k-empty"><p>There is no PDU in Lab Manager yet.</p>{can.admin ? <Btn kind="go" icon="plus" onClick={() => act.goTo("inventory", { params: { type: "pdu" } })}>Add a PDU in Equipment</Btn> : <p>An Admin can add one in Equipment.</p>}</div>}
  </Page>;

  const missed = unreadText(errors, ["locations", "monitoring", "owners"]);      // what this page shows beside the readings
  const more = () => [
    { id: MAINTENANCE, label: "Maintenance of the PDUs", icon: "tool", onSelect: () => select(MAINTENANCE) },
    { id: "equipment", label: can.admin ? "Add, edit or remove a PDU" : "PDUs in Equipment", icon: "plug", href: "/?tab=inventory&type=pdu", onSelect: () => act.goTo("inventory", { params: { type: "pdu" } }) },
    { id: "map", label: "PDUs on the map", icon: "map", href: "/?tab=lab", onSelect: () => act.goTo("lab") },
  ];
  const tools = <>
    <div className="pw-filters" role="group" aria-label="Show only">{FILTERS.map(f => <Toggle key={f.key} on={show === f.key} tone={counts[f.key] ? f.tone : null} data-filter={f.key} disabled={!counts[f.key] && show !== f.key} onClick={() => setShow(show === f.key ? "" : f.key)}><span><b>{counts[f.key] ?? "–"}</b> {f.word}</span></Toggle>)}</div>
    <Updated at={lastUpdated} className="pw-updated"/>
    <IconBtn size="sm" icon="cycle" label="Read the PDUs again" disabled={reading} onClick={refresh}/>
    <MenuBtn size="sm" icon="more" square label="Maintenance and equipment" items={more}/>
  </>;
  return <Page title="Power" name="power" note={whole(totalText(map))} tools={tools} className={cx("pw", !!pick && "is-open", !!found && !pick && "is-finding")}>
    {missed && <div role="alert" className="k-note pw-note" data-tone="warn"><p>{missed}</p><Btn size="xs" onClick={() => lab.reload()}>Try again</Btn></div>}
    <PowerStrips map={map} pick={pick} hits={hits} running={running} phone={phone} onPick={select}/>
    <PowerBand pick={pick} found={pick ? null : found} at={at} q={text} show={show} map={map} lab={lab} running={running} busyAll={busyAll} drafts={drafts} typeIn={typeIn} phone={phone} maintenanceError={maintenanceError}
      select={select} setShow={setShow} clearSearch={() => { setQ(""); if (!phone) toSearch(); }} onClose={() => { if (pick || focus) closeBand(); else setShow(""); }} power={power} turnOnAll={turnOnAll} copyLink={copyLink}/>
  </Page>;
}
