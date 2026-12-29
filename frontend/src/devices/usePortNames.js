// The names of a PDU's outlets or a KVM's ports, typed in its window (pages/PduDetail.jsx, pages/KvmDetail.jsx): one
// draft for one name or for all of them (portNames.js). Saving sends the device's whole saved map with the changed ports
// and the revision it was read at:
//  - names that somebody else saves meanwhile are taken in at once: typed text stays, and a note says what changed;
//  - a save that was refused for that reason is never repeated by itself;
//  - a server that gets a name nobody has is asked about first: everywhere, or only here (RenameEverywhereDialog.jsx).
import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage } from "../api/client.js";
import { latestDevice } from "../api/labelDraft.js";
import { labelMoveHints } from "../api/locations.js";
import { chooseRenames, editorChanges, knownIdentities, renameCandidates, saveWithRenames, serverName } from "../api/renameEverywhere.js";
import { useConfirm } from "../components/ConfirmDialog.jsx";
import { useRenameEverywhere } from "../components/RenameEverywhereDialog.jsx";
import { saveNotice } from "../deviceNames.js";
import { useFocusHold } from "../map/dockParts.jsx";
import { otherModalOpen } from "../window/useWindowFocus.js";
import { changedPorts, draftText, isOpen, LATEST_NAMES_MISSING, leavePort, openDraft, openPort, rebaseDraft, rebasedNamesText, savedNamesText, typeName, undoLabels } from "./portNames.js";

