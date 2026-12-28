// The first actions of the server window (v1 §1.1). Props: { record, can, act }.
//   Console  Operator: act.openConsole(kvmPort) is App's openKvmConsole, so it opens the console with autologin, marks
//            the port IN USE and asks first when the port is already IN USE. A server on two KVMs gets a menu; without a
//            KVM port the button stays and says why.
//   SSH      Operator: the shared SshButton; its status is read fresh when the window opens (the page's copy can be a
//            minute old).
//   3D       every role, while the 3D twin is switched on: srv:<first DCIM id> there (it leaves the window).
import { useEffect } from "react";
import { useAccounts } from "../accounts";
import { sshStatusStore } from "../api/ssh";
import SshButton from "../components/SshButton";
import { ActBtn } from "../map/dockParts.jsx";
import { TWIN_ENABLED } from "../twinLinks.js";
import { Btn, MenuBtn } from "../ui/kit.jsx";
import "./server-ops.css";

export const portName = port => `${port.device_name || port.device_id}, port ${port.port}`;

export default function HeaderTools({ record, can, act }) {
  const { mode } = useAccounts();
  const operate = !!can?.operate && !!record && !record.missing;
  useEffect(() => {
    if (operate && mode === "accounts") sshStatusStore.refresh({ force: true })?.catch?.(() => {});
  }, [operate, mode]);
  if (!record || record.missing) return null;
  const ports = operate ? record.kvm || [] : [];
  const say = port => `Open the console of ${record.name} (${portName(port)}${port.inUse ? ", marked IN USE" : ""})`;
  return <>
    {operate && (ports.length > 1
      ? <MenuBtn icon="console" kind="go" data-tool="console" menuLabel={`Console of ${record.name}`} items={() => ports.map(port => ({ id: `${port.device_id}:${port.port}`,
        label: portName(port), icon: "console", note: port.inUse ? "Marked IN USE: someone may be working on it" : undefined, onSelect: () => act.openConsole(port) }))}>Console</MenuBtn>
      : ports.map(port => <Btn key={`${port.device_id}:${port.port}`} icon="console" kind="go" data-tool="console" data-in-use={port.inUse ? "true" : "false"}
        title={say(port)} aria-label={`Console. ${say(port)}`} onClick={() => act.openConsole(port)}>Console</Btn>))}
    {operate && !ports.length && <ActBtn icon="console" data-tool="console" why="No console port carries this server's name. Choose one in More, Choose ports.">Console</ActBtn>}
    {operate && <SshButton name={record.name} look="k"/>}
    {TWIN_ENABLED && <Btn data-tool="3d" title={`Show ${record.name} in 3D`} onClick={() => act.showIn3d()}>3D</Btn>}
  </>;
}
