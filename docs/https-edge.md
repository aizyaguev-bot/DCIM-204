# HTTPS edge for Lab Manager

Today uvicorn answers plain HTTP at `http://ftlab.nvidia.com:8000/` (0.0.0.0:8000), so passwords, session cookies and the browser terminal cross the network in clear text. This runbook puts a dedicated nginx in front of it:

- `https://ftlab.nvidia.com/` is the only origin that reaches the app. It proxies to the private upstream `http://127.0.0.1:8001` (uvicorn), keeping the Host header, saying `X-Forwarded-Proto: https` and giving the peer address as `X-Forwarded-For`.
- Everything else only answers `308` to that origin with the same path and query: port 8000 (plain HTTP and TLS), port 80, IP literals and other names. Nothing sent there reaches the app.
- HSTS ships off and is switched on in two stages (section 8).

Configuration: `deploy/edge/` (templates), rendered by `scripts/edge-config.py` (Python 3, standard library). The verification fixture runs the same templates with loopback values: `node scripts/verify-upgrade.mjs transport` (section 10).

The app side is the launcher release: `.env` gets `LAB_MANAGER_BIND_HOST`, `LAB_MANAGER_PORT` (defaults `0.0.0.0` and `8000`, so nothing changes until the cutover) and uvicorn runs with `--proxy-headers --forwarded-allow-ips 127.0.0.1`. At the cutover `.env` gets the values of `.env.edge.example`: `LAB_MANAGER_BIND_HOST=127.0.0.1`, `LAB_MANAGER_PORT=8001`, `ACCOUNTS_SECURE_COOKIE=true`.

## 1. Prerequisites (confirm on the VM first; nothing here touches the live service)

Run as `aizyaguev` on `yokbvdiprd955` unless a step says otherwise. Write the answers down; the cutover is planned from them.

| What | How to check | Needed |
| --- | --- | --- |
| No web server or proxy runs yet | `ss -ltnp`; `systemctl list-units --type=service \| grep -E 'nginx\|caddy\|haproxy\|httpd\|apache'`; `ps -eo pid,user,args \| grep -E '[n]ginx\|[c]addy\|[h]aproxy\|[h]ttpd'` | only uvicorn, on `0.0.0.0:8000` |
| nginx with headers-more | `nginx -V 2>&1 \| head -n 3`; Debian/Ubuntu: `apt-cache policy nginx libnginx-mod-http-headers-more-filter`; RHEL family: `dnf search headers-more`; or the OpenResty packages (headers-more built in) | nginx 1.19.5 or newer (`-e`) with headers-more (required: the configuration removes `Server` with it; distro nginx renders with `--load-module <path to ngx_http_headers_more_filter_module.so>`) |
| Privileges for ports 443 and 80 | `sudo -n true && echo sudo`; `sysctl net.ipv4.ip_unprivileged_port_start`; `getcap "$(command -v nginx)"` | root, or `CAP_NET_BIND_SERVICE`, or the no-root variant below |
| Firewall | host: `sudo firewall-cmd --list-all` or `sudo nft list ruleset`; the network ACL between the client networks and the VM: ask its owner | 443 (and 80) open from every client network before the window |
| IPv6 | `ip -6 addr show scope global` | none: render with `--listen 0.0.0.0` only |
| Launcher release installed | `grep -E '^LAB_MANAGER_(BIND_HOST\|PORT)=' .env.edge.example`; `backend/.venv/bin/python scripts/lab-service.py status` | the release with `LAB_MANAGER_BIND_HOST` / `LAB_MANAGER_PORT` runs with its defaults; its `status` and `start` use `LAB_MANAGER_PORT`, so they do not refuse because nginx holds 8000. This release is also the rollback build (section 9). |
| Renderer | `backend/.venv/bin/python scripts/edge-config.py render --help` | works (no packages needed) |

Variant A (root or `CAP_NET_BIND_SERVICE`): HTTPS 443, legacy 8000 (TLS + redirect), plain HTTP 80 (redirect). Canonical origin `https://ftlab.nvidia.com/`.

