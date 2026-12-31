# Server ping monitoring

Open **Equipment › Ping monitor**, or `/?tab=monitoring`.

The first line says how many servers answer, when the last round of checks ended and
when the next one starts. Under it every server has one line, and what needs a look
comes first. The columns are the ping result, the last check, the address, the place,
the power and the console. A wide screen adds the owner, and the last 24 hours are drawn
when a failure was recorded in them. A click on a heading sorts by it, and the search
field in the bar finds a server, an address, an owner or a place.

- **Click a server** and its details open beside the list (on a phone, under its line):
  how it is now, its recent checks, its failures, its PDU outlets and KVM ports with the
  time of each device's check and, for an Operator, its settings. **Console** (Operator),
  **Open server** and **Show on the map** lead on from there.
- **Failures** lists the recorded failures instead of the servers. **Export CSV** saves
  them as a file.
- The schedule, the email alerts with their delivery log, and what a check does and does
  not say stand at the end of the page.
- `/?tab=monitoring&focus=opt11` leads straight to one server.

The window of a server has the same details: **Details** in its part **Ping monitor**.
Its **Activity** lists the failures, when the units on its floor were moved and, for an
Admin, when the server was removed from the lab or restored.
`/?tab=lab&srv=opt11&sec=activity` leads straight there. A monitor that is not a server
of the lab (for example a printer) has its details on this page and no window.

## Schedule and operation

- Every day, 07:00 through 19:55: checks every 5 minutes.
- At 20:00, 20:30, and each half hour through 06:30: checks every 30 minutes.
- At 07:00 the daytime schedule resumes. Timezone: `Asia/Jerusalem`, including DST.
- The first installation checks immediately; later restarts catch up a missed round
  once, without inventing historical results. The regular schedule uses wall-clock
  boundaries, not the time a browser was opened.
- **Check all now** (Operator) queues an additional round without changing the regular slots.
- The backend process must remain running and have network access to the servers.
  Closing the browser does not stop monitoring. If the monitoring machine stops,
  it cannot observe outages during that gap; overdue results are marked as such.

## Server discovery and addresses

Each round refreshes PDU/KVM labels and imports named servers from those labels,
plus items of type `computer` or `server` in the shared rack inventory. Discovery
does not use a PDU/KVM management IP as the connected server's IP. It does not
scan subnets or require server credentials. Port-label refreshes are read-only.

Duplicate names are folded case-insensitively. `Optn84 (2)` and `Optn84` refer to
the same host; descriptive OPT suffixes such as `(SSD)` are stripped. Default
`Port 1` / `Outlet 1` labels are ignored. Names that cannot be DNS hostnames, such
as `Opt (unlabeled)`, appear as **No address** and are not probed.

