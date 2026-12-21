import { useState, useEffect, useMemo, useRef, Fragment } from "react";
import { api, errorMessage } from "./api/client";
import Header, { useTabStripCue } from "./components/Header";
import StatsBar from "./components/StatsBar";
import PduCard from "./components/PduCard";
import KvmCard from "./components/KvmCard";
import InventoryRackCard from "./components/InventoryRackCard";
import { loadRackItems, MAIN_STORAGE } from "./api/inventory";
import { startChangeFeed } from "./api/changes";
import { pollWhileVisible } from "./api/visiblePolling";
import { useDataChanged } from "./api/useDataChanged";
import { useLiveReload } from "./api/useLiveReload";
// Each page loads when it is first shown (components/LazyPart.jsx): a labelled status meanwhile, Try again if it fails.
const DcimView = lazyPart(() => import("./pages/DcimView"), { label: ({ section }) => ({ racks: "Racks", power: "Power", changelog: "the changelog" })[section] || "this page" });
const ManageView = lazyPart(() => import("./pages/ManageView"), { label: "Manage" });
import { LabWindowProvider, WindowBackdrop } from "./window/LabWindowProvider";
import { assistantDetail, twinOpenRequest } from "./window/windowUrl";
const AssistantKeyView = lazyPart(() => import("./pages/AssistantKeyView"), { label: "the AI assistant settings" });
const ScanView = lazyPart(() => import("./pages/ScanView"), { label: "Scan & Track" });
const MonitoringView = lazyPart(() => import("./pages/MonitoringView"), { label: "Ping Monitor" });
import AddDeviceDialog from "./devices/AddDeviceDialog";
import { useConfirm } from "./components/ConfirmDialog";
import { outletQuestion } from "./outletConfirm.js";
import { useAccounts, AccountSettings, UsersView } from "./accounts";
import { EngineersView } from "./engineers";
import InlineKvmConsole from "./components/InlineKvmConsole";
import MaintenanceColumn, { maintenanceStateFor } from "./components/MaintenanceColumn";
import MaintenanceDialog from "./components/MaintenanceDialog";
import WhatsNew from "./components/WhatsNew";
const RemoteInstallView = lazyPart(() => import("./pages/RemoteInstallView"), { label: "Remote install" });
import { pxeApi, errorText as pxeErrorText } from "./api/pxe";
// The floating assistant: nothing visible while it loads (a status for screen readers only).
const AssistantPanel = lazyPart(() => import("./components/assistant/AssistantPanel"), { label: "the lab assistant", look: "quiet" });
import useAssistantUseful from "./components/assistant/useAssistantUseful";
const SshAdmin = lazyPart(() => import("./pages/SshAdmin"), { label: "the SSH settings" });
import { useRemovedServers } from "./removedServers.jsx";
import { withoutRemovedDevice, withoutRemovedStatuses } from "./api/removedServers.js";
import { TWIN_ENABLED, twinSrc, linkedTwinRef, isTwinRef, twinSelectMessage, twinRefToReplay, twinSelectedAddress, TWIN_SELECTED_MESSAGE, TWIN_DATA_CHANGED_MESSAGE, TWIN_HIDDEN_KEEP_MS } from "./twinLinks";
import { lazyPart } from "./components/LazyPart";
// The terminal page (and xterm) loads only when an SSH tab is opened.
const SshTerminal = lazyPart(() => import("./pages/SshTerminal"), { label: "the terminal" });
// The Admin menu (one place, R1): only these sections. Devices, Removed servers, PDU–KVM mapping, Locations and
// Connections are the Manage tab now, and their old addresses land there (retiredAdminSearch).
const ADMIN_SECTIONS = ["users", "engineers", "ssh", "assistant", "help"];
// ?tab=admin&section=<id> opens that Admin sub-page directly (the SSH terminal page links to Admin -> SSH this way).
// "" (no section, or one that is not in the menu): the first section the account can see.
function linkedAdminSection(search) {
  const section = new URLSearchParams(search).get("section");
  return ADMIN_SECTIONS.includes(section) ? section : "";
}
// An old Admin page's address -> the Manage address that replaced it (a search string), or null for any other address.
//   ?tab=admin&section=devices | mapping, ?tab=sync     -> ?tab=inventory&type=pdu,kvm
//   ?tab=admin&section=removed, show=removed            -> ?tab=inventory&show=deleted (Manage shows it to Operators+)
//   ?tab=admin&section=locations, ?tab=locations        -> ?tab=inventory&type=server&show=no-location
//   ?tab=admin&section=connections, ?tab=connections    -> ?tab=inventory&type=server
// Other parameters (a window's srv= or open=, q=) are kept.
function retiredAdminSearch(search) {
  const retired = { devices: { type: "pdu,kvm" }, mapping: { type: "pdu,kvm" }, removed: { show: "deleted" },
    locations: { type: "server", show: "no-location" }, connections: { type: "server" } };
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  const removedList = params.get("show") === "removed" && ["admin", "inventory", "manage"].includes(tab);
  const page = ({ sync: "mapping", locations: "locations", connections: "connections" })[tab]
    || (removedList ? "removed" : tab === "admin" ? params.get("section") : null);
  if (!page || !Object.hasOwn(retired, page)) return null;
  const next = new URLSearchParams({ tab: "inventory", ...retired[page] });
  for (const [name, value] of params) if (!["tab", "section", "type", "show"].includes(name)) next.append(name, value);
  return `?${next.toString().replace(/%2C/gi, ",")}`;
}
// Before the page reads its address: an old Admin page's address is replaced by its Manage address (no history step).
function leaveRetiredAdminPage() {
  const next = retiredAdminSearch(window.location.search);
  if (next != null) window.history.replaceState(window.history.state, "", `${window.location.pathname}${next}${window.location.hash}`);
}
import { dashboardStats } from "./dashboardStats";
const LabDisplay = lazyPart(() => import("./pages/LabDisplay"), { label: "the lab display", look: "screen" });