Variant B (no root, no capability): HTTPS on a high port, e.g. 8443 (`--https-port 8443`, no `--http-port`), legacy 8000 as above. The canonical origin becomes `https://ftlab.nvidia.com:8443/`, and bookmarks move there through the 308. nginx then runs as `aizyaguev` from a crontab `@reboot` line.

If a distribution package installs and starts its own `nginx.service` with a default site on port 80 (Debian does), stop and disable it (`sudo systemctl disable --now nginx`) before starting the dedicated edge: never two nginx instances.

## 2. Name and certificate

- Canonical name: reuse `ftlab.nvidia.com`. The DNS record exists, bookmarks keep their host, and only the scheme and port change.
- Certificate from the internal CA with `subjectAltName = DNS:ftlab.nvidia.com`. No IP addresses or aliases are needed: they only get the redirect. The chain file holds the leaf first, then the intermediates (not the root). The key is mode `0600`, readable only by the user that starts nginx.

  ```bash
  openssl x509 -in fullchain.pem -noout -subject -issuer -ext subjectAltName -enddate
  openssl verify -CAfile internal-root.pem -untrusted fullchain.pem fullchain.pem
  diff <(openssl x509 -in fullchain.pem -noout -pubkey) <(openssl pkey -in privkey.pem -pubout) && echo "key matches"
  ```

- Every client type must already trust the internal CA: managed laptops, Linux workstations, the TV and wall-display browsers, and any scripts. Check each one against the staged front door (section 4) before the window.
- Renewal: name the owner and put the expiry date in their calendar. Add an expiry alert, for example a daily crontab line: `openssl x509 -checkend 2592000 -noout -in <fullchain.pem> || logger -t lab-manager-edge "edge certificate expires within 30 days"`. A renewal replaces the two files, then runs the validator and a reload (section 7). It needs no restart and cuts no session.

## 3. Inventory before the window

- Bookmarks and links (wiki, docs, chat topics, scripts) to `http://ftlab.nvidia.com:8000/...` keep working through the 308. Scripts that send credentials must be changed to the HTTPS origin: their first request to the old address still leaves in clear text, even though the edge only redirects it.
- Lab TVs and wall displays (`?tab=display`): list each one, who can sign it in with the Viewer account ("Keep me signed in" stays ticked), and whether its browser trusts the internal CA.
- Browser state is per origin: `localStorage` such as `dcim.seenVersion` and view preferences starts empty on the new origin, so What's new shows once. Account preferences are stored on the server and stay. Do not try to copy browser state.
- Cookie scope: `dcim_session` is a host-only cookie (`Path=/`, `HttpOnly`, `SameSite=Lax`), not `Secure` today. Browsers send host cookies regardless of port and scheme, so an old cookie would reach the new origin, and the first plain-HTTP request after the cutover still carries it. All sessions therefore end at the cutover (section 6, step 3) and everyone signs in again once, over HTTPS. Never transfer cookies or session tokens between origins (no scripts, no redirect parameters).
- Warn users before the window: one sign-in afterwards, the new address, and that TVs need someone present to sign them in.

## 4. Prepare (off the live service: no restart, port 8000 untouched)

```bash
cd ~/DCIM-204
EDGE_HOME=/srv/lab-manager-edge        # variant A, once: sudo install -d -o aizyaguev -m 750 /srv/lab-manager-edge; variant B: ~/lab-manager-edge
CERT=/path/to/fullchain.pem; KEY=/path/to/privkey.pem
COMMON="--prefix $EDGE_HOME --server-name ftlab.nvidia.com --listen 0.0.0.0 --listen [::] --https-port 443 --http-port 80 --upstream-port 8001 --cert $CERT --key $KEY"
# variant A started as root: add --worker-user <unprivileged user>; variant B: --https-port 8443 and no --http-port
backend/.venv/bin/python scripts/edge-config.py render $COMMON --no-legacy-port --out "$EDGE_HOME/conf.staged"
backend/.venv/bin/python scripts/edge-config.py render $COMMON --legacy-port 8000 --out "$EDGE_HOME/conf.cutover"
ln -sfn conf.staged "$EDGE_HOME/conf"
nginx -t -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log"
nginx -t -p "$EDGE_HOME" -c "$EDGE_HOME/conf.cutover/nginx.conf" -e "$EDGE_HOME/logs/error.log"
```

