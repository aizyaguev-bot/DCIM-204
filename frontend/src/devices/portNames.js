// The names of a PDU's outlets or a KVM's ports while they are edited in its window: one draft for one name or for all
// of them (devices/usePortNames.js). Pure (no React, no DOM).
//
// A draft: { draft, original, base, revision, all, open: [port], typed: [port], stale }. draft, original and base are the
// label editor's own maps (api/locations.js labelEditState): base is what is saved, so a save sends the whole saved map
// with only the changed ports, and revision is the one it was read at.
import { labelChanges, labelEditState, labelPatchBody } from "../api/locations.js";
import { rebaseLabelDraft } from "../api/labelDraft.js";
import { isDefaultName } from "../map/mapModel.js";

const clean = value => String(value ?? "").trim();
const byNumber = (a, b) => Number(a) - Number(b);

// labels: the saved names as they are; ports: the device's live list ([{ number, label }]), so a name that only the
// device holds shows too. port: the one name to edit; without it, all.
export const openDraft = ({ labels, ports = [], revision, port = null }) =>
  ({ ...labelEditState(labels, ports), revision, all: port == null, open: port == null ? [] : [String(port)], typed: [], stale: false });

export const isOpen = (d, port) => !!d && (d.all || d.open.includes(String(port)));
export const changedPorts = d => (d ? labelChanges(d.draft, d.original).sort(byNumber) : []);

// What a field shows. "Outlet 5" is how the site writes "no name", so that field is empty until somebody types in it.
export function draftText(d, port) {
  const key = String(port), value = d.draft[key] ?? "";
  return d.typed.includes(key) || !isDefaultName(value) ? value : "";
}
export function typeName(d, port, value) {
  const key = String(port), was = d.original[key] ?? "", same = !clean(value) && isDefaultName(was);   // emptied again: nothing changed
  return { ...d, draft: { ...d.draft, [key]: same ? was : value }, typed: same ? d.typed.filter(p => p !== key) : d.typed.includes(key) ? d.typed : [...d.typed, key] };
}

// One more name is opened: beside those that were changed, in place of one that was not.
export function openPort(d, port) {
  const key = String(port), changed = changedPorts(d);
  return { ...d, open: [...d.open.filter(p => p !== key && changed.includes(p)), key].sort(byNumber) };
}
// One name is left as it was; null when no other one is open.
export function leavePort(d, port) {
  const key = String(port), open = d.open.filter(p => p !== key), draft = { ...d.draft };
  if (!open.length) return null;
  if (key in d.original) draft[key] = d.original[key]; else delete draft[key];
  return { ...d, open, draft, typed: d.typed.filter(p => p !== key) };
}

// The draft on top of names saved meanwhile (latest: the device as it is now): { next, kept, conflicts }.
export function rebaseDraft(d, latest, ports) {
  const { draft, original, base, kept, conflicts } = rebaseLabelDraft(d.draft, d.original, latest?.labels || {}, ports);
  return { next: { ...d, draft, original, base, revision: latest?.labels_revision, stale: false }, kept, conflicts };
}

// The whole map to save so that a saved draft is undone: what it saved, with the old names back.
export const undoLabels = d => ({ ...labelPatchBody(d.base, d.draft, d.original), ...Object.fromEntries(changedPorts(d).map(p => [p, clean(d.original[p])])) });

// ── messages ──
// What a save changed: one name by name, more by their number.
export function savedNamesText(deviceName, word, changes) {
  if (changes.length !== 1) return `Saved ${changes.length} names on ${deviceName}.`;
  const [{ port, name }] = changes;
  return name ? `${deviceName} ${word} ${port} is named ${name}.` : `The name of ${deviceName} ${word} ${port} is cleared.`;
}
// Somebody else saved names while these were typed: theirs are taken in, what was typed stays, and a port that both
// changed is named with their text.
export function rebasedNamesText({ kept, conflicts }, word) {
  const ports = numbers => `${numbers.length === 1 ? word : `${word}s`} ${numbers.join(", ")}`;
  return ["Somebody else saved names here while you were typing. Theirs are shown now.", kept.length && `What you typed for ${ports(kept)} is kept.`,
    ...conflicts.map(c => `${word[0].toUpperCase()}${word.slice(1)} ${c.port} was also changed, to ${clean(c.theirs) ? `"${clean(c.theirs)}"` : "no name"}; your text is kept and Save replaces theirs.`),
    "Check the names and save again."].filter(Boolean).join(" ");
}
export const LATEST_NAMES_MISSING = "The names saved meanwhile could not be read. What you typed is kept; save again.";
