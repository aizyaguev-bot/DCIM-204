// What happened to a server, and its ping monitor (v1 §1.5).
//   Activity       ping incidents of its monitor, the removal log (Admin) and moves of the units on its floor
//                  (server/serverHistory.js), newest first; five of them, the rest on a click, and at its end what it does
//                  not have. This session's last change stands at the top of the window (ServerWindow.jsx), not here.
//   MonitorBlock   a part that opens: MonitorDetails (status, last check, links, recent checks) and TargetSettings for
//                  Operators (PUT /api/monitoring/targets/{id}: explicit Save, revision conflict, unticking asks first).
//                  No monitor yet: "Monitor this server" (Operator, POST /api/monitoring/targets).
// Props: { record, can, act, busyRef, wanted (the address asked for it) }.
import { useCallback, useEffect, useRef, useState } from "react";
import MonitorDetails, { monitorRequest } from "../../components/monitoring/MonitorDetails.jsx";
import TargetSettings from "../../components/monitoring/TargetSettings.jsx";
import { Lk } from "../../map/dockParts.jsx";
import { Btn, Icon } from "../../ui/kit.jsx";
import { useLabWindow } from "../../window/labWindowContext.js";
import { useWindowDraft } from "../../window/windowDraft.js";
import { ELSEWHERE_NOTE, buildTimeline, defaultMonitorHost } from "../serverHistory.js";
import { eventDetail, eventTime, fullTime } from "../serverText.js";
import { useIncidents } from "../useIncidents.js";
import { InlineEdit, Section, useWanted } from "./parts.jsx";

// More, Monitor settings (PowerAction): open the monitor's part and bring it into view, focused on the address (or on
// "Monitor this server"). The part focuses it itself once its content is final: the monitor list may still be loading.
// The request stands until the person does something else, however long that takes.
const REVEAL_EVENT = "dcim-server-reveal-monitor";
let revealWanted = false;
const forget = () => { revealWanted = false; };
export function revealMonitor(doc = typeof document !== "undefined" ? document : null) {
  if (!doc?.querySelector('[data-window="server"] [data-section="monitor"]')) return false;
  revealWanted = true;
  for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, forget, { once: true, capture: true });
  window.dispatchEvent(new Event(REVEAL_EVENT));
  return true;
}
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const FEW = 5;
export default function ActivitySection({ record, can, wanted = false }) {
  const lab = useLabWindow();
  const rootRef = useWanted(wanted);             // sec=activity (a Ping monitor row, a shared link)
  const [all, setAll] = useState(false);
  const monitor = record.monitor, loaded = lab.data?.monitoring != null;
  const incidents = useIncidents(monitor?.id || null);
  const entries = buildTimeline({
    key: record.key,
    incidents: incidents.rows,
    removedLog: lab.data?.removed?.log,
    admin: !!can?.admin,
    units: record.units,
    format: ms => eventTime(ms),
  });
  // Its lines come from several lists: "Nothing recorded" is said when all of them were read.
  const unread = [!loaded && "monitoring", record.drawn && lab.data?.rackItems == null && "rackItems", can?.admin && lab.data?.removed == null && "removed"].filter(Boolean);
  const shown = all ? entries : entries.slice(0, FEW), waiting = unread.length > 0 || (monitor && !incidents.loaded);
  const failed = !!incidents.error || unread.some(name => lab.errors?.[name]);
  return <Section title="Activity" id="activity">
    <div ref={rootRef} data-activity="" data-activity-timeline="">
      {incidents.error && <p role="alert" className="k-warn">Its ping history could not load: {incidents.error}</p>}
      {entries.length ? <ol className="sv-events">
        {shown.map(e => <li key={e.id} data-kind={e.kind} data-tone={e.tone}>
          {e.at != null ? <time dateTime={new Date(e.at).toISOString()} title={fullTime(e.at)}>{eventTime(e.at)}</time> : <time>No time</time>}
          <span className={e.tone === "bad" ? "k-bad" : "sv-event"} dir="auto">{e.title}</span>
          {e.detail && <small dir="auto">{eventDetail(e)}</small>}
        </li>)}
      </ol> : <p className="k-dim">{failed ? "Not all of it could be read" : waiting ? "Reading" : "Nothing recorded for this server yet."}</p>}
      {entries.length > FEW && <Btn size="sm" kind="quiet" className="sv-more" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? "Show fewer" : `Show all ${entries.length}`}</Btn>}
      {!waiting && (all || entries.length <= FEW) && <p className="k-dim">{ELSEWHERE_NOTE}</p>}
    </div>
  </Section>;
}

