// What every view of one server shares: the packages that put actions into it (window/CONTRACT.md), the actions of one
// server (act with the server's key filled in) and the dialogs they open. The server window (ServerWindow.jsx) and the
// Lab page's details band (map/DockServer.jsx) are built from these, so an action behaves the same in both.
import { useMemo } from "react";
import { useLabWindow } from "../window/labWindowContext.js";
import { isDocked } from "../window/windowUrl.js";
import { serverRef } from "../twinLinks.js";
import PlaceActions from "./PlaceActions.jsx";
import AssignAction from "./AssignAction.jsx";
import RenameAction from "./RenameAction.jsx";
import PowerAction from "./PowerAction.jsx";
import RemoveAction from "./RemoveAction.jsx";
import BurnAction from "./BurnAction.jsx";

// Their order is the order in the window's bar and in More.
export const PACKAGES = [AssignAction, PlaceActions, RenameAction, PowerAction, BurnAction, RemoveAction];

export function useServerAct(record, key) {
  const lab = useLabWindow();
  // The whole window of this server is open (on the Lab page only its address says so): a new name keeps it open.
  const whole = lab.current?.kind === "server" && lab.current.id === key && !isDocked(lab.current) ? lab.current.sec : undefined;
  return useMemo(() => {
    const base = lab.act;
    return {
      ...base,
      openMove: ({ mode = "move", swapWith = null, moveTo = null, fixed = null } = {}) => base.openDialog("move", { key, mode, swapWith, moveTo, fixed }),
      openPorts: () => base.openDialog("ports", { key }),
      openClear: () => base.openDialog("clear", { key }),
      rekey: newKey => lab.openServer(newKey, { replace: true, sec: whole }),
      showResult: result => base.showResult(key, result),
      power: { group: record.powerGroup, pending: base.power.pending(key), request: (action, opener, opts) => base.power.request(record.name, action, opener, opts) },
      openConsole: kvmPort => base.app.openConsole(kvmPort.device_id, Number(kvmPort.port)),
      showIn3d: ref => base.goTo("twin", { ref: ref || serverRef(record.dcim_ids[0] ?? record.name) }),
      showOnRacks: rack => base.showOnRacks(rack || record.drawn?.rack || record.rack),
    };
  }, [lab.act, lab.openServer, whole, key, record.powerGroup, record.name, record.dcim_ids, record.drawn, record.rack]);
}

// The open dialog of this server (move, ports, clear, rename, restore), or nothing.
export function ServerDialogs({ id, record, can, act }) {
  const lab = useLabWindow();
  const dialog = lab.dialog && lab.dialog.key === id ? lab.dialog : null;
  if (!dialog) return null;
  return PACKAGES.map((p, i) => (p.Dialogs && (p.dialogTypes || []).includes(dialog.type)
    ? <p.Dialogs key={i} dialog={dialog} record={record} can={can} act={act} close={lab.closeDialog}/> : null));
}
