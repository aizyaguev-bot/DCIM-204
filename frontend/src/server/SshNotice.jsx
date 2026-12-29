// What a question that cuts servers off says about SSH: who is connected to them, or what was left running on them. The last
// reading is up to an hour old, so the servers are asked again while the question is open, and the lines follow; for one that
// could not be asked again, they say so. Nothing while the option is off.
import { useEffect, useState } from "react";
import { serverUseApi, useOf } from "../api/serverUse.js";
import { cx } from "../ui/kit.jsx";
import { notAsked, notAskedOf, sshLine, sshLines, sshUnread, withReading } from "./sshWords.js";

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
export default function SshNotice({ use, name }) {
  const now = useAskAgain(use, [name]), line = sshLine(now.use, name);
  return line && <p className={cx("power-note", line.used ? "k-warn" : "k-dim")} role="status" dir="auto" data-ssh-use={line.used ? "used" : ""}>
    {line.text}{now.waiting.length > 0 ? " Checking again now." : now.failed.length > 0 && ` ${notAsked(use, name)}`}</p>;
}

// The same for a question that is asked through useConfirm (outletConfirm.js): name => the line.
export const sshNote = use => name => <SshNotice use={use} name={name}/>;

// Several: the servers of a whole PDU.
export function SshNotices({ use, names }) {
  const now = useAskAgain(use, names), used = sshLines(now.use, names), unread = sshUnread(now.use, names);
  const said = [now.waiting.length > 0 && (used.length ? "Checking again now." : "Checking now who uses these servers over SSH."),
    unread, notAskedOf(now.failed, use, names), !used.length && !unread && !now.waiting.length && !now.failed.length && "Nobody is connected to them over SSH."].filter(Boolean);
  return now.keys.length > 0 && <div role="status" data-ssh-use={used.length ? "used" : ""}>
    {used.length > 0 && <div className="dlg-note" data-tone="warn"><p>Used over SSH now:</p><ul>{used.map(line => <li key={line} dir="auto">{line}</li>)}</ul></div>}
    {said.map(text => <p key={text} className="racks-dialog-note k-dim" dir="auto">{text}</p>)}</div>;
}
