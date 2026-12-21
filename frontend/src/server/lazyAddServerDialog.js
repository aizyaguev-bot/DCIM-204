import { lazyPart } from "../components/LazyPart.jsx";

// The add-server dialog (AddServerDialog.jsx) loads when it is first opened. Racks and the lab window provider
// (act.openAddServer, ?add=server, the twin's add-server target) both use this one lazy part, so the dialog is a chunk
// of its own and opening Racks does not fetch it. Used like the dialog itself; a failed load shows in its place with
// Close (its onClose), Reload page and Try again.
export default lazyPart(() => import("./AddServerDialog.jsx"), { label: "Add server", look: "dialog" });
