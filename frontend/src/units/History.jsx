// What happened to a unit, the newest first: when, what, and a line about it. The rows are the server window's Activity.
import { useState } from "react";
import { Section } from "../server/sections/parts.jsx";
import { Btn } from "../ui/kit.jsx";
import { formatTime } from "../window/format.js";
import { whenWords } from "./unitText.js";

const FEW = 4;

export default function History({ events, noun }) {
  const [all, setAll] = useState(false);
  return <Section title="History" id="history">
    {!events.length ? <p className="k-dim">Nothing recorded for this {noun} yet</p> : <ol className="sv-events">
      {(all ? events : events.slice(0, FEW)).map((e, i) => <li key={`${e.at}-${i}`}>
        <time dateTime={typeof e.at === "string" ? e.at : undefined} title={formatTime(e.at).replace(/^on /, "") || undefined}>{whenWords(e.at) || "No time"}</time>
        <span className="sv-event" dir="auto">{e.text}</span>{e.detail && <small dir="auto">{e.detail}</small>}
      </li>)}
    </ol>}
    {events.length > FEW && <Btn size="sm" kind="quiet" className="sv-more" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? "Show fewer" : `Show all ${events.length}`}</Btn>}
  </Section>;
}