`conf.staged` is the front door without port 8000, which the old backend still holds. `conf.cutover` adds the legacy listener. The validator does not open ports, so both can be checked now.

Prepare the cutover `.env` and its backup:

```bash
stamp=$(date +%Y%m%d-%H%M%S); mkdir -m 700 -p ".monitor-backups/$stamp-edge-env"
install -m 600 .env ".monitor-backups/$stamp-edge-env/.env.before-edge"
install -m 600 .env .env.cutover    # then set the three lines from .env.edge.example in .env.cutover:
#   LAB_MANAGER_BIND_HOST=127.0.0.1   LAB_MANAGER_PORT=8001   ACCOUNTS_SECURE_COOKIE=true
diff .env .env.cutover              # exactly those three lines differ
```

Start the staged front door. Variant A as root, with a dedicated unit `/etc/systemd/system/lab-manager-edge.service`:

```ini
[Unit]
Description=Lab Manager HTTPS edge (nginx)
After=network-online.target
Wants=network-online.target

[Service]
Type=forking
PIDFile=/srv/lab-manager-edge/nginx.pid
ExecStartPre=/usr/sbin/nginx -t -q -p /srv/lab-manager-edge -c /srv/lab-manager-edge/conf/nginx.conf -e /srv/lab-manager-edge/logs/error.log
ExecStart=/usr/sbin/nginx -p /srv/lab-manager-edge -c /srv/lab-manager-edge/conf/nginx.conf -e /srv/lab-manager-edge/logs/error.log
ExecReload=/usr/sbin/nginx -t -q -p /srv/lab-manager-edge -c /srv/lab-manager-edge/conf/nginx.conf -e /srv/lab-manager-edge/logs/error.log
ExecReload=/usr/sbin/nginx -s reload -p /srv/lab-manager-edge -c /srv/lab-manager-edge/conf/nginx.conf -e /srv/lab-manager-edge/logs/error.log
ExecStop=/usr/sbin/nginx -s quit -p /srv/lab-manager-edge -c /srv/lab-manager-edge/conf/nginx.conf -e /srv/lab-manager-edge/logs/error.log
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

Then `sudo systemctl enable --now lab-manager-edge`. Variant B: start `nginx -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log"` and add one crontab line for boot: `@reboot sleep 20 && /usr/sbin/nginx -p <EDGE_HOME> -c <EDGE_HOME>/conf/nginx.conf -e <EDGE_HOME>/logs/error.log`.

From each client type, check the staged front door: `https://ftlab.nvidia.com/` opens without a certificate warning and answers `502` (no upstream yet; the edge never makes up a success), `http://ftlab.nvidia.com/` redirects to it, and the old `http://ftlab.nvidia.com:8000/` is still the running app.

## 5. Choose the window: nothing may be interrupted

The cutover restarts the backend once. Pick an agreed window and, from an Admin browser session on the current site, confirm right before it:

- Remote installs (PXE): the Remote install view, or `GET /api/pxe/jobs`: no job in progress.
- PDU maintenance: the Maintenance column on Power, or `GET /api/pdus/maintenance`: no shutdown or restore in progress and none planned for the window.
- Assistant actions: `GET /api/assistant/actions/proposals`: nothing approved or running.
- SSH terminals: Admin, SSH, or `GET /api/ssh/sessions`: no open session (a restart ends them).
- KVM consoles: Consoles, or `GET /api/kvms/<id>/status` for each KVM: no port `in_use`.
- Installs: `backend/.venv/bin/python scripts/vm-auto-update.py status` shows no install running. Pause automatic updates for the window with `scripts/vm-auto-update.py remove`, and install them again afterwards (section 7).

Never run a second backend: the old one stops before the new one starts, and `lab-service.py status` shows exactly one PID. Two backends would mean two live schedulers (ping monitor, alerts, PXE runner).

## 6. Cutover (one short planned restart)

