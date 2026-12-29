// Small parts of the assistant's panel: a text whose Latin parts keep their direction inside the Hebrew, the names in it
// that open something, a problem with its way out, a question asked in its place, and the signs ui/Icon.jsx has not.
import { createContext, forwardRef, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Btn, cx, Icon } from "../../ui/kit.jsx";
import { isAnswer, textRuns, thingHref } from "./panelModel.js";
import { useEscape } from "./useAssistantFrame.js";

// What the names open: { find(text), open(thing) }, set by the panel. Without it a name is text like the rest.
export const ThingsContext = createContext({ find: null, open: null });
// The lab as it is now: { lab (map/mapModel.js buildMap, null until it is read), devices }.
export const LabContext = createContext({ lab: null, devices: [] });
// The proposals by id and what can be done with them (useAssistantActions), with the role of the one who looks.
export const ActionsContext = createContext(null);
export const opens = thing => (thing.kind === "pdu" || thing.kind === "kvm" ? `הצג את הפרטים של ${thing.name}` : `הצג את ${thing.name} במפת המעבדה`);

// A name that opens what it names. A link and not a button: it stands inside a sentence, so the stop after it stays on
// its line, and it can be opened in another tab.
function ThingLink({ thing, children }) {
  const { open } = useContext(ThingsContext);
  return <a className="k-lk as-name" href={thingHref(thing)} title={opens(thing)} onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); open(thing); }}>{children}</a>;
}

// <Say>{text}</Say>: every name the site knows is a link, once per text. links={false}: inside a button or a title.
export function Say({ children, links = true }) {
  const { find, open } = useContext(ThingsContext);
  const seen = new Set();
  const part = ({ text, thing }, i) => {
    if (!thing || seen.has(thing)) return text;
    seen.add(thing);
    return <ThingLink key={i} thing={thing}>{text}</ThingLink>;
  };
  return <>{textRuns(children, links && open ? find : null).map((run, i) => (run.ltr ? <bdi key={i} dir="ltr" className={run.whole ? "as-one" : undefined}>{run.parts.map(part)}</bdi> : run.text))}</>;
}

// The one name of a row, as a link when it opens something.
export function Thing({ thing, name }) {
  const { open } = useContext(ThingsContext);
  const text = <bdi dir="auto">{name}</bdi>;
  return thing && open ? <ThingLink thing={thing}>{text}</ThingLink> : text;
}

// Names in a row, each in its own direction: "name" or { name, note }. most: how many are shown before "and N more".
export function Names({ list, most = Infinity }) {
  const shown = list.length > most + 1 ? list.slice(0, most) : list;
  return <>{shown.map((entry, i) => <span key={i}>{i > 0 && ", "}<bdi dir="auto">{entry.name ?? entry}</bdi>{entry.note && ` (${entry.note})`}</span>)}{list.length > shown.length && ` ועוד ${list.length - shown.length}`}</>;
}

export const Spin = () => <span className="as-spin" aria-hidden="true"/>;
export const Loading = ({ children }) => <p role="status" className="as-wait"><Spin/>{children}</p>;
// A button that waits for its own work keeps its place and the focus, and a second press does nothing. doing: its word meanwhile.
export const WorkBtn = forwardRef(function WorkBtn({ busy = false, doing = "", onClick, children, ...button }, ref) {
  return <Btn ref={ref} {...button} aria-disabled={busy || undefined} onClick={busy ? undefined : onClick}>{busy && doing ? <><Spin/>{doing}</> : children}</Btn>;
});

// What went wrong, and what can be done about it.
export function Problem({ children, details = [], tone = "bad", action = "נסה שוב", onAction = null, busy = false, onClose = null, live = "alert" }) {
  return <div role={live} className="k-note as-problem" data-tone={tone}>
    <p>{typeof children === "string" ? <Say links={false}>{children}</Say> : children}</p>
    {details.length > 0 && <ul className="as-ul">{details.map((line, i) => <li key={i}><Say links={false}>{line}</Say></li>)}</ul>}
    {(onAction || onClose) && <div>
      {onAction && <WorkBtn size="sm" busy={busy} onClick={onAction}>{action}</WorkBtn>}
      {onClose && <Btn size="sm" kind="quiet" onClick={onClose}>סגור</Btn>}
    </div>}
  </div>;
}

// The buttons that answer a question (key: which one stands there now) hear only a press that was meant for them.
// answers(event) tells; guard goes on the element around the buttons.
export function useAnswers(key) {
  const since = useRef(null);
  if (since.current?.key !== key) since.current = { key, at: performance.now() };
  const answers = e => isAnswer(e, since.current.at, performance.now());
  return { answers, guard: { onClickCapture: e => { if (!answers(e)) { e.preventDefault(); e.stopPropagation(); } } } };
}

// A button that asks in its own place ("למחוק?") before it does what it says. The focus goes to the button that changes
// nothing, which is what Escape is too, and comes back to this one.
export function AskBtn({ question, yes, no: stay = "ביטול", danger = true, onYes, children, ...button }) {
  const [asking, setAsking] = useState(false);
  const own = useRef(null), back = useRef(false), { guard } = useAnswers(asking);
  const no = () => { back.current = true; setAsking(false); };
  useEscape(asking, no);
  useEffect(() => { if (!asking && back.current) { back.current = false; own.current?.focus(); } }, [asking]);
  if (!asking) return <Btn ref={own} {...button} onClick={() => setAsking(true)}>{children}</Btn>;
  return <span role="group" aria-label={question} className="as-asks" {...guard}>
    <span aria-hidden="true">{question}</span>
    <span><Btn size="sm" kind={danger ? "danger" : "go"} onClick={() => { no(); onYes(); }}>{yes}</Btn><Btn size="sm" autoFocus onClick={no}>{stay}</Btn></span>
  </span>;
}

// A quiet line that opens to what is under it. note: what stands beside it; tone: of the note. open/onToggle: held outside.
export function Fold({ title, note = null, tone = null, open, onToggle, className = "", children }) {
  return <details className={cx("as-fold", className)} open={open} onToggle={onToggle && (e => onToggle(e.currentTarget.open))}>
    <summary><Icon name="chevron" size={14}/><span>{title}{note != null && <> <small data-tone={tone || undefined}>{note}</small></>}</span></summary>
    <div>{children}</div>
  </details>;
}

const SIGNS = {
  mic: <><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/></>,
  speaker: <><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></>,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor"/>,
};
export const Sign = ({ name, size = 18 }) => <svg className="k-i" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{SIGNS[name]}</svg>;

// A field that is as high as its text, so all of it can be read. ref: of the textarea.
export function useGrow(ref, value) {
  useLayoutEffect(() => {
    const fit = () => { const field = ref.current; if (field) { field.style.height = "auto"; field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`; } };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [ref, value]);
}

// The time, once a second while something counts down.
export function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

// Functions that keep their identity and always run their latest version, so a long conversation is not drawn again at
// every key typed under it.
export function useSteady(functions) {
  const latest = useRef(functions);
  latest.current = functions;
  const [steady] = useState(() => Object.fromEntries(Object.keys(functions).map(name => [name, (...args) => latest.current[name](...args)])));
  return steady;
}
