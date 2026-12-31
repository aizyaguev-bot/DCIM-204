// One KVM port named in its place: a row of the Consoles page, or the strip under a console whose port has no name yet.
// What is saved, what is asked first and what a name does to the lab is one and the same with the map's (map/usePortName.js).
import { useEffect, useLayoutEffect, useRef } from "react";
import usePortName from "../map/usePortName.js";
import { Btn } from "../ui/kit.jsx";
import "./console.css";

const TONE = { bad: "k-bad", warn: "k-warn" };

// kvm, port, byKey: map/mapModel.js. onDone() leaves the editor: saved, cancelled or nothing to change.
export default function PortName({ kvm, port, byKey, onDone }) {
  const name = usePortName({ device: kvm, n: port.n, what: "port", label: port.label, byKey });
  const form = useRef(null), was = useRef(false);
  useLayoutEffect(() => { name.start(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // Before the next picture is drawn: the row is back at once and gets the focus.
  useLayoutEffect(() => { if (was.current && !name.open) onDone(); was.current = name.open; }, [name.open]);   // eslint-disable-line react-hooks/exhaustive-deps
  // All of it is in view, also near the lower edge of a phone: the field, its buttons and what is said under them.
  useEffect(() => { form.current?.scrollIntoView({ block: "nearest" }); }, [name.open, name.note]);
  return <>
    <form ref={form} className="cn-name" data-editing="" {...name.form}>
      <input className="k-in" aria-label={`Name of ${name.where}`} placeholder="Server on this port" {...name.field}/>
      <Btn size="sm" kind="go" {...name.save}>{name.button}</Btn>
      <Btn size="sm" disabled={name.busy} onClick={name.stop}>Cancel</Btn>
      {name.note && <p role={name.alert ? "alert" : "status"} className={TONE[name.tone]} dir="auto">{name.note}</p>}
    </form>
    {name.dialog}
  </>;
}
