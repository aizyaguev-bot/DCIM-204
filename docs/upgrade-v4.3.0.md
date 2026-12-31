# Lab Manager v4.3.0: installation and way back

Written before the installation, while the VM ran v4.2.0 (`e272343d9a546de2104d1000bd7469640c71070f`, plain HTTP on port 8000).

v4.3.0 adds **burning**: an Operator installs an image of the lab's PXE menu on a server from the site, without the server's
screen. [pxe-images.md](pxe-images.md), section 7, says how it works, who can do it and what can go wrong. The CHANGELOG has the
rest.

**After the installation nothing can be burnt yet.** An Admin has to name the servers it is allowed on first.

The database gets one new table, `server_image_burns`. The site makes it itself when it starts. No other table changes and
nothing is converted: v4.2.0 and the versions before it do not look at the new table, so the way back needs no database step.

## 1. What people notice

- **Burn** in every server's row on **Equipment › PXE images**, in the **PXE image** column of its details and in its window
  (Operator). It is off, with the reason, on every server that no Admin named.
- An Admin also finds **Servers that may be burnt** under **Settings** on that page.
- The site reads the PXE menu again by itself right after the installation: a burn needs more of it than v4.2.0 kept.
- Nobody is signed out. Tabs that are open during the installation keep the old pages until they are loaded again.

## 2. Before the installation

The installation restarts the site once, for a few seconds. It ends open SSH terminals and interrupts anything that is being
done to hardware. Look at the same five things as in [upgrade-v4.0.0.md](upgrade-v4.0.0.md), section 2.

**From this version on, look at a sixth thing before a later installation:** whether an image is being burnt (**Equipment › PXE
images**, **Burns**). A burn goes on after a restart of the site, so it does not have to be waited for. But do not install a way
back to a version before v4.3.0 while an image is being burnt, or while **Burns** says that something is still left on a server:
that version does not know the burn, and nobody takes the installer out of the server's boot menu.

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

In a browser, without burning anything:

1. **Equipment › PXE images**: the page says that no server may be burnt yet. The images in the PXE menu that cannot be burnt from
   here have the reason under them.
2. **Settings** as an Admin: **Servers that may be burnt** lists the servers, and none is ticked.

**The first burn** is on a server that nobody needs, with somebody at its KVM console who watches the start:

1. As an Admin tick that one server under **Settings**, **Servers that may be burnt**, and save.
2. When it was not read today, press **Read again** in its window first.
3. **Burn** in its row. Look at what the dialog says of it, choose an image that was installed by hand before, type the server's
   name and your password.
4. **Checking** and **Copying** take a few minutes. Everything can still be taken back with **Cancel**.
5. After **Restarting** the console shows the installer of the image, without a question. When it shows a question, a boot menu
   or the old system instead, write down what stands there: [pxe-images.md](pxe-images.md), section 7, says what it means.
6. After about 45 minutes the page says that it is burnt. The new system has a new host key, so Lab Manager does not connect to
   it until that is put right: **Admin › SSH › Host keys** shows how. Then press **Read again** in the server's window: it must
   say the image that was burnt.

## 5. Way back

The installer only moves forward: the commit to install must contain the VM's commit. The ways back are therefore commits on
top of this release, prepared on branches of their own, and they fit only while v4.3.0 is the version on the VM:

| Branch | What runs afterwards |
| --- | --- |
| `rollback/v4.2.0-from-v4.3.0` | v4.2.0: the images are read, nothing can be burnt |
| `rollback/v2.47.1-from-v4.3.0` | v2.47.1: the old pages |

```bash
git fetch origin
git push origin refs/remotes/origin/rollback/v4.2.0-from-v4.3.0:refs/heads/feat/lab-manager-v3-accounts
```

It is installed the same way, within about 5 minutes. For v2.47.1 the last part of [upgrade-v4.0.0.md](upgrade-v4.0.0.md),
section 5, holds too. The branches `rollback/…-from-v4.2.0` were made for v4.2.0; the installer refuses them from now on.

**To stop burning without a way back**, an Admin ticks no server under **Settings**, **Servers that may be burnt**. A burn that
has not restarted its server yet then ends as not burnt, and what was copied is taken back.
