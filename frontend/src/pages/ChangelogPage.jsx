// What's new (?tab=changelog): a line per version, the newest first. What came since the last visit is open and marked,
// the rest is folded; the bar's search finds a change in any version and shows the points that say it.
import { useEffect, useMemo, useState } from "react";
import { Notes, SectionBody, seeVersion } from "../components/WhatsNew.jsx";
import { usePageSearch, useSearch } from "../shell/searchContext.js";
import { Btn, Icon, Page } from "../ui/kit.jsx";
import { newRows, openAtFirst, searchVersions, siteVersion, versionRows, wordsOf } from "./changelogModel.js";

const FEW = 4;                                                     // points of one version in a search; the rest with one click

export default function ChangelogPage({ version = "" }) {
  const [state, setState] = useState({ text: "", loading: true, error: false });
  const [since, setSince] = useState();                            // the version seen before this one
  const [turned, setTurned] = useState({});                        // { row id: open or folded by hand }
  const [whole, setWhole] = useState([]);                          // in a search: the versions shown whole
  const { q } = useSearch();
  const load = () => {
    setState(s => ({ ...s, loading: true, error: false }));
    fetch("/api/changelog", { cache: "no-store" }).then(r => (r.ok ? r.json() : Promise.reject(new Error()))).then(d => setState({ text: d.changelog || "", loading: false, error: false }), () => setState({ text: "", loading: false, error: true }));
  };
  useEffect(load, []);
  useEffect(() => { setSince(seeVersion(version)); }, [version]);
  useEffect(() => { setWhole([]); }, [q]);
  const rows = useMemo(() => versionRows(state.text), [state.text]), runs = siteVersion(rows, version);
  const fresh = useMemo(() => new Set(since ? newRows(rows, since).map(row => row.id) : []), [rows, since]);
  const first = useMemo(() => new Set(openAtFirst(rows, since)), [rows, since]);
  const words = wordsOf(q), found = useMemo(() => (q.trim() ? searchVersions(rows, q) : null), [rows, q]);
  usePageSearch({ id: "changelog", placeholder: "Find a change in any version", found: found && rows.length ? found.length : null });

  const line = (row, open, flip, inside) => <li key={row.id}>
    <h2><button type="button" className="ac-ver" aria-expanded={open} onClick={flip}><Icon name="chevron"/><b>{row.label}</b><span>{row.title}</span>
      <small>{row.version && row.version === runs ? <em>Running now</em> : fresh.has(row.id) && <em>New</em>}{row.date}</small></button></h2>
    {inside && <div className="ac-notes">{inside}</div>}
  </li>;
  return <Page title="What’s new" name="changelog" note={version && !state.loading ? `This site runs ${runs}${runs === version ? "" : `, build ${version}`}.` : null}>
    {state.error ? <div role="alert" className="k-note ac-failed" data-tone="bad"><p>The list of changes could not be read.</p><Btn size="sm" onClick={load}>Try again</Btn></div>
      : state.loading ? <p role="status">Reading the list of changes…</p>
      : !rows.length ? <p className="k-note">The server has no list of changes.</p>
      : found && !found.length ? <p className="k-note">No version mentions “{q.trim()}”.</p>
      : <ol className="ac-log">{found ? found.map(({ row, notes, rest }) => {
          const all = whole.includes(row.id), more = rest + Math.max(0, notes.length - FEW);
          const flip = () => setWhole(list => (all ? list.filter(id => id !== row.id) : [...list, row.id]));
          return line(row, all, flip, all ? <SectionBody body={row.body} q={q}/> : notes.length > 0 && <>
            <Notes notes={notes.slice(0, FEW)} words={words}/>{more > 0 && <button type="button" className="k-lk ac-more" onClick={flip}>Show {more} more in {row.label}</button>}</>);
        }) : rows.map(row => {
          const open = turned[row.id] ?? first.has(row.id);
          return line(row, open, () => setTurned(t => ({ ...t, [row.id]: !open })), open && <SectionBody body={row.body}/>);
        })}</ol>}
  </Page>;
}
