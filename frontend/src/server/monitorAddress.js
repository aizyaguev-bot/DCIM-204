// The address the ping monitor checks for one server (Operator). A server without a monitor gets one; an existing
// monitor keeps its name settings and is switched on.
//
// from: the monitor the form opened with ({ id, revision }), or null when there was none. An address that somebody else
// saved since then is never replaced unseen: the save is refused with that address (error.status 409, error.now: the
// monitor as it is saved now, to start from again). Without from the list is read right before the save.
import { monitorRequest } from "../components/monitoring/MonitorDetails.jsx";

function changedMeanwhile(now) {
  const error = new Error(`${now.host ? `Its address is ${now.host} now` : "It has no address now"}: somebody else changed it meanwhile. Save again to replace that.`);
  return Object.assign(error, { status: 409, now });
}

export async function saveMonitorAddress({ key, name, rack = "", host, from }) {
  const address = String(host || "").trim();
  if (!address) throw new Error("Type an address or a DNS name.");
  const find = async () => {
    const list = (await monitorRequest(""))?.targets;
    return (Array.isArray(list) ? list : []).find(t => t.server_key === key) || null;
  };
  const put = target => monitorRequest(`/targets/${encodeURIComponent(target.id)}`, "PUT", { host: address, enabled: true, revision: target.revision });
  if (from) {
    try { return await put(from); }
    catch (e) { const now = e.status === 409 ? await find() : null; throw now ? changedMeanwhile(now) : e; }
  }
  let target = await find();
  if (from === null && target?.host) throw changedMeanwhile(target);
  if (!target) {
    try { return await monitorRequest("/targets", "POST", { name, host: address, rack: rack || "" }); }
    catch (e) { if (e.status !== 409) throw e; target = await find(); if (!target) throw e; }
  }
  return put(target);
}
