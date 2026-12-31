// The decisions behind the in-app confirmation (components/ConfirmDialog.jsx), kept free of React for the node tests.

// The confirm button only works once the dialog has been on screen for ARM_MS and the click is not the second of a
// double click: the second click (or tap) on the control that opened the dialog lands on whatever appears under the
// pointer, and must never confirm anything (the same rule as PowerConfirmDialog).
export const ARM_MS = 400;

// A typed phrase (the PDU or rack identifier of a whole-PDU / whole-rack action) is compared like the assistant's
// phrases: NFC, surrounding spaces ignored, case-sensitive. Without a phrase there is nothing to type.
export function phraseMatches(typed, phrase) {
  if (typeof phrase !== "string" || !phrase.trim()) return true;
  return typeof typed === "string" && typed.normalize("NFC").trim() === phrase.normalize("NFC").trim();
}

export const countText = (count, noun, plural = `${noun}s`) => `${count} ${count === 1 ? noun : plural}`;

export const CHANGED = "What this confirmation shows has changed since it opened. Nothing was done; close it and try again.";
export const CHECK_FAILED = "The current state could not be read again, so nothing was done.";

// revalidate()'s answer: null, undefined, "" or true while the shown targets still hold; a text (or anything else)
// refuses the decision.
export function refusalText(verdict) {
  if (verdict == null || verdict === true || verdict === "") return "";
  return typeof verdict === "string" ? verdict : CHANGED;
}

// The caller's revalidate(): "" (still valid) or a refusal text, or a promise of one when the check reads the server.
// A synchronous check answers synchronously, so an accepted decision can still open a popup inside the click.
export function recheck(revalidate) {
  if (typeof revalidate !== "function") return "";
  const failed = error => `${CHECK_FAILED}${error?.message ? ` (${error.message})` : ""}`;
  let verdict;
  try { verdict = revalidate(); } catch (error) { return failed(error); }
  if (verdict && typeof verdict.then === "function") return Promise.resolve(verdict).then(refusalText, failed);
  return refusalText(verdict);
}

// One decision at a time: ask(options) resolves exactly once, to true or false. A request made while another one is on
// screen is refused at once (false), never queued behind it. onChange(request | null) shows or hides the dialog;
// close() (the page goes away) answers an open request with false.
export function createDecisions(onChange) {
  let current = null;
  let seq = 0;
  return {
    ask: options => new Promise(resolve => {
      if (current) { resolve(false); return; }
      current = { id: ++seq, options: options || {}, resolve };
      onChange(current);
    }),
    decide(request, answer) {
      if (!request || current !== request) return false;
      current = null;
      onChange(null);
      request.resolve(answer === true);
      return true;
    },
    close() {
      const request = current;
      current = null;
      request?.resolve(false);
    },
    get current() { return current; },
  };
}
