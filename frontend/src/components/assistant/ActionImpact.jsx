// What a proposal changes and what it leaves as it is, exactly as the server computed it (proposal.impact, never the
// model's words). What goes dark is said by name first; every outlet stands with its PDU and its number (SEC-ACT-17), a
// long list folded in the conversation and at the end of the confirmation (full: AllTargets). A change of names and
// places is one table: what stands there now, and after the change.
import { actionTone, changesText, clientWarnings, dataChangeCount, dataWarnings, excludedGroups, groupTargets, isDataKind, isWide, keptCount, movedPositions, outletsText, pdusText, RISK_LABELS, riskOf,
  serversText, unplacedLines } from "../../api/assistantActions.js";
import { Mark } from "../../ui/kit.jsx";
import { isDefaultName } from "../../map/mapModel.js";
import { changeTable, keptByPdu, needsText, shownWarnings, targetNames, tidy } from "./panelModel.js";
import { Fold, Names, Say } from "./parts.jsx";
import { isLow } from "./useAssistantFrame.js";

const STATES = { on: "דולק עכשיו", off: "כבוי עכשיו", cycling: "באתחול", unknown: "מצב לא ידוע" };
// Once it is decided, the stored state is history and not what is so now.
const PAST_STATES = { on: "היה דולק בעת ההצעה", off: "היה כבוי בעת ההצעה", cycling: "היה באתחול בעת ההצעה", unknown: "מצב לא ידוע בעת ההצעה" };
const CAPTIONS = { off: "מה ייכבה", on: "מה יודלק", cycle: "מה יאותחל (ניתוק והחזרה)", maintenance_off: "מה ייכבה (מעבר לתחזוקה)", maintenance_on: "מה יודלק (חזרה מתחזוקה)" };
const KEPT = { off: "לא ייכבו", maintenance_off: "לא ייכבו", cycle: "לא יאותחלו", on: "לא יודלקו", maintenance_on: "לא יודלקו" };
// These may still carry power, so every one of them is named also in the short view.
const ALWAYS_NAMED = ["unreachable", "unknown_state"];
const FEW = 4;

const pdusOf = targets => new Set(targets.map(t => t.pdu_id)).size;
const countsText = ({ outlets, pdus, servers }) => `${outletsText(outlets)} ב־${pdusText(pdus)}${servers > 0 ? `, ${serversText(servers)}` : ""}`;

// What hangs on the outlets, by name: that is what a person checks, before the numbers.
function Who({ targets, most }) {
  const { names, bare } = targetNames(targets);
  return <><Names list={names} most={most}/>{bare > 0 && `${names.length ? ", וגם " : ""}${outletsText(bare)} בלי תווית`}</>;
}

function Outlets({ targets, pdu = true, past }) {
  const words = past ? PAST_STATES : STATES;
  return <table className="as-table">
    <thead className="k-sr"><tr><th scope="col">שקע</th><th scope="col">ציוד</th><th scope="col">מצב</th></tr></thead>
    <tbody>{targets.map(t => <tr key={`${t.pdu_id}:${t.outlet}`}>
      <th scope="row">{pdu && <><bdi>{t.pdu_name}</bdi>, </>}שקע {t.outlet}</th>
      <td>{isDefaultName(t.label) ? <span className="as-dim">בלי תווית</span> : <b><bdi dir="auto">{t.label}</bdi></b>}{t.server && t.server !== t.label && <small>שרת <bdi>{t.server}</bdi></small>}</td>
      <td className="as-end" data-tone={t.state === "unknown" ? "warn" : undefined}>{words[t.state] || words.unknown}</td>
    </tr>)}</tbody>
  </table>;
}

// All of them: a line per PDU with its names, which opens to its outlets.
function PduList({ targets, open, past }) {
  return <ul className="as-pdus">{groupTargets(targets).flatMap(rack => rack.pdus).map(pdu => <li key={pdu.pdu_id}>
    <Fold open={open || undefined} title={<b><bdi>{pdu.pdu_name}</bdi></b>} note={<>{outletsText(pdu.outlets.length)}{pdu.rack && <>, <bdi>{pdu.rack}</bdi></>}<span className="as-names"><Who targets={pdu.outlets}/></span></>}>
      <Outlets targets={pdu.outlets} pdu={false} past={past}/>
    </Fold>
  </li>)}</ul>;
}

// A line per PDU with its outlets; the PDUs that are left out as a whole stand together.
const KeptLines = ({ whole, pdus }) => <>
  {whole.length > 0 && <p><Names list={whole}/> (כל ה-PDU)</p>}
  {pdus.map(p => <p key={p.name}><bdi>{p.name}</bdi>: {p.outlets.map((o, i) => <span key={i}>{i > 0 && ", "}שקע {o.outlet}{o.label && <> (<bdi dir="auto">{o.label}</bdi>)</>}</span>)}</p>)}
</>;
function Kept({ proposal, full }) {
  const { excluded } = proposal.impact, groups = excludedGroups(excluded), n = keptCount(excluded);
  if (!groups.length) return null;
  const named = groups.filter(g => g.tone !== "zinc"), rest = groups.filter(g => g.tone === "zinc");
  return <div className="as-part">
    {n > 0 && <p><b>{KEPT[proposal.sw] || "לא ייכללו"}: {n === 1 ? "רכיב אחד" : `${n} רכיבים`}</b></p>}
    {named.length > 0 && <ul className="as-warns">{named.map(g => {
      const { shown, rest, more } = keptByPdu(g.items, full || ALWAYS_NAMED.includes(g.reason) ? Infinity : FEW);
      return <li key={g.reason}><Mark kind="error"/><div>
        <KeptLines {...shown}/>
        <small>{tidy(g.row)}</small>
        {more > 0 && <Fold title={`ועוד ${more}`}><KeptLines {...rest}/></Fold>}
      </div></li>;
    })}</ul>}
    {rest.length > 0 && <p className="as-small">{rest.map(g => `${g.short}: ${g.count}`).join(", ")}</p>}
  </div>;
}

