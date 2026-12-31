import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TWIN_ENABLED } from "../twinLinks.js";
import { useAccounts } from "../accounts.jsx";
import { useRemovedServers } from "../removedServers.jsx";
import { useEngineers } from "../engineers.jsx";
import { api, errorMessage } from "../api/client.js";
import { loadLayout } from "../api/layout.js";
import { loadTwinData } from "../api/twinData.js";
import { serverUseApi } from "../api/serverUse.js";
import { serverImagesApi } from "../api/serverImages.js";
import { assignmentsApi } from "../api/assignments.js";
import { loadShelves, placeConflicts, shelvesAvailable, unavailableShelves } from "../api/shelves.js";
import { useLiveReload } from "../api/useLiveReload.js";
import { setStorageRacks, storageRacksFromDevices } from "../components/racks/floors.js";
import { buildLabIndex } from "../lab/labIndex.js";
import { serverList } from "../server/serverRecord.js";
import { useServerPower } from "../server/useServerPower.js";
import ServerWindow from "../server/ServerWindow.jsx";
import DeviceWindow from "../devices/DeviceWindow.jsx";
import RackWindow from "../devices/RackWindow.jsx";
import UnitWindow from "../units/UnitWindow.jsx";
import CoolingWindow from "../units/CoolingWindow.jsx";
import TwinItemWindow from "../lab/TwinItemWindow.jsx";
import DeleteDialog from "../lab/DeleteDialog.jsx";
import AddServerDialog from "../server/lazyAddServerDialog.js";
import { LabWindowContext, useLabData, useLabWindow } from "./labWindowContext.js";
import { answerOrder } from "./answerOrder.js";
import { ADD_SERVER_KIND, addServerSearch, addServerTarget, isDocked, legacyViewTarget, parseAddServer, parseWindow, sameWindow, windowHref, windowId,
  windowTarget } from "./windowUrl.js";
import "./window.css";

export { useLabData, useLabWindow };

// The stores the windows read, the change-feed domains that reload each, and how each is read (all Viewer reads).
// Layout-file stores keep { data, etag } (the ETag is a later save's If-Match).
const STORES = {
  locations: { domains: ["layout", "devices", "removed", "monitoring"], load: () => api.getLocations() },
  rackItems: { domains: ["inventory"], load: () => loadLayout("/api/rack-items") },
  owners: { domains: ["owners"], load: async () => (await loadLayout("/api/opt-owners")).data },
  switches: { domains: ["layout"], load: () => loadLayout("/api/switch-assignments") },
  rackOrder: { domains: ["layout"], load: async () => (await loadLayout("/api/rack-positions")).data },      // of two servers on one floor, the first here stands for it
  monitoring: { domains: ["monitoring"], load: async () => (await loadLayout("/api/monitoring")).data },
  chillers: { domains: ["inventory"], load: () => loadLayout("/api/chillers") },
  twin: { domains: ["twin"], load: () => loadTwinData() },
  // v3 shelves (CONTRACT.md §11). Asked only when /locations says the backend has the map (shelves_revision), so an
  // older backend never gets the request; without it: unavailableShelves(). Before /locations: not yet (undefined).
  shelves: { domains: ["devices", "layout"], load: ({ locations }) => (locations == null ? Promise.resolve(undefined)
    : shelvesAvailable(locations) ? loadShelves() : Promise.resolve(unavailableShelves())) },
  // Who uses the servers over SSH, an option that is off until an Admin turns it on. The list follows the servers and their
  // addresses.
  use: { domains: ["use", "devices", "removed", "monitoring"], load: () => serverUseApi.get() },
  assigned: { domains: ["owners", "devices", "removed"], load: () => assignmentsApi.get() },      // which servers were given to an engineer
  images: { domains: ["use", "owners"], load: () => serverImagesApi.get() },      // the PXE image of every server, whom it is assigned to, the PXE menu and the burns; also when the servers themselves change (labKey)
};
const ALL = Object.keys(STORES);
const LEGACY = ALL.filter(name => !["use", "images"].includes(name)), NO_USE = { enabled: false, can_check: false, servers: {} };      // without accounts Lab Manager signs in to no server
const SERVERS_ONLY = ["locations"];
const SHELVES_ONLY = ["locations", "shelves"];
const LIVE_DOMAINS = ["layout", "inventory", "owners", "devices", "removed", "monitoring", "twin", "use"];
const UNDO_MS = 15000, NOTE_MS = 7000;       // how long a message with an Undo stays, and a plain confirmation; an error stays until it is dismissed
const AGAIN_MS = 15000;                      // a list that could not be read is asked for again
const USE_MS = 5 * 60000;

