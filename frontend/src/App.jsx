import { useState, useEffect, useRef } from "react";
import { api, errorMessage } from "./api/client";
import { startChangeFeed } from "./api/changes";
import { pollWhileVisible } from "./api/visiblePolling";
import { useDataChanged } from "./api/useDataChanged";
import { useLiveReload } from "./api/useLiveReload";
import TopBar from "./shell/TopBar";
import { ADMIN_SECTIONS, adminPages, labAddress, pageOfTab, pageTitle } from "./shell/nav";
import { SearchContext, useSearchState } from "./shell/searchContext";
import { Btn } from "./ui/kit";
import { LabWindowProvider, WindowBackdrop } from "./window/LabWindowProvider";
import { assistantDetail, PAGE_DROP_PARAMS, twinOpenRequest, WINDOW_DROP_PARAMS, windowSearch } from "./window/windowUrl";
import { windowKey } from "./server/serverKey.js";
import { useConfirm } from "./components/ConfirmDialog";
import { outletQuestion } from "./outletConfirm.js";
import { useAccounts, AccountSettings, beforeSignOut, UsersView } from "./accounts";
import { EngineersView } from "./engineers";
import { maintenanceStateFor } from "./components/MaintenanceColumn";
import MaintenanceDialog from "./components/MaintenanceDialog";
import WhatsNew from "./components/WhatsNew";
import { pxeApi, errorText as pxeErrorText } from "./api/pxe";
import useAssistantUseful from "./components/assistant/useAssistantUseful";
import { TWIN_ENABLED, twinSrc, linkedTwinRef, isTwinRef, twinSelectMessage, twinRefToReplay, twinSelectedAddress, TWIN_SELECTED_MESSAGE, TWIN_DATA_CHANGED_MESSAGE, TWIN_HIDDEN_KEEP_MS } from "./twinLinks";
import { lazyPart } from "./components/LazyPart";
// Each page loads when it is first shown (components/LazyPart.jsx): a labelled status meanwhile, Try again if it fails.
const LabPage = lazyPart(() => import("./map/LabPage"), { label: "the lab" });
const EquipmentPage = lazyPart(() => import("./equipment/EquipmentPage"), { label: "Equipment" });
const PowerPage = lazyPart(() => import("./pages/PowerPage"), { label: "Power" });
const ConsolesPage = lazyPart(() => import("./pages/ConsolesPage"), { label: "Consoles" });
const ImagesPage = lazyPart(() => import("./pages/ImagesPage"), { label: "the PXE images" });
const ScanView = lazyPart(() => import("./pages/ScanView"), { label: "Scan & Track" });
const MonitoringView = lazyPart(() => import("./pages/MonitoringView"), { label: "Ping monitor" });
const RemoteInstallView = lazyPart(() => import("./pages/RemoteInstallView"), { label: "Remote install" });
const AssistantKeyView = lazyPart(() => import("./pages/AssistantKeyView"), { label: "the AI assistant settings" });
const SshAdmin = lazyPart(() => import("./pages/SshAdmin"), { label: "the SSH settings" });
const HelpPage = lazyPart(() => import("./pages/HelpPage"), { label: "Help & About" });
const ChangelogPage = lazyPart(() => import("./pages/ChangelogPage"), { label: "What’s new" });
// The console opens inside the page (or in a tab of its own when asked).
const ConsolePane = lazyPart(() => import("./console/ConsolePane"), { label: "the console", look: "dialog" });
// The assistant's panel: nothing visible while it loads (a status for screen readers only).
const AssistantPanel = lazyPart(() => import("./components/assistant/AssistantPanel"), { label: "the lab assistant", look: "quiet" });
// The terminal page (and xterm) loads only when an SSH tab is opened.
const SshTerminal = lazyPart(() => import("./pages/SshTerminal"), { label: "the terminal" });
const LabDisplay = lazyPart(() => import("./pages/LabDisplay"), { label: "the lab display", look: "screen" });
// ?tab=admin&section=<id> opens that Admin sub-page directly (the SSH terminal page links to Admin -> SSH this way).
// "" (no section, or one that is not in the menu): the first section the account can see.
function linkedAdminSection(search) {
  const section = new URLSearchParams(search).get("section");
  return ADMIN_SECTIONS.includes(section) ? section : "";
}
// An old Admin page's address -> the Equipment address that replaced it (a search string), or null for any other address.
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
// Before the page reads its address: the address of a page that is gone (an old Admin page, the Dashboard, Racks)
// becomes the one that replaced it (no history step), so old bookmarks and links keep working.
function leaveRetiredPage() {
  const search = window.location.search;
  const next = retiredAdminSearch(search) ?? labAddress(search, { twin: TWIN_ENABLED });
  if (next != null) window.history.replaceState(window.history.state, "", `${window.location.pathname}${next}${window.location.hash}`);
}
// The history step of a console that is not open any more (the site was loaded again, or Forward onto a closed one) is an
// ordinary step of its page: the page's own search works on it, and one Back closes the next console.
function leaveConsoleStep() {
  const { kvmConsole, ...state } = window.history.state || {};
  if (kvmConsole) window.history.replaceState(state, "");
}
const NO_DEVICES = [];
const OPEN_ASSISTANT = "dcim-assistant-open";     // the assistant's own key: open or closed, per browser

