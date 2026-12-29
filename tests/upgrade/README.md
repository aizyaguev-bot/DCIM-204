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

`VERIFY_PYTHON` may point at another virtualenv with the same pinned requirements, and `NODE_PATH` at another
`node_modules` with the packages of `tests/upgrade/package.json` (not for Lighthouse). A package or a browser that is
missing is a missing fixture: the checks that need it fail and say so, the others still run.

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
[--minutes 30] [-- <command...>]` renders the same templates plus a plain-HTTP loopback listener with the production
locations, for `lighthouse.mjs run --port <preview port> --target-origin http://127.0.0.1:47939`. It stops on Ctrl+C
or after `--minutes`; with a command after `--` it starts the command once the edge listens, takes its exit code and
stops the edge when it ends (at `--minutes` the command's process tree is killed). It leaves nothing running. Writes
through it are refused as cross-origin; sign in at the preview.

## Rollback rehearsal

`node tests/upgrade/rehearse-rollback.mjs [--report-dir <dir>] [--keep-tmp]` (tooling, about 90 s) switches one TLS
edge's private upstream from v2.47.1 (`lib/release.mjs`: its own backend and committed bundle, extracted byte for byte)
to this checkout and back, one restart each, and checks the restart windows, trusted TLS at every probe, the database,
stale-tab asset retrieval in both directions, cookies and CSRF after the rollback, the monitor fallback and the edge's
rollback stages. Report: `.verify-upgrade/rehearsal-<time>/report.md`; exit 1 on any problem. Without Firefox the
checks of a tab fail and the others still run.

The database goes with the switches, as on the VM: each release starts on a copy of the file the one before it left, with
the app's own start-up instead of the fixture's. This release adds three tables (`server_use`, `server_use_addresses`,
`server_use_state`, who uses the servers over SSH) and changes none of v2.47.1's. The rehearsal fails when it changes
anything else, when v2.47.1 does not run on a database that holds the three with their rows, or touches them, and when
a session or what was saved is lost on the way, also what v2.47.1 does not offer itself (an event of the SSH log, Scan &
Track as the start page). A release that adds a table names it in `TABLES_OF_B`.

## Isolation

- The runner process may only open loopback connections (`lib/egress-guard.mjs`).
- Application fixtures are `tests/browser/preview-server.py` (real routes, temporary SQLite/JSON data, fake or
  forbidden drivers, no production schedulers), started through `fixture/isolated_preview.py`, which blocks
  non-loopback connects, datagrams, DNS lookups and network tools and refuses to run next to a `.env`.
  Before serving, the wrapper replaces ICMP probes (including the round's default probe) with a fixed 1.2 ms
  reply and makes SSH targets unresolved, including the status read triggered by opening a server window.
  These fakes never use the network or a subprocess. Monitoring stays disabled; mock `/api/monitoring/check`
  in cases testing the queued response. The egress guard remains active for all other attempts.
  Only a preview that goes on with the database of another one (`startPreview`'s `database`) runs the app's own start-up:
  its loops for pings and mail are switched off, what else it starts meets the same fakes.
- The SSH use (who uses a server) is off, as on a new site. `accessibility`, `styles` and the rehearsal turn it on in a
  preview with `DCIM_TEST_SERVER_USE=1`, where made-up servers answer it; no SSH command runs.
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

Defaults: three cold mobile runs each for the main pages `lab,inventory,power,consoles,monitoring` (`inventory` is
Equipment). For a smoke test add `--runs 1 --tabs lab,power`. A build with the old tabs at the top (up to v2.48.0) is
recognized by its code and measured on the page that did the same: `lab` is its Dashboard, `inventory` its Manage page;
its Racks page has no counterpart. The report names the address that was opened. Each `run` starts its own guarded
accounts preview on `--port 47830` (47830–47839). For an isolated edge test, point `--target-origin` at a loopback
listener forwarding to that preview. The runner signs in the fake admin directly on the preview (`remember=false`),
checks the session through the target, and verifies the signed-in page and network destinations on each load. An
alert fails the sample, except on the Ping monitor the one that says why no checks run ("Monitoring is switched off
…", in the old layout "Monitoring is turned off …"), because the isolated preview never runs monitoring.

### Today's VM (before) and this release behind the edge (after)

```powershell
# BEFORE: what the VM serves today. v2.47.1's own backend and committed frontend/dist, the preview answered directly
# (no edge, no compression). --release extracts that commit byte for byte (lib/release.mjs) and runs its backend.
node tests/upgrade/lighthouse.mjs run --label before --release f279ca474d2661d679de2a7d24b00a8bb33df542 --runs 1 --tabs lab --port 47830

# AFTER: this checkout, built from source into a temporary folder, through the fixture-only measurement listener
# (production asset, header and proxy snippets). measure.mjs starts the edge in front of port 47830, then runs
# lighthouse.mjs, which starts its own preview there, and stops the edge when Lighthouse ends.
npm --prefix frontend run build -- --outDir $env:TEMP\lighthouse-after --emptyOutDir
node tests/upgrade/edge/measure.mjs --upstream-port 47830 --minutes 30 -- node tests/upgrade/lighthouse.mjs run --label after --dist $env:TEMP\lighthouse-after --runs 1 --tabs lab --port 47830 --target-origin http://127.0.0.1:47939

node tests/upgrade/lighthouse.mjs compare <before summary.json> <after summary.json>
```

Drop `--runs 1 --tabs lab` for the full evidence (three runs, every main page). Why BEFORE uses `--release` and
not `--dist`: with `--dist` the bundle is served by this checkout's backend, which answers `/favicon.ico` with 404
when the bundle has no favicon (v2.47.1's backend answers it), so the old bundle alone does not reproduce today's VM.
Lighthouse sends credentials only to the preview it started; the measurement listener forwards to that same preview, so
the session check through `--target-origin` sees the same database. The listener serves `/assets/` through the app
fallback (gzip level 6 on the fly); with retention configured the edge serves level-9 `.gz` files, slightly smaller.
Trial on 2026-12-21 (one run, Dashboard; not final): before 53 performance, 1,322,503 B initial JS, LCP 8645 ms; after
96, 56,998 B, LCP 2712 ms. That "after" was v2.48.0 with the old pages; the new layout has to be measured again.

Use the same installed Windows Microsoft Edge and pinned Lighthouse for both builds. Each sample gets a fresh
headless profile, loopback isolation, a four-minute deadline, the session cookie and only `dcim.seenVersion` seeded
to the fixture version before app code runs (no line about an update). Each navigation uses a new incognito context (no
disk cache) and evicts its in-memory HTTP cache by toggling CDP `Network.setCacheDisabled` on then off before
loading. Lighthouse uses default simulated mobile throttling and skips the unscored back/forward diagnostic
that would navigate again.
`summary.json` (samples and medians) and `summary.md` land in `.verify-upgrade/lighthouse/<label>-<time>/`
or `--out <dir>`. Initial JS counts transferred bytes of scripts requested before the observed load event.
Inline zero-byte `data:` entries are not network requests. Scores are on a 0–100 scale.
Compare on a quiet machine: require lower median initial JS and investigate every flagged regression in transfer,
LCP, performance or accessibility. A smoke test or unchanged transfer is not improvement evidence.

## Retired checks

The layout of v3.0.0 took the place of the pages that some checks compared with an earlier build. The comparison is gone,
what it protected is checked on the new pages alone:

- `styles` compared every pixel and every computed style with the frontend from before the style sheets were tidied up
  for v2.48.0. It also asked for the same JavaScript, the same number of `!important` and every old selector, and followed
  single rules (`.app-tabs`, `.equipment-serial`, the colour tokens). The look is new on purpose and those rules are gone.
  What it checks now: one style sheet in one order, every page looks the same opened cold and after all the others (on a
  phone and on a wide screen), what has to be on top is on top, and the table of layers in `index.css`. It builds one
  frontend; `pixelmatch` and `pngjs`, which nothing else used, are out of `package.json`.
- `accessibility` compared the findings of axe with those of the build of 7d145e0. Now a page, a band or a window may have
  no serious or critical finding at all, and what axe leaves open is measured: contrast, the words on a button against
  its name, one name for the buttons of different lines, what does not fit the screen.
- Checks of a control that is gone were written for what replaced it: the Dashboard cards and the Racks page are the map
  with its bands, Edit mode is the buttons of the windows and bands, the footer's version stands beside What's new and on
  Help & About, the What's new dialog is one line about the update.

A line `// FINDING: …` in a case marks what the site does not do yet, or does wrong, where the check would be.

## Writing a case

```js
export default async function (t) {
  await t.check('what is asserted', async () => { /* node:assert/strict */ });
}
```

`t.fixture(path)` fails on a missing file; `t.measure()`, `t.note()`, `t.artifact(name)`, `t.defer(cleanup)`,
`t.tmp` (per case) and `t.shared` (per run) are available. Helpers: `launchIsolated` and `pinned`, a package of
`package.json` (lib/browser.mjs), `startPreview` (lib/preview.mjs), `databaseOf`, `withDb` and `contentsOf`, a preview's
database (lib/database.mjs), `buildFrontend` (lib/build.mjs). Where things are on the site is in lib/site.mjs, once for
all cases: the pages with their address, heading and link in the bar, the bands and windows of the lab, the menus, signing
in and out. A page that moves is changed there.
