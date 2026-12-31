// open=dev:<device id>: the window of a PDU, a KVM or a rack row (a rack-kind device opens its rack's window).
// Dispatches to PduWindow / KvmWindow / RackWindow.
// A server removed from the lab shows nowhere: its name still written on an outlet or KVM port reads as that port's
// default name ("Outlet 22", "Port 8"), as on the map (api/removedServers.js with data.hidden).
// Props: { target: { kind: "dev", id, sec? }, onClose }
import { useMemo, useRef } from "react";
import { withoutRemovedDevice, withoutRemovedStatus } from "../api/removedServers.js";
import { rackLabel } from "../components/racks/floors.js";
import DeletedNotice from "../units/DeletedNotice.jsx";
import { useDeletedEntry } from "../units/deletedList.js";
import { useLabWindow } from "../window/labWindowContext.js";
import WindowShell from "../window/WindowShell.jsx";
import PduWindow from "./PduWindow.jsx";
import KvmWindow from "./KvmWindow.jsx";
import RackWindow from "./RackWindow.jsx";

export default function DeviceWindow({ target, onClose }) {
  const { data, act, can } = useLabWindow();
  const devices = data.devices || [];
  const found = devices.find(d => d.id === target.id);
  const reading = found?.kind === "pdu" ? data.pduStatuses?.[found.id] : found?.kind === "kvm" ? data.kvmStatuses?.[found.id] : undefined;
  const device = useMemo(() => withoutRemovedDevice(found, data.hidden), [found, data.hidden]);
  const status = useMemo(() => withoutRemovedStatus(reading, data.hidden), [reading, data.hidden]);
  const seen = useRef(null);                                 // the device as it was shown last: its name when it is gone
  if (found) seen.current = found;
  if (device?.kind === "pdu") return <PduWindow target={target} device={device} status={status} can={can} act={act} onClose={onClose}/>;
  if (device?.kind === "kvm") return <KvmWindow target={target} device={device} status={status} can={can} act={act} onClose={onClose}/>;
  if (device?.kind === "rack" && device.rack) return <RackWindow target={{ kind: "rack", id: device.rack }} onClose={onClose}/>;
  return <Missing target={target} devices={devices} seen={seen.current} onClose={onClose}/>;
}

// A PDU or KVM removed here or in another session (or a link to one that never existed): who deleted it, with Restore, or
// a search over the PDUs and KVMs there are.
function Missing({ target, devices, seen, onClose }) {
  const { act, can, open } = useLabWindow();
  const deleted = useDeletedEntry("device", target.id, devices.length ? "gone" : null), [entry] = deleted;
  const choices = devices.filter(d => d.kind === "pdu" || d.kind === "kvm").map(d => ({ id: d.id, name: d.name, place: rackLabel(d.rack), text: d.ip }));
  return <WindowShell kind={seen?.kind === "kvm" ? "kvm" : "pdu"} name={entry?.entry?.name || seen?.name || target.id} state={{ word: !devices.length ? "Reading the devices" : entry ? "Deleted" : "Not found", tone: "unknown" }}
    can={{ operate: false, admin: false }} readOnlyText="" onClose={onClose}>
    {devices.length > 0 && <DeletedNotice deleted={deleted} canRestore={can.admin} act={act} noun="PDU or KVM" choices={choices} onOpen={id => open({ kind: "dev", id }, { replace: true })}
      fallback={seen ? "This device was removed." : `There is no PDU or KVM with the id ${target.id}.`}/>}
  </WindowShell>;
}