function LabManagerApp() {
  const { mode: accountMode, canOperate, canAdmin, preferences } = useAccounts();
  // The lab assistant appears only when a language model is connected or assistant actions are on.
  const assistantShown = useAssistantUseful();
  useState(leaveConsoleStep);        // before a page reads it
  const [deviceList, setDevices] = useState(null);      // null until the list was read once
  const devices = deviceList || NO_DEVICES;
  const search = useSearchState();   // the top bar's search box (shell/searchContext.js)
  const [pduStatuses, setPduStatuses] = useState({});   // { id: PduStatus }
  const [kvmStatuses, setKvmStatuses] = useState({});   // { id: KvmStatus }
  const kvmStatusesRef = useRef(kvmStatuses);   // the latest readings, for a confirmation that is still open
  kvmStatusesRef.current = kvmStatuses;
  const confirm = useConfirm();
  const [view, setView] = useState({ kind: "dashboard" });
  // The lab window over the page (window/LabWindowProvider.jsx): its handle, and the window open now (assistant context).
  const labWindowRef = useRef(null);
  const [windowTarget, setWindowTarget] = useState(null);
  const [mainTab, setMainTab] = useState(() => pageOfTab(new URLSearchParams(window.location.search).get("tab"),
    { twin: TWIN_ENABLED, fallback: pageOfTab(preferences.start_page, { twin: TWIN_ENABLED }) }));
  const [pxeConfig, setPxeConfig] = useState(undefined);   // undefined: loading, null: unavailable
  const [pxeConfigError, setPxeConfigError] = useState("");

  const [version, setVersion] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);
  const [deviceError, setDeviceError] = useState("");
  const [kvmOpenError, setKvmOpenError] = useState("");
  const [inlineConsole, setInlineConsole] = useState(null);   // { deviceId, port, url, name, leaseP }
  const inlineConsoleRef = useRef(null);   // the same console, for the history and pagehide listeners
  const kvmTimers = useRef(new Set());
  const devicesSeq = useRef(0);    // a newer load makes an older device list response stale
  const devicesJson = useRef("");  // unchanged lists keep their array, so status polling is not restarted
  const [maintenance, setMaintenance] = useState(null);
  const [maintenanceError, setMaintenanceError] = useState("");
  const [maintenanceDialog, setMaintenanceDialog] = useState(null);   // { mode: "shutdown" | "restore", pduId }
  const maintenanceSeq = useRef(0);
  const [assistantOpen, setAssistantOpen] = useState(() => { try { return localStorage.getItem(OPEN_ASSISTANT) === "1" && window.innerWidth > 1000; } catch { return false; } });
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
  // "Show in 3D" moves keyboard focus to the twin once the Twin tab shows it (its button is gone with the page it was on).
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
  // How often a page was asked for: one that is open already then reads its address again (LabPage visit).
  const [visit, setVisit] = useState(0);
  // One history step to a page. params: the page's own parameters (type, show, section…); target: what it opens with
  // (a server, a rack, a floor: window/windowUrl.js); select: the 3D twin's ref. Asked for where it is already: no step.
  // Left from an open console, whose step lies over the page's own: the new page takes that step's place, so the first
  // Back leads to the page under the console, not to an empty step; asked for that page itself, the console closes.
  function navigate(tab, { params = {}, target = null, select = null } = {}) {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tab);
    // A page change closes the lab window and forgets how the last page was looked at.
    for (const name of ["rack", "select", "section", "shelf", "add", ...WINDOW_DROP_PARAMS, ...PAGE_DROP_PARAMS]) url.searchParams.delete(name);
    if (tab !== "ssh") url.searchParams.delete("server");
    if (select) url.searchParams.set("select", select);
    for (const [name, value] of Object.entries(params)) if (value) url.searchParams.set(name, value);
    url.search = windowSearch(url.search, target);
    const section = ({ assistant: "assistant", admin: params.section })[tab];
    const state = { tab, view: {kind:"dashboard"}, adminSection: section || adminSection };
    const same = url.href === window.location.href, overConsole = !!history.state?.kvmConsole;
    if (overConsole && same) closeInlineConsole();
    else if (overConsole) history.replaceState(state, "", url);
    else if (same) history.replaceState({ ...history.state, ...state }, "", url);
    else history.pushState(state, "", url);
    setVisit(n => n + 1);
    setView({kind:"dashboard"}); setMainTab(section ? "admin" : tab);
    if (section) setAdminSection(section);
  }
  function navigateAdmin(section) {
    leavePage();
    navigate(section === "assistant" ? section : "admin", section === "assistant" ? {} : { params: { section } });
  }
  // PDU and KVM details are device windows now (?open=dev:<id>), over the current tab (the assistant and the cards).
  function openDetail(newView) {
    if (newView?.kind === "pdu" || newView?.kind === "kvm") labWindowRef.current?.open({ kind: "dev", id: newView.id });
  }
  // Every way to another page: the bar, the windows ("Show on the map"), the assistant, What's new.
  //   goTo("lab", { target })                    the Lab page with a server, a device, a rack or a floor selected
  //   goTo("inventory", { params: { type } })    a list of Equipment
  //   goTo("racks", "Rack-05"), goTo("dashboard")   the old names still work: they are the Lab page
  //   goTo("twin", { ref })                      "Show in 3D" (while the 3D twin is switched on)
  function goTo(tab, to) {
    const { rack, ref, params, target } = to && typeof to === "object" ? to : { rack: to };
    leavePage();
    if (tab === "twin" && TWIN_ENABLED && isTwinRef(ref)) {
      navigate(tab, { select: ref });
      twinFocusRef.current = true;
      showInTwin(ref);
      return;
    }
    const page = tab === "assistant" ? tab : pageOfTab(tab, { twin: TWIN_ENABLED });
    navigate(page, { params, target: target || (page === "lab" && rack ? { kind: "rack", id: rack } : null) });
    if (params?.q) search.setQ(params.q);
  }
  // A new page starts at its top, with an empty search.
  function leavePage() { search.setQ(""); window.scrollTo(0, 0); }

  useEffect(() => {
    const onPop = event => {
      leaveRetiredPage();
      const tab = event.state?.tab || new URLSearchParams(location.search).get("tab") || "lab";
      const section = ({ assistant: "assistant" })[tab];
      const nextTab = pageOfTab(tab, { twin: TWIN_ENABLED });
      const view = event.state?.view || { kind: "dashboard" };
      setView(view);
      setMainTab(nextTab);
      setAdminSection(event.state?.adminSection || section || linkedAdminSection(location.search));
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

  const [loading, setLoading] = useState(true);
  // The console opens inside the page; newTab: true opens it in a tab of its own (window.open then runs inside the click).
  // Returns "popup" | "inline" | "denied" | "cancelled" (the assistant's console button shows it), or a promise of one
  // while a port in use asks first; other callers ignore it.
  function openKvmConsole(deviceId, portNumber, { newTab = false } = {}) {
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
    // The console that is open here now is this session's own mark: showing it again asks nothing.
    const mine = inlineConsoleRef.current?.deviceId === deviceId && String(inlineConsoleRef.current?.port) === String(portNumber);
    if (mine && !newTab) return "inline";
    if (!port?.in_use || mine) return launchKvmConsole(deviceId, portNumber, name, newTab ? openConsolePopup(url) : null);
    const label = port.label?.trim() || `Port ${portNumber}`;
    let popup = null;
    return confirm({
      title: `Open the console of ${label} on ${name}?`, action: "Open anyway", tone: "primary",
      targets: [`${label} (P${portNumber}) on ${name}`],
      impact: `${label} on ${name} is marked in use. Someone else may be working on it now.`,
      // The port's server is the target shown: a port relabelled meanwhile (a poll) is a different server.
      revalidate: () => {
        const now = portOf(kvmStatusesRef.current)?.label?.trim();
        return now && now !== label ? `Port ${portNumber} on ${name} is ${now} now, not ${label}. Nothing was opened; open the console again.` : null;
      },
      onAccept: () => { if (newTab) popup = openConsolePopup(url); },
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

  // Without a popup (the default, or a blocked one) the console opens inside the page and nothing on it is lost.
  function launchKvmConsole(deviceId, portNumber, name, popup) {
    const base = `/api/kvms/${encodeURIComponent(deviceId)}`;
    const url = `${base}/autologin?port=${encodeURIComponent(portNumber)}`;
    // Resolves to this session's lease ("" from a server without leases), or null when marking failed.
    const leaseP = fetch(`${base}/ports/${encodeURIComponent(portNumber)}/mark-in-use`, { method: "POST" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json().catch(() => null);
        loadKvmStatus(deviceId);   // show it in use now, not at the next poll
        return typeof data?.lease === "string" ? data.lease : "";
      })
      .catch(() => {
        setKvmOpenError("The console opened, but the port could not be marked in use. Check that you are still signed in.");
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
      // reads as the Lab page: record the current page first, so closing the console returns to it.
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

  // fromHistory: Back already left the console's history entry. keepalive: the page is going away. Gives the wait for the port.
  function closeInlineConsole({ fromHistory = false, keepalive = false } = {}) {
    const current = inlineConsoleRef.current;
    if (!current) return undefined;
    showInlineConsole(null);
    const freed = releasePort(current.deviceId, current.port, current.leaseP, { keepalive });
    if (!fromHistory && history.state?.kvmConsole) history.back();
    return freed;
  }
  const closeConsoleRef = useRef(closeInlineConsole);
  closeConsoleRef.current = closeInlineConsole;
  // Signing out frees the port first: afterwards the server refuses it, and the port would say "In use" for hours.
  useEffect(() => beforeSignOut(() => closeConsoleRef.current({ keepalive: true })), []);

  // History listeners kept apart from onPop: Back closes the inline console;
  // leaving the page frees the inline console's port (fetch keepalive carries the CSRF header, sendBeacon cannot).
  useEffect(() => {
    const onHistory = () => {
      if (!history.state?.kvmConsole) closeConsoleRef.current({ fromHistory: true });
      else if (!inlineConsoleRef.current) { leaveConsoleStep(); setVisit(n => n + 1); }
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
  // Live sync (the owner's rule, 2026-11-10): a change saved anywhere (another browser, the 3D twin, Locations, Scan &
  // Track, the assistant) shows here within seconds, without a reload. The change feed (./api/changes.js) runs once per
  // page; the app reloads the device list and its labels on "devices", and every PDU / KVM reading and maintenance on
  // "devices" and "power" (a saved outlet label shows in the readings). The window provider reloads what the Lab page
  // and the windows read; each other page reloads its own stores. The polls stay as a fallback.
  useEffect(() => { startChangeFeed(); }, []);
  useLiveReload(["devices", "power"], async domains => {
    const has = domain => domains.includes(domain);
    const jobs = [];
    if (has("devices")) jobs.push(loadDevices());
    if (has("devices") || has("power")) jobs.push(refreshAllStatuses(), pdus.length ? loadMaintenance() : null);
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

  // The X clears every port's mark on this KVM, including other people's: ask first and name them. The ports are
  // read again before the marks are cleared; another set than the one shown clears nothing.
  async function handleMarkKvmFree(id) {
    const name = devices.find(d => d.id === id)?.name || "KVM";
    const inUse = status => (status?.ports || []).filter(p => p.in_use)
      .map(p => (p.label?.trim() && !/^port\s*\d+$/i.test(p.label.trim()) ? `Port ${p.number}, ${p.label.trim()}` : `Port ${p.number}`));
    const ports = inUse(kvmStatuses[id]);
    const accepted = await confirm({
      title: `Mark all ports of ${name} free?`, action: "Mark all free",
      targets: ports, noun: "port in use", plural: "ports in use",
      impact: "Whoever is on a console stays connected, but its port shows as free.",
      revalidate: async () => {
        const fresh = await api.getKvmStatus(id);
        setKvmStatuses(s => ({ ...s, [id]: fresh }));
        const now = inUse(fresh);
        return now.join("\n") === ports.join("\n") ? null
          : `The ports in use on ${name} changed. Now: ${now.join("; ") || "none"}. Nothing was marked free. Close this and try again.`;
      },
    });
    if (!accepted) return;
    setKvmOpenError("");                            // what the try before this one said
    try {
      await api.markKvmFree(id);
      await loadKvmStatus(id);
      labWindowRef.current?.toast(`${name}: every port shows as free now`);
    } catch (e) { setKvmOpenError(`The ports of ${name} were not marked free: ${errorMessage(e)}`); }
  }

  // Every switch asks first; confirmed: the caller asked already (the PDU window, the Lab page and the Power page do). The
  // outlet is read again before it is switched. Resolves to { ok } or { ok: false, error } for the notice next to the
  // outlet, or undefined when nothing was sent.
  async function handleOutletAction(device, outletNumber, action, confirmed = false) {
    if (!canOperate) return;
    if (!confirmed && !(await confirm(outletQuestion({ device, shown: pduStatuses[device.id], number: outletNumber, action, reread: () => rereadPdu(device.id) })))) return;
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

  // The Admin menu (one place, R1): Users, Engineers, SSH, AI assistant and Help & About, each for the roles that use
  // it. A bare ?tab=admin, or a section this account cannot see, opens the first section it can.
  const adminMenu = adminPages({ canOperate, canAdmin, accounts: accountMode === "accounts" }).map(page => page.id);
  const adminPage = adminMenu.includes(adminSection) ? adminSection : adminMenu[0];
  useEffect(() => { document.title = pageTitle(mainTab, adminPage); }, [mainTab, adminPage]);
  const toggleAssistant = () => setAssistantOpen(open => !open);
  const lab = mainTab === "lab";
  // Full-height terminal: no assistant panel over it, and terminal text never reaches the assistant.
  const sshPage = mainTab === "ssh";
  const page = name => !loading && mainTab === name;
  // What "this server" means to the assistant: the server of the open console, else the open window.
  const consoleKey = inlineConsole && windowKey(kvmStatuses[inlineConsole.deviceId]?.ports?.find(p => String(p.number) === String(inlineConsole.port))?.label);
  const onScreen = consoleKey ? { kind: "server", id: consoleKey } : windowTarget;

  return (
    <SearchContext.Provider value={search}>
    <LabWindowProvider devices={devices} devicesRead={deviceList !== null} pduStatuses={pduStatuses} kvmStatuses={kvmStatuses} maintenance={maintenance}
      apiRef={labWindowRef} onWindowChange={setWindowTarget} dock={lab}
      app={{ goTo, outletAction: handleOutletAction, turnOnAll: handleTurnOnAll, openMaintenance: (mode, pduId) => setMaintenanceDialog({ mode, pduId }),
        saveLabels, markKvmFree: handleMarkKvmFree, openConsole: openKvmConsole, switchFeeds,
        refresh: async () => { await loadDevices(); await refreshAllStatuses(); } }}>
    <div className="sh-app" data-page={mainTab}>
      <TopBar page={mainTab} section={adminPage} go={goTo} goAdmin={navigateAdmin} remoteInstall={pxeConfig?.enabled === true} version={version}
        assistant={assistantShown && !sshPage ? { open: assistantOpen, toggle: toggleAssistant } : null} />
      <WindowBackdrop>
      <div className="sh-alerts">
        {deviceError && <div role="alert" className="k-note" data-tone="bad"><span>The devices could not load: {deviceError}</span><Btn size="sm" onClick={loadDevices}>Try again</Btn></div>}
        {kvmOpenError && <div role="alert" className="k-note" data-tone="warn"><span>{kvmOpenError}</span><Btn size="sm" onClick={() => setKvmOpenError("")}>Close</Btn></div>}
      </div>
      {loading && <div className="sh-wait" role="status">Connecting to Lab Manager…<small>Reading the PDUs, the KVMs and the servers</small></div>}
      {page("lab") && <LabPage visit={visit} lastUpdated={lastUpdated} remoteInstall={pxeConfig?.enabled === true} onRefresh={async () => { await loadDevices(); await refreshAllStatuses(); }} />}
      {page("inventory") && <EquipmentPage />}
      {page("power") && <PowerPage visit={visit} lastUpdated={lastUpdated} maintenanceError={maintenanceError} />}
      {page("consoles") && <ConsolesPage lastUpdated={lastUpdated} />}
      {page("images") && <ImagesPage />}
      {page("scan") && <ScanView visit={visit} />}
      {page("monitoring") && <MonitoringView visit={visit} />}
      {page("pxe") && (canOperate && pxeConfig?.enabled === true
        ? <RemoteInstallView visit={visit} config={pxeConfig} onOpenConsole={openKvmConsole} kvmNames={Object.fromEntries(kvms.map(k => [k.id, k.name]))} />
        : <main className="k-page"><header className="k-page-head"><h1>Remote install</h1></header>
            <p role={pxeConfig === undefined ? "status" : "alert"} className="k-note">
              {!canOperate ? "Remote install needs the Operator or Admin role."
                : pxeConfig === undefined ? "Loading remote install settings…"
                : pxeConfigError ? `Remote install settings could not load: ${pxeConfigError}`
                : "Remote install is not enabled on this server."}
            </p></main>)}
      {page("changelog") && <ChangelogPage version={version} />}
      {page("account") && <AccountSettings />}
      {page("admin") && adminPage === "users" && canAdmin && <UsersView />}
      {page("admin") && adminPage === "engineers" && canAdmin && <EngineersView />}
      {page("admin") && adminPage === "assistant" && canAdmin && <AssistantKeyView />}
      {page("admin") && adminPage === "ssh" && <SshAdmin />}
      {page("admin") && adminPage === "help" && <HelpPage version={version} refreshSeconds={preferences.refresh_seconds} onOpenChangelog={() => goTo("changelog")} />}
      {page("ssh") && <SshTerminal serverKey={new URLSearchParams(location.search).get("server") || ""} onExit={() => goTo("lab")} />}

      {twinFrameSrc && (
        <iframe ref={twinFrameRef} title="3D Digital Twin" src={twinFrameSrc} hidden={!twinShown} onLoad={twinFrameLoaded}
          className="w-full flex-1 border-0" style={{ minHeight: "calc(100vh - 150px)" }} allow="fullscreen" />
      )}
      </WindowBackdrop>

      {inlineConsole && <ConsolePane key={`${inlineConsole.deviceId}:${inlineConsole.port}`} console={inlineConsole} onClose={() => closeInlineConsole()} onOpen={openKvmConsole} />}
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
      {!sshPage && assistantShown && <AssistantPanel open={assistantOpen} onOpenChange={setAssistantOpen} context={{tab: mainTab, rack: null, detail: assistantDetail(onScreen, devices)}} navigate={goTo} openDetail={openDetail} devices={devices} onOpenConsole={openKvmConsole} onDataChanged={async () => { await loadDevices(); await refreshAllStatuses(); }} />}
    </div>
    </LabWindowProvider>
    </SearchContext.Provider>
  );
}

// ?tab=display: the read-only lab display for the wall TV at the lab entrance. It replaces the whole page (no header,
// footer, assistant panel, What's new or dialogs) and reads its own data, so the site's polling does not run behind it.
const displayRequested = () => new URLSearchParams(window.location.search).get("tab") === "display";
export default function App() {
  // The address of a page that is gone becomes the one that replaced it before LabManagerApp reads ?tab=.
  const [display, setDisplay] = useState(() => { leaveRetiredPage(); return displayRequested(); });
  useEffect(() => {
    const followUrl = () => setDisplay(displayRequested());
    window.addEventListener("popstate", followUrl);
    return () => window.removeEventListener("popstate", followUrl);
  }, []);
  return display ? <LabDisplay /> : <LabManagerApp />;
}
