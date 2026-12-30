# PXE images: what every server was installed from, and burning another one

From v4.2.0 the site says for every lab server which image of the lab's PXE menu it was installed from, and since when. It
reads this from the servers themselves and from the menu. Reading changes nothing: not on a server, not on the PXE server.

From v4.3.0 an Operator can also **burn** an image of the menu on a server, on the servers that an Admin allowed it on
(section 7). Until an Admin names one, nothing can be burnt.

## 1. Where it is

| Place | What it says |
|---|---|
| **Equipment › PXE images** | Every server with its image, the day it was installed, its system and, for an Operator, its switch port. A click on a heading sorts. Beside it stand the images of the PXE menu, and how many servers have each. Above them stand the **Burns**, as soon as there was one |
| A server's details on **Lab** | The column **PXE image**: the image, when it was installed, and when that was read. **All PXE images** opens the page |
| A server's window (**All details**) | The same, how the image is known and, for an Operator, what the server says of itself: kernel, model, S/N, BIOS, host name, repository, kickstart file and network cards, with the switch port of each |
| The search on **Lab** | Finds a server by its image, its system, its host name, its model, its S/N, a MAC address or a switch port. A Viewer finds it by the image and the system |
| **Save the list as a CSV file** | Has the column **PXE image** |

As long as a server was not read, an Operator finds **Read it now** in its window, its details on **Lab** keep **Recent
activity**, a Viewer sees nothing about it there, and the file has no such column.

**An image is an entry of the menu that names a repository (`inst.repo`) or a kickstart file (`inst.ks`).** Other entries that
start a system, such as another installer's, are only named under the list, as left out.

**What is from before says so.** When a server cannot be read any more, what was read of it stays, with the reason and the date
under it. When it refuses the sign-in or its host key changed, it may have been installed anew: then the image is shown in grey
and counts for no image of the menu.

## 2. How an image is known

A server that was installed from the network keeps the traces of it. They are compared with the menu, in this order:

1. **The installer's own arguments.** The log of the installer has the line it was started with. When its kickstart file, its
   repository and the lab's own values (such as `POSTFILE`) are those of one entry of the menu, it is that image.
2. **The kickstart file.** The server kept the file it was installed with. When it is the very file that one entry names (the
   same checksum, or the same address), it is that image.
3. **The repository.** When only one entry of the menu installs from the repository that the server was installed from, it is
   that image.

An entry that differs from what the server itself wrote down is not its image, however well the rest of it fits. An example is
an entry that got another kickstart file since: the repository is the same, the image is not.

An image that was burnt from the site is known without all this, as long as the server's own files still say the same.

Otherwise the image is **not known**, and the site shows only the system, for example Red Hat Enterprise Linux 9.4. When several
entries of the menu fit, it names them, up to six, and says how many more there are. It never guesses. Names of hosts are not compared, because the menu and the servers call
the repository server by different names.

An image is not known, for example, when the server was installed from a disk or a USB stick, when somebody deleted the
installer's files, when its entry is no longer in the menu or was changed there since, and for systems whose installer keeps no
such file.

**Installed** is the time of the installer's own files, or else of a file that every installation makes (`/lost+found`,
`/etc/machine-id`). A system that was cloned from another disk shows the time of the original.

## 3. When it is read

- When an Operator presses **Read all servers** on the page, or **Read again** at one server.
- Once a day while **SSH use** is on (**Admin › SSH › SSH use**). While that is off, the site reads nothing by itself. After the
  installation of v4.2.0 the first reading starts at once when SSH use is on.

Nobody has to wait for it: the page can be used and left meanwhile, and shows by itself what came out.

The VM signs in to every server that SSH is allowed for, six at a time, exactly as the terminal does: the same approvals,
networks, keys and host keys ([SSH terminal](ssh-terminal.md), sections 3 to 6). It takes a few seconds for each. A server that
refused the sign-in is not asked again for two and a half minutes.

**What a server notices:** one more sign-in from the VM in its own log for each reading. When the VM has no way of its own to the
PXE server, one to three of the lab's servers get further sign-ins for the menu (section 5).

