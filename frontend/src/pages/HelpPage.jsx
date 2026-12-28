// Help & About (?tab=admin&section=help).
import { Btn, Page } from "../ui/kit.jsx";
export default function HelpPage({ version = "", refreshSeconds = 15, onOpenChangelog }) {
  return <Page name="help" title="Help & About" tools={<Btn icon="history" onClick={onOpenChangelog}>What’s new</Btn>}>
    <div className="k-card" style={{ maxWidth: 760, display: "grid", gap: 12 }}>
      <p>Lab Manager connects to your Raritan PDUs and KVMs. Device data refreshes every {refreshSeconds} seconds while the page is open, and a change that anyone saves shows on every open page within seconds.</p>
      <p>The ping monitor runs on the server: every 5 minutes from 07:00 to 20:00 and every 30 minutes overnight, Israel time.</p>
      <p>Power load percentages are estimates that assume 16 A per PDU. Email alerts use the measured inlet values and their own limits.</p>
      <p>Version <span className="k-mono">{version || "unknown"}</span>, built on {__BUILD_DATE__}.</p>
    </div>
  </Page>;
}
