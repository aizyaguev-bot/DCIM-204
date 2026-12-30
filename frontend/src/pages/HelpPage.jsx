// Admin, Help & About (?tab=admin&section=help): the daily things in one line each, who may do what, how current
// the data is, where the old pages went, and the version. Every word in bold is a word on a button or a page of the
// site (__tests__/help-page.test.js finds each one there).
import { useAccounts } from "../accounts.jsx";
import { Btn, Page } from "../ui/kit.jsx";
import { useLabWindow } from "../window/labWindowContext.js";
import { ROLES, roleYou } from "./accountModel.js";

const Key = ({ children }) => <kbd className="k-kbd">{children}</kbd>;
// [what, the page it opens (goTo's words) or null, how; a function of "is an Operator or an Admin" where that differs]
const HOW = [
  ["Find a server", null, operate => <>Press <Key>/</Key> and type its name, its owner, {operate && "its address, "}a P/N or an S/N. The arrow keys choose, <Key>Enter</Key> shows it on the map. On a phone, tap the magnifier.</>],
  ["Open its console", null, <>Click the server, then <b>Console</b>. <b>SSH</b> is beside it.</>],
  ["Switch an outlet", { tab: "power" }, <>Click the outlet under the racks, then <b>On</b>, <b>Off</b> or <b>Cycle</b>. <b>Power</b> on a server switches all its outlets together. The site always asks first.</>],
  ["Move a server", null, <>Click it, then <b>Move</b>, then its new floor, or drag it there. A floor with a server swaps the two. You see every change before it is saved. On a phone, Move is in its menu with three dots.</>],
  ["Remember who has a server", null, <>Click it, then <b>Assign</b> and the engineer you gave it to. It stands out in violet on the map with the name, and it is not counted as free. When it is back, click the violet mark, then <b>Returned</b>.</>],
  ["Add a server", { tab: "lab", params: { add: "server" } }, <><b>Add server</b>, over the map at the right: its name, its outlet and its console port. A click on a free floor starts the same form.</>],
  ["Scan a unit", { tab: "scan" }, <><b>Equipment</b>, <b>Scan & Track</b>: scan the place, then every unit that lies there, then save the list.</>],
  ["Name an outlet", null, <>Click the outlet under the racks, then <b>Name</b> or <b>Rename</b>. An outlet or a console port with the name of a server belongs to that server.</>],
  ["Print shelf labels", null, <><b>Lab</b>, the menu with three dots at the right over the map, <b>Print shelf labels</b>.</>],
  ["See what is down", { tab: "lab", params: { show: "down" } }, <>The counts over the map: <b>no reply</b>, <b>check failed</b> and the rest show only those servers. <b>Equipment</b>, <b>Ping monitor</b> has the times and the history.</>],
  ["See which servers are free", null, <>While <b>SSH use</b> is on, every server on the map says <b>In use</b>, <b>Job</b>, <b>Idle</b> or <b>Free</b>, and a click on it shows who uses it. An Admin turns it on: <b>Admin</b>, <b>SSH</b>, <b>SSH use</b>.</>],
  ["See what a server was installed from", { tab: "images" }, operate => <>Click it: <b>PXE image</b> says from which image of the PXE menu, and when. <b>All PXE images</b> has every server and the menu.{operate && <> <b>Read all servers</b> there reads them again.</>}</>],
  ["Burn a PXE image on a server", { tab: "images" }, <><b>Burn</b> in its line on <b>PXE images</b>, or beside the image in its window (<b>All details</b>). It erases the server and installs the image, about 45 minutes. An Admin names the servers it is allowed on: <b>Settings</b> on that page.</>],
  ["Use the keyboard", null, <><Key>/</Key> goes to the search. On the map the arrow keys walk over the floors, <Key>Enter</Key> opens the console of the chosen server, <Key>Esc</Key> goes back one step.</>],
];
const OLD_PAGES = [["Dashboard, Racks", "lab", "Lab"], ["Manage, Inventory", "inventory", "Equipment"], ["Changelog", "changelog", "What’s new"]];

