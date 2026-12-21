# Upgrade verification

`node scripts/verify-upgrade.mjs <case...|all>` runs the named upgrade checks in `cases/` against loopback
fixtures only. No case may reach a live site, PDU, KVM, PXE service, SSH target, assistant service or real account.

## Provision (pinned), in a disposable checkout without a `.env`

```sh
npm --prefix frontend ci
npm --prefix tests/upgrade ci
npx --prefix tests/upgrade playwright install firefox   # second engine; Microsoft Edge is the system browser
python -m venv .venv
.venv/Scripts/python -m pip install -r backend/requirements.txt -r backend/requirements-test.txt   # .venv/bin/python on Linux
.venv/Scripts/python tests/upgrade/edge/provision.py   # nginx for the transport case (below)
```

`VERIFY_PYTHON` may point at another virtualenv with the same pinned requirements.

## Edge fixture (transport case)

`edge/provision.py` downloads the pinned OpenResty win64 zip (`edge/openresty.json`: version and SHA-256) once into
`%LOCALAPPDATA%\dcim-verify`; each run checks the SHA-256 again and extracts nginx into the case's temporary folder.
On Linux it uses nginx from PATH. A missing binary is a missing fixture. The case renders `deploy/edge` with
`scripts/edge-config.py` (loopback values, the name `lab-manager.test`, ports 47900-47949), signs a temporary test CA
(`edge/pki.py`, Python `cryptography`; the CA key is never written), and runs it in front of `edge/stub.mjs` and the
isolated preview. Firefox trusts that CA through an enterprise policy (`PLAYWRIGHT_FIREFOX_POLICIES_JSON`) and maps the
name with `network.dns.localDomains`; certificate checks stay on everywhere. Cleanup runs `nginx -s stop`, kills the
process tree and fails the case if an nginx process or a listener on the fixture ports is left.

Measurement listener (test-only): `node tests/upgrade/edge/measure.mjs --upstream-port <preview port> [--port 47939]
[--minutes 30]` renders the same templates plus a plain-HTTP loopback listener with the production locations, for
`lighthouse.mjs run --port <preview port> --target-origin http://127.0.0.1:47939`. It stops on Ctrl+C or after
`--minutes` and leaves nothing running. Writes through it are refused as cross-origin; sign in at the preview.

## Isolation

- The runner process may only open loopback connections (`lib/egress-guard.mjs`).
- Application fixtures are `tests/browser/preview-server.py` (real routes, temporary SQLite/JSON data, fake or
  forbidden drivers, no production schedulers), started through `fixture/isolated_preview.py`, which blocks
  non-loopback connects, datagrams, DNS lookups and network tools and refuses to run next to a `.env`.
  Before serving, the wrapper replaces ICMP probes (including the round's default probe) with a fixed 1.2 ms
  reply and makes SSH targets unresolved, including the status read triggered by opening a server window.
  These fakes never use the network or a subprocess. Monitoring stays disabled; mock `/api/monitoring/check`
  in cases testing the queued response. The egress guard remains active for all other attempts.
- Browsers (`lib/browser.mjs`) allow one fixed loopback origin; everything else is aborted, has no DNS and points
  at a dead proxy. Service workers are blocked.
- A case fails on a failed check, no checks, a skip, a missing fixture, unexpected network traffic, WebSocket or
  write, a console or page error, an unexpected native dialog, blocked egress or a failed cleanup.

Reports: `.verify-upgrade/<time>/report.md` (with `report.json` and per-case artifacts).

## Lighthouse evidence

From the repo root, with the pinned dependencies and `VERIFY_PYTHON` above, use separate temporary builds:

```sh
node tests/upgrade/lighthouse.mjs run --label before --dist <before-dist>
node tests/upgrade/lighthouse.mjs run --label after --dist <after-dist>
node tests/upgrade/lighthouse.mjs compare <before-summary.json> <after-summary.json>
```

Defaults: three cold mobile runs each for the main operational tabs `dashboard,racks,inventory,power,consoles,monitoring`
(`inventory` is Manage). For a smoke test add `--runs 1 --tabs dashboard,racks`. Each `run` starts its own guarded
accounts preview on `--port 47830` (47830–47839). For an isolated edge test, point `--target-origin` at a loopback
listener forwarding to that preview. The runner signs in the fake admin directly on the preview (`remember=false`),
checks the session through the target, and verifies the signed-in tab and network destinations on each load.

Use the same installed Windows Microsoft Edge and pinned Lighthouse for both builds. Each sample gets a fresh
headless profile, loopback isolation, a four-minute deadline, the session cookie and only `dcim.seenVersion` seeded
to the fixture version before app code runs (no What's new). Each navigation uses a new incognito context (no
disk cache) and evicts its in-memory HTTP cache by toggling CDP `Network.setCacheDisabled` on then off before
loading. Lighthouse uses default simulated mobile throttling and skips the unscored back/forward diagnostic
that would navigate again.
`summary.json` (samples and medians) and `summary.md` land in `.verify-upgrade/lighthouse/<label>-<time>/`
or `--out <dir>`. Initial JS counts transferred bytes of scripts requested before the observed load event.
Inline zero-byte `data:` entries are not network requests. Scores are on a 0–100 scale.
Compare on a quiet machine: require lower median initial JS and investigate every flagged regression in transfer,
LCP, performance or accessibility. A smoke test or unchanged transfer is not improvement evidence.

## Writing a case

```js
export default async function (t) {
  await t.check('what is asserted', async () => { /* node:assert/strict */ });
}
```

`t.fixture(path)` fails on a missing file; `t.measure()`, `t.note()`, `t.artifact(name)`, `t.defer(cleanup)`,
`t.tmp` (per case) and `t.shared` (per run) are available. Helpers: `launchIsolated` (lib/browser.mjs),
`startPreview` (lib/preview.mjs), `buildFrontend` (lib/build.mjs).
