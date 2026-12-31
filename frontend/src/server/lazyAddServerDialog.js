import { lazyPart } from "../components/LazyPart.jsx";

// The add-server dialog (AddServerDialog.jsx) is a chunk of its own, loaded when it is first opened (act.openAddServer,
// ?add=server, the twin's add-server target). Used like the dialog itself; a failed load shows in its place with Close
// (its onClose), Reload page and Try again.
export default lazyPart(() => import("./AddServerDialog.jsx"), { label: "Add server", look: "dialog" });
