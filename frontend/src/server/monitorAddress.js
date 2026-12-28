// The address the ping monitor checks for one server (Operator). A server without a monitor gets one; an existing
// monitor keeps its name settings and is switched on. The list is read right before the save, and the save carries the
// monitor's revision, so a change made elsewhere meanwhile is refused by the server instead of overwritten.
import { monitorRequest } from "../components/monitoring/MonitorDetails.jsx";

export async function saveMonitorAddress({ key, name, rack = "", host }) {
  const address = String(host || "").trim();
  if (!address) throw new Error("Type an address or a DNS name.");
  const find = async () => {
    const list = (await monitorRequest(""))?.targets;
    return (Array.isArray(list) ? list : []).find(t => t.server_key === key) || null;
  };
  let target = await find();
  if (!target) {
    try { return await monitorRequest("/targets", "POST", { name, host: address, rack: rack || "" }); }
    catch (e) { if (e.status !== 409) throw e; target = await find(); if (!target) throw e; }
  }
  return monitorRequest(`/targets/${encodeURIComponent(target.id)}`, "PUT", { host: address, enabled: true, revision: target.revision });
}
