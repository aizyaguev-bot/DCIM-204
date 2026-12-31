// Small parts the SSH terminal and the SSH settings share: a command to copy and its button.
import { useEffect, useRef, useState } from "react";
import { copyText } from "../api/ssh";
import { Btn, cx } from "../ui/kit.jsx";
import "./parts.css";

// what: how the words on the button go on for somebody who only hears them ("Copy the command" + "for Opt94").
export function CopyBtn({ text, what, children = "Copy", ...rest }) {
  const [result, setResult] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <span className="sc-copy">
    <Btn size="sm" {...rest} aria-label={what ? `${children} ${what}` : undefined} onClick={async () => {
      const ok = await copyText(text);
      setResult(ok ? "Copied" : "Copy failed: select the text and copy it");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setResult(""), 2500);
    }}>{children}</Btn>
    <span role="status" className={result === "Copied" ? "k-ok" : "k-warn"}>{result}</span>
  </span>;
}

// A command or a key: one click selects all of it.
export const Code = ({ text, label, className = "" }) => <pre tabIndex={0} role="group" aria-label={label} className={cx("sc-code", className)}>{text}</pre>;
