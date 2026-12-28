// open=twin:<id>: the window of a record of the 3D file (lab-twin/lab-data.json: items[], storage[], setups[]): what it
// is, and either its record in Lab Manager or why it has none. Read only: 3D records are edited in the 3D twin.
// Props: { target: { kind: "twin", id }, onClose }
import { Lk } from "../map/dockParts.jsx";
import { Section } from "../server/sections/parts.jsx";
import { TWIN_ENABLED } from "../twinLinks.js";
import { Btn } from "../ui/kit.jsx";
import DeletedNotice from "../units/DeletedNotice.jsx";
import { useDeletedEntry } from "../units/deletedList.js";
import { useLabWindow } from "../window/labWindowContext.js";
import WindowShell from "../window/WindowShell.jsx";
import { classifyTwin } from "./twinRecords.js";
import { liveForTwin } from "./labIndex.js";
import "../units/units.css";

export function findTwinRecord(doc, id) {
  for (const [list, type] of [["items", null], ["storage", "storage"], ["setups", "setup"]]) {
    const hit = (Array.isArray(doc?.[list]) ? doc[list] : []).find(r => r && r.id === id);
    if (hit) return { record: hit, type: type || String(hit.type || "item") };
  }
  return null;
}

const NONE = { operate: false, admin: false };
const TYPES = { opt: "Server", pdu: "PDU", kvm: "KVM", chiller: "Cooling unit", setup: "Rack", storage: "Storage" };
const typeOf = (record, type) => record.typeLabel || TYPES[type] || type.replace(/^equip-/, "").replace(/-/g, " ").replace(/^./, c => c.toUpperCase());

export default function TwinItemWindow({ target, onClose }) {
  const { data, act, can, errors, open } = useLabWindow();
  const doc = data.twin?.data || null;
  const found = doc ? findTwinRecord(doc, target.id) : null;
  const deleted = useDeletedEntry("twin", target.id, doc && !found ? "gone" : null);
  if (!found) {
    const choices = doc ? [...(doc.items || []), ...(doc.storage || []), ...(doc.setups || [])].filter(r => r?.id).map(r => ({ id: r.id, name: r.name || r.id, text: r.type })) : [];
    return <WindowShell kind="twin" name={deleted[0]?.entry?.name || target.id} can={NONE} readOnlyText="" onClose={onClose}
      state={{ word: doc ? (deleted[0] ? "Deleted" : "Not found") : errors.twin ? "Not read" : "Reading the 3D records", tone: "unknown" }}>
      {!doc && errors.twin && <p role="alert" className="k-bad">The 3D records could not be read: {errors.twin}</p>}
      {doc && <DeletedNotice deleted={deleted} canRestore={can.admin} act={act} noun="3D record" choices={choices} onOpen={id => open({ kind: "twin", id }, { replace: true })} fallback={`There is no 3D record with the id ${target.id}.`}/>}
    </WindowShell>;
  }
  const { record, type } = found;
  const { linked, only } = classifyTwin(doc, liveForTwin(data));
  const link = linked.get(record.id) || null;
  const reason = only.find(o => o.id === record.id)?.reason || "";
  const [linkKind, ...rest] = link ? link.split(":") : [];
  const linkTarget = link ? { kind: linkKind, id: rest.join(":") } : null;
  return <WindowShell kind="twin" name={record.name || record.id} mark="none" state={{ word: link ? "In Lab Manager" : "Only in the 3D", tone: "off" }} facts={[typeOf(record, type)]}
    can={NONE} readOnlyText={!can.operate ? "Read only" : TWIN_ENABLED ? "3D records are changed in the 3D twin" : "Read only. 3D records are changed on the 3D page, which is turned off"} onClose={onClose}
    tools={TWIN_ENABLED ? <Btn size="sm" icon="box" onClick={() => act.goTo("twin", { ref: `id:${record.id}` })}>Show in 3D</Btn> : null}>
    <Section title="Record" id="record"><div className="sv-line">{linkTarget ? <Lk onClick={() => act.open(linkTarget)}>Open it in Lab Manager</Lk> : <span dir="auto">{!reason || reason === "3D only" ? "There is nothing like it in Lab Manager" : reason}</span>}</div></Section>
    <section className="lab-window-section un-rows" data-section="details">
      <Row label="Type">{typeOf(record, type)}</Row>
      <Row label="Status">{record.status || <span className="k-dim">Not set</span>}</Row>
      <Row label="Id"><span className="k-mono">{record.id}</span></Row>
      <Row label="Notes">{record.notes || <span className="k-dim">None</span>}</Row>
    </section>
  </WindowShell>;
}

const Row = ({ label, children }) => <div className="un-row"><h3>{label}</h3><div><span className="sv-value un-notes" dir="auto">{children}</span></div></div>;