## 4. What is read

One fixed command (`SCRIPT` in `backend/app/server_images.py`, given to `/bin/sh` over standard input) that only reads:

- the name of the system, the kernel, the host name and when it was started;
- the date of the installer's files, the checksum of the kickstart files it kept and the repositories they name, and of the
  arguments the installer was started with the addresses (`inst.repo`, `inst.ks`, `inst.method`) and those in capitals, such as
  `POSTFILE`; also whether it was started as an installer now;
- model, serial number and BIOS, the ids of the computer, of its system and of its disk (`product_uuid`, `/etc/machine-id`, the
  UUID of `/`; they are kept and not shown), and the boot entries (`efibootmgr`);
- the network cards with their MAC and IP addresses and speed, the PXE server and the file that DHCP named (`nmcli`), and the
  switch and its port (`lldpctl`).

What to know about it:

- **No password leaves a server.** Of a kickstart file only its checksum and the lines that name a repository are sent, without
  a user name, a password, a proxy, mount options or what follows a `?` in the address. Of the installer's arguments, those whose
  names have `pass`, `pw`, `secret`, `token`, `key`, `cred`, `auth` or `login` in them stay on the server. What follows a `?` in an
  address may be a secret too: only a short checksum of it is sent, to compare it with the menu.
- **The switch port** needs `lldpd` on the server. Without it the window says so.
- When the SSH user is not `root`, the installer's files cannot be read, and most images stay not known.

## 5. The PXE menu

The menu is the `grub.cfg` of the PXE server, read the way a server gets it when it starts from the network, with the files it
includes. The VM tries TFTP (UDP port 69; the answers come from another port, which a firewall must let through), then HTTP. When
neither works, for example because the VM has no way into that network, it reads the file over one of the lab servers it has just
signed in to, three at the most. That server fetches it with `curl`, over TFTP or HTTP, and keeps nothing.

The VM also downloads the kickstart files that the menu names over HTTP, from the address that stands there, only for their
checksums (section 2, the second way). It keeps nothing else of them. When it has no way to them, that second way works by the
address alone.

The PXE server is `PXE_NEW_REPO_HOST` (`192.168.136.101`) unless an Admin names another one. In the addresses of the images the old
name of the repository server (`PXE_OLD_REPO_HOST`, `webrepo`) is read as `PXE_NEW_REPO_HOST`, as in the lab's own guide.

An Admin sets it under **Settings** on the page:

| Field | What it does |
|---|---|
| **PXE server** | Its address or name. Empty: `PXE_NEW_REPO_HOST` |
| **Place of its menu** | The path of the file on the PXE server, such as `grub/grub.cfg`. Empty: the usual places are tried |
| **Or paste its grub.cfg** | The text of the file. While something stands here, the PXE server is not asked for its menu |
| **Servers that may be burnt** | The servers an image may be burnt on (section 7). At first none |

| The page says | What to do |
|---|---|
| **The PXE server did not answer** | Look whether its address is right. If it is, paste the file under **Settings** |
| **No menu was found on the PXE server** | It answers, but the menu is not in one of the usual places: write its place under **Settings**, or paste the file |
| **A part of the menu did not come from the PXE server** | The menu includes another file, and that one got no answer. Press **Read again**. If it stays so, paste all its files under **Settings**, one below the other |
| **There is no image in the menu** | The file was read, but no entry of it installs a system. It may be another file than the one the servers get |
| **The address of the PXE server could not be found** | Its name is not known to the DNS of the VM: use the address |

Without a menu the page still shows the system of every server, when it was installed and its switch port.

## 6. Who can do what

| Role | Can |
|---|---|
| Viewer | See which image every server has, when it was installed, its system, the names in the menu, and how a burn stands |
| Operator | Also see what a server says of itself, and have one server, all servers or the menu read again. Burn an image on the servers an Admin named, and cancel a burn until the server restarts |
| Admin | Also change the settings and name the servers that may be burnt. A change is in the SSH audit log (`image_menu_changed`, `burn_servers_changed`) |

