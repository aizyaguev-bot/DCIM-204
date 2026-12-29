// The shelf labels dialog for the whole lab, one rack or one floor, built from the map (shelfLabels.js has the rules).
//   scope: { rack: null } every rack, with the choice of one | { rack } | { rack, u }
import { useMemo } from "react";
import ShelfLabelsDialog from "../components/racks/ShelfLabelsDialog.jsx";
import { buildShelfLabels } from "../shelfLabels.js";
import { useLabData } from "../window/labWindowContext.js";
import { buildMap } from "./mapModel.js";

// -> [{ rack, storage, labels }], one group per rack and storage, in the map's order.
export function labelGroups(map, owners = {}) {
  const named = { ...owners };
  for (const s of map.servers) named[s.key] = s.owner;
  const group = (place, storage) => ({ rack: place.name, storage, labels: buildShelfLabels([{ rack: place.name, storage, rows: place.floors.map(f => ({ u: f.n,
    items: [...[f.server, ...f.more].filter(Boolean).map(s => ({ kind: "server", data: { id: s.key, name: s.name } })), ...f.slot.filter(u => u.kind === "unit").map(u => ({ kind: "custom", data: u.item }))] })) }], named) });
  return [...map.racks.map(r => group(r, false)), ...map.storages.map(s => group(s, true))];
}

export default function ShelfLabels({ scope = { rack: null }, onClose }) {
  const { data, can } = useLabData("all");
  const map = useMemo(() => buildMap(data, { operate: can.operate }), [data, can.operate]);
  const groups = useMemo(() => labelGroups(map, data.owners || {}), [map, data.owners]);
  return map.ready ? <ShelfLabelsDialog groups={groups} scope={scope} onClose={onClose}/> : null;
}