function LabManagerApp() {
  const { mode: accountMode, canOperate, canAdmin, preferences } = useAccounts();
  // The lab assistant appears only when a language model is connected or assistant actions are on.
  const assistantShown = useAssistantUseful();
  const [devices, setDevices] = useState([]);
  const { hidden: removedHidden } = useRemovedServers();   // removed servers: hidden on the device cards and pages too
  const [pduStatuses, setPduStatuses] = useState({});   // { id: PduStatus }
  const [kvmStatuses, setKvmStatuses] = useState({});   // { id: KvmStatus }
  const kvmStatusesRef = useRef(kvmStatuses);   // the latest readings, for a confirmation that is still open
  kvmStatusesRef.current = kvmStatuses;
  const confirm = useConfirm();
  const [view, setView] = useState({ kind: "dashboard" });
  // The lab window over the page (window/LabWindowProvider.jsx): its handle, and the window open now (assistant context).
  const labWindowRef = useRef(null);
  const [windowTarget, setWindowTarget] = useState(null);
  const [mainTab, setMainTab] = useState(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    return tab === "dcim" || (tab === "twin" && !TWIN_ENABLED) ? "racks" : tab === "manage" ? "inventory" : tab === "assistant" ? "admin" : ["dashboard", "racks", "inventory", "power", "consoles", "pxe", "scan", "monitoring", "twin", "admin", "changelog", "account", "ssh"].includes(tab) ? tab : preferences.start_page;
  });
  const [pxeConfig, setPxeConfig] = useState(undefined);   // undefined: loading, null: unavailable
  const [pxeConfigError, setPxeConfigError] = useState("");

  const [editMode, setEditMode] = useState(false);
  // onPop reads the tab shown before Back, so Back between a rack and all racks keeps Edit mode.
  const mainTabRef = useRef(null);
  mainTabRef.current = mainTab;
  const [summary, setSummary] = useState("");
  const [version, setVersion] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);
  const [deviceError, setDeviceError] = useState("");
  const [kvmOpenError, setKvmOpenError] = useState("");
  const [inlineConsole, setInlineConsole] = useState(null);   // { deviceId, port, url, name, leaseP }
  const inlineConsoleRef = useRef(null);   // the same console, for the history and pagehide listeners
  const kvmTimers = useRef(new Set());
  const devicesSeq = useRef(0);    // a newer load makes an older device list response stale
  const devicesJson = useRef("");  // unchanged lists keep their array, so status polling is not restarted
  // Rack detail shown on Racks (?rack=); DcimView reads it and reports changes through selectRack.
  const [rackParam, setRackParam] = useState(() => new URLSearchParams(window.location.search).get("rack"));
  const [rackItems, setRackItems] = useState(null);
  const [rackItemsError, setRackItemsError] = useState("");
  const [maintenance, setMaintenance] = useState(null);
  const [maintenanceError, setMaintenanceError] = useState("");
  const [maintenanceDialog, setMaintenanceDialog] = useState(null);   // { mode: "shutdown" | "restore", pduId }
  const maintenanceSeq = useRef(0);
  // The Admin section asked for: AI assistant has its own shareable ?tab= link; the others open from
  // ?tab=admin&section=<id>. "" or a section this account cannot see shows the first one it can (adminPage).
  const [adminSection, setAdminSection] = useState(() => ({ assistant: "assistant" })[new URLSearchParams(location.search).get("tab")] || linkedAdminSection(location.search));
  // The 3D twin iframe: mounted when the Twin tab opens, then kept, hidden, for TWIN_HIDDEN_KEEP_MS on the other tabs,
  // so a tab switch or "Show in 3D" does not reload it (hidden, the twin pauses itself: no rendering, no polling). Then
  // it is removed (its WebGL scene would keep the memory) and the next visit loads it again, on the address's ?select=.
  // "Show in 3D" (goTo("twin", { ref })) loads it with ?select=<ref> while it has not loaded, and posts
  // { type: "twin:select", ref } to the loaded twin (same origin only) once the Twin tab shows it again.
  const [twinFrameSrc, setTwinFrameSrc] = useState(() => (TWIN_ENABLED && new URLSearchParams(location.search).get("tab") === "twin" ? twinSrc(linkedTwinRef(location.search)) : null));
  const [twinPost, setTwinPost] = useState(null);   // { ref } for the loaded twin, posted when the Twin tab shows it
  const twinFrameRef = useRef(null);
  const twinLoadedRef = useRef(false);
  // The ref last handed to the twin (in its src or a message), so Back / Forward can tell whether the twin has it.
  const twinRefRef = useRef(linkedTwinRef(location.search));
  // "Show in 3D" moves keyboard focus to the twin once the Twin tab shows it (its button is gone with the Racks page).
  const twinFocusRef = useRef(false);
  function showInTwin(ref) {
    twinRefRef.current = ref;
    if (twinLoadedRef.current && twinFrameRef.current?.contentWindow) setTwinPost({ ref });
    else { twinLoadedRef.current = false; setTwinFrameSrc(twinSrc(ref)); }
  }
  function twinFrameLoaded(event) {
    twinLoadedRef.current = true;
    // The twin loading again (a reload or a new src): a "Show in 3D" meanwhile goes into its address instead.
    try { event.currentTarget.contentWindow.addEventListener("pagehide", () => { twinLoadedRef.current = false; }); } catch { /* not readable */ }
  }
  function navigate(tab, rack, select) {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    if (rack) url.searchParams.set("rack", rack);
    else url.searchParams.delete("rack");
    if (select) url.searchParams.set("select", select);
    else url.searchParams.delete("select");
    if (tab !== "ssh") url.searchParams.delete("server");
    url.searchParams.delete("section");
    // A tab change closes the lab window and forgets a Racks unit and a highlighted row (window/windowUrl.js).
    for (const name of ["srv", "open", "sec", "item", "focus"]) url.searchParams.delete(name);
    const section = ({ assistant: "assistant" })[tab];
    history.pushState({ tab, view: {kind:"dashboard"}, adminSection: section || adminSection }, "", url);
    setView({kind:"dashboard"}); setMainTab(section ? "admin" : tab); setEditMode(false);
    if (section) setAdminSection(section);
  }
  function navigateAdmin(section) {
    navigate(section === "assistant" ? section : "admin");
    setAdminSection(section);
    history.replaceState({ ...history.state, adminSection: section }, "");
  }
  // PDU and KVM details are device windows now (?open=dev:<id>), over the current tab (the assistant and the cards).
  function openDetail(newView) {
    if (newView?.kind === "pdu" || newView?.kind === "kvm") labWindowRef.current?.open({ kind: "dev", id: newView.id });
  }
  // navigate() plus the rack it wrote to the URL (Header tabs, storage cards, What's new, the assistant).
  // Admin sub-pages keep navigateAdmin(): rackParam is only read on Racks, and every way back there sets it.
  // goTo("twin", { ref }) is "Show in 3D": the Twin tab (?select=<ref> in the address) opens on that rack, server or unit.
  function goTo(tab, target) {
    const { rack, ref } = target && typeof target === "object" ? target : { rack: target };
    if (tab === "twin" && !TWIN_ENABLED) { navigate("racks"); setRackParam(null); return; }   // the 3D twin is switched off
    if (tab === "twin" && isTwinRef(ref)) {
      navigate(tab, undefined, ref);
      setRackParam(null);
      twinFocusRef.current = true;
      showInTwin(ref);
      return;
    }
    navigate(tab, rack);
    setRackParam(rack || null);
  }
  // Opening or leaving a rack detail on Racks: its own history entry, Edit mode stays as it is.
  function selectRack(rack) {
    const next = rack || null;
    if (next === rackParam) return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "racks");
    if (next) url.searchParams.set("rack", next);
    else url.searchParams.delete("rack");
    for (const name of ["srv", "open", "sec", "item", "focus"]) url.searchParams.delete(name);
    history.pushState({ tab: "racks", view: { kind: "dashboard" }, adminSection }, "", url);
    setRackParam(next);
  }

  useEffect(() => {
    const onPop = event => {
      const tab = event.state?.tab || new URLSearchParams(location.search).get("tab") || "dashboard";
      const section = ({ assistant: "assistant" })[tab];
      const nextTab = tab === "dcim" || (tab === "twin" && !TWIN_ENABLED) ? "racks" : tab === "manage" ? "inventory" : section ? "admin" : tab;
      const view = event.state?.view || { kind: "dashboard" };
      // Back / Forward between a rack and all racks stays in Edit mode; anything else leaves it.
      // The open rack itself is re-read from ?rack= by onHistory below.
      const sameRacks = nextTab === "racks" && mainTabRef.current === "racks" && view.kind === "dashboard";
      setView(view);
      setMainTab(nextTab);
      setAdminSection(event.state?.adminSection || section || linkedAdminSection(location.search));
      if (!sameRacks) setEditMode(false);
      // Back / Forward onto a "Show in 3D" address whose ref the twin was not last given: show that one again, so the
      // twin and the address agree (a twin that is not loaded opens on it from its src).
      const replay = nextTab === "twin" && view.kind === "dashboard" ? twinRefToReplay(location.search, twinRefRef.current) : null;
      if (replay) showInTwin(replay);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const twinShown = TWIN_ENABLED && view.kind === "dashboard" && mainTab === "twin";
  // On the Twin tab without a twin (the first visit, or after it was removed): mount it, on the address's ?select=.
  useEffect(() => {
    if (!twinShown || twinFrameSrc) return;
    const ref = linkedTwinRef(location.search);
    twinRefRef.current = ref;
    setTwinFrameSrc(twinSrc(ref));
  }, [twinShown, twinFrameSrc]);
  // Hidden for TWIN_HIDDEN_KEEP_MS (another tab or a detail view): remove the twin; showing it again restarts the wait.
  useEffect(() => {
    if (twinShown || !twinFrameSrc) return;
    const timer = setTimeout(() => {
      twinLoadedRef.current = false;
      twinRefRef.current = null;
      setTwinPost(null);
      setTwinFrameSrc(null);
    }, TWIN_HIDDEN_KEEP_MS);
    return () => clearTimeout(timer);
  }, [twinShown, twinFrameSrc]);
  // After "Show in 3D": focus the twin's frame on screen, so keyboard and screen reader users continue there.
  useEffect(() => {
    if (!twinShown || !twinFrameSrc || !twinFocusRef.current) return;
    twinFocusRef.current = false;
    twinFrameRef.current?.focus();
  }, [twinShown, twinFrameSrc]);
  // The twin reports each selection the user makes in it ({ type: "twin:selected", ref | null }, from its frame, same
  // origin only): the address follows (?select=, replacing the history entry, no new step), so a reload or a copied link
  // opens the twin on it, and Back / Forward know the twin has that ref.
  useEffect(() => {
    const onMessage = event => {
      const frame = twinFrameRef.current;
      if (event.origin !== location.origin || !frame || event.source !== frame.contentWindow || event.data?.type !== TWIN_SELECTED_MESSAGE) return;
      const ref = isTwinRef(event.data.ref) ? event.data.ref : null;
      twinRefRef.current = ref;
      const next = twinSelectedAddress(window.location.href, ref);
      if (next) window.history.replaceState(window.history.state, "", next);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  // The twin asks for a lab window ({ type: "twin:open", target } or v1's "twin:open-server"; a live server's Move…
  // carries moveTo): the same origin and frame checks as twin:selected. The window opens over the Twin tab.
  useEffect(() => {
    const onTwinOpen = event => {
      const frame = twinFrameRef.current;
      if (event.origin !== location.origin || !frame || event.source !== frame.contentWindow) return;
      const request = twinOpenRequest(event.data);
      if (request) labWindowRef.current?.open({ ...request.target, ...(request.moveTo ? { moveTo: request.moveTo } : {}) });
    };
    window.addEventListener("message", onTwinOpen);
    return () => window.removeEventListener("message", onTwinOpen);
  }, []);
  // An old PDU / KVM detail entry in the history (Back / Forward): the window provider opens it as a device window over
  // the entry's tab, so the page under it is the tab itself.
  useEffect(() => { if (view.kind !== "dashboard") setView({ kind: "dashboard" }); }, [view]);
  // A ref for the loaded twin is posted two frames after the Twin tab shows it, so the twin handles it laid out on
  // screen (hidden, it keeps its size and gets no resize). A newer ref before then replaces it.
  useEffect(() => {
    if (!twinShown || !twinPost) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        setTwinPost(null);
        twinFrameRef.current?.contentWindow?.postMessage(twinSelectMessage(twinPost.ref), location.origin);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [twinShown, twinPost]);

  const [filter, setFilter] = useState("all");
  const [rackFilter, setRackFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  // The Admin sub-tabs scroll on a phone: same fade cue and active-tab-in-view as the main tab strip.
  // `loading` is a dependency because the nav first renders after the device list has loaded.
  const subnavRef = useRef(null);
  useTabStripCue(subnavRef, [loading, mainTab, view.kind, adminSection, accountMode, canAdmin, canOperate]);

  // Returns "popup" | "inline" | "denied" | "cancelled" (the assistant's console button shows it), or a promise of one
  // while an IN USE port asks first; other callers ignore it.
  function openKvmConsole(deviceId, portNumber) {
    setKvmOpenError("");
    if (!canOperate) {
      setKvmOpenError("Opening a KVM console needs the Operator or Admin role. This account is read only.");
      return "denied";
    }
    const name = devices.find(device => device.id === deviceId)?.name || "KVM";
    const url = `/api/kvms/${encodeURIComponent(deviceId)}/autologin?port=${encodeURIComponent(portNumber)}`;
    const portOf = statuses => statuses[deviceId]?.ports?.find(p => String(p.number) === String(portNumber));
    // Advisory only: someone else may be working on this port. Cancel opens nothing and marks nothing.
    const port = portOf(kvmStatuses);
    if (!port?.in_use) return launchKvmConsole(deviceId, portNumber, name, openConsolePopup(url));
    const label = port.label?.trim() || `Port ${portNumber}`;
    let popup = null;
    return confirm({
      title: `Open the console of ${label} on ${name}?`, action: "Open anyway", tone: "primary",
      targets: [`${label} (P${portNumber}) on ${name}`],
      impact: `${label} on ${name} is marked IN USE. Someone else may be working on it now.`,
      // The port's server is the target shown: a port relabelled meanwhile (a poll) is a different server.
      revalidate: () => {
        const now = portOf(kvmStatusesRef.current)?.label?.trim();
        return now && now !== label ? `Port ${portNumber} on ${name} is ${now} now, not ${label}. Nothing was opened; open the console again.` : null;
      },
      onAccept: () => { popup = openConsolePopup(url); },
    }).then(accepted => (accepted ? launchKvmConsole(deviceId, portNumber, name, popup) : "cancelled"));
  }

  // Keep window.open inside the click (a confirmation's onAccept is), before any asynchronous request.
  function openConsolePopup(url) {
    let popup = null;
    try { popup = window.open(url, "_blank"); } catch {}
    // The console page must not be able to navigate this tab (SEC-ACT-18).
    if (popup) { try { popup.opener = null; } catch {} }
    return popup;
  }

  // A blocked popup must still open a console without discarding app state.
  function launchKvmConsole(deviceId, portNumber, name, popup) {
    const base = `/api/kvms/${encodeURIComponent(deviceId)}`;
    const url = `${base}/autologin?port=${encodeURIComponent(portNumber)}`;
    // Resolves to this session's lease ("" from a server without leases), or null when marking failed.
    const leaseP = fetch(`${base}/ports/${encodeURIComponent(portNumber)}/mark-in-use`, { method: "POST" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json().catch(() => null);
        loadKvmStatus(deviceId);   // show IN USE now, not at the next poll
        return typeof data?.lease === "string" ? data.lease : "";
      })
      .catch(() => {
        setKvmOpenError("The console opened, but the port could not be marked IN USE. Check that you are still signed in.");
        return null;
      });
    if (popup) {
      const t = setInterval(() => {
        if (popup.closed) {
          clearInterval(t);
          kvmTimers.current.delete(t);
          releasePort(deviceId, portNumber, leaseP);
        }
      }, 2000);
      kvmTimers.current.add(t);
      return "popup";
    }
    const prev = inlineConsoleRef.current;
    if (prev) {
      // The new console replaces the open one: free the port it held. Without a lease, the same port
      // is left alone, because a lease-less mark-free would also clear the mark that was just made.
      const samePort = prev.deviceId === deviceId && String(prev.port) === String(portNumber);
      releasePort(prev.deviceId, prev.port, prev.leaseP, { leaseOnly: samePort });
    }
    showInlineConsole({ deviceId, port: portNumber, url, name, leaseP });
    // Back (or a phone's back gesture) closes the console instead of leaving the page.
    if (!prev) {
      // A first page load (start page from preferences, no ?tab=) has no history state, which onPop
      // reads as Dashboard: record the current page first, so closing the console returns to it.
      if (!history.state?.tab) history.replaceState({ ...history.state, tab: mainTab, view, adminSection }, "");
      history.pushState({ ...history.state, kvmConsole: true }, "");
    }
    return "inline";
  }

  function showInlineConsole(value) {
    inlineConsoleRef.current = value;
    setInlineConsole(value);
  }

  // Frees one console's port once its mark-in-use has answered: with its lease, so another session's
  // mark on the same port stays; without a body when the server gave no lease; not at all if marking failed.
  async function releasePort(deviceId, port, leaseP, { keepalive = false, leaseOnly = false } = {}) {
    const lease = await leaseP;
    if (lease == null || (leaseOnly && !lease)) return;
    const init = lease
      ? { method: "POST", keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lease }) }
      : { method: "POST", keepalive };
    try {
      await fetch(`/api/kvms/${encodeURIComponent(deviceId)}/ports/${encodeURIComponent(port)}/mark-free`, init);
    } catch {}
    if (!keepalive) loadKvmStatus(deviceId);
  }

  useEffect(() => () => { for (const timer of kvmTimers.current) clearInterval(timer); }, []);

  useEffect(() => {
    if (!canOperate) { setPxeConfig(null); return; }
    let active = true;
    setPxeConfig(undefined);
    pxeApi.config()
      .then(config => { if (active) { setPxeConfig(config || null); setPxeConfigError(""); } })
      .catch(error => { if (active) { setPxeConfig(null); setPxeConfigError(pxeErrorText(error)); } });
    return () => { active = false; };
  }, [canOperate]);

  // fromHistory: Back already left the console's history entry. keepalive: the page is going away.
  function closeInlineConsole({ fromHistory = false, keepalive = false } = {}) {
    const current = inlineConsoleRef.current;
    if (!current) return;
    showInlineConsole(null);
    releasePort(current.deviceId, current.port, current.leaseP, { keepalive });
    if (!fromHistory && !keepalive && history.state?.kvmConsole) history.back();
  }
  const closeConsoleRef = useRef(closeInlineConsole);
  closeConsoleRef.current = closeInlineConsole;

  // History listeners kept apart from onPop: Back closes the inline console and re-reads ?rack=;
  // leaving the page frees the inline console's port (fetch keepalive carries the CSRF header, sendBeacon cannot).
  useEffect(() => {
    const onHistory = () => {
      if (!history.state?.kvmConsole) closeConsoleRef.current({ fromHistory: true });
      setRackParam(new URLSearchParams(window.location.search).get("rack"));
    };
    const onPageHide = () => closeConsoleRef.current({ fromHistory: true, keepalive: true });
    window.addEventListener("popstate", onHistory);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("popstate", onHistory);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  const pdus = devices.filter(d => d.kind === "pdu");
  const kvms = devices.filter(d => d.kind === "kvm");
  const racks = useMemo(() => [...new Set(devices.map(d => d.rack).filter(Boolean))].sort(), [devices]);
  const inventoryRacks = useMemo(() => [...new Map(devices.filter(d => d.kind === "rack" && d.rack && (d.model === "Storage" || d.rack === MAIN_STORAGE)).map(d => [d.rack, d])).values()], [devices]);

  const refreshRackItems = useRef(null);   // the dashboard's storage cards: reload their units now (live sync)
  useEffect(() => {
    if (mainTab !== "dashboard" || inventoryRacks.length === 0) return;
    let latest = 0, pending = false;
    const refresh = async signal => {
      if (signal && pending) return; // A live inventory change can supersede a poll.
      const id = ++latest;
      pending = true;
      try {
        const items = await loadRackItems();
        if (id === latest) { setRackItems(items); setRackItemsError(""); }
      } catch (error) {
        if (id === latest) { setRackItems(null); setRackItemsError(error.message); }
      } finally {
        if (id === latest) pending = false;
      }
    };
    refreshRackItems.current = refresh;
    const stop = pollWhileVisible(refresh, preferences.refresh_seconds * 1000);
    return () => { latest++; stop(); if (refreshRackItems.current === refresh) refreshRackItems.current = null; };
  }, [mainTab, inventoryRacks, preferences.refresh_seconds]);

  // Live sync (the owner's rule, 2026-11-10): a change saved anywhere (another browser, the 3D twin, Locations, Scan &
  // Track, the assistant) shows here within seconds, without a reload. The change feed (./api/changes.js) runs once per
  // page; this page reloads the device list and its labels on "devices", every PDU / KVM reading and maintenance on
  // "devices" and "power" (a saved outlet label shows in the readings), and the storage cards' units on "inventory".
  // Each page reloads its own stores (Racks, Ping Monitor, Scan & Track, Locations, Connections). The polls stay as a
  // fallback.
  useEffect(() => { startChangeFeed(); }, []);
  useLiveReload(["devices", "power", "inventory"], async domains => {
    const has = domain => domains.includes(domain);
    const jobs = [];
    if (has("devices")) jobs.push(loadDevices());
    if (has("devices") || has("power")) jobs.push(refreshAllStatuses(), pdus.length ? loadMaintenance() : null);
    if (has("inventory")) jobs.push(refreshRackItems.current?.());
    await Promise.all(jobs);
  });
  // The 3D twin (its own page in the Twin tab's iframe) gets every change too, to reload what it shows (hidden, it
  // waits and refreshes once when shown again).
  useDataChanged("*", domains => {
    const frame = twinFrameRef.current?.contentWindow;
    if (frame) frame.postMessage({ type: TWIN_DATA_CHANGED_MESSAGE, domains }, location.origin);
  });

  // Load devices on mount, then poll statuses every 15s
  useEffect(() => {
    loadDevices();
    fetch("/api/version").then(r => r.json()).then(d => setVersion(d.version)).catch(() => {});
  }, []);

  // Devices added or removed, and port labels saved, in another session, by the assistant or in Locations reach every
  // page (Racks included) without a reload, on the same interval as the device statuses. Kept out of the [devices]
  // effect below: that one restarts whenever the list changes, so polling the list there would loop.
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) loadDevices(); }, preferences.refresh_seconds * 1000);
    return () => clearInterval(timer);
  }, [preferences.refresh_seconds]);

  const statusReads = useRef(new Map());
  useEffect(() => {
    if (devices.length === 0) return;
    const reads = [
      ...pdus.map(p => signal => loadPduStatus(p.id, { signal })),
      ...kvms.map(k => signal => loadKvmStatus(k.id, { signal })),
    ];
    if (pdus.length) reads.push(loadMaintenance);
    return pollWhileVisible(reads, preferences.refresh_seconds * 1000);
  }, [devices, preferences.refresh_seconds]);

  // Returns the fetched list, or undefined when the request failed.
  async function loadDevices() {
    const seq = ++devicesSeq.current;
    try {
      const data = await api.getDevices();
      // Polling: keep the same list object when nothing changed, so pages and status polling do not restart.
      if (seq === devicesSeq.current) {
        const json = JSON.stringify(data);
        if (json !== devicesJson.current) { devicesJson.current = json; setDevices(data); }
        setDeviceError("");
      }
      return data;
    } catch (e) {
      if (seq === devicesSeq.current) setDeviceError(errorMessage(e));
      return undefined;
    } finally {
      setLoading(false);
    }
  }

  async function loadPduStatus(id, options) {
    return loadDeviceStatus(id, api.getPduStatus, setPduStatuses, "outlets", options?.signal);
  }

  async function loadKvmStatus(id, options) {
    return loadDeviceStatus(id, api.getKvmStatus, setKvmStatuses, "ports", options?.signal);
  }

  // Action / live refreshes have no poll signal. Never let a slow poll overwrite their result.
  async function loadDeviceStatus(id, read, setStatuses, list, signal) {
    const pending = statusReads.current;
    if (signal && pending.has(id) && !pending.get(id).signal?.aborted) return;
    const token = { signal };
    pending.set(id, token);
    const current = () => !signal?.aborted && pending.get(id) === token;
    try {
      const status = await read(id, { signal });
      if (!current()) return;
      setStatuses(s => ({ ...s, [id]: status }));
      setLastUpdated(new Date());
    } catch (e) {
      if (current()) setStatuses(s => ({ ...s, [id]: { device_id: id, requestFailed: true, [list]: [], error: errorMessage(e) } }));
    } finally {
      if (pending.get(id) === token) pending.delete(id);
    }
  }

  async function loadMaintenance(signal) {
    const seq = ++maintenanceSeq.current;
    try {
      const data = await api.maintenanceList({ signal });
      if (signal?.aborted || seq !== maintenanceSeq.current) return;
      // protection / protected (outlet numbers per PDU): Racks blocks Off of a protected outlet before anything is sent.
      setMaintenance({ password_mode: data?.password_mode || "unavailable", pdus: data?.pdus || {}, log: data?.log || [],
        protection: typeof data?.protection === "string" ? data.protection : null,
        protected: data?.protected && typeof data.protected === "object" ? data.protected : {} });
      setMaintenanceError("");
    } catch (e) {
      if (!signal?.aborted && seq === maintenanceSeq.current) setMaintenanceError(e.detail || (e.status ? `HTTP ${e.status}` : e.message));
    }
  }

  async function handleRenameOpt(oldName, newName) {
    await api.renameOpt(oldName, newName);
    await loadDevices();
    await refreshAllStatuses();
  }

  async function refreshAllStatuses() {
    await Promise.all([
      ...pdus.map(p => loadPduStatus(p.id)),
      ...kvms.map(k => loadKvmStatus(k.id)),
    ]);
  }

  // Errors are rethrown for the caller to show; a 409 (labels changed elsewhere) reloads first and
  // attaches the fresh device as e.latest (undefined if the reload failed) so the editor can keep its draft.
  // The response is returned so pages can show whether the names were sent to the device (device_names).
  async function saveLabels(id, labels, revision) {
    let saved;
    try {
      saved = await api.updateLabels(id, labels, revision);
    } catch (e) {
      if (e.status === 409) {
        const list = await loadDevices();
        e.latest = list?.find(d => d.id === id);
        await refreshAllStatuses();
      }
      throw e;
    }
    await loadDevices();
    await refreshAllStatuses();
    return saved;
  }

  // The X clears every port's IN USE mark on this KVM, including other people's: ask first and name them. The ports are
  // read again before the marks are cleared; another set than the one shown clears nothing.
  async function handleMarkKvmFree(id) {
    const name = devices.find(d => d.id === id)?.name || "KVM";
    const inUse = status => (status?.ports || []).filter(p => p.in_use)
      .map(p => p.label?.trim() ? `${p.label.trim()} (P${p.number})` : `P${p.number}`);
    const ports = inUse(kvmStatuses[id]);
    const accepted = await confirm({
      title: `Mark ${name} free?`, action: "Mark free",
      targets: ports, noun: "port marked IN USE", plural: "ports marked IN USE",
      impact: `The IN USE mark is cleared on every port: ${ports.join(", ") || "—"}. Anyone on a console stays connected, but the port shows as free.`,
      revalidate: async () => {
        const fresh = await api.getKvmStatus(id);
        setKvmStatuses(s => ({ ...s, [id]: fresh }));
        const now = inUse(fresh);
        return now.join("\n") === ports.join("\n") ? null
          : `The ports marked IN USE on ${name} changed: ${now.join(", ") || "none"}. Nothing was cleared; close this and try again.`;
      },
    });
    if (!accepted) return;
    try {
      await api.markKvmFree(id);
      await loadKvmStatus(id);
    } catch {}
  }

  // confirm_power asks before Off and Cycle (Power on does not ask here); confirmed: the caller asked already (the PDU
  // window always asks). The outlet is read again before it is switched. Resolves to { ok } or { ok: false, error } for
  // the notice next to the outlet, or undefined when nothing was sent.
  async function handleOutletAction(device, outletNumber, action, confirmed = false) {
    if (!canOperate) return;
    if (!confirmed && preferences.confirm_power && ["off", "cycle"].includes(action)
      && !(await confirm(outletQuestion({ device, shown: pduStatuses[device.id], number: outletNumber, action, reread: () => rereadPdu(device.id) })))) return;
    try {
      await api.outletPower(device.id, outletNumber, action);
      await loadPduStatus(device.id);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `Action failed: ${e.detail || e.message}` };
    }
  }

  // Racks power: the page asked first (its own dialog), so this only switches the outlets in order and reports each
  // one; after an Off failure the rest are not attempted. Every affected PDU is read again once.
  async function switchFeeds(targets, action, { stopOnFailure = false } = {}) {
    if (!canOperate) throw new Error("Viewer account: read only");
    const results = [];
    let stop = false;
    for (const t of targets) {
      if (stop) { results.push({ ...t, ok: false, notAttempted: true }); continue; }
      try { await api.outletPower(t.pduId, t.outlet, action); results.push({ ...t, ok: true }); }
      catch (e) { results.push({ ...t, ok: false, status: e.status, error: errorMessage(e) }); if (stopOnFailure) stop = true; }
    }
    await Promise.all([...new Set(targets.map(t => t.pduId))].map(loadPduStatus));
    return results;
  }

  // Turn on all outlets (the PDU window asked first): every outlet at once; a failed one does not stop the others.
  // Resolves to one result per outlet ({ number, ok, error? }) for the window's notice.
  async function handleTurnOnAll(device, numbers) {
    if (!canOperate || !device || !numbers.length) return;
    const results = await Promise.allSettled(numbers.map(n => api.outletPower(device.id, n, "on")));
    await loadPduStatus(device.id);
    return numbers.map((number, i) => (results[i].status === "fulfilled" ? { number, ok: true }
      : { number, ok: false, error: errorMessage(results[i].reason) }));
  }

  // A confirmation's re-check: the PDU's reading now, kept for the page as well.
  async function rereadPdu(id) {
    const status = await api.getPduStatus(id);
    setPduStatuses(s => ({ ...s, [id]: status }));
    return status;
  }

  const match = (d) => {
    if (rackFilter !== "all" && d.rack !== rackFilter) return false;
    if (!search.trim()) return true;
    const s = search.toLowerCase();
    const status = pduStatuses[d.id] || kvmStatuses[d.id];
    const outletMatch = (status?.outlets || []).some(o => o.label.toLowerCase().includes(s));
    const portMatch = (status?.ports || []).some(p => p.label.toLowerCase().includes(s));
    const itemMatch = d.kind === "rack" && (rackItems?.[d.rack] || []).some(item => [item.name, item.serial_number, item.barcode].some(value => value?.toLowerCase().includes(s)));
    return d.name.toLowerCase().includes(s) || (d.ip || "").includes(s) || (d.rack || "").toLowerCase().includes(s) || outletMatch || portMatch || itemMatch;
  };

  const stats = useMemo(() => dashboardStats(pdus, kvms, pduStatuses, kvmStatuses), [devices, pduStatuses, kvmStatuses]);
  // A server removed from the lab shows nowhere: its name still written on an outlet or KVM port reads as the default
  // name ("Outlet 22", "Port 8") on the PDU / KVM cards and pages.
  const shownPduStatuses = useMemo(() => withoutRemovedStatuses(pduStatuses, removedHidden), [pduStatuses, removedHidden]);
  const shownKvmStatuses = useMemo(() => withoutRemovedStatuses(kvmStatuses, removedHidden), [kvmStatuses, removedHidden]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-zinc-400">
        <div className="text-center">
          <div className="text-4xl mb-3 animate-pulse">⠋</div>
          <div>Connecting to Lab Manager backend…</div>
          <div className="text-xs text-zinc-600 mt-1">Make sure the FastAPI server is running on port 8000</div>
        </div>
      </div>
    );
  }

  const pageInfo = {
    racks: ["Racks", "Shelf layout, equipment and power across Lab 204."],
    inventory: ["Manage", "Everything in the lab in one list: servers, PDUs, KVMs, units, racks and cooling. Open a row to change, move or delete it; + Add to add."],
    twin: ["3D Twin", "Explore the lab and its saved rack layout."],
    changelog: ["Changelog", "Changes and releases in Lab Manager."],
  }[mainTab];
  // The Admin menu (one place, R1): Users, Engineers, SSH, AI assistant and Help & About, each for the roles that use
  // it. A bare ?tab=admin, or a section this account cannot see, opens the first section it can.
  const adminMenu = [...(accountMode === "accounts" && canAdmin ? [["users","Users"]] : []),...(canAdmin?[["engineers","Engineers"]]:[]),...(canOperate?[["ssh","SSH"]]:[]),...(canAdmin?[["assistant","AI assistant"]]:[]),["help","Help & About"]];
  const adminPage = adminMenu.some(([id]) => id === adminSection) ? adminSection : adminMenu[0][0];
  const updatedText = lastUpdated ? `Last updated ${lastUpdated.toLocaleTimeString()}.` : "Waiting for device readings.";
  const visiblePdus = pdus.filter(match);
  const visibleKvms = kvms.filter(match).sort((a, b) => a.name.localeCompare(b.name));
  const visibleInventoryRacks = inventoryRacks.filter(match).sort((a, b) => a.rack.localeCompare(b.rack));
  const shownCount = mainTab === "power" ? visiblePdus.length : mainTab === "consoles" ? visibleKvms.length
    : (filter === "all" || filter === "pdus" ? visiblePdus.length : 0) + (filter === "all" || filter === "kvms" ? visibleKvms.length : 0) + (filter === "all" || filter === "racks" ? visibleInventoryRacks.length : 0);
  const filtersActive = !!search.trim() || rackFilter !== "all" || (mainTab === "dashboard" && filter !== "all");
  const itemParam = new URLSearchParams(location.search).get("item");   // ?item=: a Racks unit (WP-5 opens its panel)
  // Full-height terminal: no footer or assistant panel over it, and terminal text never reaches the assistant.
  const sshPage = view.kind === "dashboard" && mainTab === "ssh";

  return (
    <LabWindowProvider devices={devices} pduStatuses={pduStatuses} kvmStatuses={kvmStatuses} maintenance={maintenance}
      apiRef={labWindowRef} onWindowChange={setWindowTarget}
      app={{ goTo, outletAction: handleOutletAction, turnOnAll: handleTurnOnAll, openMaintenance: (mode, pduId) => setMaintenanceDialog({ mode, pduId }),
        saveLabels, markKvmFree: handleMarkKvmFree, openConsole: openKvmConsole, switchFeeds,
        refresh: async () => { await loadDevices(); await refreshAllStatuses(); } }}>
    <div className={sshPage ? "h-[100dvh] flex flex-col overflow-hidden" : "min-h-screen flex flex-col"}>
      <Header activeTab={mainTab} onNavigate={goTo} summary={summary} editMode={editMode} onEditChange={value => setEditMode(canOperate && value)} onHome={() => goTo("dashboard")}
        onAccount={() => goTo("account")} onUsers={() => navigateAdmin("users")} remoteInstall={pxeConfig?.enabled === true} />
      <WindowBackdrop>
      {deviceError && <div role="alert" className="mx-4 mb-4 rounded-lg border border-rose-900 bg-rose-950/30 p-3 text-sm text-rose-300">Device list could not load: {deviceError}. <button className="underline" onClick={loadDevices}>Retry</button></div>}
      {kvmOpenError && <div role="alert" className="mx-4 mb-4 rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-200">{kvmOpenError} <button className="underline" onClick={() => setKvmOpenError("")}>Close</button></div>}
      {mainTab === "admin" && view.kind === "dashboard" && <nav ref={subnavRef} className="app-subnav" aria-label="Administration">{adminMenu.map(([id,label])=><button key={id} aria-current={adminPage===id ? "page" : undefined} onClick={()=>navigateAdmin(id)}>{label}</button>)}</nav>}
      {view.kind === "dashboard" && pageInfo && <div className="page-intro"><h1>{pageInfo[0]}</h1><p>{pageInfo[1]} {updatedText}</p></div>}
      {view.kind === "dashboard" && mainTab === "dashboard" && <StatsBar stats={stats} />}
      {view.kind === "dashboard" && mainTab === "inventory" && (
        <ManageView editMode={editMode} onSummary={setSummary} rack={rackParam} onRackChange={selectRack} item={itemParam}
          devices={devices}
          pduStatuses={pduStatuses}
          kvmStatuses={kvmStatuses}
          onOutletAction={async (pduId, outletNumber, action) => {
            const device = pdus.find(p => p.id === pduId);
            if (device) await handleOutletAction(device, outletNumber, action);
          }}
          onLabelChange={(pduId, newLabels, revision) => saveLabels(pduId, newLabels, revision ?? devices.find(d => d.id === pduId)?.labels_revision)}
          onRenameOpt={handleRenameOpt}
          onRefresh={loadDevices}
          onOpenConsole={openKvmConsole}
          maintenance={maintenance}
          onSwitchFeeds={switchFeeds}
          onRequestEdit={canOperate ? () => setEditMode(true) : null}
          onShowIn3d={ref => goTo("twin", { ref })}
        />
      )}
      {view.kind === "dashboard" && ["racks", "power", "changelog"].includes(mainTab) && (
        <DcimView section={mainTab} editMode={editMode} onSummary={setSummary}
          rack={rackParam} onRackChange={selectRack} item={itemParam}
          devices={devices}
          pduStatuses={pduStatuses}
          kvmStatuses={kvmStatuses}
          onOutletAction={async (pduId, outletNumber, action) => {
            const device = pdus.find(p => p.id === pduId);
            if (device) await handleOutletAction(device, outletNumber, action);
          }}
          onLabelChange={(pduId, newLabels, revision) => saveLabels(pduId, newLabels, revision ?? devices.find(d => d.id === pduId)?.labels_revision)}
          onRenameOpt={handleRenameOpt}
          onRefresh={loadDevices}
          onOpenConsole={openKvmConsole}
          maintenance={maintenance}
          onSwitchFeeds={switchFeeds}
          onRequestEdit={canOperate ? () => setEditMode(true) : null}
          onShowIn3d={ref => goTo("twin", { ref })}
        />
      )}

      {view.kind === "dashboard" && mainTab === "pxe" && (canOperate && pxeConfig?.enabled === true
        ? <RemoteInstallView config={pxeConfig} onOpenConsole={openKvmConsole} kvmNames={Object.fromEntries(kvms.map(k => [k.id, k.name]))} />
        : <main className="device-page"><h1 className="text-2xl font-bold text-white">Remote install</h1>
            <p role={pxeConfig === undefined ? "status" : "alert"} className="text-sm text-zinc-400 mt-2">
              {!canOperate ? "Remote install requires the Operator or Admin role."
                : pxeConfig === undefined ? "Loading remote install settings…"
                : pxeConfigError ? `Remote install settings could not load: ${pxeConfigError}`
                : "Remote install is not enabled on this server."}
            </p></main>)}
      {view.kind === "dashboard" && mainTab === "scan" && <ScanView />}
      {view.kind === "dashboard" && mainTab === "account" && <AccountSettings />}
      {view.kind === "dashboard" && mainTab === "admin" && adminPage === "users" && canAdmin && <UsersView />}
      {view.kind === "dashboard" && mainTab === "admin" && adminPage === "engineers" && canAdmin && <EngineersView />}
      {view.kind === "dashboard" && mainTab === "admin" && adminPage === "assistant" && <AssistantKeyView />}
      {view.kind === "dashboard" && mainTab === "monitoring" && <MonitoringView />}
      {view.kind === "dashboard" && mainTab === "admin" && adminPage === "ssh" && <SshAdmin />}
      {sshPage && <SshTerminal serverKey={new URLSearchParams(location.search).get("server") || ""} onExit={() => goTo("inventory")} />}

      {twinFrameSrc && (
        <iframe ref={twinFrameRef} title="3D Digital Twin" src={twinFrameSrc} hidden={!twinShown} onLoad={twinFrameLoaded}
          className="w-full flex-1 border-0" style={{ minHeight: "calc(100vh - 150px)" }} allow="fullscreen" />
      )}

      {view.kind === "dashboard" && ["dashboard", "power", "consoles"].includes(mainTab) && (
        <main className="device-page">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4"><div><h1 className="text-2xl font-bold text-white">{mainTab === "consoles" ? "Remote consoles" : mainTab === "power" ? "Power distribution units" : "Dashboard"}</h1><p className="text-sm text-zinc-400 mt-1">{pdus.length} {pdus.length === 1 ? "PDU" : "PDUs"} · {kvms.length} {kvms.length === 1 ? "KVM" : "KVMs"} · {updatedText}</p></div><input aria-label="Search devices" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search devices, ports, IPs…" className="bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-sm w-full sm:w-72"/></div>
          {mainTab === "dashboard" && <Toolbar filter={filter} setFilter={setFilter} rackFilter={rackFilter} setRackFilter={setRackFilter} racks={racks}
            count={(filter === "all" || filter === "pdus" ? visiblePdus.length : 0) + (filter === "all" || filter === "kvms" ? visibleKvms.length : 0)}
            rackCount={filter === "all" || filter === "racks" ? visibleInventoryRacks.length : 0} onAdd={canAdmin ? () => setAddOpen(true) : null} />}
          <div className={mainTab === "power" ? "flex flex-col xl:flex-row xl:items-start gap-x-4" : undefined}>
          <div className={mainTab === "power" ? "device-grid flex-1 min-w-0" : "device-grid"}>
            {(mainTab === "power" || (mainTab === "dashboard" && (filter === "all" || filter === "pdus"))) && visiblePdus.map(p =>
              <PduCard key={p.id} device={withoutRemovedDevice(p, removedHidden)} status={shownPduStatuses[p.id]}
                inMaintenance={!!maintenanceStateFor(maintenance, p.id)}
                onOpen={() => openDetail({ kind: "pdu", id: p.id })}
                onOutletAction={(n, a) => handleOutletAction(p, n, a)}
              />
            )}
            {(mainTab === "consoles" || (mainTab === "dashboard" && (filter === "all" || filter === "kvms"))) && visibleKvms.map(k =>
              <KvmCard key={k.id} device={withoutRemovedDevice(k, removedHidden)} status={shownKvmStatuses[k.id]}
                onOpen={() => openDetail({ kind: "kvm", id: k.id })}
                onPortClick={(port) => openKvmConsole(k.id, port.number)}
                onMarkFree={() => handleMarkKvmFree(k.id)}
              />
            )}
            {mainTab === "dashboard" && (filter === "all" || filter === "racks") && visibleInventoryRacks.map(rack =>
              <InventoryRackCard key={rack.rack} rack={rack} items={rackItems ? rackItems[rack.rack] || [] : null} error={rackItemsError}
                onOpen={() => goTo("racks", rack.rack)} />
            )}
            {shownCount === 0 && filtersActive && pdus.length + kvms.length + inventoryRacks.length > 0 && (
              <div role="status" className="col-span-full text-center text-zinc-500 py-12">
                <div className="mb-3">No devices match {search.trim() ? `"${search.trim()}"` : "the selected filters"}.</div>
                <button className="underline text-nv-300" onClick={() => { setSearch(""); setFilter("all"); setRackFilter("all"); }}>Clear search and filters</button>
              </div>
            )}
            {pdus.length + kvms.length + inventoryRacks.length === 0 && !deviceError && (
              <div className="col-span-full text-center text-zinc-500 py-16">
                <div className="text-2xl mb-3">No devices yet</div>
                <button disabled={!canAdmin} onClick={() => setAddOpen(true)} className="bg-nv-400 hover:bg-nv-300 text-zinc-950 font-medium px-4 py-2 rounded-lg">
                  + Add your first device
                </button>
              </div>
            )}
          </div>
          {mainTab === "power" && pdus.length > 0 && (
            <MaintenanceColumn pdus={pdus} pduStatuses={pduStatuses} maintenance={maintenance} error={maintenanceError}
              onShutdown={p => setMaintenanceDialog({ mode: "shutdown", pduId: p.id })}
              onRestore={p => setMaintenanceDialog({ mode: "restore", pduId: p.id })} />
          )}
          </div>
        </main>
      )}

      {view.kind === "dashboard" && mainTab === "admin" && adminPage === "help" && <main className="p-6 max-w-3xl text-sm space-y-5">
        <h1 className="text-xl font-semibold text-white">Help & About</h1><p>Lab Manager connects to your Raritan PDUs and KVMs. Device data refreshes every 15 seconds while the page is open.</p>
        <p>Racks opens in view mode. Use Edit to rename assets, assign owners or rearrange shelves. Scan & Track supports equipment, shelf and whole-rack barcodes, including main storage.</p>
        <p>Ping Monitor runs on the backend: every 5 minutes from 07:00–20:00 and every 30 minutes overnight, using Israel time. It includes each server's PDU and KVM connections and email delivery status.</p>
        <p>Power load percentages are estimates using the existing 16 A rating assumption. Email thresholds use measured inlet values and separate configuration.</p>
        <p>Access continues to use the VM's existing authentication. Version: <span className="font-mono">{version || "Unknown"}</span> · <span className="whitespace-nowrap">UI build date: {__BUILD_DATE__}</span></p>
      </main>}

      </WindowBackdrop>

      {/* The Dashboard's Add is Manage's Add device dialog (Manage › + Add is the place to add). */}
      {addOpen && <AddDeviceDialog racks={racks} onClose={() => setAddOpen(false)} onAdded={() => loadDevices()}/>}
      {inlineConsole && <InlineKvmConsole key={`${inlineConsole.deviceId}:${inlineConsole.port}`} console={inlineConsole} onClose={() => closeInlineConsole()} />}
      {maintenanceDialog && (
        <MaintenanceDialog key={`${maintenanceDialog.mode}-${maintenanceDialog.pduId}`}
          mode={maintenanceDialog.mode}
          device={pdus.find(p => p.id === maintenanceDialog.pduId)}
          status={pduStatuses[maintenanceDialog.pduId]}
          state={maintenanceStateFor(maintenance, maintenanceDialog.pduId)}
          passwordMode={maintenance?.password_mode}
          onClose={() => setMaintenanceDialog(null)}
          onChanged={() => { loadMaintenance(); loadPduStatus(maintenanceDialog.pduId); }} />
      )}

      <WhatsNew version={version} onOpenChangelog={() => goTo("changelog")} />
      {!sshPage && assistantShown && <AssistantPanel context={{tab: mainTab, rack: mainTab === "racks" ? rackParam : null, detail: assistantDetail(windowTarget, devices)}} navigate={goTo} openDetail={openDetail} devices={devices} onOpenConsole={openKvmConsole} onDataChanged={async () => { await loadDevices(); await refreshAllStatuses(); }} />}
      {!sshPage && <footer className="app-footer"><span>Lab Manager · Raritan PX4 + KX III / LX II · Lab 204</span><span>Auto-refreshes every {preferences.refresh_seconds}s{version ? ` · ${version}` : ""} · <span className="whitespace-nowrap">UI build date: {__BUILD_DATE__}</span></span></footer>}
    </div>
    </LabWindowProvider>
  );
}

