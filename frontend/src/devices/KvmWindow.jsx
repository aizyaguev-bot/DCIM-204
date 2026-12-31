// open=dev:<KVM id>: the window of a KVM. It joins the lab's data with pages/KvmDetail.jsx, which draws it.
// Props: { target, device, status, can, act, onClose }
//   device / status   the KVM and its reading; DeviceWindow shows the name of a removed server on a port as that port's
//                     default name. The name editor works on the names as they are saved.
//   target.port       the port the address names: its row is marked
//   act.app           openConsole(deviceId, port, { newTab }) (inside the click: it opens a browser tab, and asks first when
//                     the port is marked in use), markKvmFree(id) (asks, and names every port it clears)
import { useMemo } from "react";
import { newTabWords } from "../console/consoleModel.js";
import KvmDetail from "../pages/KvmDetail.jsx";
import { useCopyLink } from "../map/dockParts.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import DeviceEditDialog from "./DeviceEditDialog.jsx";
import { deviceMap } from "./deviceModel.js";

export default function KvmWindow({ target, device, status, can, act, onClose }) {
  const { data, dialog, closeDialog } = useLabWindow();
  const copyLink = useCopyLink();
  const map = useMemo(() => deviceMap(data, can), [data, can]);
  const saved = data.devices?.find(d => d.id === device.id) || device;
  const kvm = map.kvmById.get(device.id);
  if (!kvm) return null;
  async function openPort(n, options) {
    const how = await act.app.openConsole(device.id, n, options), port = kvm.ports.find(p => p.n === n);      // (a tab opens inside the click)
    const words = options?.newTab && newTabWords(how, map.byKey.get(port?.serverKey)?.name || port?.label || `${device.name} port ${n}`);
    if (words) act.toast(...words);
  }
  return <>
    <KvmDetail key={`kvm:${device.id}`} device={device} status={status} saved={saved} kvm={kvm} map={map} port={target?.port} devices={data.devices} can={can} act={act} onClose={onClose}
      deleteTarget={{ kind: "device", id: device.id }} deleteRole="admin"
      onPortClick={openPort} onMarkFree={() => act.app.markKvmFree(device.id)}
      onServer={server => act.openServer(server.key)} onRack={rack => act.open({ kind: "rack", id: rack })} onMap={n => act.showOnRacks(device.rack, { kind: "dev", id: device.id, ...(n ? { port: n } : {}) })}
      onEdit={() => act.openDialog("edit-device")} onCopyLink={n => copyLink(`open=dev:${encodeURIComponent(device.id)}${n ? `&port=${n}` : ""}`, `${device.name}${n ? ` port ${n}` : ""}`)}/>
    {dialog?.type === "edit-device" && can.admin && <DeviceEditDialog device={saved} onClose={closeDialog}/>}
  </>;
}