// Closing the window over typed names asks first (window/windowDraft.js): PortRows.jsx says what was typed.
//
// device: the device as it is saved (a removed server's name is hidden on the screen, but it is still saved).
// ports: the outlets or ports it reports. word: "outlet" | "port". sync: useNameSync() of the same device.
export default function usePortNames({ device, ports, word, devices, act, sync, rootRef }) {
  const confirm = useConfirm();
  const ask = useRenameEverywhere(word);
  const [draft, setDraft] = useState(null);
  const [state, setState] = useState({ saving: false, error: "", note: "" });
  const busyRef = useRef(false);            // a save is running: the window stays open (WindowShell busyRef)
  const session = useRef(0);                // an answer for an editor that was closed meanwhile changes nothing here
  const back = useRef(undefined);           // what gets the focus when an editor closes: its row, null: "Edit names"
  const hold = useFocusHold(state.saving);  // a save that was refused leaves the focus where it was
  const latest = useRef({});
  latest.current = { device, draft, ports };
  const say = next => setState(s => ({ ...s, ...next }));
  const changed = useMemo(() => changedPorts(draft), [draft]);
  const hints = useMemo(() => (draft && changed.length ? labelMoveHints(device, draft.draft, draft.original, devices) : {}), [draft, changed, device, devices]);

  function begin(port) {
    if (!device || busyRef.current) return;
    session.current++;
    say({ error: "", note: "" });
    setDraft(openDraft({ labels: device.labels, ports, revision: device.labels_revision, port }));
  }
  // One name, beside the ones that were typed already; or all of them, with what was typed so far.
  const start = port => (draft ? !draft.all && !busyRef.current && setDraft(openPort(draft, port)) : begin(port));
  const startAll = () => (draft ? !busyRef.current && setDraft({ ...draft, all: true }) : begin(null));
  function close(port = null) {
    session.current++;
    back.current = port;
    setDraft(null);
    say({ error: "", note: "" });
  }
  function cancel(port) {
    if (busyRef.current || !draft) return;
    const next = leavePort(draft, port);
    if (next) { back.current = port; setDraft(next); } else close(port);
  }
  // True when nothing typed would be lost, or the person agreed to lose it.
  const typedText = changed.length === 1 ? `the name you typed for ${word} ${changed[0]}` : `the ${changed.length} names you typed`;
  const mayLeave = async () => !changed.length || confirm({ title: `Discard ${typedText}?`, action: "Discard", impact: `${device?.name || "The device"} keeps the names it has now.` });
  async function cancelAll() {
    if (!busyRef.current && await mayLeave()) close(draft?.all ? null : draft?.open[0]);
  }

  function rebase(newer, d) {
    const found = rebaseDraft(d, newer, latest.current.ports);
    setDraft(found.next);
    say({ note: rebasedNamesText(found, word) });
    return found;
  }
  useEffect(() => {
    if (!device || !draft || state.saving || !draft.revision || !device.labels_revision || device.labels_revision === draft.revision) return;
    // Nothing typed yet: the new names simply appear.
    if (changed.length) rebase(device, draft); else setDraft(rebaseDraft(draft, device, ports).next);
  }, [device?.labels_revision, !!draft, state.saving]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    let d = draft;
    if (!d || busyRef.current) return;
    if (d.stale) {
      const newer = latestDevice(null, latest.current.device, d.revision);
      if (newer) {
        const found = rebase(newer, d);
        if (found.conflicts.length) return;          // what was changed elsewhere is shown before it is replaced
        d = found.next;
      }
    }
    const first = d.all ? null : d.open[0], numbers = changedPorts(d);
    if (!numbers.length) { close(first); return; }
    const turn = session.current, name = device.name, id = device.id;
    const progress = { base: d.base, original: d.original, revision: d.revision };   // what is saved so far
    busyRef.current = true;
    hold();
    say({ saving: true, error: "" });
    sync.clearNotice();
    try {
      const groups = renameCandidates(editorChanges(d.draft, d.original), knownIdentities(devices, Object.values(d.original)));
      const chosen = await chooseRenames(groups, g => api.renameOpt(g.old_name, g.new_name, { dryRun: true }), ask.ask);
      if (chosen === null || turn !== session.current) return;   // Cancel: nothing is saved and the editor stays
      const { saved, renamed, remaining } = await act.during(() => saveWithRenames(id, d.draft, progress, chosen, api.renameOpt, (labels, revision) => act.app.saveLabels(id, labels, revision)));
      const names = renamed && !remaining ? renamed : saved, sent = saveNotice(names?.device_names, names?.device_names_reason);
      if (turn === session.current) { close(first); sync.afterSave(names?.device_names, names?.device_names_reason); }
      act.reload(["devices", "layout"]);
      const told = [...chosen.map(({ group }) => `${serverName(group.old_name)} is named ${serverName(group.new_name)} everywhere.`),
        (!chosen.length || remaining > 0) && savedNamesText(name, word, numbers.map(port => ({ port, name: String(d.draft[port] ?? "").trim() }))),
        sent?.tone === "warn" && `${sent.text}.`].filter(Boolean).join(" ");
      act.toast(told, chosen.length || !saved?.labels_revision ? {} : { undo: () => undo(id, name, undoLabels(d), saved.labels_revision) });
    } catch (e) {
      if (turn !== session.current) return;
      if (e.status === 409 && e.step !== "rename") {
        const newer = latestDevice(e, latest.current.device, progress.revision);
        if (newer) rebase(newer, { ...d, original: progress.original });
        else { setDraft(old => (old ? { ...old, stale: true } : old)); say({ note: LATEST_NAMES_MISSING }); }
      } else say({ error: `Not saved: ${errorMessage(e)}` });
    } finally {
      busyRef.current = false;
      say({ saving: false });
    }
  }
  async function undo(id, name, labels, revision) {
    try {
      await act.during(() => act.app.saveLabels(id, labels, revision));
      act.reload(["devices", "layout"]);
      act.toast(`${name} has its old ${word} names again.`);
    } catch (e) {
      act.toast(e.status === 409 ? `Not undone: the names of ${name} were changed again meanwhile.` : `Not undone: ${errorMessage(e)}`, { tone: "error" });
    }
  }

  // Escape leaves the editor, not the window under it. Window capture runs before the window's own listener; a menu or a
  // question on top keeps the key.
  const onEscape = useRef(null);
  onEscape.current = () => {
    if (draft.all) { cancelAll(); return; }
    const at = Number(document.activeElement?.closest?.("[data-n]")?.dataset.n);
    cancel(draft.open.includes(String(at)) ? at : draft.open[draft.open.length - 1]);
  };
  useEffect(() => {
    if (!draft) return undefined;
    const onKey = e => {
      if (e.key !== "Escape" || otherModalOpen(rootRef.current?.closest('[aria-modal="true"]')) || document.querySelector(".k-pop")) return;
      e.preventDefault(); e.stopPropagation();
      if (!busyRef.current) onEscape.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [!!draft]);   // eslint-disable-line react-hooks/exhaustive-deps

  // The editor that closed gives the focus back to its row, the one for all names to its button.
  useEffect(() => {
    if (back.current === undefined) return;
    const to = back.current == null ? rootRef.current?.closest("[data-window]")?.querySelector('[data-action="edit-names"]') : rootRef.current?.querySelector(`[data-n="${back.current}"] button`);
    back.current = undefined;
    to?.focus({ preventScroll: true });
  }, [draft]);   // eslint-disable-line react-hooks/exhaustive-deps

  return {
    word, active: !!draft, all: !!draft?.all, open: draft && !draft.all ? draft.open.length : 0, ...state, changed, busyRef, dialog: ask.dialog, mayLeave,
    isOpen: port => isOpen(draft, port), text: port => draftText(draft, port), hint: port => hints[String(port)] || null, isChanged: port => changed.includes(String(port)),
    type: (port, value) => { setDraft(d => typeName(d, port, value)); if (state.error) say({ error: "" }); },
    start, startAll, cancel, cancelAll, save,
  };
}