// ?tab=display: the read-only lab display for the wall TV at the lab entrance. It replaces the whole page (no header,
// footer, assistant panel, What's new or dialogs) and reads its own data, so the site's polling does not run behind it.
const displayRequested = () => new URLSearchParams(window.location.search).get("tab") === "display";
export default function App() {
  // An old Admin page's address becomes its Manage address before LabManagerApp reads ?tab= (one place, R1).
  const [display, setDisplay] = useState(() => { leaveRetiredAdminPage(); return displayRequested(); });
  useEffect(() => {
    const followUrl = () => setDisplay(displayRequested());
    window.addEventListener("popstate", followUrl);
    return () => window.removeEventListener("popstate", followUrl);
  }, []);
  return display ? <LabDisplay /> : <LabManagerApp />;
}

function Toolbar({ filter, setFilter, rackFilter, setRackFilter, racks, count, rackCount, onAdd }) {
  const Btn = ({ v, label }) => (
    <button onClick={() => setFilter(v)} aria-pressed={filter === v}
      className={`device-filter ${filter === v ? "active" : ""}`}>
      {label}
    </button>
  );
  return (
    <div className="device-toolbar">
      <div className="flex gap-1.5" role="group" aria-label="Device type"><Btn v="all" label="All" /><Btn v="pdus" label="PDUs" /><Btn v="kvms" label="KVMs" /><Btn v="racks" label="Storage" /></div>
      <label className="flex items-center gap-2 text-xs text-zinc-500">Rack
      <select aria-label="Rack" value={rackFilter} onChange={e => setRackFilter(e.target.value)} className="device-rack-filter">
        <option value="all">All racks</option>
        {racks.map(r => <option key={r}>{r}</option>)}
      </select>
      </label>
      <span className="device-count" aria-live="polite">{count} {count === 1 ? "device" : "devices"}{rackCount > 0 && ` · ${rackCount} storage ${rackCount === 1 ? "rack" : "racks"}`}</span>
      {onAdd && <button className="device-add" onClick={onAdd}><span aria-hidden="true">+</span> Add Device</button>}
    </div>
  );
}
