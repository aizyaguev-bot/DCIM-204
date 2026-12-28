// "פתח KVM" for one console entry ({ kvm_id, kvm_name, port, label, console_url }) of a proposal or of a finished run.
// open(entry) of the actions hook runs inside the click (a pop-up is allowed only then) and returns "popup" | "inline" |
// "denied" | "invalid" | "cancelled", or a promise of it while a port marked in use asks first. An address that is not a
// console's gives no button (SEC-ACT-18), and no address is ever drawn as a link.
import { useContext, useId, useState } from "react";
import { CONSOLE_NOTES } from "../../api/assistantActions.js";
import { parseConsoleUrl } from "../../api/pxe.js";
import { Btn } from "../../ui/kit.jsx";
import { ActionsContext } from "./parts.jsx";

// "inline" is the site's normal way now, not a pop-up the browser refused.
const NOTES = { ...CONSOLE_NOTES, inline: "הקונסול נפתח בתוך האתר." };

export default function ConsoleButton({ entry, inUse = false }) {
  const { canOperate, openConsole } = useContext(ActionsContext);
  const [note, setNote] = useState("");
  const noteId = useId();
  const parsed = parseConsoleUrl(entry?.console_url), name = entry?.kvm_name || entry?.kvm_id || "KVM", port = Number.isInteger(entry?.port) ? entry.port : parsed?.port;
  if (!parsed) return <p role="note" className="as-small" data-tone="warn">{CONSOLE_NOTES.invalid}</p>;

  function open() {
    const show = value => setNote(NOTES[value] || NOTES.popup);
    let outcome;
    try { outcome = openConsole(entry); } catch { outcome = "invalid"; }
    if (typeof outcome?.then === "function") outcome.then(show, () => show("invalid")); else show(outcome);
  }

  return <div className="as-console">
    <Btn icon="console" disabled={!canOperate} aria-describedby={noteId} onClick={open}>פתח KVM<span className="k-sr">: {name}, פורט {port}</span></Btn>
    <p aria-hidden="true"><bdi>{name}</bdi>, פורט {port}{entry?.label && <small><bdi dir="auto">{entry.label}</bdi></small>}</p>
    <p id={noteId} role="status">{!canOperate ? "דרושה הרשאת Operator לפתיחת KVM." : note || (inUse ? "ייתכן שמישהו אחר מחובר לקונסול הזה כרגע." : "")}</p>
  </div>;
}
