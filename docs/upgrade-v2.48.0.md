# Lab Manager v2.48.0: change plan

**Part A was never installed alone: v2.48.0 goes to the VM inside v3.0.0, see [upgrade-v3.0.0.md](upgrade-v3.0.0.md).** What is written here about
part A stays as the record of what it holds. Part B, the HTTPS cutover, is still ahead and follows this plan.

Status when it was written: prepared, not deployed. Without deployment approval the VM stays as it is (v2.47.1, `f279ca474d2661d679de2a7d24b00a8bb33df542`, plain HTTP on port 8000). This plan, the reviewed commits and their verification are ready. Nothing in this document was run against the VM, the production site, lab devices or real accounts. Everything marked "rehearsed" ran in the isolated loopback fixture (section 10).

Two changes, each in its own agreed window:

- **A. Install the release** with the existing installer. The address stays `http://ftlab.nvidia.com:8000/`. One short restart.
- **B. HTTPS cutover**, later, after A is stable: the nginx edge from `docs/https-edge.md`, with one short restart. Then HSTS staging and the monitor switch (section 8).

## 1. Release content (reviewed commits by step)

Branch `upgrade/safe-lab-manager`, on top of v2.47.1 (`f279ca4`). Commits in history order; each step can be reverted on its own unless noted.

| Step | What it changes | Commits |
| --- | --- | --- |
| Verification harness | `scripts/verify-upgrade.mjs`, `tests/upgrade` (loopback fixtures, network-free probes, Lighthouse tooling, rollback rehearsal). No runtime effect. | `7d145e0`, `8cae176`, `146909d`, `d5573ea`, `6727ef4`, `8a9748e`, `ff62664`, `df03309`, `3a9c55e` |
| Launcher | `.env` `LAB_MANAGER_BIND_HOST` / `LAB_MANAGER_PORT` (defaults `0.0.0.0` / `8000`: unchanged), uvicorn `--proxy-headers --forwarded-allow-ips 127.0.0.1`, upstream probes, `.env.edge.example` | `856e32f` |
| 0.1 HTTPS edge | `deploy/edge`, `scripts/edge-config.py`, `docs/https-edge.md`. Inactive until B. | `09cf8db` |
| 0.2 Compression, caching, asset retention | edge `/assets/` rules, `scripts/edge-assets.py`, opt-in installer hook (`LAB_MANAGER_EDGE_ASSETS`, unset = nothing changes) | `bf9d65a` |
| 0.3 Security headers and CSP | Server removed, shell framing denied, CSP enforced by default (report-only = rollback stage). Inactive until B. | `92cc619`, `c4a2bc7` |
| 1.1 Deliberate persistent sign-in | "Keep me signed in" starts unchecked | `c476944` |
| 1.2 Monitoring feedback | Ping Monitor feedback corrections | `f542cdf` |
| 1.3 Health check | `GET /api/health`: exactly `{"status":"ok"}`, `Cache-Control: no-store`, public for that GET only | `70c2276`, `2925468` |
| 1.4 In-app confirmations | risky actions confirm in the app, results inline; one commit per caller group, the first adds the shared dialog the others use | `9774f80`, `c40d353`, `47615f7`, `e37b291`, `412d9bc`, `97bb7c7`, `0a289c5`, `4573c1c`, `3b6b982`, `a36175e` |
| 1.6 Tab identity and build date | Lab Manager tab icon; UI build date (UTC) in Help & About and the footer | `ef1a5e4` |
| 2.2 Hidden-tab polling | hidden tabs pause polling, refresh when shown; the first commit adds the shared helper, each later commit is one polling owner | `170c812`, `f3ef0ab`, `b0e9309`, `86c423b`, `6d9e5ae` |
| 1.5 Code splitting | about 56 KB gzip of JavaScript before sign-in; each page loads when first opened; the first commit adds the helper the others use | `920cf23`, `60106c2`, `71a959a`, `cd12c5b` |
| 2.1 Accessibility | focus, names, contrast | `3a14fae`, `f36ff04`, `14639a5`, `3f2f1de`, `0ea82ec`, `81bbb4b`, `4f96ca1`, `c22afd8`, `6a303bc`, `fab6f2b`, `ffc808a`, `b9308d2` |
| 2.3 CSS consolidation | one rule per selector in the tab strip and serial line, documented colour tokens and stacking scale, no visual change | `cf942ed` (check), `970f658`, `cf0a842`, `8daa80c`, `d2a7640` |
| Change plan | this document | `86ec7a2` and the commit that adds this table |
| Release | v2.48.0, CHANGELOG, rebuilt `frontend/dist`; the head of the branch and the commit to install (`<RELEASE_SHA>` below) | branch head |

