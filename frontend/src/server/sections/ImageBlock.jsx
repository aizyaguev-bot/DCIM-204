// PXE image: what a server was installed from and when, or how a burn on it stands. The window's block, and the same facts
// for the Lab page's band (map/DockServer.jsx), so that both always say the same (api/serverImages.js factsOf). An Operator
// has the server read again here, and burns an image on it (server/BurnAction.jsx).
// server: of the lab's model (map/mapModel.js). server.image is null while nothing is known of it: then nothing is said.
import { useState } from "react";
import { burnText, detailsOf, factsOf, serverImagesApi } from "../../api/serverImages.js";
import { Lk } from "../../map/dockParts.jsx";
import { cx } from "../../ui/kit.jsx";
import { useLabWindow } from "../../window/labWindowContext.js";
import { BurnBtn } from "../BurnAction.jsx";
import { Section } from "./parts.jsx";
import "../image.css";

export function ImageBlock({ server, act }) {
  return server?.image ? <Section title="PXE image" id="image" data-image-block=""><ImageFacts server={server} act={act} full/></Section> : null;
}

export function ImageFacts({ server, act, full = false }) {
  const { data, can } = useLabWindow(), { image } = server, time = { timeZone: data.monitoring?.timezone, short: !full };
  const [state, setState] = useState({ busy: false, error: "" });
  const facts = factsOf(image, time), { burn, last } = image, details = full ? detailsOf(image, time) : [];
  async function readNow() {
    if (state.busy) return;
    if (image.why) { act.toast(`${image.why}.`, { tone: "info", timeout: 6000 }); return; }
    setState({ busy: true, error: "" });
    try { await act.during(() => serverImagesApi.read(image.key)); setState({ busy: false, error: "" }); }
    catch (e) { setState({ busy: false, error: e.message || String(e) }); }
    act.reload(["use"]);
  }
  return <div className="im" data-image={burn ? "burning" : image.known ? "known" : "unknown"}>
    <div className="im-head"><p className={cx("im-name", facts.dim && !burn && "is-dim")} dir="auto">{burn ? burn.image : facts.title}</p>{full && <BurnBtn server={server} size="sm" onOpen={() => act.openDialog("burn", { key: server.key })}/>}</div>
    {burn ? <p role="status" className="im-burn">{burnText(burn, time)}{burn.by && <span className="k-dim">, started by <bdi>{burn.by}</bdi></span>}</p>
      : facts.lines.map(line => <p key={line} dir="auto">{line}</p>)}
    {last && <p role="status" className="k-warn" dir="auto">{burnText(last, time)}</p>}
    {!burn && full && facts.how && <p className="k-dim">{facts.how}</p>}
    {!burn && facts.trouble && last?.reason !== "new_host_key" && <p className="k-warn" dir="auto">{facts.trouble}</p>}
    {!burn && (facts.read || can.operate) && <p className="im-read">{facts.read && <span className="k-dim">{facts.read}</span>}
      {can.operate && image.reason !== "no_address" && <Lk data-action="read-image" aria-disabled={state.busy || image.why ? "true" : undefined} title={image.why || `Lab Manager signs in to ${server.name} and looks what is installed on it`} onClick={readNow}>{state.busy ? "Reading" : facts.read ? "Read again" : "Read it now"}</Lk>}</p>}
    {state.error && <p role="alert" className="k-bad" dir="auto">Not read: {state.error}</p>}
    {details.length > 0 && <dl className="k-dl im-more">{details.map(([what, value]) => <div key={what}><dt>{what}</dt><dd dir="auto">{value}</dd></div>)}</dl>}
    {full && image.lldp === false && image.nics.length > 0 && <p className="k-dim">Its switch port is not known: lldpd does not run on it.</p>}
  </div>;
}