export function MonitorBlock({ record, can, act, busyRef, wanted = false }) {
  const lab = useLabWindow();
  const rootRef = useRef(null);
  const monitor = record.monitor, timezone = lab.data?.monitoring?.timezone || undefined;
  // The monitor list (GET /api/monitoring) may arrive after the server list: until then nothing says "no monitor".
  const loaded = lab.data?.monitoring != null;
  const [open, setOpen] = useState(wanted);
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState(false);       // something was typed in the settings and not saved yet
  const reload = useCallback(() => lab.reload(["monitoring"]), [lab.reload]);
  useWindowDraft("the ping monitor's settings", typed);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => { setOpen(true); setTick(n => n + 1); };
    window.addEventListener(REVEAL_EVENT, again);
    return () => { forget(); window.removeEventListener(REVEAL_EVENT, again); };
  }, []);
  useEffect(() => {
    if (!revealWanted || !loaded) return;
    forget();
    const part = rootRef.current?.closest("[data-section]");
    if (!part) return;
    part.scrollIntoView({ block: "start", behavior: calm() ? "auto" : "smooth" });
    part.querySelector('input[aria-label^="Address for"]:not([disabled]), [data-monitor-add] button, [data-monitor-add] input')?.focus({ preventScroll: true });
  }, [tick, loaded, open]);

  // Its details open below the row, often under the window's lower edge: they come into view, also when their last lines arrive.
  const pressed = useRef(false);
  useEffect(() => {
    const part = rootRef.current?.closest("[data-section]");
    if (!open || !pressed.current || !part || typeof ResizeObserver === "undefined") return undefined;
    pressed.current = false;
    const watch = new ResizeObserver(() => part.scrollIntoView({ block: "nearest" })), end = setTimeout(() => watch.disconnect(), 1500);
    watch.observe(part);
    return () => { clearTimeout(end); watch.disconnect(); };
  }, [open]);

  // The focus goes to what stands in the form's place: Monitor this server again, or Details of the new monitor.
  const stopAdding = () => { setAdding(false); requestAnimationFrame(() => rootRef.current?.querySelector("button")?.focus({ preventScroll: true })); };
  async function add({ host }) {
    await act.during(async () => {
      await monitorRequest("/targets", "POST", { name: record.name, host: host.trim(), rack: record.drawn?.rack || record.rack || "" });
      await reload();
    });
    act.toast?.(`${record.name} is monitored now, at ${host.trim()}.`);
  }
  return <section className="lab-window-section sv-sec" data-section="monitor" data-open={open ? "" : undefined} aria-label="Ping monitor">
    <h3>Ping monitor</h3>
    <div className="lab-window-section-body" ref={rootRef} data-activity-monitor="">
      {!loaded ? <p role="status" className="k-dim">{lab.errors?.monitoring ? <>The ping monitor could not load: {lab.errors.monitoring}. <Lk onClick={reload}>Try again</Lk></> : "Reading"}</p>
        : !monitor ? <div data-monitor-add="">
          {adding ? <InlineEdit what="the address to ping" can={!!can?.operate} busyRef={busyRef} onSave={add} onClose={stopAdding}
            fields={[{ name: "host", label: "IP address or DNS name", value: defaultMonitorHost(record), maxLength: 253, mono: true }]}/>
            : <div className="sv-line"><span className="k-dim">Nothing checks this server</span>{can?.operate && <Btn size="sm" className="sv-end" onClick={() => setAdding(true)}>Monitor this server</Btn>}</div>}
        </div>
        : <div className="sv-line"><span>{monitor.enabled === false ? "Paused" : monitor.checked_at ? <>Last check {eventTime(Date.parse(monitor.checked_at))}</> : "Not checked yet"}</span>
          <Btn size="sm" kind="quiet" className="sv-end sv-fold" aria-expanded={open} aria-label={can?.operate ? "Details: the settings and the recent checks of its ping monitor" : "Details: the recent checks of its ping monitor"} onClick={() => { pressed.current = !open; setOpen(o => !o); }}>Details<Icon name="down" size={14}/></Btn></div>}
    </div>
    {loaded && monitor && (open || typed) && <div className="sv-monitor" hidden={!open}>
      <MonitorDetails key={monitor.id} target={monitor} timezone={timezone} compact headingLevel={4}
        settings={can?.operate ? <TargetSettings key={monitor.id} target={monitor} onSaved={reload} during={act.during} onDirty={setTyped}/> : null}/>
    </div>}
  </section>;
}