export default function HelpPage({ version = "", refreshSeconds = 15, onOpenChangelog }) {
  const { user, canOperate } = useAccounts();
  const { act } = useLabWindow();
  // A link of the site: the address for a new tab, a page change without a reload for a plain click.
  const link = (tab, params, text) => <a className="k-lk" href={`/?${new URLSearchParams({ tab, ...params })}`}
    onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); act.goTo(tab, { params }); }}>{text}</a>;
  return <Page title="Help & About" name="help" note="How the daily things are done here." tools={<Btn icon="history" onClick={onOpenChangelog}>What’s new</Btn>}>
    <div className="ac-help">
      <div>
        <section className="k-card"><h2>How to</h2>
          {!canOperate && <p className="k-note">You can look at everything. Consoles, power, moving, adding, scanning and naming need the Operator role, which an Admin can give you.</p>}
          <dl className="ac-how">{HOW.map(([what, to, how]) => <div key={what}><dt>{to ? link(to.tab, to.params || {}, what) : what}</dt><dd>{typeof how === "function" ? how(canOperate) : how}</dd></div>)}</dl></section>
      </div>
      <div>
        <section className="k-card"><h2>Who may do what</h2>
          <dl className="ac-facts">{ROLES.map(r => <div key={r.id} data-on={user?.role === r.id || undefined}><dt>{r.id}{user?.role === r.id && ", your role"}</dt><dd>{user?.role === r.id ? roleYou(r.id) : r.may}</dd></div>)}</dl></section>
        <section className="k-card"><h2>How current it is</h2>
          <dl className="ac-facts">
            <div><dt>PDUs and KVMs</dt><dd>Read every {refreshSeconds} seconds while a page is open. What anyone changes shows on every open page within seconds.</dd></div>
            <div><dt>Ping monitor</dt><dd>The server checks every 5 minutes from 07:00 to 20:00 and every 30 minutes at night, Israel time, also while nobody has the site open.</dd></div>
            <div><dt>SSH use</dt><dd>While an Admin has it on, the server reads every few minutes who uses the lab servers, also while nobody has the site open.</dd></div>
            <div><dt>PXE images</dt><dd>Read when an Operator asks for it, and once a day while SSH use is on. An image that a server does not tell of is not known, never guessed.</dd></div>
            <div><dt>Load in percent</dt><dd>An estimate that takes 16 A for each PDU. The email alerts use the measured values and their own limits.</dd></div>
          </dl></section>
        <section className="k-card"><h2>How it knows who uses a server</h2>
          <dl className="ac-facts">
            <div><dt>What it asks</dt><dd>While <b>SSH use</b> is on, Lab Manager signs in every few minutes to the servers that SSH is allowed for, and asks which SSH sessions are open and what was left running.</dd></div>
            <div><dt>Who it is</dt><dd>People share one account on the servers, so a person is known by the address (IP) of the computer or VM they come from. Who uses the SSH terminal of this site is known by their account here.</dd></div>
            <div><dt>The names</dt><dd>An Operator or an Admin gives an address a name under <b>Admin</b>, <b>SSH</b>, <b>SSH use</b>. Without one it is shown as it is, or by the name the network (DNS) has for it; a Viewer reads <b>Somebody</b>.</dd></div>
          </dl></section>
        <section className="k-card"><h2>Where the old pages went</h2>
          <dl className="k-dl ac-facts">{OLD_PAGES.flatMap(([old, tab, now]) => [<dt key={old}>{old}</dt>, <dd key={now}>{link(tab, {}, now)}</dd>])}</dl></section>
        <section className="k-card"><h2>About</h2>
          <p className="ac-facts">Lab Manager {version || "(the version could not be read)"}, built on {__BUILD_DATE__}. It reads and switches the Raritan PDUs and KVMs of Lab 204.</p></section>
      </div>
    </div>
  </Page>;
}
