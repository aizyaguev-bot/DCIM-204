// What's new (?tab=changelog): every version's changes, the newest first.
import { useEffect, useState } from "react";
import { sectionHeading, splitSections, versionOf } from "../api/changelog.js";
import { SectionBody, plain } from "../components/WhatsNew.jsx";
import { Btn, Page } from "../ui/kit.jsx";

export default function ChangelogPage({ version = "" }) {
  const [state, setState] = useState({ text: "", loading: true, error: false });
  const load = () => {
    setState(s => ({ ...s, loading: true, error: false }));
    fetch("/api/changelog").then(r => (r.ok ? r.json() : Promise.reject(new Error()))).then(d => setState({ text: d.changelog || "", loading: false, error: false }), () => setState({ text: "", loading: false, error: true }));
  };
  useEffect(load, []);
  const sections = splitSections(state.text), current = sections.findIndex(s => versionOf(s.title));
  return <Page name="changelog" title="What’s new" note={version ? `This site runs ${version}` : null}>
    {state.loading ? <p role="status">Loading…</p> : state.error ? <div role="alert" className="k-note" data-tone="bad">The list of changes could not load. <Btn size="sm" onClick={load}>Try again</Btn></div>
      : <div style={{ display: "grid", gap: 12, maxWidth: 820 }}>{sections.map((s, i) => { const { label, detail } = sectionHeading(s.title); return <section key={`${i}:${s.title}`} className="k-card">
        <h2 style={{ display: "flex", gap: 12, marginBottom: 6 }}>{plain(label)}{i === current && <span className="k-ok">Current</span>}{detail && <span className="k-dim" style={{ marginLeft: "auto", fontWeight: 400, fontSize: 12 }}>{plain(detail)}</span>}</h2>
        <SectionBody body={s.body}/></section>; })}</div>}
  </Page>;
}