```bash
cd ~/DCIM-204
backend/.venv/bin/python scripts/lab-service.py status                 # exactly one PID: <pid>
# 1. stop the backend
kill -TERM <pid>                                                        # then wait:
backend/.venv/bin/python scripts/lab-service.py status                 # no PID
ss -ltn 'sport = :8000'                                                 # nothing listens on 8000
# 2. swap the prepared .env
install -m 600 .env.cutover .env
# 3. end every session: tokens that crossed plain HTTP must not stay valid (backup first; the database is DATABASE_URL, default backend/lab_manager.db)
cp -p backend/lab_manager.db ".monitor-backups/$stamp-edge-env/lab_manager.db.before-edge"
backend/.venv/bin/python -c "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); n=c.execute('DELETE FROM user_sessions').rowcount; c.commit(); print(n, 'sessions ended')" backend/lab_manager.db
# 4. the full edge, with the legacy listener: validate, then reload
ln -sfn conf.cutover "$EDGE_HOME/conf"
nginx -t -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log" && \
  nginx -s reload -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log"   # variant A: sudo systemctl reload lab-manager-edge
# 5. start the backend on the private upstream
backend/.venv/bin/python scripts/lab-service.py start
```

If any step fails, stop and follow section 9. Step 3 can instead be done right after the start, with Admin, Users, End sessions for every user, but until then old tokens stay valid.

## 7. Verify

```bash
EDGE=https://ftlab.nvidia.com; CLEAR=http://ftlab.nvidia.com:8000; CA=/path/to/internal-root.pem
ASSET=$(curl --cacert "$CA" -sS "$EDGE/" | grep -o '/assets/index-[^"]*\.js' | head -n 1)
curl -sS -D - -o /dev/null "$CLEAR/?tab=display"                 # 308, Location: https://ftlab.nvidia.com/?tab=display
curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE/"                # 200, cache-control: no-cache, no-store, must-revalidate
curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE$ASSET"           # 200, a javascript content type
curl --cacert "$CA" -sS -D - -o /dev/null "https://ftlab.nvidia.com:8000/?tab=display"   # 308 to $EDGE/?tab=display
curl -sS -D - -o /dev/null "http://ftlab.nvidia.com/?tab=display" # 308 to $EDGE/?tab=display
curl --cacert "$CA" -sS "$EDGE/api/version"                       # the installed commit
nginx -t -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log"
ss -ltnp                                  # uvicorn only on 127.0.0.1:8001; nginx on 443, 80 and 8000
backend/.venv/bin/python scripts/lab-service.py status            # exactly one PID
grep -c 'upstream=-/-' "$EDGE_HOME/logs/access.log"               # redirects, never proxied
```

Never use `-k` / `--insecure`: a certificate error is a finding. From a managed laptop: no certificate warning, sign in (devtools shows `dcim_session` with `Secure` and `HttpOnly`), save a preference, open the SSH terminal and a KVM console, sign out in a second tab (the first tab says so), and sign in one wall display. Then install automatic updates again: `backend/.venv/bin/python scripts/vm-auto-update.py install`.

## 8. HSTS staging

Shipped state: off (no header). The stage is a file, `lab-manager-hsts.conf`, copied from `hsts/off.conf`, `stage1.conf`, `stage2.conf` or `clear.conf`:

```bash
backend/.venv/bin/python scripts/edge-config.py hsts --conf-dir "$EDGE_HOME/conf" stage1
nginx -t -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log" && \
  nginx -s reload -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log"
curl --cacert "$CA" -sSI "$EDGE/" | grep -i strict-transport-security
```

- Stage 1, `max-age=300`: only after certificate trust on every client type and every redirect (section 7) have been verified.
- Stage 2, `max-age=31536000`: only after the rollback drill (section 9) and an observation period without trust or redirect problems.
- Never `includeSubDomains`, never `preload`. The header is only sent on answers from the canonical HTTPS origin, never on redirects or plain HTTP.
- `clear` (`max-age=0`) withdraws a cached policy. It only works when served over trusted HTTPS on this host and the browser receives it, so keep serving it at least as long as the max-age that was served.
- A later render keeps the current stage only with `--hsts <stage>`; check `edge-config.json` in the configuration folder.

## 8a. Compression, caching and retained front-end files

