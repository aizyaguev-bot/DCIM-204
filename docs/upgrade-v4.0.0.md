# Lab Manager v4.0.0: installation and way back

Written before the installation, while the VM ran v2.47.1 (`f279ca474d2661d679de2a7d24b00a8bb33df542`, plain HTTP on port
8000). Until then nothing in this document had been run against the VM, the live site, lab devices or real accounts.

v4.0.0 is one installation that holds three steps, two of which were released in the CHANGELOG but never installed alone:

| Step | What it is | Where it is described |
| --- | --- | --- |
| v2.47.2 | "Needs attention" means a real problem; a failed PDU or KVM is listed once | CHANGELOG |
| v2.48.0 | Confirmations in the app, a faster first load, `GET /api/health`, the HTTPS edge prepared but switched off | CHANGELOG, [upgrade-v2.48.0.md](upgrade-v2.48.0.md) |
| v4.0.0 | The new layout: Lab, Equipment, Power and Admin | CHANGELOG, [layout.md](layout.md) |

The database gets three new tables (`server_use`, `server_use_addresses`, `server_use_state`, for the option "SSH use"). The
site makes them itself when it starts. No table of v2.47.1 changes and nothing is converted: v2.47.1 does not look at the
new tables, so the way back needs no database step. The address stays `http://ftlab.nvidia.com:8000/`.

## 1. What people notice

- **The layout.** The old pages are gone and their links and bookmarks open the right new page. [layout.md](layout.md) lists
  where each thing is now.
- **Sign-in.** "Keep me signed in" starts unticked. An unticked session ends after 12 hours, a ticked one lasts a year and
  renews while it is used. Sessions that already exist go on.
- **The wall TV** (`?tab=display`) looks and works as before. If it ever has to sign in again, tick "Keep me signed in".
- **Tabs that are open during the installation** keep the old pages until they are loaded again. Load them again soon.
- **SSH use is off** until an Admin turns it on in **Admin, SSH, SSH use**. From then on the VM signs in to every server that
  SSH is allowed for, every 5 minutes, and runs one command that only reads. Each check is a line in that server's own
  sign-in log. [ssh-terminal.md](ssh-terminal.md), section 8a, has what is read and what is not counted.

## 2. Before the installation: nothing may be running

The installation restarts the site once, for a few seconds. It ends open SSH terminals and interrupts anything that is being
done to hardware. Right before it, as an Admin on the present site:

| Check | Where (v2.47.1) | Read-only API |
| --- | --- | --- |
| Remote install | Remote install | `GET /api/pxe/jobs`: no job in progress |
| PDU maintenance | Power, Maintenance column | `GET /api/pdus/maintenance`: no shutdown or restore running |
| Assistant actions | Assistant | `GET /api/assistant/actions/proposals`: nothing approved or running |
| SSH terminals | Admin, SSH | `GET /api/ssh/sessions`: no open session |
| Consoles | Consoles | `GET /api/kvms/<id>/status` of each KVM: no port `in_use` |

## 3. Install

`scripts/vm-auto-update.py` on the VM installs every new commit of `feat/lab-manager-v3-accounts` within about 5 minutes. A push
to that branch is therefore the installation:

```bash
git push origin <RELEASE_SHA>:refs/heads/feat/lab-manager-v3-accounts
```

The installer saves the source, the database and `.env` in `.monitor-backups/`, tests the new version on a private port and
restarts the one backend. To install by hand instead, remove the job first and follow [vm-runbook.md](vm-runbook.md),
sections 1 and 2.

## 4. Check it

From any computer:

```bash
curl -sS http://ftlab.nvidia.com:8000/api/version   # {"version":"<first 7 characters of the release>"}
curl -sS http://ftlab.nvidia.com:8000/api/health    # {"status":"ok"}
```

On the VM: `backend/.venv/bin/python scripts/lab-service.py status` shows exactly one PID, and
`backend/.venv/bin/python scripts/alerts-setup.py verify` gives the same answer as before the installation, so run it once
before too. It passes only while e-mail alerts are on (`EMAIL_ALERTS_ENABLED`); they are off by default.

In a browser, without switching anything:

1. Sign in. The Lab page shows all racks, the storage shelf, the PDUs and the KVMs.
2. Click a server: its band shows owner, power, console and units. Press Off and then Cancel: the question names the server,
   the PDU and the outlet.
3. Open a console on a port that is not in use and close it. The port is free again on the Consoles page.
4. Open an old link, for example `/?tab=dcim`: the Lab page opens.
5. Look at the wall TV.
6. Admin, AI assistant: the page says whether the assistant is connected.
7. Admin, SSH, SSH use: the page says that the check is off, or why this VM cannot check.

## 5. Way back

The installer only moves forward: the commit to install must contain the VM's commit, so `f279ca4` cannot be installed again.
The way back is one commit on top of the release (`c57741c`), on the branch `rollback/v2.47.1-from-v4`. It restores the
v2.47.1 application and keeps the launcher, the installer and the edge files:

```bash
git push origin 39c94da74a3e48feb0744212b06d1df32acf7a94:refs/heads/feat/lab-manager-v3-accounts
```

It fits only while v4.0.0 is the version on the VM. After a later version the installer refuses it too: that version needs a
way back of its own, made the same way on top of it.

It is installed the same way, within about 5 minutes. Reasons to use it: a power or console action without its question or with
a wrong target in it, sign-in that fails, repeated 5xx answers, or consoles that do not open.

What the new version saved stays readable: records, places, owners and labels are stored as before, and Scan & Track as the
start page opens in v2.47.1 too. Whoever chose it has to pick another start page before v2.47.1 saves their settings. The
SSH log of v2.47.1 shows the lines of the SSH use by their bare names (`use_check_on`, `use_address_named`). `GET /api/health`
does not exist in v2.47.1; a monitor that uses it goes back to
`GET /api/version`.

## 6. Later: HTTPS

The edge of [https-edge.md](https-edge.md) is a separate step with its own window; sections 7 and 8 of
[upgrade-v2.48.0.md](upgrade-v2.48.0.md) hold its plan.
