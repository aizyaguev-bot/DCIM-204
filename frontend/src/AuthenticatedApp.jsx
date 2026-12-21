import App from "./App.jsx";
import { EngineersProvider } from "./engineers.jsx";
import { RemovedServersProvider } from "./removedServers.jsx";

// The signed-in app, loaded by main.jsx once the account is known: the providers every page shares, around App.
export default function AuthenticatedApp() {
  return <EngineersProvider><RemovedServersProvider><App /></RemovedServersProvider></EngineersProvider>;
}
