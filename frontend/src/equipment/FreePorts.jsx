// Free outlets and console ports (show=free-ports): one line per PDU and KVM that has a free one, with every number it
// has. The bright ones are free; every number opens on the Lab page, where it is named or used. The devices with nothing
// free, and what cannot be counted, are named below.
import { windowHref } from "../window/windowUrl.js";
import { cx } from "../ui/kit.jsx";
import { many } from "../map/mapModel.js";

const andNames = names => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// devices: every PDU and KVM of the list (equipmentModel.js freeDevices).
export default function FreePorts({ devices, act, lines }) {
  const free = devices.filter(d => d.free > 0), full = devices.filter(d => !d.free && d.cells.length > d.unknown + d.dark), missing = devices.filter(d => !d.cells.length);
  const not = (what, why) => { const some = devices.filter(d => d[what] > 0); return some.length > 0 && `${why}, so not counted: ${andNames(some.map(d => `${many(d[what], word(d))} of ${d.row.name}`))}.`; };
  const open = (e, go) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); go(); };
  const word = d => (d.row.type === "pdu" ? "outlet" : "console port");
  const name = d => <a className="eq-name" href={windowHref(window.location.href, d.row.open)} onClick={e => open(e, () => act.open(d.row.open))}><b className="k-cut" dir="auto">{d.row.name}</b></a>;
  const cells = d => <div className="eq-cells">{d.cells.map(c => {
    const target = { kind: "dev", id: d.row.id, port: c.n }, what = `${word(d)[0].toUpperCase()}${word(d).slice(1)} ${c.n}`;
    return <a key={c.n} className={cx("eq-cell", c.free && "is-free")} data-port={c.n} href={windowHref(`${window.location.origin}/?tab=lab`, target)} title={`${what}: ${c.why}`} aria-label={`${c.n}, ${word(d)} of ${d.row.name}: ${c.why}`} onClick={e => open(e, () => act.goTo("lab", { target }))}>{c.n}</a>;
  })}</div>;
  const rest = [full.length > 0 && `No free ${[...new Set(full.map(word))].join(" or ")}: ${andNames(full.map(d => d.row.name))}.`, not("unknown", "Without a reading"), not("dark", "Off without a name"),
    missing.length > 0 && `Nothing is known yet of the ${[...new Set(missing.map(d => `${word(d)}s`))].join(" or ")} of ${andNames(missing.map(d => d.row.name))}.`].filter(Boolean);
  return <>
    {!free.length && <div className="eq-none"><p>No outlet and no console port is known to be free here.</p></div>}
    {free.length > 0 && (lines ? <ul className="eq-list" data-list="free-ports">{free.map(d => <li key={d.row.uid} data-uid={d.row.uid}><div className="eq-freeat">{name(d)}<span>{many(d.free, `free ${word(d)}`)}{d.row.place && `, ${d.row.place}`}</span>{cells(d)}</div></li>)}</ul>
      : <table className="eq-t eq-free" data-list="free-ports">
        <colgroup><col data-c="name"/><col data-c="racks"/><col data-c="free"/><col/></colgroup>
        <thead><tr><th scope="col">Name</th><th scope="col">Rack</th><th scope="col" className="eq-n">Free</th><th scope="col">Outlets and console ports</th></tr></thead>
        <tbody>{free.map(d => <tr key={d.row.uid} data-uid={d.row.uid}><th scope="row">{name(d)}</th><td title={d.row.racks.length > 2 ? d.row.racks.join(", ") : undefined}>{d.row.place || <span className="k-dim">No rack</span>}</td>
          <td className="eq-n">{d.free} <span className="k-dim">of {d.cells.length}</span></td><td>{cells(d)}</td></tr>)}</tbody>
      </table>)}
    {(free.length > 0 || rest.length > 0) && <p className="eq-key">{free.length > 0 && "A bright number is free. Every number opens on the Lab page. "}{rest.join(" ")}</p>}
  </>;
}
