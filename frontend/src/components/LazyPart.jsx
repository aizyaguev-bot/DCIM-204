import { Component, Suspense, lazy, useState } from "react";
import { PartLoadError, partLoader, sentence } from "./lazyPartModel.js";

// A part of Lab Manager whose code loads when it is first shown (the signed-in app, a tab, an Admin page, the lab
// display, a dialog):
//   const Racks = lazyPart(() => import("./pages/DcimView"), { label: "Racks" });
//   <Racks {...props}/>   // used like the component itself
// While the code loads, a labelled status stands in the part's place. When it cannot be fetched (the connection, or a
// new version was installed after this page was opened and its files are gone), the part's place says so and offers
// Try again and Reload page. Only that place changes: what is mounted around it (providers, the header, open windows
// and dialogs, unsaved input) stays. Try again only fetches the code again; nothing the user did is sent again, and
// nothing reloads by itself.
// Options: label (string, or props => string: what loads, "Racks"), name (the export, "default"), look:
//   "page"    a page's main area (default)          "screen"  the whole screen (the signed-in app, the lab display)
//   "dialog"  a dialog; its onClose prop closes it   "quiet"   a floating part (the assistant): no visible loading text
export function lazyPart(load, { label, name = "default", look = "page" }) {
  const loader = partLoader(load, { name });
  let Loaded = lazy(loader.attempt);
  return function LazyPart(props) {
    const [attempt, setAttempt] = useState(0);
    const what = typeof label === "function" ? label(props) : label;
    const retry = () => {
      if (loader.retry()) Loaded = lazy(loader.attempt);
      setAttempt(n => n + 1);
    };
    return <PartBoundary key={attempt} what={what} look={look} onRetry={retry} onClose={props.onClose}>
      <Suspense fallback={<PartLoading what={what} look={look} onClose={props.onClose}/>}><Loaded {...props}/></Suspense>
    </PartBoundary>;
  };
}

class PartBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!(error instanceof PartLoadError)) throw error;
    return <PartError {...this.props}/>;
  }
}
// Set here, not in the class body: Tailwind reads every word of the source, and that keyword is a position utility.
PartBoundary.getDerivedStateFromError = error => ({ error });

function PartLoading({ what, look, onClose }) {
  const status = <p role="status" className={look === "quiet" ? "sr-only" : look === "dialog" ? "racks-dialog-note" : "text-sm text-zinc-400"}>Loading {what}…</p>;
  if (look === "screen") return <div className="auth-screen" aria-busy="true"><div className="auth-panel"><strong className="text-xl">DCIM</strong>{status}</div></div>;
  if (look === "dialog") return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
    <section role="dialog" aria-modal="true" aria-label={sentence(what)} aria-busy="true" className="racks-dialog" data-part="loading">
      {status}
      {onClose && <div className="racks-dialog-actions"><button type="button" className="racks-btn" onClick={onClose}>Cancel</button></div>}
    </section>
  </div>;
  if (look === "quiet") return status;
  return <main className="device-page" aria-busy="true">{status}</main>;
}

const reload = () => window.location.reload();

function PartError({ what, look, onRetry, onClose }) {
  const title = `${sentence(what)} could not load.`;
  const text = "The connection may have dropped, or a new version of Lab Manager was installed after this page was opened. Nothing was sent.";
  const hint = "Reload page opens the current version; unsaved input on this page is lost.";
  if (look === "screen") return <div className="auth-screen"><div className="auth-panel" data-part="error">
    <strong className="text-xl">DCIM</strong>
    <p role="alert">{title} {text}</p>
    <p className="text-xs text-zinc-500">{hint}</p>
    <button type="button" className="account-primary" onClick={onRetry}>Try again</button>
    <button type="button" className="account-secondary" onClick={reload}>Reload page</button>
  </div></div>;
  if (look === "dialog") return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
    <section role="alertdialog" aria-modal="true" aria-label={title} className="racks-dialog" data-part="error">
      <h2 className="racks-dialog-title">{title}</h2>
      <p className="racks-dialog-note">{text}</p>
      <p className="racks-dialog-note">{hint}</p>
      <div className="racks-dialog-actions">
        {onClose && <button type="button" className="racks-btn" onClick={onClose}>Close</button>}
        <button type="button" className="racks-btn" onClick={reload}>Reload page</button>
        <button type="button" className="racks-btn racks-btn-primary" onClick={onRetry}>Try again</button>
      </div>
    </section>
  </div>;
  const box = <div role="alert" className={`${look === "quiet" ? "mx-4 mb-4 " : ""}rounded-lg border border-rose-900 bg-rose-950/30 p-3 text-sm text-rose-300`} data-part="error">
    <p><strong>{title}</strong> {text}</p>
    <p className="mt-1 text-xs text-zinc-400">{hint}</p>
    <div className="mt-2 flex flex-wrap gap-4">
      <button type="button" className="underline" onClick={onRetry}>Try again</button>
      <button type="button" className="underline" onClick={reload}>Reload page</button>
    </div>
  </div>;
  return look === "quiet" ? box : <main className="device-page">{box}</main>;
}