The edge compresses and caches only `/assets/` (public, content-fingerprinted front-end files). Pages, API answers and anything with a session are neither compressed nor cached by it.

- gzip for JavaScript, CSS, JSON, source maps and SVG under `/assets/`, with `Vary: Accept-Encoding`. A client without `Accept-Encoding: gzip` gets the original bytes. Answers that the app already compressed are not compressed again.
- `Cache-Control: public, max-age=31536000, immutable` only for a fingerprinted name (`name-HASH.ext`, as Vite writes them) answered `200` or `304`, without `Set-Cookie`, and not as HTML. A `404`, an error or an HTML fallback never gets it.
- The app page keeps its own `Cache-Control: no-cache, no-store, must-revalidate`.
- Retained files: the edge serves `/assets/` from `<assets root>/assets` first and asks the app for anything not there. The folder keeps the files of earlier releases, so a tab opened before an update can still load its lazy chunks, and a rollback finds its files. Files are copied by `scripts/edge-assets.py` and never overwritten: an existing name with other content is reported (exit 3) and left alone. Each retained JavaScript and CSS file gets a `.gz` made once at the highest gzip level.

Setup (after the cutover; nothing changes until `LAB_MANAGER_EDGE_ASSETS` is set):

```bash
sudo install -d -o aizyaguev -m 755 /srv/lab-manager-edge/retained      # variant B: ~/lab-manager-edge/retained
backend/.venv/bin/python scripts/edge-config.py render $COMMON --legacy-port 8000 --assets-root /srv/lab-manager-edge/retained \
  --hsts <current stage> --out "$EDGE_HOME/conf.assets"
backend/.venv/bin/python scripts/edge-assets.py sync --root /srv/lab-manager-edge/retained --dist frontend/dist --release "$(git rev-parse --short=7 HEAD)"
backend/.venv/bin/python scripts/edge-assets.py verify --root /srv/lab-manager-edge/retained --dist frontend/dist
ln -sfn conf.assets "$EDGE_HOME/conf"; nginx -t -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log" && \
  nginx -s reload -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log"
echo "LAB_MANAGER_EDGE_ASSETS=/srv/lab-manager-edge/retained" >> .env   # see .env.edge.example
```

From then on every successful install (by hand or automatic) runs `edge-assets.py sync` and `prune` for the installed release. A failure there only prints a warning: the site is already running, and the edge serves new files from the app. A wrong value (relative, or inside the project) stops the install before the service is touched.

Prune policy: a retained file is deleted only when it is older than 30 days and none of the newest 20 release records lists it. Nothing is pruned while no release is recorded. Preview it with `scripts/edge-assets.py prune --root <dir> --dry-run`.

Verify:

```bash
ASSET=$(curl --cacert "$CA" -sS "$EDGE/" | grep -o '/assets/index-[^"]*\.js' | head -n 1)
curl --cacert "$CA" -sS -H "Accept-Encoding: gzip" -D - -o /dev/null "$EDGE$ASSET"   # 200, Content-Encoding: gzip, Vary, Cache-Control: ... immutable
curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE$ASSET"                               # 200, original size, no Content-Encoding
curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE/"                                    # cache-control: no-cache, no-store, must-revalidate
grep " \"GET $ASSET\" " "$EDGE_HOME/logs/access.log" | tail -n 1                       # upstream=-/- : served from the retained copy
```

