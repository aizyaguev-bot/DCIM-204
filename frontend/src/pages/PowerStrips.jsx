// The PDUs of the Power page, one strip each: its name and load at the left, every outlet beside it in rows of twelve,
// the same places as on the PDU and on the Lab page's map (styles: power.css).
import { maintenanceText, shortTime } from "../components/MaintenanceColumn.jsx";
import { rackLabel } from "../components/racks/floors.js";
import { freeText, kw } from "../map/mapModel.js";
import { cx, Mark } from "../ui/kit.jsx";
import { ampsText, climate, loadTone, nameWidth, outletId, outletReading, outletSays, outletWord, PER_ROW, pduState } from "./powerModel.js";

const TONE = { bad: "k-bad", warn: "k-warn" };
const rows = pdu => Math.max(1, Math.ceil(pdu.outlets.length / PER_ROW));

// hits: the ids a search or a filter leaves (null: no search). running: { [outlet id]: "on" | "off" | "cycle" }.
export default function PowerStrips({ map, pick, hits, running, phone, onPick }) {
  // They share the height by their rows, up to 62 px a row (92 for the label). Each keeps what its label and its outlets need; a low window scrolls them.
  const sizes = phone ? undefined : { gridTemplateRows: map.pdus.map(p => `minmax(min-content, ${rows(p)}fr)`).join(" "), maxHeight: map.pdus.reduce((sum, p) => sum + Math.max(rows(p) * 62, 92) + 9, 3) };
  return <div className="pw-pdus" data-pdus="" style={sizes}>
    {map.pdus.map(pdu => <Strip key={pdu.id} pdu={pdu} map={map} pick={pick?.pdu?.id === pdu.id ? pick : null} hits={hits} running={running} onPick={onPick}/>)}
  </div>;
}

function Strip({ pdu, map, pick, hits, running, onPick }) {
  const trouble = pduState(pdu), air = climate(pdu), amps = ampsText(pdu), id = `pw-pdu-${pdu.id}`;
  const least = pdu.partial && pdu.watts != null;
  const blind = pdu.outlets.filter(o => o.kind === "unknown").map(o => o.n), unread = blind.length === pdu.outlets.length;
  const tab = pick?.kind === "outlet" ? pick.o.n : pdu.outlets[0]?.n;      // one Tab stop per PDU; the arrows go on from there
  return <section className="pw-pdu" aria-labelledby={id} data-pdu={pdu.id}>
    <header className="pw-l" data-on={pick?.kind === "pdu" ? "" : undefined} data-dim={hits && !pdu.outlets.some(o => hits.has(outletId(pdu.id, o.n))) ? "" : undefined}>
      <h2 id={id}><button type="button" aria-pressed={pick?.kind === "pdu"} title={`All about ${pdu.name}`} onClick={() => onPick(pdu.id)}><span className="k-cut">{pdu.name}</span></button>
        <span className="pw-w" title={least ? `At least ${kw(pdu.watts)}: ${blind.length ? `no reading from outlet ${blind.join(", ")}` : "a part of its reading is missing"}` : undefined}>{pdu.watts == null ? "" : kw(pdu.watts)}{least && <><span aria-hidden="true">+</span><span className="k-sr"> at least</span></>}</span></h2>
      <div className="pw-bar" data-tone={loadTone(pdu.load) || undefined} data-none={pdu.load == null ? "" : undefined} aria-hidden="true"><i style={{ width: `${Math.min(100, (pdu.load || 0) * 100)}%` }}/></div>
      <p>{pdu.maintenance ? <span className="k-warn k-cut" title={`In maintenance ${maintenanceText(pdu.maintenance)}`}><Mark kind="error" size={11}/>Maintenance since {shortTime(pdu.maintenance.started_at, true)}</span>
        : trouble ? <span className={cx("k-cut", TONE[trouble.tone])} title={trouble.detail}><Mark kind={trouble.mark} size={11}/>{trouble.word}</span>
        : amps ? <><span className={TONE[loadTone(pdu.load)]}>{amps}</span><span>{pdu.headroomAmps.toFixed(1)} A left</span></>
        : <span className="k-cut" title="An outlet gave no reading and the PDU does not report the current at its inlet, so its load is not known">Load not known</span>}</p>
      <p><span className="k-cut">{pdu.racks.map(rackLabel).join(", ") || "No rack"}</span>{!unread && <span title={freeText(pdu)}>{pdu.free ? `${pdu.free} free` : "none free"}</span>}</p>
      {air.length > 0 && <p className="pw-air" title={air.map(a => a.text).join(", ")}>{air.map(a => <span key={a.key} className={TONE[a.tone]}>{a.tone && <Mark kind={a.tone === "bad" ? "down" : "error"} size={11}/>}{(air.length > 2 && a.short) || a.text}</span>)}</p>}
    </header>
    <div className="pw-cells" role="group" aria-label={`Outlets of ${pdu.name}`} style={{ "--rows": rows(pdu) }}>
      {pdu.outlets.map(o => {
        const at = outletId(pdu.id, o.n), server = map.byKey.get(o.serverKey) || null, now = running[at];
        const reading = now ? "Switching" : trouble && o.state === "unknown" ? "" : o.kind === "free" && o.state === "on" ? "" : outletReading(o);
        return <Outlet key={o.n} id={at} o={o} server={server} word={o.kind === "free" || (o.kind === "dark" && pdu.maintenance) ? "" : outletWord(o, server)} reading={reading} says={now ? `Outlet ${o.n}, being switched` : outletSays(o, server)} on={pick?.kind === "outlet" && pick.o.n === o.n} dim={!!hits && !hits.has(at)} tab={o.n === tab} onPick={onPick}/>;
      })}
      {!pdu.outlets.length && <p className="k-dim pw-noout">{trouble ? trouble.detail : "It reports no outlets"}</p>}
    </div>
  </section>;
}

// Number, reading, name. A red mark before the name: its server gives no ping reply. In a PDU that was shut down only the
// names are written: that the others have none is no news there.
function Outlet({ id, o, server, word, reading, says, on, dim, tab, onPick }) {
  const down = server?.status.tone === "bad";
  return <button type="button" className="pw-o" data-o={id} data-kind={o.kind} data-off={o.state === "off" ? "" : undefined} data-dim={dim ? "" : undefined}
    aria-pressed={on} aria-label={says} title={says} tabIndex={tab ? 0 : -1} onClick={e => onPick(id, { mouse: e.detail > 0, key: e.detail === 0 })}>
    <i>{o.n}</i>{" "}<em>{reading}</em>{" "}{word && <strong dir="auto" style={{ "--w": nameWidth(word) }}>{down && <Mark kind="down" size={11}/>}{word}</strong>}
  </button>;
}
