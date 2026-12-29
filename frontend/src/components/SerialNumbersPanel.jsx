// Scan & Track, Serial numbers: every unit's serial number (switches first) to copy or export and look up elsewhere, for
// example as "Switch" on the SN analysis page, and the import of the product names and part numbers found there.
// Everybody sees and exports the list; the import is for Operators and Admins and always shows a preview first.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useAccounts } from "../accounts";
import { useLiveReload } from "../api/useLiveReload";
import { applyDetails, CHANGE_LABELS, COLUMN_LABELS, downloadSerialsCsv, loadSerials, parseDetails, previewDetails, requestItems, serialsText } from "../api/serialDetails";
import { useWebpeStatus } from "../api/useWebpeStatus.js";
import { OVERWRITE_LABEL, STATUS_WORDS, keptNotes, reportText, unitPlace, webpeLine } from "../scan/serials.js";
import { typeLabel } from "../scan/unitList.js";
import { copyText } from "../ui/copyText.js";
import { Btn, Name } from "../ui/kit.jsx";
import "../scan/scan.css";

const SOURCE = "webpe SN analysis", FILE_MAX = 5 * 1024 * 1024, LEFT_OUT_MAX = 20;
const READ_ONLY = "Importing details requires the Operator or Admin role.";
const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const failure = e => (e instanceof TypeError ? "Could not reach the server. Check the connection and try again." : e?.message || "Something went wrong.");

// filter: the bar's search text; onFound(n): how many fit it; onChanged(): details were imported, so the page reads its
// list again.
export default function SerialNumbersPanel({ onChanged, filter = "", onFound = null }) {
  const { canOperate } = useAccounts();
  const [list, setList] = useState(null), [listError, setListError] = useState("");
  const [copied, setCopied] = useState(""), [byHand, setByHand] = useState(false);
  const [importing, setImporting] = useState(false), [error, setError] = useState("");
  const mounted = useRef(true), areaRef = useRef(null), titleId = useId();
  const webpe = webpeLine(useWebpeStatus());
  const items = list?.items || [], switches = items.filter(i => i.type === "switch").length;
  const rows = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? items.filter(i => { const t = [i.serial, i.barcode, i.name, typeLabel(i.type), i.part_number, i.model, unitPlace(i)].join(" ").toLowerCase(); return words.every(w => t.includes(w)); }) : items;
  }, [items, filter]);

  const shown = list ? rows.length : null;
  useEffect(() => { onFound?.(shown); }, [onFound, shown]);

  async function refresh() {
    try { const { data } = await loadSerials(); if (mounted.current) { setList(data); setListError(""); } }
    catch (e) { if (mounted.current) setListError(failure(e)); }
  }
  useEffect(() => { mounted.current = true; refresh(); return () => { mounted.current = false; }; }, []);
  // Live sync: serial numbers saved anywhere (the Lab page, a scan, the webpe tool) show here at once.
  useLiveReload(["inventory"], refresh);

  async function exportCsv() {
    setError("");
    try {
      const url = URL.createObjectURL(await downloadSerialsCsv());
      const link = Object.assign(document.createElement("a"), { href: url, download: "serial-numbers.csv" });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(failure(e)); }
  }
  // Without a clipboard the list is shown and selected, so Ctrl+C copies it.
  async function copyList() {
    const value = serialsText(items);
    if (await copyText(value)) { setByHand(false); setCopied(`${many(value.split("\n").length, "serial number")} copied, one per line.`); return; }
    setByHand(true); setCopied("Press Ctrl+C to copy the selected list.");
    requestAnimationFrame(() => { areaRef.current?.focus(); areaRef.current?.select(); });
  }

  return <section className="sc-serials" aria-labelledby={titleId}>
    <div className="sc-serialhead">
      <div><h2 id={titleId} className="k-h2">{list ? many(items.length, "serial number") : "Serial numbers"}</h2>
        <p>Every unit with a serial number or a barcode{switches ? `, ${switches === items.length ? "all switches" : `the ${many(switches, "switch").replace("switchs", "switches")} first`}` : ""}. Look them up as Switch in SN analysis, then import the names and part numbers.</p>
        {webpe && <p data-webpe-status={webpe.state} aria-live="polite" className={webpe.state === "active" ? "k-ok" : webpe.state === "stopped" ? "k-dim" : "k-warn"}>{webpe.text}</p>}</div>
      <div className="sc-row"><Btn onClick={copyList} disabled={!items.length}>Copy serial numbers</Btn>
        <Btn onClick={exportCsv} disabled={!list}>Export serial numbers</Btn>
        {canOperate && <Btn aria-expanded={importing} onClick={() => setImporting(i => !i)}>Import details</Btn>}</div>
    </div>
    {(listError || error) && <p role="alert" className="k-note" data-tone="bad">{listError || error}</p>}
    {copied && <p className="k-ok" aria-live="polite">{copied}</p>}
    {byHand && <textarea ref={areaRef} className="k-in k-mono" aria-label="Serial number list" readOnly rows={8} value={serialsText(items)}/>}
    {!canOperate && <p role="note" className="sc-hint">{READ_ONLY}</p>}
    {importing && canOperate && <ImportDetails onApplied={async () => { await refresh(); onChanged?.(); }}/>}
    <div className="k-table-wrap"><table className="k-table sc-sn" aria-label="Units with serial numbers">
      <thead><tr><th scope="col">Serial number</th><th scope="col">Unit</th><th scope="col">Type</th><th scope="col">Part number</th><th scope="col">Place</th></tr></thead>
      <tbody>{rows.map((item, n) => <tr key={`${item.serial}-${item.barcode}-${n}`}>
        <td className="k-mono" dir="auto" title={item.serial || `${item.barcode}, a barcode`}>{item.serial || <>{item.barcode} <span className="k-dim">barcode</span></>}</td><td><Name as="b">{item.name}</Name></td><td>{typeLabel(item.type)}</td>
        <td className="k-mono" dir="auto" title={item.part_number || undefined}>{item.part_number}</td><td dir="auto" title={unitPlace(item) || item.place || undefined}>{unitPlace(item) || item.place}</td></tr>)}</tbody>
    </table>
      {list && !rows.length && <p className="sc-none">{items.length ? "No serial number fits the search." : "No unit has a serial number or barcode yet."}</p>}</div>
  </section>;
}