Rollback: point `$EDGE_HOME/conf` back at the previous validated folder (or render the previous release's `deploy/edge` with its `scripts/edge-config.py`), validate and reload. The app then serves `/assets/` again, as before. Files that browsers cached as immutable stay correct, because a fingerprinted name never changes content. To stop syncing, remove `LAB_MANAGER_EDGE_ASSETS` from `.env`; the retained folder can then be deleted.

## 8b. Security headers and the shell policy

On every answer the edge removes `Server` (headers-more `more_clear_headers Server;`, in `lab-manager.conf`): successes, redirects (308, the 497 redirect), errors (400, 404, 502). Hiding only the version is not enough. Distro nginx needs the module loaded: render with `--load-module /usr/lib/nginx/modules/ngx_http_headers_more_filter_module.so` (Debian/Ubuntu path; check yours). OpenResty has it built in. Without the module the configuration does not validate, so a missing module can never ship by accident.

Path-scoped headers (`lab-manager-locations.conf`):

| Answers | Headers |
| --- | --- |
| The shell: the app page, the API, everything else (`location /`) | `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'` (in every stage), plus the shell policy below: enforced by default, report-only in the rollback stage |
| KVM web client: `/api/kvms/<id>/autologin`, `/api/kvms/<id>/proxy/...` | `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`, `Content-Security-Policy: frame-ancestors 'self'`: only the shell can frame it. No `nosniff`: the KVM firmware decides its content types and no real KVM was available to show that it is safe. No shell policy. |
| 3D twin `/twin/` (iframed with `?embed=1` when `TWIN_ENABLED`) | as the KVM client, plus `nosniff` (the app serves its files with correct types) |
| `/assets/` | `Referrer-Policy`, `nosniff`, and the caching of section 8a |

The shell policy (beyond `frame-ancestors`), defined once as `$lab_manager_csp` in `lab-manager.conf`:

```text
default-src 'none'; script-src 'self'; style-src 'self'; style-src-elem 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'none'; frame-src 'self'; manifest-src 'self'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
```

It has two exceptions, each needed by the current build:
- `img-src data:`: the NVIDIA logo is inlined as an SVG `data:` URL.
- `style-src-elem 'unsafe-inline'`: xterm in the SSH terminal chunk writes `<style>` elements with per-terminal rules (their content differs per terminal, so no hash can cover them). The location labels' print `<style>` is one too.

Style attributes stay `'self'`: React sets styles through the CSSOM, which the policy allows. `blob:` CSV downloads need no source, because downloads are not governed by CSP. Same-origin WebSockets match `connect-src 'self'`. There is no `unsafe-eval` and no wildcard.

Reporting stays internal. The policy names no report endpoint: violations show in the browser console (and as `securitypolicyviolation` events in the verification). Nothing is sent anywhere.

Rollout:
1. The policy ships enforced (`--csp enforce` is the render default). It was verified in isolation first with no violation, report-only and enforced: sign-in, every main tab, Admin, the location labels, an SSH terminal rendering colored output, a CSV download, the inline KVM console, the twin frame and display mode (Firefox over TLS; Microsoft Edge for tabs, labels, SSH and display). Shell framing is denied in every stage.
2. During the agreed observation window, watch the browser console on real devices: a live SSH session, the KVM console through the real KVM client, the twin if it is switched on, and the lab TVs (`?tab=display`). A blocked load shows as a `Content-Security-Policy` error naming the directive.
3. Check what is served:

   ```bash
   curl --cacert "$CA" -sS -D - -o /dev/null "$EDGE/"   # Content-Security-Policy: frame-ancestors 'none' and the full policy; no Report-Only line, no Server line
   ```

Browsers without `style-src-elem` (Firefox before 108, Chrome before 75, Safari before 15.4) apply `style-src 'self'` to `<style>` elements too. They would block xterm's terminal styles and the print style of the location labels. Lab display mode uses neither. Check the TV and laptop browser versions during the observation window.

Rollback: if a real device shows a violation, roll back the affected directive to the last passing policy. The rollback stage is report-only: the browser then reports and blocks nothing beyond framing.

```bash
backend/.venv/bin/python scripts/edge-config.py csp --conf-dir "$EDGE_HOME/conf" report-only
nginx -t -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log" && \
  nginx -s reload -p "$EDGE_HOME" -c "$EDGE_HOME/conf/nginx.conf" -e "$EDGE_HOME/logs/error.log"
```

Alternatively, render a new folder with a corrected `$lab_manager_csp`, then validate and reload. Shell framing protection (`frame-ancestors 'none'`, `X-Frame-Options: DENY`) and TLS stay in every stage; never remove them to fix a policy problem. Switch back with `csp ... enforce` once the policy covers the device.

## 9. Rollback

Rehearse it before the window, and abort the cutover if it cannot be rehearsed.

- Restore the previous trusted TLS edge and upstream mapping as a unit, keeping a valid HTTPS endpoint and `Secure` cookies. There is no previous TLS edge, so the staged trusted front door stays and the upstream `127.0.0.1:8001` is served by the previous application build: within the rules of section 5, stop the backend, install the previous release (the launcher release, section 1) as in `docs/vm-runbook.md` section 2 with the same edge `.env`, start it, and verify as in section 7.
- An edge configuration that misbehaves goes back by pointing `$EDGE_HOME/conf` at the previous validated folder (`ln -sfn`), then running the validator and a reload.
- If HSTS was served and must be withdrawn, serve `clear` (`max-age=0`) over trusted HTTPS and let clients receive it. A cached HSTS policy cannot be undone by an HTTP redirect.
- Never go back to plain HTTP on port 8000: credentials would cross the network in clear text again, and browsers with a cached policy or `Secure` cookies would break.
- Rehearsal: on the VM a second backend is not allowed, so rehearse off the VM. In a disposable checkout of the previous release, with `deploy/edge`, `scripts/edge-config.py`, `scripts/verify-upgrade.mjs` and `tests/upgrade` taken from this release, `node scripts/verify-upgrade.mjs transport` runs that build behind the edge. The drill on the VM is its own agreed window after the cutover and before HSTS stage 2.

## 10. Verification fixture and design notes

`node scripts/verify-upgrade.mjs transport`, in a disposable checkout without `.env`, after `npm --prefix frontend ci`, `npm --prefix tests/upgrade ci`, `npx --prefix tests/upgrade playwright install firefox` and once `python tests/upgrade/edge/provision.py`. It renders these templates with loopback values (lab-manager.test, a temporary test CA, ports 47900-47949) in front of a stub upstream and the isolated real app. It checks the 308 matrix (and that the upstream never sees those requests), forwarded headers, cookies and CSRF, renewal, expiry, sign-out, WebSockets, streaming, a 65 s request and idle WebSocket, HSTS stages with reloads, upstream down (502, never 200), and Firefox sign-in flows with the CA installed by policy. Platform equivalents: validator `nginx -t -p <prefix> -c <conf>` (Windows `nginx.exe -t -p <prefix> -c <conf>`), listeners `ss -ltnp` (Windows `Get-NetTCPConnection -State Listen`).

Why the configuration looks like this:

- Redirects use a fixed origin, never `$host`, and `308`, which keeps the method and body. Every redirect-only server is a `default_server`, so an unknown name never reaches the app.
- The legacy port speaks TLS because HSTS upgrades `http://ftlab.nvidia.com:8000/` to `https://ftlab.nvidia.com:8000/`. Plain HTTP on a TLS port is nginx error 497, turned into the same 308 with `error_page 497 =308 ...`.
- Timeouts: the app ends its own long-lived work (SSH idle 1800 s and at most 3600 s by default, both configurable; assistant up to 600 s; PDU reads about 45 s; KVM consoles while in use). The edge allows a day of inactivity, so it never cuts one, and a reload lets open connections finish on the old workers.
- No body-size limit (`client_max_body_size 0`) and no buffering in either direction: uvicorn alone had neither, and answers reach the browser as the app writes them. Request headers up to 16 KiB and underscores in header names, as uvicorn accepts.
- `X-Forwarded-For` is replaced by the peer address (the sign-in throttles count per client), and `Forwarded`, `X-Forwarded-Host`, `X-Forwarded-Port` and `X-Real-IP` from clients are dropped.
- The access log has no query strings, cookies or credentials. `upstream=-` marks a request the app never saw.
- The canonical server's locations live in `lab-manager-locations.conf`. Every location includes `lab-manager-headers.conf`. `/assets/` adds `lab-manager-assets.conf` (compression and caching) and the retained folder. Distro nginx loads headers-more with `--load-module`; OpenResty has it built in.
- Measurement (fixture only): `node tests/upgrade/edge/measure.mjs --upstream-port <preview port>` adds a plain-HTTP loopback listener (`http://127.0.0.1:47939`) with the same locations, so `tests/upgrade/lighthouse.mjs --target-origin` can measure without trusting the test CA. It is written into fixture files next to a rendered configuration and is never part of a production render.
