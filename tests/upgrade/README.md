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
```

`VERIFY_PYTHON` may point at another virtualenv with the same pinned requirements.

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

## Writing a case

```js
export default async function (t) {
  await t.check('what is asserted', async () => { /* node:assert/strict */ });
}
```

`t.fixture(path)` fails on a missing file; `t.measure()`, `t.note()`, `t.artifact(name)`, `t.defer(cleanup)`,
`t.tmp` (per case) and `t.shared` (per run) are available. Helpers: `launchIsolated` (lib/browser.mjs),
`startPreview` (lib/preview.mjs), `buildFrontend` (lib/build.mjs).