function ImportDetails({ onApplied }) {
  const [text, setText] = useState(""), [fileName, setFileName] = useState("");
  const [markSwitch, setMarkSwitch] = useState(true), [overwrite, setOverwrite] = useState(false);
  const [parsed, setParsed] = useState(null), [preview, setPreview] = useState(null), [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const mounted = useRef(true), fileRef = useRef(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // Any edit makes the shown preview stale: it is dropped, so Apply always sends what was previewed.
  function edited(value, file = "") { setText(value); setFileName(file); setPreview(null); setParsed(null); setResult(null); setError(""); }
  async function chooseFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > FILE_MAX) { setError("This file is larger than 5 MB. Choose a smaller CSV or TSV file."); return; }
    edited(await file.text(), file.name);
  }
  async function runPreview(options = {}) {
    const current = parseDetails(text);
    setParsed(current); setPreview(null); setResult(null); setError("");
    if (current.error) return;
    const items = requestItems(current.rows, { source: SOURCE }), settings = { markSwitch: options.markSwitch ?? markSwitch, overwrite: options.overwrite ?? overwrite };
    setBusy(true);
    try { const { data, revision } = await previewDetails(items, settings); if (mounted.current) setPreview({ data, revision, items, settings }); }
    catch (e) { if (mounted.current) setError(failure(e)); }
    finally { if (mounted.current) setBusy(false); }
  }
  // An option change runs a shown preview again, so the table always says what Apply would do.
  const option = (setter, key) => event => { const value = event.target.checked; setter(value); setResult(null); if (preview) runPreview({ [key]: value }); };
  async function apply() {
    setBusy(true); setError("");
    try {
      const { data } = await applyDetails(preview.items, preview.settings, preview.revision);
      if (!mounted.current) return;
      setResult(data); setPreview(null);
      await onApplied();
    } catch (e) { if (mounted.current) setError(failure(e)); }
    finally { if (mounted.current) setBusy(false); }
  }

  const report = result || preview?.data, changes = preview?.data.counts.updated || 0;
  return <div className="k-card sc-import">
    <h3 className="k-h2">Import details</h3>
    <p>Choose a CSV or TSV file, or paste rows copied from Excel or a web table. The first row names the columns: SN or Serial Number, P/N or Part Number, Name, Description or Product, Model, Type. Units are matched by serial number or barcode. A unit's name is replaced only when it is still a general one, like its type or its serial number.</p>
    <textarea aria-label="Paste details" rows={5} value={text} disabled={busy} spellCheck={false} placeholder={"SN\tP/N\tDescription\nMT2614X00001\tMQM9700-NS2F\tQuantum-2 QM9700 switch"} onChange={e => edited(e.target.value)} className="k-in k-mono"/>
    <label className="k-check"><input type="checkbox" checked={markSwitch} disabled={busy} onChange={option(setMarkSwitch, "markSwitch")}/><span>Mark unidentified units as switches <small>They were looked up as Switch. A NIC, a PDU, a cable or any unit with its own type keeps it.</small></span></label>
    <label className="k-check"><input type="checkbox" checked={overwrite} disabled={busy} onChange={option(setOverwrite, "overwrite")}/><span>{OVERWRITE_LABEL}</span></label>
    <div className="sc-row">
      <input ref={fileRef} type="file" aria-label="Details file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" hidden onChange={chooseFile} disabled={busy}/>
      <Btn disabled={busy} onClick={() => fileRef.current?.click()}>Choose file</Btn>
      <Btn kind={preview ? "" : "go"} disabled={busy || !text.trim()} onClick={() => runPreview()}>{busy && !preview ? "Checking" : "Preview changes"}</Btn>
      {preview && <Btn kind="go" disabled={busy || !changes} onClick={apply}>{busy ? "Applying" : `Apply ${many(changes, "change")}`}</Btn>}
      {fileName && <span className="k-dim" dir="auto">{fileName}</span>}
    </div>
    {parsed && !parsed.error && <p>Columns found: {Object.keys(parsed.columns).map(field => COLUMN_LABELS[field]).join(", ")}. {many(parsed.rows.length, "row")} to check{parsed.problems.length ? `, ${many(parsed.problems.length, "row")} left out` : ""}.</p>}
    {parsed?.problems.length > 0 && <ul aria-label="Rows left out" className="k-warn">{parsed.problems.slice(0, LEFT_OUT_MAX).map(p => <li key={p.line}>Line {p.line}: {p.reason}</li>)}{parsed.problems.length > LEFT_OUT_MAX && <li>and {parsed.problems.length - LEFT_OUT_MAX} more</li>}</ul>}
    {(parsed?.error || error) && <p role="alert" className="k-note" data-tone="bad">{parsed?.error || error}</p>}
    {report && <>
      <p role="status" className="k-ok">{result ? "Applied: " : "Preview: "}{reportText(report.counts, !!result)}.{!result && !changes ? " Nothing to apply." : ""}</p>
      <div className="sc-report"><table className="k-table" aria-label={result ? "Import result" : "Import preview"}>
        <thead><tr><th scope="col">Serial number</th><th scope="col">Unit</th><th scope="col">Status</th><th scope="col">Changes</th></tr></thead>
        <tbody>{report.results.map((entry, n) => <tr key={`${entry.serial}-${n}`}>
          <td className="k-mono" dir="auto">{entry.serial}</td>
          <td dir="auto">{entry.unit ? <><b>{entry.unit.name}</b> <span className="k-dim">{unitPlace(entry.unit)}</span></> : entry.units ? entry.units.map(u => `${u.name} (${unitPlace(u)})`).join("; ") : ""}</td>
          <td>{STATUS_WORDS[entry.status]?.[result ? 1 : 0] || entry.status}</td>
          <td><Changes entry={entry}/></td></tr>)}</tbody>
      </table></div>
    </>}
  </div>;
}

function Changes({ entry }) {
  const notes = keptNotes(entry);
  if (entry.status !== "updated") return <span className="k-dim">{entry.detail || notes.join(" ") || "Already up to date"}</span>;
  return <ul>{Object.entries(entry.changes).map(([field, { before, after }]) => <li key={field}><span className="k-dim">{CHANGE_LABELS[field] || field}: </span><s>{before || "empty"}</s> <b dir="auto">{after}</b></li>)}
    {notes.map(note => <li key={note} className="k-dim">{note}</li>)}</ul>;
}
