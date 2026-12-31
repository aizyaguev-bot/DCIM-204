// node --test src/__tests__/remote-install-confirm.test.js
// Remote install: Cancel job, Acknowledge (Admin) and manual takeover ask in the app (ConfirmDialog) and re-read the job
// before the answer counts; the shared act() keeps its busy / 409 / 403 / 404 / 502 handling.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jobActionChange } from "../api/pxe.js";

const view = readFileSync(new URL("../pages/RemoteInstallView.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = text => text.replace(/^\s*\/\/.*$/gm, "");
const between = (start, end) => view.slice(view.indexOf(start), view.indexOf(end, view.indexOf(start)));

test("a job that no longer offers the action, another job or another kind of job is refused; the same job passes", () => {
  const shown = { id: "abc12345-x", computer_name: "OPT21", state: "install_started", driver: "simulated", can: { takeover: true, cancel: false } };
  assert.equal(jobActionChange(shown, { ...shown }, "takeover"), null);
  assert.equal(jobActionChange(shown, null, "takeover"), "This job is no longer available. Nothing was sent.");
  assert.equal(jobActionChange(shown, { ...shown, id: "other" }, "takeover"), "This job is no longer available. Nothing was sent.");
  assert.match(jobActionChange(shown, { ...shown, state: "manual_takeover", can: { takeover: false } }, "takeover"),
    /^The job for OPT21 is .+ now; this is no longer possible\. Nothing was sent/);
  assert.match(jobActionChange(shown, { ...shown }, "cancel"), /no longer possible/, "an action the job never offered is refused");
  assert.match(jobActionChange(shown, { ...shown, driver: "raritan" }, "takeover"), /^The job changed meanwhile\. Nothing was sent/,
    "a simulated question never answers for a real console");
});

test("Cancel job, Acknowledge and manual takeover ask in the app with the old questions, then act", () => {
  assert.match(view, /import \{ useConfirm \} from "\.\.\/components\/ConfirmDialog";/);
  assert.match(view, /export default function RemoteInstallView\(\{ config, onOpenConsole, kvmNames, visit = 0 \}\) \{\n  const confirm = useConfirm\(\);/);
  const ask = between("  function askAboutJob(", "  async function cancel(");
  assert.match(ask, /const refusal = jobActionChange\(shown, await pxeApi\.job\(shown\.id\), flag\);\n        if \(refusal\) loadJob\(shown\.id\);/);
  const cancel = between("  async function cancel(", "  async function acknowledge(");
  assert.match(cancel, /title: `Cancel the job for \$\{shown\.computer_name\} \(#\$\{shortId\(shown\.id\)\}\)\?`/);
  assert.ok(cancel.indexOf("askAboutJob(shown, \"cancel\"") < cancel.indexOf("act(id => pxeApi.cancel(id))"));
  const acknowledge = between("  async function acknowledge(", "  async function takeover(");
  assert.match(acknowledge, /title: `Acknowledge the failed job for \$\{shown\.computer_name\} \(#\$\{shortId\(shown\.id\)\}\)\?`/);
  assert.match(acknowledge, /impact: `This allows a new install job for \$\{shown\.computer_name\}\.`/);
  assert.ok(acknowledge.indexOf("askAboutJob(shown, \"acknowledge\"") < acknowledge.indexOf("await pxeApi.acknowledge(id)"));
  const takeover = between("  async function takeover(", "  function openConsole(");
  assert.match(takeover, /\{ title: "Stop the simulated job\?", action: "Stop the job", impact: "No real console is opened in simulation\." \}/);
  assert.match(takeover, /title: "Stop the automation and continue manually in the KVM console\?"/);
  assert.match(takeover, /const decision = takeoverConsole\(jobBefore, result\);/, "the console decision still uses the job shown");
  assert.match(takeover, /onOpenConsole\(decision\.open\.deviceId, decision\.open\.port\)/, "a real console in use still asks afterwards");
  const act = between("  async function act(fn", "  function choose(");
  assert.match(act, /if \(e\.status === 409\) \{ await loadJob\(id\); setActionError\(conflict \|\| e\.detail \|\| "The job state changed\. It has been reloaded\."\); \}/);
  assert.match(act, /if \(\[403, 404, 502\]\.includes\(e\.status\)\) loadJob\(id\);/);
  assert.doesNotMatch(code(view), /window\.confirm|\bconfirm\(`|\bconfirm\("|\balert\(/);
});
