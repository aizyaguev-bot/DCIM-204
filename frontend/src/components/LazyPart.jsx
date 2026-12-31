import { Component, Suspense, forwardRef, lazy, useEffect, useState } from "react";
import nvidiaLogo from "../assets/nvidia-logo.svg";
import { PartLoadError, partLoader, sentence } from "./lazyPartModel.js";

// A part of Lab Manager whose code loads when it is first shown (the signed-in app, a tab, an Admin page, the lab
// display, a dialog):
//   const PowerPage = lazyPart(() => import("./pages/PowerPage"), { label: "Power" });
//   <PowerPage {...props}/>   // used like the component itself
// While the code loads, a labelled status stands in the part's place. When it cannot be fetched (the connection, or a
// new version was installed after this page was opened and its files are gone), the part's place says so and offers
// Try again and Reload page. Only that place changes: what is mounted around it (providers, the header, open windows
// and dialogs, unsaved input) stays. Try again only fetches the code again; nothing the user did is sent again, and
// nothing reloads by itself.
// Options: label (string, or props => string: what loads, "Power"), name (the export, "default"), look:
//   "page"    a page's main area (default)          "screen"  the whole screen (the signed-in app, the lab display)
//   "dialog"  a dialog; its onClose prop closes it   "quiet"   a floating part (the assistant): no visible loading text
// It loads before sign-in, so it draws with the class names of ui/kit.css and pages/account.css and imports no control.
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

// A whole screen without the site: the logo where the bar has it, so nothing jumps when the site opens, and one narrow
// column under it. Used while the site loads and by the sign-in form (accounts.jsx).
export const BareScreen = forwardRef(function BareScreen({ className = "", children, ...rest }, ref) {
  return <div ref={ref} className={`ac-screen ${className}`} {...rest}>
    <div className="ac-brand"><img src={nvidiaLogo} alt="NVIDIA"/><b>Lab 204</b></div>
    <div className="ac-door">{children}</div>
  </div>;
});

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

// The dialog itself is not there yet, so its Escape is not either.
function useEscape(onClose) {
  useEffect(() => {
    if (!onClose) return undefined;
    const press = e => { if (e.key !== "Escape") return; e.preventDefault(); e.stopPropagation(); onClose(); };
    document.addEventListener("keydown", press, true);
    return () => document.removeEventListener("keydown", press, true);
  }, [onClose]);
}

function PartLoading({ what, look, onClose }) {
  useEscape(look === "dialog" ? onClose : null);
  const status = <p role="status" className={look === "quiet" ? "k-sr" : look === "dialog" ? "racks-dialog-note" : "k-dim"}>Loading {what}…</p>;
  if (look === "screen") return <BareScreen aria-busy="true"><div data-late="">{status}</div></BareScreen>;
  if (look === "dialog") return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
    <section role="dialog" aria-modal="true" aria-label={sentence(what)} aria-busy="true" className="racks-dialog" data-part="loading">
      {status}
      {onClose && <div className="racks-dialog-actions"><button type="button" className="racks-btn" onClick={onClose}>Cancel</button></div>}
    </section>
  </div>;
  if (look === "quiet") return status;
  return <main className="ac-part-wait" aria-busy="true">{status}</main>;
}

const reload = () => window.location.reload();

function PartError({ what, look, onRetry, onClose }) {
  useEscape(look === "dialog" ? onClose : null);
  const title = `${sentence(what)} could not load.`;
  const text = "The connection may have dropped, or a new version of Lab Manager was installed after this page was opened. Nothing was sent.";
  const hint = "Reload page opens the current version; unsaved input on this page is lost.";
  if (look === "screen") return <BareScreen data-part="error">
    <h1>{title}</h1>
    <p role="alert" className="k-note" data-tone="bad">{text}</p>
    <p className="ac-hint">{hint}</p>
    <div className="ac-save">
      <button type="button" className="k-btn go" onClick={onRetry}>Try again</button>
      <button type="button" className="k-btn" onClick={reload}>Reload page</button>
    </div>
  </BareScreen>;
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
  const box = <div role="alert" className={`k-note ac-failed${look === "quiet" ? " is-quiet" : ""}`} data-tone="bad" data-part="error">
    <p><b>{title}</b> {text}</p>
    <small>{hint}</small>
    <div>
      <button type="button" className="k-btn sm" onClick={onRetry}>Try again</button>
      <button type="button" className="k-btn sm" onClick={reload}>Reload page</button>
    </div>
  </div>;
  return look === "quiet" ? box : <main className="ac-part-wait">{box}</main>;
}