Placeholder labels are not servers and get no monitor: `Empty`, `KVM Power`, `PDU`,
`Spare`, `Free`, `N/A`, `--`, and `OptXXX` / `OPTN-XX` (opt or optn followed only by
x's, for a server not known yet; `OPTX1` has a digit and is a server). A monitor that
discovery imported for such a label earlier is deleted at the next discovery with its
checks, incidents, display alias and alert state (one **[DCIM closed]** email when a
failure email had been sent; it never claims a recovery). Monitors added with **Add
monitor** are never deleted by this rule.

Valid names are used as DNS hostnames by default. The Lab Manager host must resolve
them to the intended server. To check another address, open the server's details, type an
IP or a DNS name under **Settings** and choose **Save settings** (Operator). When somebody
else saved first, the save is refused with "Someone else changed this server", and you
choose between the current values and yours. A server without a monitor has **Monitor
this server** there, with its name as the address. The address alone can also be set in
the server's details on the Lab page, under **Console and network**. Computer inventory
`ip`/`hostname` fields are imported when a monitoring target is first created. Later
discovery preserves overrides. Use **Add monitor** for machines without port labels or
computer inventory entries.

Discovery retains imported targets and history even if an inventory entry is
removed. Renaming through Lab Manager's server rename or cascading port label
editor retains the monitor ID, address, pause state, history and owner. A rename
that would collide with another monitor or assigned owner is rejected.
The displayed name follows the current inventory. In the settings, untick **Use the
inventory name** to set a display alias, or tick it again to restore the inventory
name. Aliases do not change probe addresses or port links.
This prevents a failed device discovery from silently removing monitoring.
Pausing or changing an address closes an open incident with that reason, without
claiming the old address recovered. Unticking **Monitor this server** asks first for
that reason; the change applies with **Save settings**. Old checks retain the address actually tested.

## Results and retention

### Power and Console

Each scheduled round also reads each enabled PDU/KVM once, with up to eight devices
in parallel and a 45-second deadline per PDU / 20-second deadline per KVM. A PDU
read can require several waves of outlet requests; the former 12-second deadline
could cut a healthy but slow device read short. **Check all now** refreshes
these observations too. Port associations use the same normalized server names as
discovery, with current saved labels taking precedence. A matching rack or a device
management address alone never establishes a server-to-port association.

In the list, **Power** shows what the server's outlets draw, or that one is off, and
**Console** its KVM port. The tooltip names every outlet and port of the server, with its
state, its explanation and the time of its device's check. The details of the server show
the same, also when it has several PDU outlets.

**Need a look**, a filter above the list, counts a problem of the server itself: no ping
reply, a failed or overdue check, no address, a PDU outlet that is off, or a KVM port with
no target. It does not count a KVM port without a live state, a check that did not run
yet, a disabled device or a server without an outlet or a port, and never a paused
monitor. A PDU or KVM whose own check failed is one problem of that device: it is named
once above the list. **Why** shows its explanation and the servers on it, **Open PDU** or
**Open KVM** opens the device, and **Show the servers on it** filters the list.

The other filters are no reply, up, and paused or not monitored. **More** has check failed
or overdue, no address, off, on a PDU or KVM that could not be read, and no PDU or KVM
link.

- **On**, **Off** and **Cycling** are the state that the PDU reports for the outlet. It is
  not inferred from the PDU management interface responding or a nonzero watt reading.
  **No reading** means that the PDU gave no state.
- **Active** and **Idle** require a recognized live state and explicit port number from the
  KVM's API. They do not test a working video/keyboard console session.
- Older KVMs may expose only configured ports. **Set up, no live state** means that the
  device responded and lists the port, but live console health is unknown. A static
  fallback list or an unknown state shows **No live state**. Neither counts as a fault.
- **Could not be read** can mean a network, authentication or API failure of the PDU or
  the KVM. The check saves a sanitized explanation (authentication, connection, timeout or
  unusable API response). The previous success is not reused.
- **No outlet** and **No port** mean that no PDU outlet or KVM port carries the server's
  name. Choose the right one with **Choose ports** in the server's More menu, or write the
  name on the outlet or port itself.
- After a missed schedule plus two minutes, a device observation becomes **Check overdue**.
  Associations learned from live labels survive device check failures. Changing a
  device address requires a new check; disabling it does not show an old success.

Latest device observations persist in a separate additive database table, shared
by all workers and retained across restarts. The history and failure/recovery log
remain **ICMP-only**; PDU/KVM observations are latest snapshots, not incident history.
These three signals help investigate failures but cannot establish 100% server or
application health. The monitoring code performs no power operations.

### Ping observations

One ICMP echo request is sent per target per round, with a 3-second reply timeout
and a 10-second total subprocess/DNS timeout. Up to 8 probes run concurrently.

- **Up**: an ICMP echo reply was received. Its answer time is shown when available.
- **No reply**: timeout or an ICMP destination error. It starts or continues an incident,
  which the page calls a failure.
- **Check failed**: DNS, missing ping utility, local permissions or process failure.
  This neither opens a server outage nor marks an existing one recovered.
- **Check overdue**: the next expected check is more than two minutes late. The previous
  result remains in history, without being presented as current health.
- **Off**: the server's PDU outlet is off. This stands in place of the ping result.
- **No address**, **Awaiting check**, **Paused** and **Not monitored** say why there is no
  result.

Every result persists in the existing database for 30 days. Closed incidents are
kept for 90 days; open incidents are retained. A successful check closes an incident
as recovered. **Failures** shows the first and the last failed check, when and how each
failure ended, how long it was and how many checks failed; the CSV also includes the
previous successful check. The page lists the latest 200 failures of all servers, and the
details of a server its latest 200 checks. The CSV has the latest 10,000 incidents, with
UTC ISO timestamps for comparison with other logs.

These are observations, not exact continuous downtime: an outage can start after
the previous successful probe and end before the next one. Failures lasting a few
minutes can fall entirely between probes, particularly during the 30-minute night
schedule. An ICMP failure alone does not prove a server crashed; network or firewall
changes can also prevent replies. Optional email notifications, including an
additional one-minute probe mode, are described in [Email alerts](email-alerts.md).
They are disabled until configured. Incidents and current states remain visible
on the page and in the CSV regardless of email configuration.

## Installation / update

### Existing Linux VM: automatic installer

Download `scripts/install-monitoring.py` from the exact full commit SHA being
installed, then run it with the application's existing Python environment:

```bash
backend/.venv/bin/python /path/to/install-monitoring.py FULL_COMMIT_SHA --project "$PWD"
```

The installer validates a clean/compatible checkout, fetches that immutable commit,
and checks Python dependencies, Israel timezone data, a real local ICMP reply,
API startup and the built frontend before stopping the running application.
It does not require Node, sudo, system Python or an automatic package upgrade.
On a Linux VM with system timezone data, a separate `tzdata` installation is not
needed. If the existing environment lacks a required dependency, preflight stops
and reports the failure while the current backend remains running.

After preflight it stops only a matching uvicorn process owned by the current user
in this project's backend directory, saves `.env`, databases, runtime JSON and
live Twin data in private `.monitor-backups/`, fast-forwards the code and starts
the backend detached from SSH. It checks the deployed version and authenticated
monitor health, and rolls back its source update if startup/health fails. It reuses
the barcode install lock to prevent concurrent deployments. Existing VM reboot
startup configuration is left in place; this script does not create a boot service.
Local source changes, diverged history or an unrelated process on port 8000 cause
installation to stop without overwriting those changes or stopping that process.
The release must include the commit currently deployed on the VM, including any
barcode updates installed from another branch. If this ancestry check fails, use
an integrated release; do not reset the VM to an older version to bypass it.
For a locally modified npm lockfile, the optional `--backup-frontend-lock` flag
saves its exact contents in the private backup before installing the reviewed
lockfile. Other local source edits still prevent installation.

For the v3 design and real user accounts, also pass `--enable-accounts`. The
installer verifies account-mode startup and sign-in with an isolated test admin
before changing the running site. It then enables accounts using the existing
site password for the first admin and checks version, inventory and monitoring
through an authenticated session. The previous `.env` is restored on failure.
The lab's deployment URL is http://ftlab.nvidia.com:8000/; open it after the
installation. See [user accounts](user-accounts.md) for roles and sign-in.

If installation reports `The old backend has not stopped`, the graceful shutdown
timed out before any application files changed. The optional
`--finish-stuck-shutdown` takes a consistent online SQLite snapshot and copies the
runtime configuration into the private backup's `before-stop/` directory before
sending any shutdown signal. After a normal 20-second shutdown attempt, it
rechecks process ownership, the project's backend directory, uvicorn arguments
and process start time, and finishes stopping only that verified process. It
still aborts if the snapshot fails, the process no longer matches, or port 8000
remains occupied. Normal post-shutdown backups and rollback checks remain in use.
Newly started backends limit uvicorn's wait for connections and background
requests during shutdown to 10 seconds.

### Manual installation

Update this application's code and built frontend on the existing Lab Manager
host. Stop the backend before updating, and retain its `.env`, database and runtime
JSON files. This feature adds tables with `create_all`; it does not reseed devices
or replace existing inventory. Back up the database as part of the normal update.

Using the application's Python environment from the project root:

```sh
python -m pip install -r backend/requirements.txt
```

If installing from source instead of the included `frontend/dist` build:

```sh
cd frontend
npm ci
npm run build
```

Restart the existing backend service. On Windows, the existing `start.bat` starts
it; on the configured Linux deployment, restart the `lab-manager` service. Do not
run `seed.py` to install this feature over a live database.

Configuration in the existing `.env` (both values have these defaults):

```dotenv
PING_MONITOR_ENABLED=true
PING_MONITOR_TIMEZONE=Asia/Jerusalem
```

Windows uses the built-in PowerShell/.NET ICMP implementation with numeric status
codes, so localized ping text and misleading process exit codes cannot appear as
successful replies. Child processes have no visible windows. Linux requires the
system `ping` utility (`iputils-ping` on Debian/Ubuntu) to be available to the backend
service account; Linux permissions/capabilities must allow that account to ping.
The `tzdata` Python dependency provides timezone data on Windows. These are standard
[Windows ICMP](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/ping)
and [Python timezone](https://docs.python.org/3/library/zoneinfo.html) mechanisms.

Multiple workers sharing the database use an atomic, renewable lease so scheduled
rounds do not duplicate each other. A crashed worker's lease expires in two minutes.
Do not start separate monitoring deployments with separate database copies for the
same lab unless duplicate checks are intended.

## Validation

```sh
cd backend
python -m pytest tests/ --ignore=tests/test_kvm_regression.py
```

`test_kvm_regression.py` drives the live lab, so it is opt-in: unless both
`DCIM_LIVE_KVM_TESTS=1` and `DCIM_TEST_BASE_URL` are set, every test is skipped and no
request is sent. Run it on the deployment host:

```sh
cd backend
DCIM_LIVE_KVM_TESTS=1 DCIM_TEST_BASE_URL=http://localhost:8000 python -m pytest tests/test_kvm_regression.py -v
```

Credentials come only from the environment: `DCIM_TEST_USERNAME` and `DCIM_TEST_PASSWORD`
(an Operator or Admin account) in accounts mode, or `LAB_MANAGER_PASSWORD` in
shared-password mode. `deploy.sh` runs this command after the restart and passes only those
three values from the repository `.env`; values already in the environment win.

After deployment, use **Check all now**, verify a known server, and
confirm that every **No address**, **Check failed** and **Check overdue** has an
explanation. The implementation was tested locally; lab DNS/ICMP connectivity must
be verified from the real monitoring host.
