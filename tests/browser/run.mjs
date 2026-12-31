// Runs the browser checks, each against its own fresh local fixture with the settings it needs (made-up data, no hardware).
//   node tests/browser/run.mjs [--dist <built frontend>] [--jobs 2] [--logs <folder>] [--limit <seconds>] [suite…]
// Without a suite every one runs, except those of the 3D twin while it is switched off (name them to run them). --dist: a
// build made with "npx vite build --outDir <folder>" (default: the committed frontend/dist). Needs Python with the
// backend's requirements (PYTHON, default python), Microsoft Edge, and Playwright's Node package (NODE_PATH, or
// installed next to this file). One line per suite; the exit code is 1 when one failed.
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const ONE_PLACE = { DCIM_FIXTURE_ONE_PLACE: "1" }, PROTECTED = { POWER_PROTECTED_OUTLETS: "pdu1:4" }, SERVER_USE = { DCIM_TEST_SERVER_USE: "1" }, SERVER_IMAGES = { DCIM_TEST_SERVER_IMAGES: "1" };
// Suite -> the settings of its fixture (beside DCIM_TEST_ACCOUNTS=1, which all of them use).
export const SUITES = {
  accounts: {}, "add-device": {}, "admin-pages": ONE_PLACE, "add-server": ONE_PLACE, assign: SERVER_USE, "kvm-launch": {}, "kvm-shared-port": {}, "lab-delete": { ...ONE_PLACE, ...PROTECTED, FIXTURE_PXE_HOLD: "1" },
  "lab-display": {}, "live-sync": {}, maintenance: {}, manage: { ...ONE_PLACE, ...PROTECTED }, "move-unchecked": { DCIM_FIXTURE_KVM_DOWN: "1" }, "name-sync": { DCIM_FAKE_NAME_DEVICES: "1" },
  "no-twin": {}, "owners-monitor": {}, pages: ONE_PLACE, "pdu-kvm-detail": {}, power: {}, racks: {}, "racks-ui": PROTECTED, "remote-install": {}, "remove-server": {}, "rename-everywhere": {}, scan: {}, "scan-unit": {},
  "server-images": SERVER_IMAGES, "server-use": SERVER_USE, "server-use-settings": SERVER_USE, "server-window-identity": ONE_PLACE, "server-window-move": ONE_PLACE, "server-window-ops": ONE_PLACE, "server-window-shell": ONE_PLACE, "shelf-labels": {}, "sn-details": {}, "ssh-ui": {},
  "unit-owner": {}, "unit-window": ONE_PLACE, "webpe-auto": {},
  assistant: { fixture: "assistant_fixture.py" }, "assistant-actions": { fixture: "assistant_fixture.py", ASSISTANT_ACTIONS_ENABLED: "true", ...PROTECTED },
};
const TWIN = ["navigation", "selection-move", "twin-data", "twin-links", "twin-links-frontend", "twin-nav", "twin-overlays", "twin-safety", "twin-shelves", "twin-v3"];
for (const name of TWIN) SUITES[name] = { TWIN_ENABLED: "1", ASSISTANT_SHOW_IN_DEMO: "1" };

const args = process.argv.slice(2), take = (name, fallback) => { const at = args.indexOf(name); return at < 0 ? fallback : args.splice(at, 2)[1]; };
const dist = take("--dist", ""), jobs = Math.max(1, Number(take("--jobs", 2))), limit = Number(take("--limit", 300)) * 1000;
const logs = resolve(take("--logs", join(tmpdir(), "lab-browser-checks")));
const names = args.length ? args.map(a => basename(a, ".cjs")) : Object.keys(SUITES).filter(name => !TWIN.includes(name));

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const wait = ms => new Promise(done => setTimeout(done, ms));
const ended = child => (child.exitCode != null || child.signalCode != null ? Promise.resolve() : new Promise(done => child.once("exit", done)));

async function run(name) {
  const started = Date.now(), seconds = () => `${Math.round((Date.now() - started) / 1000)} s`;
  const { fixture = "preview-server.py", ...settings } = SUITES[name] || {};
  const port = await freePort(), url = `http://127.0.0.1:${port}`, log = join(logs, `${name}.log`), out = createWriteStream(log), fixtureOut = createWriteStream(join(logs, `${name}.fixture.log`));
  const env = { ...process.env, DCIM_TEST_ACCOUNTS: "1", ...settings, ...(dist ? { DCIM_PREVIEW_DIST: resolve(dist) } : {}) };
  const server = spawn(process.env.PYTHON || "python", [join(here, fixture), String(port)], { env, cwd: resolve(here, "../.."), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  server.on("error", e => fixtureOut.write(String(e)));
  server.stdout.pipe(fixtureOut, { end: false }); server.stderr.pipe(fixtureOut, { end: false });
  try {
    for (let i = 0; ; i++) {
      const version = await fetch(`${url}/api/version`).then(r => r.json()).catch(() => null);
      if (version?.version === "LOCAL PREVIEW - TEST DATA") break;
      if (i > 600 || server.exitCode != null || version) return { name, ok: false, text: `the fixture did not start (${basename(log, ".log")}.fixture.log)`, time: seconds() };
      await wait(250);
    }
    const check = spawn(process.execPath, [join(here, `${name}.cjs`)], { env: { ...env, DCIM_PREVIEW_URL: url }, cwd: resolve(here, "../.."), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    check.stdout.pipe(out, { end: false }); check.stderr.pipe(out, { end: false });
    let late = false;
    const timer = setTimeout(() => { late = true; check.kill(); }, limit);
    await ended(check);
    clearTimeout(timer);
    await wait(50);
    const ok = check.exitCode === 0;
    const why = late ? `stopped after ${limit / 1000} s` : readFileSync(log, "utf8").split(/\r?\n/).find(line => /Error|Timeout|expected|assert/i.test(line) && !/^\s*(at |throw|triggerUncaught)/.test(line)) || "see its log";
    return { name, ok, text: ok ? "" : why.trim().slice(0, 220), time: seconds() };
  } finally {
    server.kill();
    await ended(server);
    out.end(); fixtureOut.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const unknown = names.filter(name => !SUITES[name]);
  if (unknown.length) { console.error(`No such suite: ${unknown.join(", ")}. The suites: ${Object.keys(SUITES).join(", ")}`); process.exit(2); }
  mkdirSync(logs, { recursive: true });
  console.log(`${names.length} suites, logs in ${logs}`);
  const queue = [...names], failed = [];
  await Promise.all(Array.from({ length: Math.min(jobs, names.length) }, async () => {
    while (queue.length) {
      const result = await run(queue.shift());
      console.log(`${result.ok ? "ok  " : "FAIL"} ${result.name.padEnd(24)} ${result.time.padStart(6)}${result.text ? `  ${result.text}` : ""}`);
      if (!result.ok) failed.push(result.name);
    }
  }));
  console.log(failed.length ? `${failed.length} of ${names.length} failed: ${failed.join(", ")}` : `All ${names.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
