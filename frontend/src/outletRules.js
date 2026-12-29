// Why an outlet, a whole PDU or its maintenance cannot be switched now: one set of rules and words for the details band
// (map/DockDevice.jsx), the PDU's window (devices/deviceModel.js) and the Power page (pages/powerModel.js). "" means it
// can. The server refuses the same things (backend/app/routers/pdus.py); this only says so before the click.
// pdu: a PDU of the lab's model (map/mapModel.js): { name, enabled, reach, maintenance, status }.

const list = value => (Array.isArray(value) ? value : []);

export const NEEDS_OPERATOR = "Needs the Operator role";

// A PDU that answers with an error can still be switched (it answers); one that was not read cannot.
export function unreadWhy({ name, reach }) {
  if (reach === "offline") return `${name} does not answer, so its outlets cannot be switched`;
  if (reach === "unavailable") return `Lab Manager cannot read ${name} now, so its outlets cannot be switched`;
  return reach === "unknown" ? `${name} has not been read yet` : "";
}

// action: on | off | cycle. protection: the state of the server's list of protected outlets ("invalid": it cannot be
// read, so nothing is switched off).
export function outletWhy(action, { pdu, outlet, operate, busy = false, protection = null }) {
  if (!operate) return NEEDS_OPERATOR;
  if (busy) return "A power request is in progress";
  if (!pdu.enabled) return `${pdu.name} is disabled; an Admin can enable it in its window`;
  const unread = unreadWhy(pdu);
  if (unread) return unread;
  if (pdu.maintenance && action !== "off") return `${pdu.name} is in maintenance; restore its power first`;
  if (action !== "on" && protection === "invalid") return "The list of protected outlets cannot be read, so nothing is switched off";
  if (action !== "on" && outlet.protected) return "Protected: it is never switched off from Lab Manager";
  if (outlet.state === action) return `It is ${action} already`;
  if (action === "cycle" && outlet.state === "cycling") return "It is being power-cycled now";
  return action === "cycle" && outlet.state === "off" ? "It is off; switch it on instead" : "";
}

// Turn on all outlets: every outlet that is not on, one without a reading included, as numbers; and why not.
export const outletsToTurnOn = status => (status?.reachable ? list(status.outlets) : []).filter(o => o.state !== "on").map(o => o.number);
export function turnOnAllWhy(pdu, { operate, busy = false }) {
  if (!operate) return NEEDS_OPERATOR;
  if (busy) return "Its outlets are being switched on";
  if (!pdu.enabled) return `${pdu.name} is disabled; an Admin can enable it in its window`;
  if (pdu.maintenance) return `${pdu.name} is in maintenance; restore its power first`;
  const unread = unreadWhy(pdu);
  if (unread) return unread;
  if (!list(pdu.status?.outlets).length) return "The state of its outlets is not known";
  return outletsToTurnOn(pdu.status).length ? "" : "Every outlet is on already";
}

// Shut down for maintenance and Restore need a password that the server knows (maintenance: the lab's maintenance state).
// pdu: the one that is asked about; a disabled one is not shut down, but it can be restored, or it would stay dark.
export function maintenanceWhy(maintenance, { operate, pdu = null }) {
  if (!operate) return NEEDS_OPERATOR;
  if (pdu && !pdu.enabled && !pdu.maintenance) return `${pdu.name} is disabled; an Admin can enable it in its window`;
  if (maintenance?.password_mode == null) return "The maintenance state is not loaded yet";
  return maintenance.password_mode === "unavailable" ? "Maintenance needs a password: an Admin sets up accounts or the Lab Manager password first" : "";
}
