import React from "react";
import ReactDOM from "react-dom/client";
import { AccountsProvider } from "./accounts.jsx";
import { ConfirmProvider } from "./components/ConfirmDialog.jsx";
import { lazyPart } from "./components/LazyPart.jsx";
// The pages' stylesheets, in the order the single bundle had them (all before index.css), so the first stylesheet is
// unchanged. Left to the lazy pages, each would be appended after Tailwind's utilities and override them.
import "./ui/kit.css";
import "./shell/shell.css";
import "./pages/account.css";
import "./units/units.css";
import "./lab/manage.css";
import "./server/server-ops.css";
import "./server/place.css";
import "./lab/deleteDialog.css";
import "./window/window.css";
import "./index.css";

// Before sign-in only the session machinery and the sign-in form load (accounts.jsx). The signed-in app (the shared
// providers, App and its pages) loads when AccountsProvider first shows its children: once signed in, or at once on a
// backend without accounts.
const AuthenticatedApp = lazyPart(() => import("./AuthenticatedApp.jsx"), { label: "Lab Manager", look: "screen" });

ReactDOM.createRoot(document.getElementById("root")).render(<AccountsProvider><ConfirmProvider><AuthenticatedApp /></ConfirmProvider></AccountsProvider>);