The page needs user accounts and the site's SSH ([SSH terminal](ssh-terminal.md)). Without them it says why no server can be read.

## 7. Burning an image on a server

**Burn** installs an image of the menu on one server, over the network: the same installer, kickstart file and arguments as the
image's entry in the PXE menu. Nobody presses F12 at the screen, and nothing is changed in the menu or on the PXE server.
**What was on the server's disk is lost**, as with every installation from the menu.

### Who can do it, and where

- **Nothing can be burnt until an Admin names the servers it is allowed on**: **Equipment › PXE images**, **Settings**, **Servers
  that may be burnt**. On every other server the button says so. An Admin who presses **Burn** on such a server is asked first
  whether to allow it.
- An **Operator** presses **Burn** in the server's row on the page or in its window. The dialog says what is on the server now, its
  owner and who uses it, and asks for the image, the name of the server and the Operator's own password.
- When the server is assigned or somebody uses it, nothing starts before **Burn it all the same** is ticked.
- At most four servers at the same time, and one burn on each.

Who burnt what, where and when stands on the page under **Burns**, and in the SSH audit log.

### What happens

| The page says | What the site does |
|---|---|
| **Checking** | Signs in as root, as for every reading, and reads the server again. It stops when this is not the server it was (another computer, or a host name that belongs to another server of the lab), when somebody is signed in or a job runs, and when the image could not be burnt there (the table below). Nothing is changed yet |
| **Copying** | Fetches the installer's kernel and first disk from the image's own repository into `/boot/lab-manager-burn`, checks their size and checksum, and adds one entry to the server's own boot menu (`custom.cfg` of GRUB). Nobody starts it by accident: it is not the default |
| **Restarting** | Makes that entry the next start, once, and restarts the server (`systemctl reboot`). When a server starts from the network first, its own disk is named as the next start, also only once |
| **Installing** | The installer runs, about 45 minutes. The site looks every 20 seconds whether the new system answers |
| **Burnt** | Another system than before answers. It is read, and from then on the site says which image it is and since when |

**Until the server restarts, Cancel takes everything back.** After that the installer is on its own: nothing on the site can stop
it.

**A new system has a new host key.** The page then says that it is burnt and that an Admin accepts the key: **Admin › SSH ›
Servers**, as after every new installation. The site never trusts a new key by itself.

A burn goes on when nobody looks at the page, and when the site itself restarts meanwhile. What was done once is not done
again.

The site switches no outlet and presses no key of a KVM for this.

### When it does not work

| Not burnt, because | What to do |
|---|---|
| Lab Manager does not sign in to it as root | Give the server the user `root` in its SSH settings |
| it has no curl to fetch the installer with | Install `curl` on it |
| it could not get the kickstart file, or the files of the installer | The server has no way to the repository server, or the address in the menu is wrong. Try it there: `curl -I <address>` |
| /boot has no room for the installer | The two files of the installer (100 to 200 MB) and 20 MB more must fit there. Remove old kernels |
| Secure Boot is on | Turn it off in the BIOS |
| its boot menu (GRUB) was not found, takes no entry from outside, has entries that somebody else added, or cannot be changed on this kind of disk | Install this server from the PXE menu at its screen |
| it has no boot entry for its own disk | The same |
| it came back with the system it had | The installer did not start. The site took its own entry out of the boot menu. Look at the screen of the server during the next try |
| it did not restart | Look at its screen. Its boot menu is as it was |

**How it ended is not known** stands there when no system answered for three hours. The installer may have stopped with a
question: look at the server's screen with the KVM.

### Which images cannot be burnt from here

Such an image stands in grey in the list, with the reason: it has no kickstart file (its installer would wait for somebody at
the screen), its repository or its kickstart file has no `http` address, or its entry has values that only the PXE server
knows or characters the site does not pass on.

In the address of an image the old name of the repository server (`webrepo`) is replaced by its address, and only in `inst.repo`
and `inst.ks`. Everything else stays as it stands in the menu. When the old name also stands in another argument, the dialog
says so.