Rollback branch `rollback/v2.47.1-app`: one prepared commit on top of the release (section 9).

The database schema is unchanged since v2.47.1 (`backend/app/models.py` and `database.py` untouched). The backend changes are the public `/api/health` route and the favicon route.

## 2. What changes for users

After A (same address):

- **Sign-in:** "Keep me signed in" is unchecked by default. Unchecked sessions end after 12 hours; ticked ones last a year and renew while used. Lab TVs (`?tab=display`) must tick it when they sign in with the lab's Viewer account. A TV that is already signed in keeps its session until it ends.
- **Confirmations:** risky actions ask inside the app instead of browser pop-ups: outlet switches, Turn on all outlets, a KVM console on a port marked IN USE, Mark KVM free, remote install job actions, account administration, discarding unsaved unit edits, and links in the SSH terminal. Turn on all outlets asks for the PDU's name to be typed. Results show next to the action.
- **Loading:** the first load is faster. Each page loads the first time it is opened, with a short loading status.
- **Other:**
  - Ping Monitor feedback is corrected.
  - Browser tabs show the Lab Manager icon.
  - Help & About and the footer show the UI build date (UTC).
  - Hidden tabs stop polling and refresh when shown again.
  - Keyboard and screen-reader use is improved.

After B (HTTPS):