// The window an address and its history entry name: an old PDU / KVM detail entry ({ view: { kind: "pdu", id } }),
// else ?srv= / ?open=.
const locationTarget = () => legacyViewTarget(window.history.state) || parseWindow(window.location.search);
const withoutConsole = state => { const { kvmConsole, labWindow, ...rest } = state && typeof state === "object" ? state : {}; return rest; };

// The one place every lab window lives (v2 §I). Mounted once by App around the page; it renders the open window, the
// dialogs it opens (power, delete), and the toasts. Props from App:
//   devices, pduStatuses, kvmStatuses, maintenance   App's own data (one copy for the whole page)
//   devicesRead   the list of PDUs, KVMs and racks was read once; until then an empty list says nothing
//   app      { goTo(tab, target), outletAction(device, n, action, confirmed), turnOnAll(device, numbers),
//              openMaintenance(mode, pduId), saveLabels(id, labels, revision), markKvmFree(id),
//              openConsole(deviceId, port), switchFeeds(targets, action, opts), refresh() }
//   apiRef   App's handle: apiRef.current = { open, openServer, close, current, openAddServer, toast }
//   onWindowChange(target | null)   App's assistant context
//   dock     the Lab page is shown: a server, a PDU or KVM, a rack and a floor are its selection (the details band shows
//            them, windowUrl.js isDocked), not a window over the page. value.docked says so for the open target.
export function LabWindowProvider({ children, devices = [], devicesRead = true, pduStatuses = {}, kvmStatuses = {}, maintenance = null, app = {}, apiRef = null, onWindowChange = null, dock = false }) {
  const { canOperate, canAdmin, mode } = useAccounts();
  const removed = useRemovedServers();
  const directory = useEngineers();
  const appRef = useRef(app);
  appRef.current = app;
  const changeRef = useRef(onWindowChange);
  changeRef.current = onWindowChange;

  // ── which window is open: the address is the truth (Back / Forward, a shared link, a reload) ──
  const [current, setCurrent] = useState(locationTarget);
  const currentRef = useRef(current);
  currentRef.current = current;
  const seq = useRef(0);
  const lastSearch = useRef(window.location.search);
  const openAddServerRef = useRef(null);       // act.openAddServer, for open() (declared below)
  // A Back that close() started and that has not arrived yet: { next } (what open() was asked for meanwhile, or null).
  // A second history.back() in that time would leave the page, or the site.
  const leaving = useRef(null);
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const adopt = useCallback(next => {
    const prev = currentRef.current;
    if (prev && next && sameWindow(prev, next) && prev.sec === next.sec && prev.port === next.port && prev.unit === next.unit && prev.outlet === next.outlet) return;
    currentRef.current = next;
    setCurrent(next);
  }, []);
  const sync = useCallback(() => {
    const legacy = legacyViewTarget(window.history.state);
    if (legacy) {
      // An entry written before windows existed (or by an old bundle): its address names the device window from now on.
      window.history.replaceState({ ...withoutConsole(window.history.state), view: { kind: "dashboard" }, kvmConsole: window.history.state?.kvmConsole },
        "", windowHref(window.location.href, legacy));
    }
    lastSearch.current = window.location.search;
    adopt(legacy || parseWindow(window.location.search));
  }, [adopt]);
  useEffect(() => {
    if (legacyViewTarget(window.history.state)) sync();
    const onPop = () => {
      const next = leaving.current?.next;
      leaving.current = null;
      sync();
      if (next) openRef.current(...next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [sync]);
  // navigate() and selectRack() change the address with pushState (no event): read it after every render of the page.
  useEffect(() => { if (window.location.search !== lastSearch.current) sync(); });

  const open = useCallback((target, { replace = false } = {}) => {
    // The twin's "Add server here" ({ kind: "add-server", rack, shelf }, twinOpenRequest) is the add-server dialog.
    if (target?.kind === ADD_SERVER_KIND) { openAddServerRef.current?.(target); return; }
    const clean = windowTarget(target?.kind, target?.id, target?.sec, target?.port, target?.outlet, target?.unit);
    if (!clean) return;
    if (leaving.current) { leaving.current.next = [target, { replace }]; return; }      // opened when the Back has arrived
    // On the Lab page the first selection is a history step and the next ones replace it, so Back clears the selection
    // (or leaves the page) instead of walking through every server that was looked at.
    if (dockRef.current && isDocked(clean) && isDocked(currentRef.current)) replace = true;
    const full = { ...clean, ...(target.moveTo ? { moveTo: target.moveTo } : {}), ...(target.swapWith ? { swapWith: target.swapWith } : {}) };
    const href = windowHref(window.location.href, clean);
    const state = withoutConsole(window.history.state);
    if (legacyViewTarget(state)) state.view = { kind: "dashboard" };
    const mine = window.history.state?.labWindow;
    if (replace && mine) {
      window.history.replaceState({ ...state, labWindow: mine }, "", href);
    } else if (replace) {
      window.history.replaceState(state, "", href);
    } else {
      const token = `${windowId(clean)}#${++seq.current}`;
      window.history.pushState({ ...state, labWindow: token }, "", href);
    }
    lastSearch.current = window.location.search;
    // At once, not with the next render: a scanner's Enter selects and types on in the same moment.
    currentRef.current = full;
    setCurrent(full);
  }, []);
  const openRef = useRef(open);
  openRef.current = open;
  const openServer = useCallback((key, { sec, moveTo, swapWith, replace } = {}) => open({ kind: "server", id: key, sec, moveTo, swapWith }, { replace }), [open]);
  // -> "back" (the history step of the window is left; popstate → sync) or "replaced" (it had none of its own).
  const close = useCallback(() => {
    if (leaving.current) { leaving.current.next = null; return "back"; }
    const token = window.history.state?.labWindow;
    if (token) {           // the step of this window, also after the page was loaded again
      const mine = leaving.current = { next: null };
      setTimeout(() => { if (leaving.current === mine) leaving.current = null; }, 3000);   // a Back that never arrives must not block the page
      window.history.back();
      return "back";
    }
    const { labWindow, ...state } = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
    window.history.replaceState(state, "", windowHref(window.location.href, null));
    lastSearch.current = window.location.search;
    currentRef.current = null;
    setCurrent(null);
    return "replaced";
  }, []);
  // Show on the map: the Lab page with the place selected. target: what to select ({ kind: "floor", id } for a unit);
  // without one, the window that is open now (a server becomes the selection), else the rack.
  const showOnRacks = useCallback((rack, target = null) => {
    const shown = target || (currentRef.current && isDocked({ kind: currentRef.current.kind }) ? { kind: currentRef.current.kind, id: currentRef.current.id } : null)
      || (rack ? { kind: "rack", id: rack } : null);
    appRef.current.goTo?.("lab", shown ? { target: shown } : undefined);
  }, []);

  useEffect(() => { changeRef.current?.(current); }, [current]);

  // ── the add-server dialog (v3 §7.1): act.openAddServer, ?add=server, the twin's add-server target ──
  // adding: { rack, shelf, seat?, name?, seq, onAdded } | null. Shown to Operators and Admins only.
  const [adding, setAdding] = useState(null);
  const addSeq = useRef(0);
  const openAddServer = useCallback((target = {}, { onAdded = null } = {}) => {
    const { kind, ...clean } = addServerTarget(target || {});
    setAdding({ ...clean, seq: ++addSeq.current, onAdded: typeof onAdded === "function" ? onAdded : null });
  }, []);
  openAddServerRef.current = openAddServer;
  // ?add=server[&rack=R][&shelf=N]: opened once per address that names it; closing drops add= and shelf= from it.
  const addUrlSeen = useRef(null);
  const readAddUrl = useCallback(() => {
    const search = window.location.search;
    const asked = parseAddServer(search);
    if (!asked) { if (addUrlSeen.current) setAdding(null); addUrlSeen.current = null; return; }      // Back from the address that opened it
    if (addUrlSeen.current === search) return;
    addUrlSeen.current = search;
    openAddServer(asked);
  }, [openAddServer]);
  const closeAddServer = useCallback(() => {
    setAdding(null);
    if (!parseAddServer(window.location.search)) return;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${addServerSearch(window.location.search, null)}${window.location.hash}`);
    addUrlSeen.current = null;
    lastSearch.current = window.location.search;
  }, []);
  // A Viewer gets no add-server dialog (the backend answers 403 anyway): the request is dropped.
  useEffect(() => { if (adding && !canOperate) closeAddServer(); }, [adding, canOperate, closeAddServer]);
  useEffect(() => {
    readAddUrl();
    window.addEventListener("popstate", readAddUrl);
    return () => window.removeEventListener("popstate", readAddUrl);
  }, [readAddUrl]);
  // navigate() changes the address without an event: read it after every render, as sync() does for windows.
  useEffect(() => { if (window.location.search !== addUrlSeen.current && parseAddServer(window.location.search)) readAddUrl(); });

  // ── the shared data: loaded while a window is open or a component asks for it (useLabData) ──
  const [interest, setInterest] = useState({ servers: 0, shelves: 0, all: 0 });
  const want = useCallback(level => {
    const k = level === "servers" ? "servers" : level === "shelves" ? "shelves" : "all";
    setInterest(i => ({ ...i, [k]: i[k] + 1 }));
    return () => setInterest(i => ({ ...i, [k]: i[k] - 1 }));
  }, []);
  const all = mode === "accounts" ? ALL : LEGACY;
  const wanted = current || interest.all > 0 ? all
    : interest.shelves > 0 || adding ? SHELVES_ONLY
    : interest.servers > 0 ? SERVERS_ONLY : [];
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const [stores, setStores] = useState({});
  const storesRef = useRef(stores);
  storesRef.current = stores;
  const [errors, setErrors] = useState({});
  const refused = useRef({});                  // { [list]: true } where the server said no (4xx), not that it could not answer
  const [order] = useState(answerOrder);
  const loadStore = useCallback(async (name, held = null) => {      // held: a list that keeps the answer, for a reload that shows all of them at once
    const turn = order.ask(name);
    try {
      const value = await STORES[name].load({ locations: storesRef.current.locations ?? null });
      if (value === undefined) return;   // shelves before /locations: read again once it has loaded (below)
      const show = () => {
        if (!order.take(name, turn)) return;
        setStores(s => ({ ...s, [name]: value }));
        setErrors(e => { if (!(name in e)) return e; const next = { ...e }; delete next[name]; return next; });
      };
      if (held) held.push(show); else show();
    } catch (e) {
      if (!order.latest(name, turn)) return;
      refused.current = { ...refused.current, [name]: e?.status >= 400 && e.status < 500 };
      setErrors(er => ({ ...er, [name]: errorMessage(e) }));
    }
  }, []);
  // What could not be read is asked for again by itself while the page is in sight; what was refused is not.
  const failed = Object.keys(errors).filter(name => !refused.current[name]).join(",");
  useEffect(() => {
    if (!failed) return undefined;
    const timer = setInterval(() => { if (!document.hidden) for (const name of failed.split(",")) if (wantedRef.current.includes(name)) loadStore(name); }, AGAIN_MS);
    return () => clearInterval(timer);
  }, [failed, loadStore]);
  const wantedKey = wanted.join(",");
  useEffect(() => { for (const name of wanted) if (name !== "shelves") loadStore(name); }, [wantedKey, loadStore]);
  // The shelf map follows /locations: read once /locations has loaded, and again when it starts or stops naming
  // shelves_revision (an upgrade while the page is open). The change feed reloads it with the others (reload).
  const shelvesSupport = stores.locations == null ? "unknown" : shelvesAvailable(stores.locations) ? "yes" : "no";
  const shelvesWanted = wanted.includes("shelves");
  useEffect(() => { if (shelvesWanted && shelvesSupport !== "unknown") loadStore("shelves"); }, [wantedKey, shelvesWanted, shelvesSupport, loadStore]);
  // together: nothing of it is shown before the last answer has come, so that what the caller does next (a rename moves the
  // window to the new name) lands in the same render.
  const reload = useCallback(async (domains = null, { together = false } = {}) => {
    const useOff = storesRef.current.use?.enabled === false;      // then only the option itself can change it, not each new ping
    const names = wantedRef.current.filter(name => !domains || (name === "use" && useOff ? ["use"] : STORES[name].domains).some(d => domains.includes(d)));
    const held = together ? [] : null;
    await Promise.all(names.map(name => loadStore(name, held)));
    held?.forEach(show => show());
  }, [loadStore]);
  const live = useLiveReload(LIVE_DOMAINS, domains => reload(domains));
  // A reading of the SSH use gets old while nothing changes, which the change feed does not tell: it is asked for again.
  const useOn = wanted.includes("use") && stores.use?.enabled === true;
  useEffect(() => {
    if (!useOn) return undefined;
    const timer = setInterval(() => { if (!document.hidden) loadStore("use"); }, USE_MS);
    return () => clearInterval(timer);
  }, [useOn, loadStore]);
  // Storage racks (16 shelves) by the rack's type, also when Racks was never opened (floors.js).
  useEffect(() => { setStorageRacks(storageRacksFromDevices(devices)); }, [devices]);

  const data = useMemo(() => ({
    devices, devicesRead, pduStatuses, kvmStatuses, maintenance,
    locations: stores.locations ?? null,
    rackItems: stores.rackItems?.data ?? null,
    owners: stores.owners ?? null,
    assigned: stores.assigned ?? null,
    images: mode === "accounts" ? stores.images ?? null : undefined,      // null: not read yet; without accounts there are none
    switches: stores.switches?.data ?? null,
    rackOrder: stores.rackOrder ?? null,
    monitoring: stores.monitoring ?? null,
    chillers: stores.chillers?.data ?? null,
    twin: stores.twin ?? null,
    shelves: stores.shelves ?? null,
    use: mode === "accounts" ? (stores.use ? { ...stores.use, timeZone: stores.monitoring?.timezone } : null) : NO_USE,      // timeZone: the lab's, for "since 08:44" in a question
    removed: removed?.data ?? null,
    hidden: removed?.hidden ?? new Set(),
    engineers: directory?.engineers ?? null,
    etags: { rackItems: stores.rackItems?.etag ?? null, switches: stores.switches?.etag ?? null, chillers: stores.chillers?.etag ?? null,
      twin: stores.twin?.etag ?? null, removed: removed?.etag ?? null },
  }), [devices, devicesRead, pduStatuses, kvmStatuses, maintenance, stores, mode, removed?.data, removed?.hidden, removed?.etag, directory?.engineers]);
  const role = canAdmin ? "admin" : canOperate ? "operator" : "viewer";
  const full = wanted === all;
  const index = useMemo(() => (full ? buildLabIndex(data, role, { twin: TWIN_ENABLED }) : null), [full, data, role]);
  const servers = useMemo(() => serverList(stores.locations, { hidden: removed?.hidden, admin: !!canAdmin }), [stores.locations, removed?.hidden, canAdmin]);
  // Which servers there are, their names and addresses: only then is there another list of PXE images. Not each time an outlet or a
  // floor changes, which every open page would ask for at once.
  const labKey = useMemo(() => (stores.locations && stores.monitoring ? JSON.stringify([servers.map(s => s.key), (stores.monitoring.targets || []).map(t => [t.id, t.name, t.host])]) : ""), [servers, stores.locations, stores.monitoring]);
  const labSeen = useRef("");
  useEffect(() => {
    const before = labSeen.current;
    if (labKey) labSeen.current = labKey;
    if (before && labKey && before !== labKey && wantedRef.current.includes("images")) loadStore("images");
  }, [labKey, loadStore]);
  const can = useMemo(() => ({ operate: !!canOperate, admin: !!canAdmin }), [canOperate, canAdmin]);

  // ── toasts and the "Last change" panel: kept here so a result outlives its window ──
  const [toasts, setToasts] = useState([]);
  const toastSeq = useRef(0);
  // which: its id, or what it is about ("delete:<batch>") when that was undone somewhere else and its Undo has nothing left to do.
  const dismissToast = useCallback(which => setToasts(list => list.filter(t => t.id !== which && t.about !== which)), []);
  // A plain confirmation makes room for the next message; one with an Undo stays until its time is over, an error until it
  // is dismissed: somebody who looked away still sees that the switch failed.
  const toast = useCallback((text, { undo = null, tone = "ok", about = "", timeout = tone === "error" ? 0 : undo ? UNDO_MS : NOTE_MS } = {}) => {
    const id = ++toastSeq.current;
    setToasts(list => [...list.filter(t => t.undo || t.tone === "error").slice(-2), { id, text, undo, tone, about }]);
    if (timeout) setTimeout(() => dismissToast(id), timeout);
    return id;
  }, [dismissToast]);
  const [changes, setChanges] = useState({});
  const showResult = useCallback((key, result) => setChanges(c => ({ ...c, [key]: result })), []);
  const lastChange = useCallback(key => changes[key] || null, [changes]);
  const dismissLastChange = useCallback(key => setChanges(c => { const next = { ...c }; delete next[key]; return next; }), []);

  // ── dialogs a window opens: its own (act.openDialog) and the shared delete and power dialogs ──
  // A dialog belongs to the window it was opened in (at; open() may have been asked for that one a moment ago). It goes with
  // that window, and Back does not bring it up again over another one.
  const [asked, setAsked] = useState(null), shownId = windowId(current);
  const openDialog = useCallback((type, props = {}) => setAsked({ type, ...props, at: windowId(leaving.current?.next?.[0] || currentRef.current) }), []);
  const closeDialog = useCallback(() => setAsked(null), []);
  useEffect(() => { setAsked(d => (d && d.at !== shownId ? null : d)); }, [shownId]);
  const dialog = asked?.at === shownId ? asked : null;
  const [deleting, setDeleting] = useState(null);
  const openDelete = useCallback((targets, { options = null, onDone = null } = {}) => {
    const list = (Array.isArray(targets) ? targets : [targets]).filter(t => t && t.kind && t.id != null);
    if (list.length) setDeleting({ targets: list, options, onDone });
  }, []);
  // v3: a server whose name is on outlets of two shelf seats has whole-server power off (spec §7.11).
  const conflicts = useMemo(() => placeConflicts(stores.locations, stores.shelves), [stores.locations, stores.shelves]);
  const power = useServerPower({ devices, pduStatuses, maintenance, canOperate, toast, conflicts,
    switchFeeds: (...args) => appRef.current.switchFeeds?.(...args) });
  const powerApi = useMemo(() => ({ enabled: power.enabled, groupFor: power.groupFor, pending: power.pending, request: power.request, blocked: power.blocked }),
    [power.enabled, power.groupFor, power.pending, power.request, power.blocked]);

  const act = useMemo(() => ({
    open, openServer, close, openDelete, openDialog, closeDialog, toast, dismissToast, showResult, showOnRacks, openAddServer,
    during: live.during, reload,
    goTo: (tab, target) => appRef.current.goTo?.(tab, target),
    showIn3d: ref => appRef.current.goTo?.("twin", { ref }),
    power: powerApi,
    app: {
      outletAction: (...a) => appRef.current.outletAction?.(...a),
      turnOnAll: (...a) => appRef.current.turnOnAll?.(...a),
      openMaintenance: (...a) => appRef.current.openMaintenance?.(...a),
      saveLabels: (...a) => appRef.current.saveLabels?.(...a),
      markKvmFree: (...a) => appRef.current.markKvmFree?.(...a),
      openConsole: (...a) => appRef.current.openConsole?.(...a),
      switchFeeds: (...a) => appRef.current.switchFeeds?.(...a),
      refresh: (...a) => appRef.current.refresh?.(...a),
    },
  }), [open, openServer, close, openDelete, openDialog, closeDialog, toast, dismissToast, showResult, showOnRacks, openAddServer, live.during, reload, powerApi]);

  if (apiRef) apiRef.current = { open, openServer, close, current, openAddServer, toast };

  const docked = !!current && (current.kind === "floor" || (dock && isDocked(current)));
  const value = useMemo(() => ({
    open, openServer, close, current, docked, index, twin: stores.twin ?? null, servers, data, ready: data.locations != null, errors,
    reload, act, can, want, lastChange, dismissLastChange, dialog, closeDialog, mounted: true, openAddServer, adding,
  }), [open, openServer, close, current, docked, index, stores.twin, servers, data, errors, reload, act, can, want, lastChange, dismissLastChange, dialog, closeDialog,
    openAddServer, adding]);

  return <LabWindowContext.Provider value={value}>
    {children}
    {current && !docked && <WindowHost target={current} onClose={close}/>}
    {power.element}
    {deleting && <DeleteDialog targets={deleting.targets} options={deleting.options}
      onClose={() => setDeleting(null)}
      onDone={result => { const done = deleting.onDone; setDeleting(null); done?.(result); reload(); }}/>}
    {adding && can.operate && <AddServerDialog key={adding.seq} rack={adding.rack} u={adding.shelf} name={adding.name ?? ""} onClose={closeAddServer}
        onAdded={result => { const added = adding.onAdded; added?.(result); reload(["devices", "layout"]); }}/>}
    {toasts.length > 0 && <div className="lab-toasts" role="status" aria-live="polite">
      {toasts.map(t => <div key={t.id} className="lab-toast" data-tone={t.tone} role={t.tone === "error" ? "alert" : undefined}>
        <span dir="auto">{t.text}</span>
        {t.undo && <button type="button" className="lab-window-btn" onClick={() => { dismissToast(t.id); t.undo(); }}>Undo</button>}
        <button type="button" className="lab-window-btn" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>×</button>
      </div>)}
    </div>}
  </LabWindowContext.Provider>;
}

// The window registry (v2 §I): one component per kind, keyed by the window so a new one starts clean.
function WindowHost({ target, onClose }) {
  const Windows = { server: ServerWindow, dev: DeviceWindow, rack: RackWindow, unit: UnitWindow, cooling: CoolingWindow, twin: TwinItemWindow };
  const Window = Windows[target.kind];
  return Window ? <Window key={windowId(target)} target={target} onClose={onClose}/> : null;
}

// The page behind a window: hidden from assistive technology and not focusable while a window is open (the header
// stays outside it, so a tab change still works). The Lab page's selection is part of the page, not a window.
// display: contents keeps the page's own layout.
export function WindowBackdrop({ children }) {
  const { current, docked } = useLabWindow();
  const open = !!current && !docked;
  return <div style={{ display: "contents" }} data-window-backdrop="" inert={open ? "" : undefined} aria-hidden={open ? "true" : undefined}>{children}</div>;
}
