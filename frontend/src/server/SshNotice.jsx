// What a question that cuts servers off says about who has them: who they were given to (Assign), over SSH who is connected
// to them or what was left running on them, and on which of them an image is being burnt. The last reading of the SSH use is
// up to an hour old, so the servers are asked again while the question is open, and the lines follow; for one that could not
// be asked again, they say so. Nothing about SSH while that option is off. lab: { data, errors } of useLabWindow(), handed
// over because useConfirm's questions stand outside it.
import { useEffect, useState } from "react";
import { serverUseApi, useOf } from "../api/serverUse.js";
import { cx } from "../ui/kit.jsx";
import { burnLine, burnLines, givenLine, givenLines, notAsked, notAskedOf, notRead, sshLine, sshLines, sshUnread, startLines, withReading } from "./sshWords.js";

const AT_ONCE = 4;                                  // each is a sign-in on a server and takes seconds; the browser needs a free line

// names: of servers, or of their outlets. use: the lab data's, with the new answers in it; keys: the servers that are
// asked; waiting, failed: those that have not answered yet, and those that could not be asked.
function useAskAgain(use, names) {
  const joined = [...new Set(names.map(name => useOf(use, name)?.key).filter(Boolean))].join(" ");
  const [answers, setAnswers] = useState({});        // key: what the server sent, or null
  useEffect(() => {
    let alive = true;
    const left = joined.split(" ").filter(Boolean);
    async function next() {
      while (alive && left.length) {
        const key = left.shift(), answer = await serverUseApi.check(key).catch(() => null);
        if (alive) setAnswers(had => ({ ...had, [key]: answer?.server || null }));
      }
    }
    for (let i = 0; i < AT_ONCE; i += 1) next();
    return () => { alive = false; };
  }, [joined]);
  const keys = joined.split(" ").filter(Boolean);
  return { keys, use: keys.reduce((now, key) => withReading(now, key, answers[key]), use),
    waiting: keys.filter(key => !(key in answers)), failed: keys.filter(key => answers[key] === null) };
}

// One server.
export default function SshNotice({ lab, name }) {
  const { use, assigned } = lab?.data || {}, now = useAskAgain(use, [name]), line = sshLine(now.use, name), given = givenLine(assigned, name), burning = burnLine(lab?.data, name), missed = notRead(lab);
  return <>
    {burning && <p className="power-note k-warn" dir="auto" data-burning="">{burning}</p>}
    {given && <p className="power-note k-warn" dir="auto" data-assigned="">{given}</p>}
    {line && <p className={cx("power-note", line.used ? "k-warn" : "k-dim")} role="status" dir="auto" data-ssh-use={line.used ? "used" : ""}>
      {line.text}{now.waiting.length > 0 ? " Checking again now." : now.failed.length > 0 && ` ${notAsked(use, name)}`}</p>}
    {missed && <p className="power-note k-warn" data-not-read="">{missed}</p>}
  </>;
}

const list = (title, lines, rest) => <div className="dlg-note" data-tone="warn" {...rest}><p>{title}</p><ul>{lines.map(line => <li key={line} dir="auto">{line}</li>)}</ul></div>;

// Servers that get power: nobody loses anything, but for one that a burn left with the installer as its next start.
export function StartNotices({ lab, names }) {
  const lines = startLines(lab?.data, names);
  return lines.length > 0 && list("When these start, an installer may erase them. To keep the system a server had, choose that one in its boot menu:", lines, { "data-burning": "" });
}

// The same for a question that is asked through useConfirm (outletConfirm.js): (name, action) => the lines.
export const sshNote = lab => (name, action) => (action === "on" ? <StartNotices lab={lab} names={[name]}/> : <SshNotice lab={lab} name={name}/>);

// Several: the servers of a whole PDU.
export function SshNotices({ lab, names }) {
  const { use, assigned } = lab?.data || {}, given = givenLines(assigned, names), burning = burnLines(lab?.data, names), missed = notRead(lab, true);
  const now = useAskAgain(use, names), used = sshLines(now.use, names), unread = sshUnread(now.use, names);
  const said = [now.waiting.length > 0 && (used.length ? "Checking again now." : "Checking now who uses these servers over SSH."),
    unread, notAskedOf(now.failed, use, names), !used.length && !unread && !now.waiting.length && !now.failed.length && "Nobody is connected to them over SSH."].filter(Boolean);
  return <>
    {burning.length > 0 && list("An image is being burnt now:", burning, { "data-burning": "" })}
    <StartNotices lab={lab} names={names}/>
    {given.length > 0 && list("Assigned now:", given, { "data-assigned": "" })}
    {now.keys.length > 0 && <div role="status" data-ssh-use={used.length ? "used" : ""}>
      {used.length > 0 && list("Used over SSH now:", used)}
      {said.map(text => <p key={text} className="racks-dialog-note k-dim" dir="auto">{text}</p>)}</div>}
    {missed && <p className="racks-dialog-note k-warn" data-not-read="">{missed}</p>}
  </>;
}
