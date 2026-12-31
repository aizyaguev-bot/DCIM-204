# Lab Manager v4.1.0: installation and way back

Written before the installation, while the VM ran v4.0.0 (`c57741c3be86fab83c45c7d4f4ea58cb46fb9580`, plain HTTP on port
8000).

v4.1.0 adds **Assign**, the mark for a server that was given to an engineer, and corrects what a review of v4.0.0 found. The
CHANGELOG has the list.

The database gets one new table, `server_assignments`. The site makes it itself when it starts. No other table changes and
nothing is converted: v4.0.0 and v2.47.1 do not look at the new table, so the way back needs no database step. What was
assigned stays in it and is shown again as soon as v4.1.0 or a later version runs.

## 1. What people notice

- The button **Assign** beside **Move** in a server's details (Operator and Admin). A Viewer sees who has the server.
- Nothing is assigned until somebody does it: an owner is not an assignment.
- Nobody is signed out. Tabs that are open during the installation keep the old pages until they are loaded again.

## 2. Before the installation

The installation restarts the site once, for a few seconds. It ends open SSH terminals and interrupts anything that is being
done to hardware. Look at the same five things as in [upgrade-v4.0.0.md](upgrade-v4.0.0.md), section 2.

## 3. Install

As in [upgrade-v4.0.0.md](upgrade-v4.0.0.md), section 3: a push to `feat/lab-manager-v3-accounts` is the installation, within
about 5 minutes.

```bash
git push origin <RELEASE_SHA>:refs/heads/feat/lab-manager-v3-accounts
```

## 4. Check it

```bash
curl -sS http://ftlab.nvidia.com:8000/api/version   # {"version":"<first 7 characters of the release>"}
curl -sS http://ftlab.nvidia.com:8000/api/health    # {"status":"ok"}
```

In a browser, without switching anything:

1. Lab: assign a server, look at the map and at the filter **assigned**, then press **Undo** in the message.
2. Lab: search the serial number of a unit that stands on a shelf with others. The band shows that unit first, with this S/N.
3. A server with two power supplies stands on its floor, once.

## 5. Way back

The installer only moves forward: the commit to install must contain the VM's commit. The ways back are therefore commits on
top of this release, prepared on branches of their own, and they fit only while v4.1.0 is the version on the VM:

| Branch | What runs afterwards |
| --- | --- |
| `rollback/v4.0.0-from-v4.1.0` | v4.0.0: the new layout without Assign and without the corrections |
| `rollback/v2.47.1-from-v4.1.0` | v2.47.1: the old pages |

```bash
git fetch origin
git push origin refs/remotes/origin/rollback/v4.0.0-from-v4.1.0:refs/heads/feat/lab-manager-v3-accounts
```

It is installed the same way, within about 5 minutes. For v2.47.1 the last part of [upgrade-v4.0.0.md](upgrade-v4.0.0.md),
section 5, holds too. The branch `rollback/v2.47.1-from-v4` was made for v4.0.0; the installer refuses it from now on.
