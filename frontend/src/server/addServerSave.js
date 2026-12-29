// Saving a new server (Operator), shared by the Add server dialog and the Lab page's free floor. The order matters:
//   1. its floor is pinned (rack_slots), so it is drawn there and no other server moves; with an outlet of a PDU that
//      stands in another rack (a shared one) its rack is saved too (rack_overrides), else it is drawn on that rack;
//   2. the outlet gets its name (PATCH /api/devices/{id}/labels with the PDU's SAVED labels and If-Match); a refusal
//      takes the pin and the rack back, so nothing is left half added;
//   3. then the optional parts, each reported when it fails and never undoing the server: the KVM port's name, the
//      owner and the address to ping.
// -> { key, name, notSaved: [text] }; throws the text to show when nothing was added.
import { saveLayout } from "../api/layout.js";
import { putOwner } from "./useOwnerSave.js";
import { saveMonitorAddress } from "./monitorAddress.js";
import { windowKey } from "./serverKey.js";
import { dcimId, labelsWith, withPin, withRack, withoutPin, withoutRack } from "./addServerModel.js";

const saveError = (e, device) => (e?.status === 409
  ? `The port names of ${device} were changed in another session. The lists now show the latest; check them and save again.`
  : e?.detail || e?.message || "The change was not saved.");

// outlet: an entry of addServerModel addOutlets; port: one of moveText.js consoleChoices, or null.
export async function saveNewServer({ act, devices, rack, floor, outlet, port = null, name, engineerId = null, address = "" }) {
  const serverName = String(name).trim();
  const key = windowKey(serverName);
  const id = dcimId(serverName);
  const pdu = devices.find(d => d.id === outlet.pduId);
  if (!pdu) throw new Error("Nothing was added: its PDU is not in the lab any more.");
  let pinned = false, racked = false, saving = "rack layout";
  try {
    await act.during(() => saveLayout("/api/rack-slots", doc => withPin(doc, rack, id, floor)));
    pinned = true;
    if (pdu.rack !== rack) { await act.during(() => saveLayout("/api/rack-overrides", doc => withRack(doc, id, rack))); racked = true; }
    saving = pdu.name || pdu.id;
    await act.during(() => act.app.saveLabels(pdu.id, labelsWith(pdu, outlet.outlet, serverName), pdu.labels_revision));
  } catch (err) {
    if (racked) await saveLayout("/api/rack-overrides", doc => withoutRack(doc, id, rack)).catch(() => {});
    if (pinned) await saveLayout("/api/rack-slots", doc => withoutPin(doc, rack, id, floor)).catch(() => {});
    throw new Error(`Nothing was added: ${saveError(err, saving)}`);
  }
  const notSaved = [];
  const kvm = port ? devices.find(d => d.id === port.kvmId) : null;
  if (kvm) {
    try { await act.during(() => act.app.saveLabels(kvm.id, labelsWith(kvm, port.port, serverName), kvm.labels_revision)); }
    catch (err) { notSaved.push(`its KVM port was not saved: ${saveError(err, kvm.name || kvm.id)} Choose it under More › Choose ports.`); }
  }
  if (engineerId && key) {
    try { await act.during(async () => { for (const ownerKey of new Set([key, id])) await putOwner(ownerKey, engineerId); }); }
    catch (err) { notSaved.push(`its owner was not saved: ${err.message || err}`); }
  }
  if (address.trim() && key) {
    try { await act.during(() => saveMonitorAddress({ key, name: serverName, rack, host: address })); }
    catch (err) { notSaved.push(`its address was not saved: ${err.message || err}`); }
  }
  await act.reload(["devices", "layout", "owners", "monitoring"]).catch(() => {});
  return { key, name: serverName, notSaved };
}
