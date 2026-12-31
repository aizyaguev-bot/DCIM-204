// Add a cooling unit on the Equipment page (Operator): the dialog of the cooling units, saved into their list. Servers,
// units, PDUs, KVMs and racks have their dialogs elsewhere and save themselves.
import { useRef } from "react";
import { saveLayout } from "../api/layout.js";
import CoolingUnitDialog from "../components/racks/CoolingUnitDialog.jsx";
import { addChiller, assertKeepsUnits, newChillerId, normalizeChillers } from "../components/racks/chillers.js";
import { placeWords } from "../units/unitText.js";

export function AddCoolingDialog({ act, onClose, onAdded }) {
  const id = useRef(newChillerId());                // made once, so a save that is sent twice cannot add it twice
  async function save({ name, rack, u }) {
    await act.during(() => saveLayout("/api/chillers", doc => {
      const next = addChiller(normalizeChillers(doc), { id: id.current, name, rack, u });
      assertKeepsUnits(doc, next);
      return next;
    }));
    await act.reload(["inventory"]);
    act.toast(rack ? `Added ${name} to ${placeWords(rack, u)}.` : `Added ${name} without a place.`);
    onAdded({ id: id.current });
  }
  return <CoolingUnitDialog onSave={save} onClose={onClose}/>;
}
