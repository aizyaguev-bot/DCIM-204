# Lab Manager v4.2.0: installation and way back

Written before the installation, while the VM ran v4.1.0 (`081db35a9f0fa7be148883d3379424debabe0091`, plain HTTP on port
8000).

v4.2.0 adds the page **PXE images**: which image of the PXE menu every server was installed from. It reads only, on the servers
and on the PXE server. [pxe-images.md](pxe-images.md) says what is read and how an image is known. The CHANGELOG has the rest.

The database gets two new tables, `server_images` and `server_images_state`. The site makes them itself when it starts. No other
table changes and nothing is converted: v4.1.0 and the versions before it do not look at the new tables, so the way back needs no
database step.

## 1. What people notice

- **PXE images** in the **Equipment** menu. It is empty until the servers were read.
- When **SSH use** is on, the first reading starts by itself right after the installation, and then once a day. Otherwise an
  Operator presses **Read all servers**. Each reading is one more sign-in from the VM in the servers' own logs. When the VM has
  no way of its own to the PXE server, up to three servers get further ones for the menu.
- In the details of a server that was read, **PXE image** stands where the recent activity was. The activity is in **More**,
  **History**.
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

1. **Equipment › PXE images**: press **Read all servers**. After a minute or two the table has the system of every server that
   answers, and the PXE menu stands beside it.
2. When the page says that the menu was not found, that a part of it did not come or that the PXE server did not answer, an
   Admin gives its place or pastes the `grub.cfg` under **Settings** ([pxe-images.md](pxe-images.md), section 5).
3. Lab: click a server whose image you know, and compare.

## 5. Way back

The installer only moves forward: the commit to install must contain the VM's commit. The ways back are therefore commits on
top of this release, prepared on branches of their own, and they fit only while v4.2.0 is the version on the VM:

| Branch | What runs afterwards |
| --- | --- |
| `rollback/v4.1.0-from-v4.2.0` | v4.1.0: without the PXE images and without the three corrections |
| `rollback/v2.47.1-from-v4.2.0` | v2.47.1: the old pages |

```bash
git fetch origin
git push origin refs/remotes/origin/rollback/v4.1.0-from-v4.2.0:refs/heads/feat/lab-manager-v3-accounts
```

It is installed the same way, within about 5 minutes. For v2.47.1 the last part of [upgrade-v4.0.0.md](upgrade-v4.0.0.md),
section 5, holds too. The branches `rollback/…-from-v4.1.0` were made for v4.1.0; the installer refuses them from now on.