- **Address:** the site is `https://ftlab.nvidia.com/` (or `:8443` in the no-root variant). Old links and bookmarks redirect with path and query kept.
- **Sign-in again:** everyone signs in once, because sessions are ended at the cutover. Each TV needs someone present to sign it in (tick "Keep me signed in").
- **Trust:** every device must trust the internal CA.
- **Browser state:** per-browser settings (What's new seen, view preferences) start fresh; account preferences stay.

## 3. Owner and approvals

- **Change owner and operator:** the lab owner, aizyaguev. Runs every command below, watches the triggers, and decides go or stop.
- **IT:** the DNS record and the internal-CA certificate (issue, renewal, expiry alert), the network firewall/ACL for 443 and 80, and root or `CAP_NET_BIND_SERVICE` if variant A of the edge is used.
- **Approval:** deployment approval for each window (A and B separately). Without it, do not merge, push or install; leave production unchanged.

## 4. Prerequisites

For A:
- The reviewed commits are on GitHub (`aizyaguev-bot/DCIM-204`).
- `docs/vm-runbook.md` sections 1 and 2 apply.
- At least 1 GiB of free disk on the VM.
- No local source edits on the VM (the installer refuses them).

For B, `docs/https-edge.md` sections 1 and 2:
- DNS (reuse `ftlab.nvidia.com`).
- An internal-CA certificate with `subjectAltName = DNS:ftlab.nvidia.com`, a named renewal owner and an expiry alert.
- Root or `CAP_NET_BIND_SERVICE` for 443/80, or the no-root high-port variant.
- Host and network firewall open for 443 (and 80).
- nginx 1.19.5 or newer with headers-more (distro nginx with `--load-module`, or OpenResty).
- The IPv6 decision.
- A installed and stable.

## 5. The window and drain checks

- **Window:** agree it with the lab and announce it, for A and B separately. Each has at most one short planned restart.
- **No interruptions:** schedule nothing while a hardware operation, an install or an interactive console would be interrupted.

Right before the restart, with an Admin session on the current site, all of these must be clean. Otherwise move the window.

| Check | Page | API (read-only, from the Admin's browser) |
| --- | --- | --- |
| Remote installs (PXE) | Remote install | `GET /api/pxe/jobs`: no job in progress |
| PDU maintenance | Power, Maintenance column | `GET /api/pdus/maintenance`: no shutdown or restore running or planned for the window |
| Assistant actions | Assistant | `GET /api/assistant/actions/proposals`: nothing approved or running |
| SSH terminals | Admin, SSH | `GET /api/ssh/sessions`: no open session |
| KVM consoles | Consoles | `GET /api/kvms/<id>/status` for each KVM: no port `in_use` |
| Installs | none | `backend/.venv/bin/python scripts/vm-auto-update.py status`: no install running |

Drain according to the existing operations procedure:
1. Announce the window.
2. Ask users to close SSH terminals and KVM consoles.
3. Wait until the table is clean.

There is never a second backend or scheduler: the old process stops before the new one starts, and `scripts/lab-service.py status` shows exactly one PID afterwards.

## 6. (A) Install the release

**Automatic updates decide what "deploy" means.** `scripts/vm-auto-update.py` installs every new commit of `feat/lab-manager-v3-accounts` within about 5 minutes (cron every 2 minutes). While that job is installed, merging or pushing the release to that branch is the deployment. Choose one way before the window:

- **Option 1 (recommended):** remove the job first, push the reviewed commits whenever they are ready, install by hand inside the window, then install the job again.
- **Option 2:** keep the job and push to `feat/lab-manager-v3-accounts` only inside the agreed window, after the drain checks. Then follow `vm-auto-update.py status` and `.monitor-backups/auto-update/` until the release is installed.

On the VM as `aizyaguev`, in `~/DCIM-204` (option 1):

```bash
release=<RELEASE_SHA>                                    # full 40-character SHA of the reviewed v2.48.0 release
backend/.venv/bin/python scripts/vm-auto-update.py status
backend/.venv/bin/python scripts/vm-auto-update.py remove   # before the window; removes only its own crontab line
# docs/vm-runbook.md section 1: pre-checks with the tools pinned to $release, before.json
# window: drain checks (section 5), then docs/vm-runbook.md section 2:
backend/.venv/bin/python "$tools/install-monitoring.py" "$release" --project "$PWD" --backup-frontend-lock --enable-accounts --finish-stuck-shutdown
#   (without --enable-accounts if before.json showed "accounts_enabled": false)
```

Verify right after the install:

```bash
git rev-parse HEAD                                       # = $release
backend/.venv/bin/python scripts/lab-service.py status   # exactly one PID; api version = first 7 characters of $release
curl -sS http://127.0.0.1:8000/api/version               # {"version":"<first 7>"}
curl -sS -D - http://127.0.0.1:8000/api/health           # 200, cache-control: no-store, {"status":"ok"}
backend/.venv/bin/python scripts/alerts-setup.py verify
backend/.venv/bin/python scripts/lab-service.py status --json > .monitor-backups/after.json   # counts = before.json (runbook section 8)
```

From a laptop, check:
- sign-in, with "Keep me signed in" unchecked;
- Power, where Turn on all outlets asks for the PDU's name (Cancel there; switch nothing);
- Consoles (open a console on a free port, then close it);
- an SSH terminal if it is enabled;
- the lab display;
- the browser console shows no errors.

Then install the job again: `backend/.venv/bin/python scripts/vm-auto-update.py install`.

## 7. (B) HTTPS cutover

Follow `docs/https-edge.md` (sections 4 to 7) in its own window, after A has been stable. The outline:

1. Prepare off the live service:
   - render `conf.staged` (no legacy listener) and `conf.cutover`;
   - validate both with `nginx -t`;
   - prepare `.env.cutover` (the three lines of `.env.edge.example`);
   - start the staged front door;
   - check certificate trust from every client type.
2. In the window, after the drain checks (section 5):
   1. Pause automatic updates.
   2. Stop the backend (`kill -TERM <pid>` from `lab-service.py status`) and wait until nothing listens on 8000.
   3. Swap in `.env.cutover`.
   4. End every session (backup first).
   5. Point `$EDGE_HOME/conf` at `conf.cutover`, validate, reload nginx.
   6. Start the backend (`scripts/lab-service.py start`), now on `127.0.0.1:8001`.
3. Verify (https-edge.md section 7):
   - `curl -sS -D - -o /dev/null "$CLEAR/?tab=display"` → 308 to `https://ftlab.nvidia.com/?tab=display`;
   - `curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE/"` → 200, with the security headers and no `Server`;
   - `ss -ltnp` shows uvicorn only on `127.0.0.1:8001`;
   - browser checks from each client type.
4. Install the automatic updates again. They keep the private address from `.env`.

Optional after B: asset retention (`docs/https-edge.md` section 8a, `LAB_MANAGER_EDGE_ASSETS`).

## 8. (C) HSTS staging and the monitor switch

- **Monitor:** after A is verified, switch the site monitor from `GET /api/version` to `GET /api/health`, expecting exactly `200` and `{"status":"ok"}`. After B, use `https://ftlab.nvidia.com/api/health` with the internal CA trusted (never with certificate checks off).
- **HSTS stage 1 (`max-age=300`):** only after B is verified on every client type and every redirect has been checked.
- **HSTS stage 2 (one year):** only after the rollback drill and an observation period without trust, redirect or CSP problems.
- Never `includeSubDomains` or `preload`.
- Commands: `docs/https-edge.md` section 8: `edge-config.py hsts --conf-dir "$EDGE_HOME/conf" <stage>`, then validate and reload.

## 9. (D) Rollback

**Triggers.** Stop when any of these appears during the window or the observation period:
- TLS: certificate warnings or failed handshakes on a client.
- Sign-in, or CSRF refusals in normal use ("Cross-origin action rejected", "invalid CSRF token").
- Repeated 5xx answers.
- CSP violations on real devices (browser console).
- KVM console or SSH terminal failures.
- Monitoring: `/api/health` not passing, `alerts-setup.py verify` or `lab-service.py status` not clean.
- Safety dialogs: a power or console action without its confirmation, or a wrong target in it.

**Stop rule.** Take no further step. Restore the last passing configuration of the affected layer (below), verify it with the section 6 or 7 checks, and record what happened. Do not try a fix inside the window.

**Application (after A or B).** The installer and the automatic updates only move forward: the VM's commit must be contained in the commit being installed. Installing `f279ca4` again is therefore refused.

The rollback is a prepared, reviewed restore commit on top of the release. It brings back the v2.47.1 application and keeps the launcher, installer and edge files; after B those are required, because the v2.47.1 launcher would bind `0.0.0.0:8000`, which the edge holds. It is already prepared off the live service as the single commit of branch `rollback/v2.47.1-app` on top of `<RELEASE_SHA>`. It was made, and can be reproduced for review, like this:

```bash
git switch -c rollback/v2.47.1-app <RELEASE_SHA>
git rm -r -q backend/app frontend
git checkout f279ca474d2661d679de2a7d24b00a8bb33df542 -- backend/app frontend backend/tests/test_accounts.py backend/tests/test_gap_accounts.py tests/browser CHANGELOG.md backend/version.txt
git rm -q backend/tests/health_fakes.py backend/tests/test_favicon.py backend/tests/test_health.py
git commit -m "Roll back the application to v2.47.1; keep the launcher, installer and edge files"
git diff --stat f279ca474d2661d679de2a7d24b00a8bb33df542 HEAD -- backend/app frontend backend/tests/test_accounts.py backend/tests/test_gap_accounts.py tests/browser CHANGELOG.md backend/version.txt   # prints nothing
```

`frontend/dist/index.html` keeps v2.47.1's original CRLF bytes, so `git diff --check` reports them; they are what the VM serves today. The `tests/upgrade` cases of the rolled-back features fail on this commit by design. With approval, push the branch to GitHub before window A (`git push origin rollback/v2.47.1-app`); the VM does not watch it.

To roll back, in a window after the drain checks:
1. Remove the automatic-update job if it is installed.
2. Run `install-monitoring.py <ROLLBACK_SHA>` exactly as in section 6, with the tools pinned to `<ROLLBACK_SHA>`.
3. Verify. `/api/health` disappears again; see the monitor fallback below.

Before installing the job again, merge the rollback branch into `feat/lab-manager-v3-accounts`. Later releases must contain the VM's commit, or the installer refuses them.

The alternative is a `git revert` of the release on `feat/lab-manager-v3-accounts`. With the job installed, pushing it is itself the rollback install (within about 5 minutes), so push only inside a window.

The database needs no rollback, because the schema is unchanged.

**Edge (after B)** (`docs/https-edge.md`, sections 8b and 9):
- **CSP:** `edge-config.py csp --conf-dir "$EDGE_HOME/conf" report-only`, validate, reload. Framing protection and TLS stay.
- **Configuration:** point `$EDGE_HOME/conf` back at the previous validated folder, validate, reload.
- **Application:** the previous application build behind the same trusted front door (above).
- **Never plain HTTP:** never go back to plain HTTP on 8000.

**Monitor fallback.** v2.47.1 has no `/api/health`; an unauthenticated monitor gets 401 there in account mode. After an application rollback, switch the monitor back to `GET /api/version`, which passes with `200` and JSON containing `"version"`.

**HSTS clear.** Serve `max-age=0` over trusted HTTPS (`edge-config.py hsts ... clear`, validate, reload) for at least the max-age that was served. An HTTP redirect cannot undo a cached policy.

## 10. What was rehearsed (isolated fixture, Windows workstation)

- `node tests/upgrade/rehearse-rollback.mjs`: PASS 12/12 on commit `f6fe443` (release candidate plus the rehearsal tooling). Report `.verify-upgrade/rehearsal-2026-12-21T09-25-20-042Z/report.md` (local evidence, not committed; run the command to regenerate it).
  - **Setup:** one TLS edge from the production templates (CSP enforced, HSTS stage 1, asset retention) switched its private upstream from v2.47.1 (its own backend and committed bundle, byte for byte) to the candidate and back, one restart each.

    | Switch | Stop to ready | 502 seen at the edge |
    | --- | ---: | ---: |
    | Install (A → B) | 4.2 s | 2.2 s |
    | Rollback (B → A) | 5.0 s | 2.2 s |

  - **TLS:** handshakes validated with the same certificate at every probe; the legacy redirect was unchanged.
  - **Upstream down:** answered with 502, never a made-up success.
  - **Stale tabs:** open tabs of the other release loaded their not-yet-loaded lazy chunks from the retained assets in both directions. Fresh tabs signed in on both releases (Firefox over TLS).
  - **After the rollback:** Secure, HttpOnly, SameSite=Lax cookies were issued, a same-origin write with CSRF worked, and a cross-origin write was refused.
  - **Monitor fallback:** on v2.47.1, `/api/health` gave 401 and `/api/version` 200; on the candidate, `/api/health` gave 200 `{"status":"ok"}`.
  - **Edge stages:** CSP report-only and back, HSTS clear and back, each validated before reload, with a WebSocket through the same nginx kept open.
- `node scripts/verify-upgrade.mjs transport assets headers` (edge steps 0.1 to 0.3) and the step cases of this release (see the release commit).
- Lighthouse trial, one run on the dashboard, not final (`tests/upgrade/README.md`, "v2.48.0"). Single runs vary: today's performance score was 53, 68 and 73 in three trials.

  | | Today (v2.47.1, direct) | After (candidate through the edge) |
  | --- | ---: | ---: |
  | Performance | 73 | 95 |
  | Initial JavaScript | 1,322,503 B | 57,029 B |
  | LCP | 8879 ms | 2964 ms |

## 11. Not verified

- **VM:**
  - the real VM, its Python environment, data size and restart time (the fixture restart is not the VM's);
  - `install-monitoring.py` and `vm-auto-update.py` with these commits;
  - the restore commit through the installer;
  - root availability, the firewall, DNS and the certificate.
- **Edge on Linux:** distro nginx with headers-more via `--load-module`, under systemd or cron. Linux refuses a closed port immediately; Windows waits about 2 s before nginx can answer 502.
- **Devices:** a real KVM web client through the edge (including the decision to send no `nosniff` on its content); a live SSH session (the fixture renders xterm from an in-browser mock); lab TVs and their browser versions (`style-src-elem` support).
- **Long sessions:** 3600 s sessions (the fixture checked 65 s requests and WebSockets, and reloads during open WebSockets).
- **Sessions across a restart:** the fixture's temporary database does not survive a restart. On the VM the database stays, so open sessions survive A; B ends them on purpose.