// The change itself, also as the result of one (past). At most `most` lines before the rest is folded.
export function DataChanges({ changes, positions, unplaced, warnings = [], past = false, most = Infinity }) {
  const rows = changeTable(changes, positions), left = unplacedLines(unplaced, warnings, past);
  const table = (lines, head) => <table className="as-table as-diff">
    <thead className={head ? undefined : "k-sr"}><tr><th scope="col"><span className="k-sr">מה משתנה</span></th><th scope="col">{past ? "לפני" : "עכשיו"}</th><th scope="col">{past ? "אחרי" : "אחרי השינוי"}</th></tr></thead>
    <tbody>{lines.map(r => <tr key={r.key}><th scope="row"><Say links={false}>{r.name}</Say><small>{r.what}</small></th><td><Say links={false}>{r.before}</Say></td><td><b><Say links={false}>{r.after}</Say></b></td></tr>)}</tbody>
  </table>;
  const shown = rows.length > most + 1 ? rows.slice(0, most) : rows;
  return <>
    {rows.length > 0 && table(shown, true)}
    {rows.length > shown.length && <Fold title={`עוד ${changesText(rows.length - shown.length)}`}>{table(rows.slice(shown.length), false)}</Fold>}
    {left.length > 0 && <ul className="as-warns">{left.map(line => <li key={line.name} data-server=""><Mark kind="error"/><p><Say links={false}>{line.text}</Say></p></li>)}</ul>}
  </>;
}

function DataImpact({ proposal, full, past }) {
  const { changes, positions, unplaced, warnings_he: warnings } = proposal.impact;
  // Clearing the names keeps the place in the rack: said here unless the server says it.
  const stays = proposal.kind === "server_clear" && !movedPositions(positions).length && !warnings.some(w => w.includes("המיקום בארון"));
  return <div className="as-part">
    <h5 className="as-h">{past ? "השינויים שהוצעו" : "מה ישתנה"} <small>(החשמל לא ישתנה)</small></h5>
    {dataChangeCount(changes, positions) ? <DataChanges changes={changes} positions={positions} unplaced={unplaced} warnings={warnings} most={full ? Infinity : 8}/> : <p className="as-small">אין שינויים ברשימה.</p>}
    {stays && <p className="as-small">המיקום בארון לא ישתנה.</p>}
  </div>;
}

// The whole rack or lab going dark is said on a red ground; a small or a safe one in a plain line.
export function Risk({ proposal }) {
  const risk = riskOf(proposal), quiet = risk === "info" || risk === "data";
  return <p className="as-risk" data-wide={isWide(proposal) && actionTone(proposal) === "danger" ? "" : undefined}>{!quiet && <Mark kind="error"/>}<span><b>{tidy(RISK_LABELS[risk])}</b>. {needsText(proposal)}</span></p>;
}

// What the server warns about, and what this page adds from the server's own numbers while it still matters.
export const proposalWarnings = proposal => (isDataKind(proposal) ? dataWarnings(proposal).map(text => ({ text, server: true }))
  : [...shownWarnings(proposal.impact.warnings_he, proposal.impact.excluded).map(text => ({ text, server: true })), ...(proposal.status === "pending" ? clientWarnings(proposal) : []).map(text => ({ text }))]);
export const Warnings = ({ list }) => list.length > 0 && <ul className="as-warns">{list.map((w, i) => <li key={i} data-server={w.server ? "" : undefined}>{w.server && <Mark kind="error"/>}<p><Say links={false}>{w.text}</Say></p></li>)}</ul>;

// past: what was proposed, and not what is going to happen.
export default function ActionImpact({ proposal, full = false, past = false }) {
  if (!proposal) return null;
  if (isDataKind(proposal)) return <DataImpact proposal={proposal} full={full} past={past}/>;
  const { counts, targets, servers } = proposal.impact;
  if (proposal.sw === "none") return servers.length ? <p className="as-part">שרת: <Names list={servers}/></p> : null;
  return <>
    <div className="as-part">
      <h5 className="as-h">{CAPTIONS[proposal.sw] || "מה ישתנה"} <small><Say links={false}>{countsText(counts)}</Say></small></h5>
      {!targets.length ? null : targets.length <= FEW ? <Outlets targets={targets} past={past}/> : <>
        <p className="as-who"><Who targets={targets} most={full ? Infinity : 8}/></p>
        {!full && <Fold title="רשימה מלאה" note={`(${outletsText(targets.length)})`}><PduList targets={targets} open={pdusOf(targets) === 1} past={past}/></Fold>}
      </>}
    </div>
    <Kept proposal={proposal} full={full}/>
  </>;
}

// Every outlet of a long list, for the confirmation: after everything else that must be read. Folded on a low screen,
// where the fields come after it.
export function AllTargets({ proposal }) {
  const { targets } = proposal.impact;
  return !isDataKind(proposal) && targets.length > FEW && <div className="as-part"><h5 className="as-h">כל השקעים <small>{targets.length}</small></h5><PduList targets={targets} open={pdusOf(targets) <= 2 && !isLow()}/></div>;
}
