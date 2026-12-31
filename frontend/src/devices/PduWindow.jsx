// open=dev:<PDU id>: the window of a PDU. It joins the lab's data with pages/PduDetail.jsx, which draws it.
// Props: { target, device, status, can, act, onClose }
//   device / status   the PDU (GET /api/devices/) and its reading; DeviceWindow shows the name of a removed server on an
//                     outlet as that outlet's default name. The name editor works on the names as they are saved.
//   target.port       the outlet the address names: its row is marked
import { useMemo } from "react";
import PduDetail from "../pages/PduDetail.jsx";
import { maintenanceStateFor } from "../components/MaintenanceColumn.jsx";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { api } from "../api/client.js";
import { outletQuestion } from "../outletConfirm.js";
import { sshNote, StartNotices } from "../server/SshNotice.jsx";
import { useCopyLink } from "../map/dockParts.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import DeviceEditDialog from "./DeviceEditDialog.jsx";
import { deviceMap } from "./deviceModel.js";

export default function PduWindow({ target, device, status, can, act, onClose }) {
  const lab = useLabWindow(), { data, dialog, closeDialog } = lab;
  const confirm = useConfirm();
  const copyLink = useCopyLink();
  const map = useMemo(() => deviceMap(data, can), [data, can]);
  const maintenance = maintenanceStateFor(data.maintenance, device.id);
  const saved = data.devices?.find(d => d.id === device.id) || device;
  // Every outlet switch in the window asks first and names the outlet (Power on included, whatever the account's
  // confirm_power says), like everywhere else. The outlet is read again before it is switched, and compared with App's
  // reading: in the shown one the name of a removed server reads as the outlet's default name.
  const outletAction = async (n, a) => {
    const question = outletQuestion({ device, shown: status, before: data.pduStatuses?.[device.id], number: n, action: a, ssh: sshNote(lab),
      reread: () => api.getPduStatus(device.id) });
    if (!(await confirm(question))) return;
    return act.app.outletAction(device, n, a, true);
  };
  const pdu = map.pduById.get(device.id);
  if (!pdu) return null;
  return <>
    <PduDetail key={`pdu:${device.id}`} device={device} status={status} saved={saved} pdu={pdu} map={map} port={target?.port} can={can} act={act} onClose={onClose}
      maintenance={maintenance} maintenances={data.maintenance} devices={data.devices} deleteTarget={{ kind: "device", id: device.id }} deleteRole="admin" starts={names => <StartNotices lab={lab} names={names}/>}
      onMaintenance={mode => act.app.openMaintenance(mode, device.id)} onOutletAction={outletAction} onTurnOnAll={numbers => act.app.turnOnAll(device, numbers)}
      onServer={server => act.openServer(server.key)} onRack={rack => act.open({ kind: "rack", id: rack })} onMap={n => act.showOnRacks(device.rack, { kind: "dev", id: device.id, ...(n ? { port: n } : {}) })}
      onEdit={() => act.openDialog("edit-device")} onCopyLink={n => copyLink(`open=dev:${encodeURIComponent(device.id)}${n ? `&port=${n}` : ""}`, `${device.name}${n ? ` outlet ${n}` : ""}`)}/>
    {dialog?.type === "edit-device" && can.admin && <DeviceEditDialog device={saved} onClose={closeDialog}/>}
  </>;
}
