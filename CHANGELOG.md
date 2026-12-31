# Lab Manager — Changelog

---

## v4.3.0 — 2026-12-31 — Burn a PXE image on a server from the site

### Added
- **Burn** (Operator) installs an image of the lab's PXE menu on a server, over the network: nobody has to press F12 at
  its screen. It stands in the server's row on **PXE images**, beside the image in its details on **Lab** and in its
  window. What was on the server's disk is lost, so the dialog shows which computer that is, what is on it and who has it,
  and asks for the server's name and your password.
- **Nothing can be burnt until an Admin names the servers it is allowed on:** **Settings** on the page, **Servers that may
  be burnt**.
- Lab Manager looks at the server again before it erases it. It stops when another computer or another system answers there
  than the dialog showed, when somebody works on it, and when it was given to somebody else meanwhile.
- **Cancel** takes everything back until the server restarts. A burn that did not restart its server within an hour is
  given up.
- **Burns** on the page says who burnt what, where and when, and how it stands. When a burn may have left something on a
  server that does not answer any more, it says so until that is taken back.
- A server that is being burnt says **Burning** on the map and in the table and is not counted as free. It cannot be
  renamed or removed meanwhile, and the questions before it loses power say so.
- The PXE menu is read as servers with UEFI get it and as servers with BIOS do. An image that only one of them gets says
  so, and is burnt only there. One that the menu gives only to some servers is shown and is not burnt from here.

### Changed
- **SSH, Host keys** names the command that forgets the old key of a reinstalled server with the server's IP address, also
  when the server is saved by its name: the key is kept under the address. A server whose new key was seen while its PXE
  image was read is named there too.

### Fixed
- After the first unit was scanned onto an empty storage shelf, the keyboard stays on the button that opened the scan.

---

## v4.2.0 — 2026-12-30 — Which PXE image every server was installed from

### Added
- **PXE images,** a new page in the **Equipment** menu: for every server the image of the PXE menu it was installed from,
  when it was installed, its system and, for an Operator, its switch port. Beside it stands the PXE menu, with how many
  servers have each image.
- **Read all servers** on that page (Operator): Lab Manager signs in to every server that SSH is allowed for, looks what is
  installed on it, and changes nothing. While SSH use is on, it does so once a day by itself.
- **PXE image** in a server's details and in its window, with **Read again**. An Operator also finds the model, the S/N, the
  BIOS, the kernel and the network cards in the window. The search on Lab finds a server by its image, and the CSV file of
  the table has it as a column.
- An image that a server does not tell of is **not known**, never guessed. When a server cannot be read any more, what is
  known from before stays, with the reason and the date. Where the PXE menu is, an Admin sets under **Settings** on the
  page; the menu can also be pasted there.

### Changed
- In the details of a server that was read, **PXE image** stands where the recent activity was. The activity is in **More**,
  **History**.

### Fixed
- **Back** in the browser brings the filter and the view of the page before again, not only the text of its search.
- **Assigned to** in the table has more room for the name while SSH use is on.
- A screen reader reads **late** on the map as a word of its own.

---

## v4.1.0 — 2026-12-29 — Mark a server that was given to an engineer

### Added
- **Assign** marks a server that you gave to somebody. It stands beside **Move** in the server's details: choose the
  engineer, or type a name with a return date and a note. The server then stands out in violet on the map with the name
  on it, is not counted as free, and says **late** after the day it was due back. The violet mark beside its name is the
  button from then on: **Returned** ends it.
- While any server is assigned, the line above the map has the filter **assigned**, and the table and its CSV file have
  the column **Assigned to**. The search finds the name and the note.
- The questions before a server, an outlet or a whole PDU loses power, before Remote install and before a server is
  deleted say who it is assigned to.
- **SSH use** says how it knows who uses a server, in the server's window and here under Help & About.

### Fixed
- **The search on Lab opens the unit that was found.** With several units on one shelf it opened the first of them, so
  that Move and Delete could take the wrong one. The search also lists every unit that matches, and Move, Delete and
  "Show on the map" name and keep the one that was chosen, with its S/N.
- **A unit that was chosen and then moved or deleted** is not replaced by another one of the same shelf: the details say
  where it is now.
- **A second outlet of a server,** named for example "OPTN15 (PSU2)", no longer moves the server to another floor, also
  when it is on the PDU of another rack.
- **A server with two outlets** is shown as off only when both are off.
- **Undo of a server's move** takes back only the units that went along, and is offered only when everything can be as it
  was before.
- **Undo and Restore of a deleted server** say what does not come back: its place, switch port, owner and assignment.
- **Move** proposes a floor without other units first, and a free floor of a rack that shares its PDU with another one can
  take a new server.
- **Select all in Equipment,** and a range chosen with Shift, take only the lines that are shown.
- **The switch port** in a server's details no longer replaces a newer value from somebody else without saying so.
- **Choose ports** shows what will change again when a save was refused, before it can be saved.
- **Sign out** closes the console that is open and frees its port.
- **In use since** and **Running a job since** tell the time the server gives, not the time of the first check.
- **Check now** says when a server that refused the sign-in can be checked again.
- What could not be read is said: the owners, the engineers, the assignments, who uses a server, a job of Remote install
  and the failures of the Ping monitor. It is asked for again by itself, and a preview that failed has **Try again**.
- Outlets without a power reading are no longer counted as drawing power.
- The words of the pages and of these notes were compared with what the site does and corrected.

---

## v4.0.0 — 2026-12-29 — A new layout: the whole lab on one screen

### Changed
- **It also brings v2.47.2 and v2.48.0, below.** "Keep me signed in" starts unticked, and without it a session
  ends after 12 hours: tick it on the wall TV when it signs in again. **Turn on all outlets** asks for the PDU's
  name. What the Ping monitor called "Needs attention" is **Need a look** now and counts only real problems.
- **One bar with four places: Lab, Equipment, Power and Admin.** The Dashboard, Racks and Manage pages
  are gone; what they did is on these pages, and old links and bookmarks open the right one.
  **Admin, Help & About** says where the old pages went.
- **Lab** shows every rack, server, unit, PDU and KVM on one screen. A click on a server, a floor, a PDU,
  a KVM or a rack opens its details in a band under the map, with everything you can do there: Console,
  SSH, Power, Move, owner, address, switch port, units and history. The map stays in view, and a selected
  server lights up its outlet and its console port.
- **The counts above the map are filters:** no reply, check failed, no address, no power reading. A click
  shows only those servers. **More** has the rest: off, in maintenance, no owner, no console port, not
  monitored, not on a floor.
- **Moving a server works at once, without an Edit mode:** choose Move and then a floor, or drag the server
  to it. A floor with a server swaps the two. Every move is shown first and saved only when you confirm.
- **The console opens inside the page.** The servers stand beside it, so the next console is one click
  away, and the outlet of the server is under the picture. **Open in new tab** is above it. A port that is
  in use still asks first, and closing the console frees it.
- **Consoles** shows every port of every KVM on one screen. A click on a server opens its console; a click
  on a free port names it.
- **Equipment** is one list of every record: servers, units, PDUs, KVMs, racks and cooling units, with
  filters, the owner and the address changed in the line itself, and the deleted items. Its menu also holds Consoles,
  Scan & Track, Ping monitor and Remote install.
- **Power** shows every outlet of every PDU on one screen: what it feeds, what it draws, and what is left
  on each PDU. Below stand where a new unit can be connected, the outlets that draw power without a name,
  and the maintenance of a PDU.
- **Every switch of an outlet asks first,** On too. The settings "Ask before Power off and Power cycle" and
  "Compact rack cards" are gone.
- **Scan & Track** has one large field that says what to scan next, a map to choose the place on, and one
  Save for the units that the lab knows. A new barcode is still registered at once while **Register new
  barcodes automatically** is ticked.
- **Scanning units into a floor shows a list first.** **+** on a floor or a shelf opens it. Every code is looked
  up and the list says what will happen to the unit: added, moved from where, or here already. **Save**, or
  Enter in the empty field, writes the list, and each unit can still be undone. Before, every scan was saved
  at once.
- **Ping monitor** lists every server with what needs a look first; its checks, failures and settings open
  beside the list.
- **Remote install** is the list of computers. Beside it stand the chosen one, with how to restart it, and
  the earlier jobs. An open job has the whole page; a failed one says why it stopped and what to do now.
- **The assistant** is a panel beside the page. The servers, PDUs, KVMs and racks in its answers are links.
- **Search** is in the bar of every page; press **/** to go to it. On Lab it finds servers, devices, units,
  owners, part numbers, serial numbers and barcodes, on Power outlets by number, PDU, server or owner. On the
  lists it filters the list.
- **On a phone** the lab is a grid of racks, a touch opens the details in a sheet, and one menu has every
  page.

### Added
- **Who uses a server over SSH, and which servers are free.** An option that an Admin turns on in Admin, SSH,
  **SSH use**. Every few minutes Lab Manager signs in to each server that SSH is allowed for and only reads. The
  map, the table and the server's details then say **In use**, **Running a job**, **Idle session**, **Free** or
  **Not known** (on the map in short: **Job**, **Idle**, **?**), with who is connected and what runs. People sign in
  with the same account, so they are told apart by the address of the VM they come from; an address can be given a
  name. The question before a server loses power says who is connected, the filters show only the free servers, and
  the assistant answers it too.
- **The lab as a table,** sorted by any column, that can be saved as a CSV file.
- **Connections on the map:** the console port, the outlet and the switch port under each server.
- **Add a server on a free floor:** the form offers the outlets and console ports that are free there.
- **An address for everything:** a server, a rack, a floor, an outlet or a port, a filter and a search can
  be sent as a link. Back closes what was opened.
- **Keyboard:** the arrow keys walk over the floors, Enter opens the console, Escape goes back a step.
- **The question before a server, an outlet or a whole PDU loses power** asks the servers again while it is open, and
  says when somebody is connected to one of them or something still runs there.
- **The lists of Equipment can be sorted on a phone and in a narrow window too:** the button Sort, on a phone in the
  "..." menu.
- **Undo** in the message after a move, a new owner, a name of a port or a scan.

### Fixed
- The assistant tells the floor of a server as the map shows it, and answers about the equipment that the
  question names.
- When Lab Manager itself is busy for a moment, SSH no longer says that it is not installed.
- Clearing the marks "in use" of a KVM says so when it fails.
- An answer that arrives late no longer replaces a newer one.
- A PDU that is disabled can no longer be shut down for maintenance. Restore power works always.
- A water leak, heat and a high load are red in the lists, with the reason, while the PDU answers.
- A list that could not be read says so instead of "0", and it is asked for again by itself.
- An error message stays until it is closed.

### Unchanged
- The lab display for the TV, roles, and the data itself: nothing is converted.

---

## v2.48.0 — 2026-12-21 — Confirmations in the app, a faster first load, an HTTPS edge ready to switch on

### Changed
- **Sign-in:** "Keep me signed in" now starts unticked on every sign-in form, including the lab
  display. Tick it to stay signed in on that browser: the session renews while it is used until you
  sign out or an administrator ends it. A wall TV needs the box ticked when it signs in. Sessions
  that already exist are not affected.
- **Confirmations in the app instead of browser pop-ups:** outlet On, Off and Cycle, Turn on all
  outlets, opening a console on a port marked IN USE, Mark KVM free, remote install Cancel,
  Acknowledge and Take over, user administration, discarding unsaved unit edits and links in the SSH
  terminal. Cancel is the default; the question checks the current state again before anything is
  sent and does nothing if it changed. **Turn on all outlets** asks you to type the PDU's name.
  Results and errors now appear next to the action.
- **Faster first load:** the sign-in screen downloads about 56 KB of script instead of about
  400 KB, and every page loads the first time it is opened. If a page cannot load (for example after
  an update), it says so and offers Try again and Reload page; nothing is sent again by itself.
- **Ping Monitor:** a failed first load shows one clear message instead of two "Loading…" lines that
  never ended, and the "Check queued" note uses your refresh interval.
- **Hidden browser tabs** stop polling Ping Monitor, server history, device status and dashboard
  storage, and refresh once when they are shown again.

### Added
- A **tab icon**, and the **UI build date** (UTC) next to the version in Help & About and the footer.
- **GET /api/health** for monitoring: `{"status":"ok"}` while the server process runs, without
  sign-in, database or device access.
- **HTTPS edge, prepared but not active:** nginx configuration, a private backend address
  (`LAB_MANAGER_BIND_HOST` / `LAB_MANAGER_PORT` in `.env`, unchanged by default), compression and
  long-term caching of versioned files, security headers and a content security policy. Nothing
  changes until the planned cutover (`docs/https-edge.md`, `docs/upgrade-v2.48.0.md`).

### Fixed
- **Accessibility:** readable contrast for sign-in help, device counts and power readings;
  "Details for <device>" names; keyboard focus stays inside Add Equipment and Edit Rack and returns
  to where it started; Escape returns focus in the account and Manage menus.

---

## v2.47.2 — 2026-12-23 — "Needs attention" means a real problem; a failed PDU or KVM is listed once

### Changed
- **Ping Monitor › Needs attention** counts only a problem of the server itself: no ping reply,
  a probe error, an overdue check, no address, a PDU outlet that is off, or a KVM port with no
  target. A KVM port that is "Configured · unverified" (the normal state of these KVMs) and a
  server with no PDU or KVM link are no longer counted, and that badge is grey, not amber.
- **Ping Monitor:** a PDU or KVM that could not be read is listed once above the table, with
  its explanation, its check time and the servers on it. The long explanation is no longer
  repeated in the row of every server (it stays in the row's tooltip and in the server window).
- **Ping Monitor:** the four tiles filter the table (click again to show all). New filters:
  "PDU / KVM check failed" and "No PDU or KVM link".
- **Racks summary:** servers with no reading and PDUs with partial readings are counted as
  issues, so the summary no longer says "All clear" while readings are missing.
- **Lab assistant button:** a small round button in the corner, so it covers less of the page.
  Its name shows when you point at it or reach it with the keyboard.

---

## v2.47.1 — 2026-11-26 — Outlet switches in the PDU window always ask; no lost unit edits

### Fixed
- **PDU window:** every outlet On, Off and Cycle asks first and names the outlet (server name,
  PDU and outlet number), like the server window and Racks power.
- **Unit window:** "Open <server>" with unsaved changes asks before it discards them; Cancel
  keeps the unit window and your edits.
- Messages that pointed to pages that no longer exist now say where to go: "Restore it from
  Manage › Deleted", and "To move a server, open it (click its name) and use Move".

---

## v2.47.0 — 2026-11-25 — One place to manage everything: the Manage tab, a window per item, Delete and Restore

### Added
- **Manage tab** (was "Inventory"): one list of every server, PDU, KVM, unit, rack and cooling
  unit, with search, filters (Needs a look, Maybe gone, Deleted, type, rack) and a big
  **+ Add** button: Server, Unit, and for Admins PDU, KVM and Rack. Every row opens its window.
- **A window for every item**, opened from anywhere (Manage, Racks, Dashboard, Monitoring):
  - **Server:** Swap with… (type the other server, preview, confirm), Move to…, Take over,
    Choose ports, Clear location, Rename…, owner (all feeds), switch port, units on its floor,
    power (always asks first), console, SSH, monitor settings and its history.
  - **Unit and cooling unit:** edit, move, history, delete.
  - **PDU and KVM:** outlets and ports, names, maintenance, Delete (Admin).
- **Delete and Restore for everything:** one Delete that first shows what it frees and what it
  keeps. Deleting a server frees its PDU outlet and KVM port names, so it disappears from every
  screen. Undo right away, or Restore later from Manage › Deleted. Servers removed before this
  release can be deleted the same way.
- **Racks:** a click on a server or unit opens its window; dragging a server opens the move
  dialog; "+ Add server" in the toolbar.

### Changed
- **Admin menu:** only Users, Engineers, SSH, AI assistant and Help & About. Devices, Removed
  servers, PDU–KVM mapping, Locations and Connections are now part of Manage; their old links
  open the matching Manage view.
- The 3D twin stays switched off (no 3D links anywhere).

---

## v2.46.20 — 2026-11-25 — The 3D twin is switched off for now

### Changed
- **3D twin switched off:** the "3D Twin" tab and every "Show in 3D" button are gone. An old
  3D link (`?tab=twin` or the `/twin/` address) opens Racks. Nothing else changes: Racks,
  Dashboard, Power, Consoles, the lab display and everything else work as before. The 3D files
  are kept, so it can be switched back on later (`TWIN_ENABLED`).

---

## v2.46.19 — 2026-11-24 — "Add server" on Racks; a removed server no longer shows on the PDU and KVM cards

### Added
- **Racks › Add server** (Operator and Admin, no Edit mode needed): choose the rack, the PDU and a
  free outlet from a list, then type the name. Outlets that already carry a server, "KVM Power"
  or "PDU" are listed but cannot be chosen, and a name that already exists is refused.

### Fixed
- **A server removed from the lab shows nowhere:** its name was still shown on the PDU outlet
  and KVM port it used, on the Dashboard, Power and Consoles cards and on the PDU / KVM pages.
  Those now show the outlet's or port's default name ("Outlet 22", "Port 8"). Restoring the
  server shows its name again.

---

## v2.46.18 — 2026-11-23 — Automatic updates on the lab VM no longer stop when the disk is nearly full

### Fixed
- **Automatic update on the lab VM:** when less than 1 GiB is free, the updater no longer pauses
  every release. It now deletes the oldest installer backups, one at a time, until enough space
  is free. The newest 3 backups and the backups of the installed and the new version are always
  kept. It pauses only if less than 1 GiB is still free after that.

---

## v2.46.17 — 2026-11-18 — Lab display: outlet labels such as "empty", "KVM Power" and "OptXXX" are no longer servers

### Fixed
- **Lab display and Monitoring:** monitors that were once created for PDU outlet labels that are
  not servers ("empty", "KVM Power", "spare", "OptXXX" and the like) are removed, with their ping
  history and open alarms. They no longer show in Attention, on the rack cards or in Recent.
  Open screens update within seconds.
- **"OptXXX" (a server whose name is not known yet) is not a server:** it is no longer counted or
  shown as a server in Racks, the 3D twin, the lab display totals or Monitoring. A name with a
  digit, such as "OPTX1", is still a server.
- If an alert email had already been sent for such a monitor, one closing email says the alert is
  closed because the monitor was removed (no recovery is claimed).

---

## v2.46.16 — 2026-11-17 — Live sync on every screen; a server swap keeps PDU and KVM by floor

### Added
- **Live sync:** a change made anywhere (another browser, another user, the assistant) shows on
  every open screen within a few seconds, with no reload: Racks, Dashboard, Power, Consoles,
  Monitoring, Scan & Track, Inventory, Admin pages, the TV lab display and the 3D twin. A form
  you are typing in is never overwritten. Its other fields keep updating.
- **Racks, move and swap by location:** in Edit mode, drag a server onto another server (any
  rack) to swap them, or onto a rack to move it. The server's "Move…" works the same way. A
  preview shows exactly what changes before anything is saved: the PDU outlet and KVM port each
  server takes over, every server's new place and the units that go along.
- **3D twin, swap:** dropping a server onto another server in the 3D swaps them the same way, with
  the same preview. A server dropped on a free shelf is moved in Racks: the 3D offers "Open in
  Racks", because Racks asks which PDU outlet feeds that floor.

### Changed
- **PDU outlets and KVM ports belong to the floor:** when servers are swapped or moved, each
  server takes over the outlet and KVM port of its new floor, and their names are rewritten, so
  power and console buttons always reach the right machine. PDUs and KVMs themselves never
  move.
- **Units move with their server:** the units on a server's floor go with it to its new floor
  (the box "Move the units on this floor with the server" can turn this off). Their owner follows
  the server. Admin → Locations and the assistant move them the same way.
- **Moving to an empty floor:** the outlet labelled for that floor ("empty" or "spare" with its
  number) is offered; otherwise you are asked which outlet feeds it.
- **A device that does not answer:** if a KVM or PDU does not report its port names, the
  preview says which ports were not checked instead of claiming they changed. The assistant
  says so too.
- **Server health:** the Rack column follows the server's current rack after a move.
- **Admin → Locations:** moving a server to ports on a floor that holds another server is
  refused, so a server is never left with another floor's outlet. "Swap with <server>" does it
  properly.
- The move is all or nothing: if something changed meanwhile in another session, nothing is
  saved and the preview is shown again.

---

## v2.46.15 — 2026-11-10 — Show in 3D

### Added
- **Show in 3D:** a 3D button on every rack card and rack page, in a server's details and in a
  unit's details and edit panels. It opens the 3D Twin on that rack, server or unit, selected and
  with its panel open. Storage racks have no button, because the 3D does not draw them.
- **3D twin to Lab Manager:** the address follows what you select in the 3D, so a reload or a
  shared link opens on the same object. A server's, unit's or rack's panel in the 3D links back
  with "Open in Racks"; a unit's panel also has "Full history in Scan & Track", and a PDU's panel
  has "Manage maintenance in Power".

### Changed
- **3D twin, unit owner:** a unit on a server's floor shows that server's owner, the same rule
  Racks uses since v2.46.14. In Edit layout the owner is read-only there, with "Open <server>".
- **3D twin, PDUs and KVMs never move:** Move, swap and the editor refuse them, including units
  whose type is PDU or KVM.
- **3D twin in the background:** while another tab is shown, the 3D pauses (no drawing and no
  requests) and stays loaded for 10 minutes, so going back to it is instant.
- **3D twin, live updates:** the 3D is ready to follow changes from other screens within seconds.
  This starts with the live-sync release.

---

## v2.46.14 — 2026-11-10 — A unit's owner is the owner of the server on its floor

### Changed
- **Racks, unit owner:** a unit (product) on a floor or shelf that has a server shows that
  server's owner, everywhere: on the floor, in its details, in its edit panel, in search and on
  the shelf labels. Its Owner field there is read-only: "From OPT33, the server on this floor.
  Change it on the server." Changing the server's owner, or moving the unit to another server's
  floor, changes it at once.
- A unit on a floor or shelf without a server (for example a storage shelf) keeps the owner set
  on the unit itself, as before.
- The AI assistant reports a unit's owner by the same rule.

---

## v2.46.13 — 2026-11-10 — 3D twin: navigation buttons and a hover tip

### Added
- **3D twin, camera buttons:** a column at the right edge with Pan / Rotate (what a left drag
  does; the choice is remembered), rotate left / right and tilt up / down. On a phone they sit
  behind a "Rotate" button.
- **3D twin, hover tip:** pointing at a device with the mouse shows its name, ON / OFF / ? and
  where it is ("OPT11 · ON · Rack-01 › Shelf 1").

### Changed
- **3D twin, rack clearance:** zoom, pan, rotate and tilt buttons and keys stop at 0.4 m from a
  rack, like the mouse already did, so the view never ends up inside a rack.
- **3D twin, selection stays in view:** an object clicked near the edge is moved into view when
  its panel opens.
- **3D twin, zoom out** stops at 1.6 × the whole-lab view, so the lab never shrinks to a dot.

---

## v2.46.12 — 2026-11-10 — 3D twin: PDUs and KVMs stay in place

### Fixed
- **3D twin:** PDUs and KVMs are fixed infrastructure and always stay where the lab layout puts
  them. Since v2.46.11 a PDU without its own Lab Manager device (the PDU that Rack-06 and Rack-07
  share) was moved to Unplaced; it is back on Rack-07.
- **webpe lookup tool:** text with spaces in a unit's serial field (for example "Portia tray") is
  not sent to webpe, and a serial number webpe refuses is asked again only after 6 hours instead of
  every 5 minutes.

---

## v2.46.11 — 2026-11-09 — 3D twin shows what Lab Manager has; stale power readings are grey

### Changed
- **3D twin, Lab Manager is the inventory:** on every rack that is mapped to DCIM, the 3D shows
  only the servers and units Lab Manager has. An entry that exists only in the twin's own file
  is listed under Unplaced as "In lab-data.json, not in Lab Manager" and reported once in Data
  quality, so a floor never shows two servers.
- **3D twin, editing:** a Lab Manager server or unit can be moved and given an owner in 3D; its
  other details open in Racks ("Edit details in Racks"). Adding a unit to a mapped rack is done
  in Racks ("Add in Racks…"). The view refreshes right after a move or an owner change.
- **3D twin, power readings:** an old PDU reading turns the server grey with "Stale – last
  reading hh:mm", a missing one "No data", and a PDU that cannot be reached "No data · PDU
  unreachable", with the PDU, outlet and time of the reading underneath. Red now means Off only.
- **3D twin:** the ping status is labelled "Ping monitor".

---

## v2.46.10 — 2026-11-09 — Shelf labels: project, owner and server for every floor

### Added
- **Shelf labels (Racks):** every floor with a server or a unit has a small label button; on a
  storage shelf the shelf number is the button. It opens a three-line label: `project:` the
  product on the floor, `owner:` the server's owner, and the server name. The lines can be
  edited for that printout only (nothing is saved), then copied or printed.
- **Labels for a rack or for all racks:** a "Shelf labels" button on each rack card, in the rack
  detail and on the Racks page (with an "All racks" choice) lists one label per server, with
  Copy all and Print all. Printing prints only the labels, in bordered boxes.
- Every role (Viewer, Operator, Admin) can use it. Copy also works on the plain-http lab site.

---

## v2.46.9 — 2026-11-09 — New units get their P/N and name from webpe automatically

### Added
- **Automatic webpe lookup:** a new tool mode on the lab laptop (`tools/webpe-sync/start-webpe-sync.cmd`)
  checks every 20 seconds for units that have a serial number and no P/N, looks each one up in
  webpe SN analysis and fills its P/N, model and product name. A name typed by hand is kept.
  An unknown serial number is asked again only after 6 hours.
- **Status on the site:** Scan & Track > Serial numbers and the scan dialog show whether the lookup
  runs ("Active", "webpe sign-in needed" or "Not running"). After a scan the dialog says the P/N and
  name will be filled from webpe within a minute.

### Changed
- **webpe sync tool:** the one-time `--apply` run sends the CSRF header, and a row DCIM refuses no
  longer blocks the other units in the same batch.

---

## v2.46.8 — 2026-11-09 — 3D twin: servers green/red by power, a card on every shelf, map-style navigation

### Changed
- **3D twin, power colours:** a server is green when its PDU outlet is ON, red when OFF and
  grey when there is no reading. The legend names each colour in words.
- **3D twin, shelf cards:** every shelf of every rack has a card with the server name, its IP
  and the switch type. The rack you select always shows its full cards; cards of other racks
  that would show through or float over it are hidden. Every rack shows its 4 floors (a
  storage rack its 16 shelves), the same floor model as the Racks page.
- **3D twin, navigation:** map-style moves: drag to pan, wheel or pinch to zoom at the
  pointer, right-drag or two fingers to rotate and tilt, with gentle inertia. Wheel zoom,
  orbit and pan keep the camera at least 0.4 m outside every rack, so the view never ends
  up inside a rack.
- **3D twin, unit kind:** a unit is shown with the type stored in Lab Manager; the 3D no
  longer guesses a switch from a serial number or model.
- **3D twin, edit layout:** a shelf that comes from the Lab Manager floor model is read-only
  in the 3D editor ("edit it in Racks"); a save that cannot be written shows an error
  instead of "Saved".
- **Scan & Track and Racks:** a new unit whose barcode gives only a serial number is saved as
  a switch (change its type if it is something else). A board part number (900-…, 699-…)
  read as the serial number is not a switch, and neither is a unit with its own name or a
  server model.

---

## v2.46.7 — 2026-11-09 — One unit slot per floor and per storage shelf

### Changed
- **Racks:** every floor of a rack now has one unit slot (it was 2), and every storage
  shelf has one slot (it was 3), as the lab keeps one unit per floor and per shelf. The
  slot is drawn even when the floor is empty. When a floor holds more than one unit, the
  slot shows the first one and a small "+N" button opens the rest; the floor does not grow.

### Fixed
- Moving a cooling unit onto a floor that already holds a unit now opens that floor's
  "+N" list and puts the focus on the moved unit, instead of losing the focus.

---

## v2.46.6 — 2026-11-08 — Admin can remove a server (OPT) from the lab and restore it

### Added
- **Remove from lab (Admin only):** in a server's details or its Edit panel. A preview
  shows what changes before you confirm: its rack position, switch and owner are cleared,
  its ping check is paused (history kept), other servers keep their shelf, and the
  equipment beside it and the PDU/KVM labels stay as they are. An optional reason is
  recorded with who removed it and when. An Undo button appears right after.
- The removed server disappears from Racks, monitoring, the lab display (including
  consoles in use), owners, Locations, SSH and the 3D twin.
- **Admin > Removed servers:** the list of removed servers with who, when and why, and a
  Restore button that brings a server back and resumes its ping check if it was running.
  A change made meanwhile in another session is refused and the list reloads, instead
  of being overwritten.

---

## v2.46.5 — 2026-11-08 — Serial numbers: export every SN, import product name and P/N, mark switches

### Added
- **Scan & Track > Serial numbers:** export every unit that has a serial number or barcode
  (JSON or CSV, switches first), then paste back the looked-up product name and part
  number (for example from webpe SN analysis). A preview shows what would change per SN
  (updated, unchanged, not found, ambiguous) before anything is saved; Apply saves all
  rows together or none, with a history entry on each unit.
- **Unidentified units become switches:** a unit with no type, or "Other" with a generic
  name, is marked as a switch when its SN is looked up. A NIC or adapter (by its name or
  MCX / BlueField part number), and any unit with its own type, keeps its type, and the
  preview says why.
- A product name replaces only a generic name (the code itself or "Unit"); a name someone
  typed is kept.
- `tools/webpe-sync/sync.cjs`: a laptop tool that looks every lab SN up on webpe and
  saves name, P/N and model, using the owner's own signed-in browser sessions.

---

## v2.46.4 — 2026-11-08 — One fixed template for every rack floor and shelf

### Changed
- **Every rack floor is one box of the same size**, filled or empty, in every rack card
  and (larger) in the rack detail, so floors line up across a row of racks. Each floor
  has fixed places: the floor number and "+", the server in two lines (name, state,
  watts, then KVM / SSH / power, owner, KVM port, switch and PDU feeds), and a row of
  unit slots with labelled **Name / P/N / S/N** fields that are drawn even when empty.
  More units than slots show a "+N" chip that opens the rest; search reaches a unit
  behind it.
- **Storage racks:** each of the 16 shelves is one row of the same labelled slots. The
  unit type is the colour of the slot's edge (switch blue, UPS green, other grey), so
  the name has the whole line. Long names and part numbers are cut in the middle so
  "... 1" and "... 2" stay apart.
- **Rack detail:** wider shelves card with P/N and S/N columns; the phone list shows the
  P/N and S/N of every unit.

### Fixed
- **Lab display:** the lab name in the top bar is drawn slightly smaller instead of being
  cut with "…" when a long date and the role badge leave it less room.

---

## v2.46.3 — 2026-11-03 — Scanning a product: the code is its serial number, the name is the product

### Changed
- **Scanning a unit fills the Serial number with the scanned code**, and the unit's Name
  is the product, not the code: the model on the label, or the product named by the part
  number (for example "ConnectX-7 NIC", "Spectrum SN2700 switch", "Quantum-2 QM9700
  switch"), or else the unit type. Rescanning a unit registered earlier fills its empty
  serial number and keeps its name. A barcode that only names the product (a part number
  or GTIN alone) is still refused, because many units share it.

---

## v2.46.2 — 2026-11-03 — Every storage rack has 16 shelves

### Fixed
- **Every storage rack has 16 shelves**, not only Main storage: a rack whose type is
  Storage now shows shelves 1-16 (empty ones too), one simple list per shelf without the
  server-beside-unit columns, and its "+", scan, cooling and shelf choices offer shelves
  1-16. Anything saved above shelf 16 is listed under "Other", nothing is lost.

---

## v2.46.1 — 2026-11-03 — Main storage has 16 shelves; safer scan Undo; lab screen fixes

### Changed
- **Main storage is a 16-shelf storage unit.** Its card and detail always show shelves
  1-16, each shelf one simple list of everything on it (no server-beside-unit columns),
  with one "+" per shelf to scan a unit onto it. Equipment, servers, scans and cooling
  units can be placed on a shelf (or on the whole storage unit). Anything saved earlier
  above shelf 16 is listed under "Other · not on shelves 1-16", nothing is lost.

### Fixed
- **Scan Undo never removes someone else's work:** if the unit was changed after the
  scan (name, type, notes or any detail), Undo leaves it and says so. A label whose
  serial number or MAC contradicts the unit it found is refused, a lookup that races
  another session's change is redone, and the camera turns off when the scan box is
  closed while it is still starting.
- **Lab entrance screen:** long names shrink again when a badge or another entry takes
  room beside them; a stuck server no longer piles up requests (they are cancelled);
  a server fed by two PDUs counts as on when either feed is on (also on the Racks page).
- Faster save of the equipment list with many units; the session-ending endpoints are
  covered by the reviewed permission list.

---

## v2.46.0 — 2026-11-03 — Scanned units keep serial, part number, model and MAC; cooling on floors 1-4

### Added
- **Scanning a unit keeps its details.** The serial number, part number, model and MAC
  address read from a barcode are now saved as separate fields of the unit and shown in
  the unit's panel (Operator and up can edit them; Viewers see them read-only). Scanning
  a unit that is already registered only fills the details it does not have yet, and
  Undo removes exactly those. A serial number or MAC address (in any spelling) that
  already belongs to another unit is refused, and the panel says which field is taken.

### Changed
- **Cooling units sit on floors 1-4**, like servers and units: the cooling dialog offers
  Floor 1-4 (with what is on each floor) instead of shelves 1-42, and a cooling unit can
  only be dragged onto a floor. A cooling unit saved earlier on a U outside floors 1-4
  stays where it is until you choose a floor, and the dialog says so.
- **Lab entrance screen:** a long alarm title, rack name or maintenance reason first gets
  a slightly smaller font (never below the readable minimum) before it is shortened
  with "…", so names such as "gpu-node-114-bmc: network reachability" show in full.

---

## v2.45.2 — 2026-11-01 — Lab entrance screen readable on a 24-inch monitor

### Changed
- **Lab entrance TV screen is sized for a 24-inch monitor** read from the door. All
  text is much larger (smallest text 32 px at 1920x1080, alarm titles 40 px, status
  words 36 px, big numbers 80 px) and the screen scales evenly at 1536x864, 1920x1200
  and 2560x1440. Racks and Attention share the middle of the screen; "Working now" and
  "Recent" are one line each along the bottom. Text never overlaps or wraps; a long
  name or maintenance reason is shortened with "…" (Hebrew keeps its first words), and
  every Attention page is full, with "+N more" matching the pager.

---

## v2.45.1 — 2026-11-01 — SSH buttons no longer grey out at random

### Fixed
- The SSH button of some servers kept turning grey for a minute and coming back. A
  slow or briefly failing name lookup on the VM was remembered for a minute; the page
  now keeps the server's last good address through it and retries a failed lookup
  after 10 seconds. Opening a terminal still looks the address up fresh.

---

## v2.45.0 — 2026-11-01 — Scan a barcode to add a unit, lab entrance TV screen, stay signed in

### Added
- **Add a unit to a floor in one scan.** A "+" under every floor number of a rack (and
  "Scan barcode" in the server details, the server edit panel and "+ Equipment") opens
  a scan box for that floor. Scan the unit's barcode with a USB scanner (or the camera
  where the browser supports it) and it is saved there at once, beside the server:
  the serial, part number (type and name), GS1 and QR labels are read for you. A code
  that is already registered moves that unit instead of adding a second one. Every
  scan has an Undo, and you can scan many units in a row.
- **Lab entrance TV screen** (header → "Lab display (TV)"): a read-only screen made to
  be read from the door — servers on, power, PDUs, ping, alarms, maintenance (who and
  why), who is working now and the racks. A large "NOT LIVE" banner shows when the data
  stops updating; colours are colour-blind safe with words and symbols; Hebrew names
  and reasons display correctly; alarms stay on every page. Use a Viewer account on
  the TV.
- **Stay signed in.** "Keep me signed in" (ticked by default) keeps you signed in for
  a year, renewed while you use the site. Admins can end a user's sessions (Admin →
  Users → "End sessions"), and you can sign out your other browsers from Account.

### Notes
- The site still runs over plain HTTP, so a session cookie can be read on the lab
  network; set up HTTPS and `ACCOUNTS_SECURE_COOKIE=true` when possible.

---

## v2.44.1 — 2026-10-28 — SSH goes exactly where it was checked

### Security
- The SSH button connects to the exact address that passed the lab-network check, so a
  DNS change or a `HostName` / proxy line in the VM's SSH config cannot send it
  elsewhere. The VM's SSH settings for that server (keys, agent) still apply.
- An SSH terminal never leaves a shared background connection (ControlMaster) running
  after it closes.

---

## v2.44.0 — 2026-10-26 — SSH like typing ssh on the VM, four floors per rack

### Added
- **SSH works the same way as typing `ssh root@<server>` on the VM.** The SSH button
  now runs the VM's own `ssh` command, so it signs in with the same keys, agent and
  SSH config as the VM account (for example `~/.ssh/developer_key`). Every lab server
  is open with zero clicks: no Admin approval, no key install, no password and no
  host-key confirmation. Existing setups switch to this automatically. An Admin can
  still turn SSH off for one server, or pick another key source in Admin → SSH.
- **Four floors per rack.** Each rack card shows floors 1–4, top to bottom. An empty
  floor is one compact "Free" slot, and the long list of empty shelves is gone.
  Cooling units and equipment on a floor sit beside the server, not under it, at the
  same height as the server line; on a
  phone they wrap under the server inside the same floor.

### Security
- SSH goes only to servers inside the lab networks: around the saved PDU and KVM
  addresses, plus `SSH_ALLOWED_NETWORKS`. Ping Monitor targets no longer widen these
  networks. The `ssh` command runs without a shell, never asks for a password and
  forwards nothing (no agent, X11 or ports). It gets none of Lab Manager's secrets.

### Changed
- The "Empty shelves" toggle is gone, because every floor is always shown. Anything
  saved on a shelf above 4 appears under "Other · not on floors 1–4".

---

## v2.43.1 — 2026-10-26 — Rename a server everywhere at once, 20 more fixes

### Added
- **Rename a server everywhere at once.** Changing a server's name on the PDU, KVM or
  PDU–KVM mapping page now asks "Rename OPT45 to OPT46?" and shows exactly what
  follows the name: every PDU outlet (both feeds), the KVM port, the rack position,
  the ping monitor and the owner. "Rename everywhere" keeps every port and position
  and changes only the name (also on the PDU itself); "Only this outlet/port" changes
  one port. Typing the name of another existing server still assigns that server to
  the port without asking.

### Fixed
- Renaming one feed of a server renames all its feeds, its monitor, owner and rack
  position together; a default port name can no longer be "renamed" on every PDU.
- A PDU's status no longer shows the previous PDU for a while after its address
  changes; one malformed inlet reading no longer marks the whole PDU unreachable.
- A KVM whose REST address answers with a web page, or reports one port without a
  name, is no longer shown as unreachable.
- KVM console pages: redirects with a body, "303 See Other", stylesheet links and
  Latin-1 pages now work through the site.
- Equipment and layout saves refuse NaN/Infinity instead of breaking the page; a
  forced password change cannot reuse the temporary password; the alert state no
  longer stores a hash of the device password; a PXE install that may already have
  started cannot be cancelled into a second install; and smaller fixes in the CSV
  export, monitoring and the rack view.

---

## v2.43.0 — 2026-10-26 — New 3D Digital Twin, one row per server, SSH keys from the VM's SSH config

### Added
- **The redesigned 3D Digital Twin.** A top bar with search ("/"), Overview / Rack
  front / Aisle / Top views, Layers and "Color by: Health", a live badge with the data
  age and an issues badge; a rack bar grouped by row with a health dot per rack; a
  left panel with Issues (click to fly to the problem), Racks and Data quality; a
  health legend; a Rack front view with shelves, servers as tiles and Free slots,
  previous/next rack; a server drawer with Power, Ping, Owner and Console, Open
  console and Power…, location and connections; a power dialog that names the
  server, PDU, outlet, current state, feeds and console; and a phone layout with a
  bottom sheet. Power and console still work only for live DCIM mappings and always
  ask first.
- **SSH uses the keys named in the VM account's SSH config** (`IdentityFile` lines
  only — nothing else from that file is used), before the default key files.

### Changed
- **Racks: one organised row per server on every shelf.** Each server has its own
  row with aligned columns: state and power, PDU feeds (amber when they disagree),
  KVM port, owner, address, and KVM / SSH / power on the right. Several servers on a
  shelf stack under one shelf number; on phones a row wraps into two lines.
- **The lab assistant stays hidden** until a language model is connected (Admin →
  AI assistant) or assistant actions are turned on.

---

## v2.42.2 — 2026-10-25 — SSH works like `ssh root@server` on the VM

### Changed
- **SSH signs in like the VM's own shell.** The terminal now uses the SSH keys of the
  VM account that runs Lab Manager (the same keys `ssh root@optn118` uses on the VM),
  then the Lab Manager key — no password and nothing to install on servers that the
  VM already reaches. Admin → SSH shows which keys are used and can switch back to
  "Only the Lab Manager key". Graphical forwarding (`-X`) is not available in a
  browser terminal.
- **The terminal opens connected.** Clicking SSH opens the terminal and connects at
  once; "Reconnect" after a close.
- **One click for every server.** Admin → SSH → "Allow every server with an
  address" allows all servers whose address the VM can find; servers without one are
  listed with the reason. A server added later, or whose address changed, waits for
  one more click on "Check addresses again". A server an Admin turned off stays off,
  also under any other name for the same address.
- **Clear failure messages:** "did not answer", "port 22 is closed", "did not accept
  the keys", and more, instead of one generic message.

---

## v2.42.1 — 2026-10-25 — Polished unit tiles on every rack shelf

### Changed
- **Racks: every unit on a shelf is a clean tile.** A coloured stripe shows its state
  at a glance (green on, grey off, amber when only some feeds are on, purple in
  maintenance, dashed grey when unknown or unreachable); the name is clear, with the
  state, power draw and owner below it; power, KVM and SSH sit in one tidy row on the
  right. Equipment shows a type chip, and empty shelves are dashed "Free" slots.
- **A nicer power switch:** a pill toggle with ON/OFF inside, a smooth knob, an amber
  "Mixed" state for split feeds, a dashed look when the state is unknown, a spinner
  while a request runs, and a clear focus ring. Same confirmation as before.

---

## v2.42.0 — 2026-10-25 — New Racks page: power without Edit mode, cooling units you can always bring back

### Added
- **Power from the Racks page without Edit mode.** Every server row has an ON/OFF
  switch for Operators and Admins. Off and Cycle always ask first in a dialog that
  names the server, PDU, outlet and the change; a server with two power supplies
  switches both by default ("Only this feed" for one). A switch that cannot be used
  says why: PDU unreachable, unknown state, maintenance, protected outlet, or a
  request already running. A double click switches once. Viewers see no switches.
- **Cooling units panel.** Every chiller is listed, including units not on a shelf
  ("Not on a shelf" on their rack's card) and units without a rack ("Needs a rack").
  Place, move and take a unit off a shelf from a dialog (keyboard and touch friendly)
  or by dragging in Edit mode; every change has Undo, and "Change history" brings back
  any earlier version or a single unit. No action deletes a unit. Two units on one
  shelf are both drawn.
- **KVM and SSH on every server row,** in the rack cards, the rack table, the phone
  list and the server dialog.

### Changed
- **The Racks page is reorganised.** Summary tiles (draw, servers on, racks, what
  needs attention) with shortcuts; a toolbar that stays on top with search (servers,
  owners, switches, equipment, cooling units), filters (Off, No reading,
  Maintenance), jump to rack, show empty shelves, collapse/expand all. Rack cards
  show status, maintenance and a load bar and fold runs of empty shelves. On phones
  cards start collapsed and the rack detail opens as a list. The detail table is in
  U order, a failed load shows a banner with Retry, and opening a rack updates the
  address so Back works.

### Fixed
- Saving equipment after a "changed in another session" warning no longer
  overwrites the other session's barcode or location; U slots are checked; equipment
  reloads on its own; non-server labels are not counted; servers on storage shelves
  are drawn; automatically placed U numbers are marked as such.

---

## v2.41.4 — 2026-10-22 — Old installer backups are cleaned up automatically

### Changed
- The VM's auto-updater now removes old installer backups on its own, so a full disk
  can no longer stop updates (as happened today). It always keeps the newest 8
  backups and every backup from the last 7 days (up to 12), never touches the backup
  of the running version, and logs each removal. `vm-auto-update.py prune --dry-run`
  shows what it would remove.

---

## v2.41.3 — 2026-10-22 — Approving SSH servers no longer fails on one unknown address

### Fixed
- **Admin → SSH:** saving the server approvals no longer fails as a whole when one
  server has no address the VM can find ("SSH target could not be resolved safely").
  The other servers are approved, and the page lists the skipped ones and why —
  usually a server known only by its name: give it its IP address in Ping Monitor,
  then approve it again.

---

## v2.41.2 — 2026-10-22 — 41 more fixes from the full site check

### Fixed
- **Devices:** two PDUs or KVMs can no longer share one address, and a device needs
  a name. The device list reloads on its own, and the Alerts count includes offline
  KVMs.
- **Locations:** moves and swaps no longer renumber other servers in the rack, the
  preview shows the U, and "Clear location" names the rack and U that are kept.
- **PDU–KVM mapping:** asks before taking a KVM port another server uses, refuses a
  save based on stale data, keeps links visible when a KVM is unavailable, shows
  partial saves honestly, and fits a phone screen.
- **Scan:** scans in quick succession are queued instead of lost or cut, a failed
  scan is cleared, and a Viewer is never asked to act.
- **KVM consoles:** each console holds its own lease end to end (pages, 3D Twin and
  assistant), "Mark KVM free" lists the in-use ports and asks first, and the phone's
  Back button behaves.
- **Accounts:** role and status changes ask for confirmation, open tabs stay in step
  after a sign-in change, an ended session is explained without losing your input,
  and successful sign-ins no longer count against the sign-in limit.
- **Ping Monitor:** the side panel stays on screen, keyboard focus is visible, a
  concurrent edit no longer discards your draft, and renaming an engineer no longer
  reactivates a deactivated one.
- **Equipment:** U slots must be whole numbers 0–42, and a whole-list save keeps
  linked barcodes.
- **Maintenance:** the shutdown dialog warns about outlets in an unknown or cycling
  state.
- **Remote install:** the run limit is enforced before a draft is created, and a
  failed simulated job offers no console takeover.
- **Connections export:** shows KVM ports right after a restart.

---

## v2.41.1 — 2026-10-22 — 26 fixes from the full site check

### Fixed
- **KVM:** two people on the same KVM port no longer free it for each other — each
  console holds its own lease and the port stays IN USE until the last one closes.
  The inline console behaves like a dialog, and a console replaced by another one
  frees its port. The LX II banner text is accurate.
- **PDU and KVM pages:** your unsaved label edits survive a "changed in another
  session" conflict (merged with the latest labels), the port IN USE mark shows at
  once, a Viewer sees why buttons are disabled, and "Turn on all" no longer does
  nothing silently.
- **Add device:** a double click creates one device, not two; only lab racks are
  offered; blank or space-padded names are refused or trimmed.
- **Locations:** "Clear location" says exactly what is kept, the swap boxes of the
  move and the place dialogs are separate, a same-rack move without a slot keeps
  the U, and a move that changes nothing is not counted as an update.
- **Lab assistant panel:** fits short phone screens in landscape, closes when a link
  opens a page on a tablet, a Viewer's draft is read-only, and the phone sheet is a
  proper dialog (the action confirm dialog keeps keyboard focus).
- **Remote install:** search no longer hides an armed selection, an abandoned draft
  is released, the run limit is shown, and failure texts say what really happened.
- **Connections:** refreshes on its own, searches only the columns you can see, and
  shows Hebrew names in the right direction.

---

## v2.41.0 — 2026-10-22 — SSH to every server from the browser

### Added
- **SSH terminal in the browser.** An **SSH** button next to every server (Racks,
  Inventory, Locations, Connections and the PDU–KVM mapping) opens a terminal to that
  server in a new tab, using one SSH key that lives on the VM. Operators and Admins
  only. **Admin → SSH**: create the VM key, see the exact `authorized_keys` line for
  each approved server (it only accepts the VM's address), approve servers, confirm
  each server's host key once, replace the key, and end open sessions. Every session
  is recorded (who, which server, when; never what was typed). See
  docs/ssh-terminal.md. Off until `SSH_ALLOW_INSECURE_TRANSPORT=true` is set in
  `.env`, because the site runs over plain HTTP.
- **Racks:** each server now has KVM and SSH buttons together.

---

## v2.40.1 — 2026-10-22 — Racks follow the dashboard, KVM button on every server

### Fixed
- **Racks now follow the dashboard.** The Racks page used the outlet names it had
  loaded when the page opened, and could keep showing a server where it used to be.
  It now uses the same live names as the dashboard, and reloads names and the rack
  layout on the dashboard's refresh interval (and when you come back to the tab),
  so moves and renames made in Locations, the 3D Twin, the assistant or another
  session appear without reloading the page. Nothing reloads while you are editing.

### Added
- **KVM button on every server in Racks.** Each server row in the rack diagram and
  in the rack's table has a **KVM** button that opens that server's console
  directly (Operator and Admin).

---

## v2.40.0 — 2026-10-22 — Active lab assistant, port names written to the PDUs, API key page

### Added
- **The lab assistant can act — after you confirm.** Ask it in Hebrew or English to
  turn a server, rack, PDU or the whole lab off or on, to reset a server (power
  cycle, then open its KVM console), or to swap, move or clear server locations.
  The assistant only proposes: every action shows the exact outlets or ports it
  will change, and runs only when you confirm (power actions also ask for your
  password and a confirmation phrase). Outlets listed in POWER_PROTECTED_OUTLETS
  are never switched off. Off by default: set `ASSISTANT_ACTIONS_ENABLED=true` in
  `.env` and restart (see docs/assistant-actions.md). Needs user accounts.
- **Port names are written to the PDUs themselves.** When you save outlet names on
  the site, the same names are written to the PDU's own web interface (names only,
  never power or any other setting; the PDU is read back to confirm). Each outlet
  shows a small status mark (synced, pending, failed), and the PDU page has a
  **Device names** panel that compares the site with the PDU and writes the
  differences you select. Clearing a name on the site resets the PDU's name to its
  default. KVM port names are not written yet (the lab's KVM models have no
  documented way to rename ports). `DEVICE_NAME_SYNC=manual` turns off the
  automatic write (the panel still works), `off` turns all writes off.
- **Admin → AI assistant:** paste the Anthropic API key in the browser instead of
  editing `.env` on the VM. The key is tested before it is saved, stored encrypted,
  shown only as its last 4 characters, and used within a few seconds without a
  restart. Admins only; saving or removing it asks for your password.

### Fixed
- A power cycle re-checks every outlet under the PDU locks and refuses, switching
  nothing, if an outlet changed since the proposal.
- A lab or rack shutdown stops before the next PDU whenever a PDU stops answering,
  even if its outlets were already off.
- The assistant's focus moves into its panel at once, so Escape is never lost on
  the 3D Twin page.
- 3D Digital Twin: a click right after a live refresh no longer misses the
  equipment under the pointer.

### Changed
- The VM installer's package check never installs anything, and pip ignores every
  pip configuration file on the VM, so only the fixed package index is used.

---

## v2.39.6 — 2026-10-21 — 3D Digital Twin: clearer moves and keyboard search

### Fixed
- The move banner no longer covers the toolbar buttons or the Attention list; it
  sits just under the toolbar and its destination list fits the screen.
- An unreachable PDU shows its real number of outlets (from Lab Manager or what it
  last reported) with an unknown state, instead of always 24. Its outlet menu
  refuses power actions, like the PDU page.
- Search results: the arrow keys move through them, Enter selects, Escape closes.
  The Zone and Setup lists show a focus ring.
- On the 3D Twin page the lab assistant button sits in the page title row, so it
  never covers the twin's panels; other pages keep it in the corner.

---

## v2.39.5 — 2026-10-21 — Safer 3D Digital Twin and automatic package install

### Fixed
- **3D Digital Twin — power and console are safe.** Power and console buttons work
  only for servers that are in the live DCIM mappings; a server that is not shows
  "Not in live DCIM — power disabled" and a stale PDU is marked "(stale)". Every
  power confirmation names the server, PDU, outlet and the new state.
- **3D Digital Twin — moves ask first.** Moving a server always shows where it is
  going (rack, shelf and U). Moving onto an occupied shelf offers **Swap places**
  or **Cancel** instead of pushing the other servers down; Cancel writes nothing.
- The rack bar now flies to the chosen rack without hiding it behind the opposite
  row, and one tap can no longer save a move to the wrong rack.
- Moving works while a search is active, and the Attention panel no longer covers
  the target rack's top shelf during a move.
- Search: an exact name (for example "OPT11") is selected first; owner names are
  found again.
- A blocked KVM pop-up no longer reports success; the console opens inside the
  twin and closing it frees the port.
- Zone names sit on their floor areas again; labels and notes are shown as plain
  text.
- Rack moves from the twin and from Locations can no longer overwrite each other:
  a save based on an older layout is refused and asks you to reload.
- The DCIM rack rows skip the same non-server labels as the 3D twin (PDU, KVM
  power, spare, free and similar).

### Changed
- The VM installer now adds any missing Python package the site needs (such as
  the AI assistant's), without changing packages that are already installed. A
  failed download never stops the update.

---

## v2.39.4 — 2026-10-21 — Locations (move and swap servers) and Export CSV

### Added
- **Admin → Locations.** One row per server: rack, U slot, PDU outlets and KVM
  port. **Move…** sends a server to another server's location (the two swap by
  default; untick "Swap" to leave the other server unplaced) or to empty
  outlets and ports, with an optional rack and U. Every move shows the exact
  list of changes first (each port before → after, positions, servers left
  unplaced) and applies only what was previewed; if anything changed in the
  meantime, it asks you to preview again. Monitors and owners stay with the
  server. **Clear location** removes a server from all its PDU outlets and KVM
  ports and keeps its rack position.
- **Admin → Connections** and an **Export CSV** button (also on Locations): every
  server with rack, U slot, server address, owner, ping state, PDU outlets and
  KVM ports, ready to send. Operator role and up, because it lists addresses.

### Fixed
- Editing labels on a PDU or KVM page can no longer wipe the device's other
  saved labels when the page had not finished loading.
- A cleared port keeps its default name even when the name came only from the
  device itself.
- Moving a server to new ports keeps its rack and U unless you choose new ones.
- A move that fails half way puts everything back, and says so honestly if it
  could not.

---

## v2.39.3 — 2026-10-20 — Clear a mapping on the PDU–KVM page

### Added
- **Clear button in Admin → PDU–KVM mapping.** Every outlet assigned to a
  server has a Clear button next to Edit. After a confirmation that names the
  exact ports, it removes the server from that PDU outlet and from its linked
  KVM port, and changes nothing else.

### Fixed
- A cleared port keeps its default name ("Outlet 7" / "Port 7"), so a name
  stored on the PDU or KVM itself cannot reappear after clearing.
- The Assigned / Empty counts and filters on that page treat default names as
  empty.

---

## v2.39.2 — 2026-10-20 — QR codes on location labels

### Added
- **QR codes on printed location labels.** Every shelf, whole-rack and
  main-storage label from Scan & Track → Print location labels now carries a
  square QR code next to the existing barcode. Both hold exactly the same value,
  so a 2D scanner reading the QR and a 1D scanner reading the barcode type the
  same text into the scan field and go through the same checks.

### Notes
- An A4 page now holds 8 labels instead of 12, because the barcode keeps its
  full width below the QR.
- Reading the QR needs a 2D imager scanner; 1D laser scanners keep using the
  barcode.

---

## v2.39.1 — 2026-10-20 — Port label edits change only that port

### Fixed
- **Editing a port label no longer renames the server everywhere.** Writing a
  new name on a PDU outlet or KVM port (Power and Consoles pages) used to be
  treated as a rename: the old name was replaced on every other PDU and KVM,
  in the rack positions, and in the monitor and owner records. Moving a server
  to another port therefore renamed the server that used to be there. Now only
  the edited port changes. Renaming a server on purpose still works by editing
  its name in the Racks view (edit mode).

### Notes
- To repair labels changed by the old behaviour, use Admin → PDU–KVM mapping:
  each edit there changes only that outlet and its KVM port.

---

## v2.39.0 — 2026-10-20 — AI lab assistant and remote PXE install (off by default)

### Added
- **Remote install** for Operator and Admin accounts. Choose a computer from its
  live KVM port label, reboot it, pick the network boot entry and the install
  profile, and review the `inst.repo` / `inst.ks` host change before the
  installer starts. Reboot and install each ask for the operator password.
  If an install may already have started, that computer stays blocked until an
  Admin acknowledges it. Leaving the page cancels a job that was never started,
  so it does not keep the computer blocked.
- With `PXE_DRIVER=raritan`, an allowlisted computer is driven through its
  Raritan JavaScript console. That path stays unavailable until the console
  browser and a screen reader are installed, and it does not send the install
  key unless the edited line on screen matches the review.

### Changed
- With user accounts enabled, the 3D twin's lab data needs a signed-in session.
  Without one, the twin shows "Sign in required" with a link to Lab Manager, so
  a wall screen showing the twin must stay signed in (a Viewer account is enough).
- With user accounts enabled, replacing all owners at once (`PUT /api/opt-owners`)
  is Admin-only. Setting the owner of a single asset, which the app and the twin
  use, is unchanged.
- Without user accounts (shared site password), wrong passwords are limited
  per client address: after 10 in 5 minutes the site answers "Too many attempts.
  Try again in five minutes." until the window ends. Correct passwords do not
  count.
- A device address must be a single IP address or DNS host name, without
  `http://`, a port, a path, quotes or spaces. A saved address that is not
  changed never blocks other edits of the device.
- Saving PDU or KVM port labels no longer overwrites labels that someone else
  saved in the meantime. The save is refused with "Port labels on this device
  were changed in another session. Reload and try again." Label values must be
  text, and new label keys must be port numbers.
- The main tab bar keeps the current tab in view, fades the edge that hides
  more tabs, and scrolls sideways with the mouse wheel. Tabs are more compact on
  screens up to 1600 px wide.

### Fixed
- Outlet power errors showed raw server output such as `409: {"detail": …}`.
  They now show the server's message.
- 3D twin: moving equipment could overwrite layout changes saved meanwhile in
  another session, and a failed save could still say "saved in Lab Manager".
  A move now starts from the latest saved layout and shows the server's message
  when it fails.
- 3D twin: text from the saved twin data and rack item IDs could run script in
  the page. It is now always shown as plain text.
- 3D twin: after a session expired, the twin kept showing "Live" with frozen
  data. It now shows "Signed out", stops polling, and reconnects after sign-in.
- 3D twin: a KVM that answers but fails to sign in was shown as active. It now
  shows the sign-in error and appears under Attention.
- 3D twin: owners of live Lab Manager equipment could not be changed in the
  twin, and rack items showed no owner. The twin now shows and saves owners in
  Lab Manager.
- 3D twin: Power On and Cycle stayed available for outlets of a PDU in
  maintenance, and power errors showed raw server output. They are now disabled
  with the reason, and errors show the server's message.
- 3D twin: Viewer accounts saw outlet power buttons, could change the rack
  mapping locally, and saw a "Save to server" button that the server refuses.
  These controls are now hidden for Viewers.
- 3D twin: unsaved input in the editor was lost when live data refreshed, and
  the kiosk Attention list jumped back to the top on every refresh.
- KVM console: requests forwarded to the KVM no longer include Lab Manager's own
  sign-in, CSRF or forwarding headers, and device values written into the
  console page are encoded so they cannot run script.
- A CSRF header with non-ASCII characters caused a server error. It is now
  refused with 403.
- Invalid requests (HTTP 422) repeated the submitted values, such as a
  password, in the error response. They no longer do.
- The sign-in screen showed a broken NVIDIA logo. The logo is now part of the
  app.
- A PDU whose reading was waiting for a background refresh showed its outlet
  labels from before the last label change. Current labels now show at once.
- Ping Monitor: with monitoring turned off in the server configuration, the
  page now says so and asks for a lab administrator instead of showing a
  generic error. Hebrew settings labels read right to left.
- Users: an error in the Add user dialog showed twice. It now shows only in the
  dialog.
- The inline KVM console now moves keyboard focus to its Close button when it
  opens.
- PDU maintenance log: a reason in Hebrew no longer reorders the rest of the
  line.
- Stopping or restarting Lab Manager now also stops remote-install jobs and
  closes their consoles.

### Notes
- The lab assistant runs in demo mode until an Anthropic API key
  (`ASSISTANT_ANTHROPIC_API_KEY`) is set in the server's `.env` and the service
  is restarted.
- Remote install stays off until `PXE_ENABLED` is set. The default driver is
  simulated and does not open a KVM, switch a PDU outlet, or reboot a computer.
- The live KVM regression tests in `backend/tests/test_kvm_regression.py` run
  only when `DCIM_LIVE_KVM_TESTS=1` and `DCIM_TEST_BASE_URL` are set. They no
  longer read `.env` or assume `localhost:8000`.

### AI lab assistant
- **Lab assistant**: a Hebrew (right-to-left) chat panel for every role,
  Viewer included. Ask about equipment status, power, consoles, owners,
  maintenance and the rack layout, or what switching something off would affect.
- The assistant only reads lab data. Its tools are read-only: it never switches
  power, opens a console or changes a setting. Each answer lists the sources it
  used.
- Without an Anthropic API key, or with the language model turned off, it
  answers in a clearly labelled demo mode ("מצב הדגמה — ללא מודל שפה") built
  from the real lab data by fixed rules. The key stays on the server
  (`ASSISTANT_ANTHROPIC_API_KEY`, see `.env.assistant.example`) and is never
  sent to the browser or written to logs. A site with no user accounts and no
  shared password stays in demo mode unless `ASSISTANT_ALLOW_OPEN_LLM` is set.
- Work items: the assistant drafts a task from an answer; Operator and Admin
  accounts edit it and save it to the team's list.
- Voice: dictate a question and have answers read aloud, in browsers that
  support speech.
- Questions are limited per user (per minute and per hour), language-model
  questions have a daily cap for the whole site, and only a few questions are
  answered at the same time.
- Remote install (PXE) stays off by default: `PXE_ENABLED` is false and the
  driver is the simulated one unless the server's `.env` changes them.

---

## v2.38.0 — 2026-10-19 — Automatic VM updates and public version check

### Added
- The VM can install every new commit of `feat/lab-manager-v3-accounts` by
  itself. After this release is installed, a one-time command on the VM,
  `backend/.venv/bin/python scripts/vm-auto-update.py install`, adds a
  crontab line that checks GitHub every 2 minutes. A new commit is installed
  with the same installer as the manual runbook, keeping user accounts on when
  they are on now, usually within about 5 minutes of a push. Every install
  restarts the site once.
- A failed update is retried after 30 minutes, at most 3 times, then skipped
  until a newer commit appears. If a failed attempt leaves down a site that was
  up before, it is started again. Nothing is installed in the first 5 minutes
  after a boot or with less than 1 GiB free.
- `vm-auto-update.py status` shows the installed and the newest commit, the
  last result and the size of the installer backups; `remove` deletes only its
  own crontab line. Logs and state are kept in `.monitor-backups/auto-update/`.
  See section 9 of `docs/vm-runbook.md`.

### Changed
- `GET /api/version` no longer needs a sign-in when user accounts are on, so a
  release can be confirmed without signing in. It shows only the installed
  version (on the VM, the first 7 characters of the installed commit). Every
  other page and API, and any other method on this address, still needs a
  session.

### Notes
- Once automatic updates are on, anyone who can push to
  `feat/lab-manager-v3-accounts` can run code on the VM within minutes. Turn
  on GitHub branch protection for this branch (owner action).
- Run `install` as the normal user, never as root, from a shell that exports
  no application settings; they belong in `.env`.

---

## v2.37.2 — 2026-10-14 — KVM console in browsers that opened it before

### Fixed
- The KVM console could stay white after updating, because the browser kept
  the broken copy of the KVM's scripts from the earlier version. The KVM sends
  them without cache headers, so browsers reuse them for months. Console pages
  and scripts now load from a new address, are never cached, and the browser's
  "has it changed?" and partial-download requests are no longer passed on to
  the KVM, so the browser always receives a complete, matching script.
- While the KVM reports no picture, the console says that the server's screen
  is probably asleep or off, and that moving the mouse or pressing a key wakes
  it.

---

## v2.37.1 — 2026-10-14 — KVM console fix

### Fixed
- The KVM console opened as a white page. The proxy changed single quotes to
  double quotes inside the KVM's own scripts, which broke jQuery. Rewritten
  links now keep their original quotes.
- With user accounts enabled, the console's live connection (WebSocket) was
  always refused because `ws://` was compared with the browser's `http://`
  origin. Same-site connections are accepted again; other sites are still
  refused.
- With user accounts enabled, the KVM web client's own requests were refused
  for a missing CSRF header that it cannot send. Requests through the KVM
  proxy now need an Operator session and a same-site `Origin` header instead.

---

## v2.37.0 — 2026-10-13 — PDU maintenance mode, KVM fixes and twin daily-tracking view

### Added
- **What's new** window: after an update, each browser shows once the changelog
  sections added since the version it last saw, with a link to the full
  Changelog tab.
- Power tab **Maintenance** column. "Turn off all outlets" puts a PDU in
  maintenance mode. It asks for a reason and the user's password, or the shared
  Lab Manager password in legacy mode, and records which outlets were on.
  "Restore power" switches exactly those outlets back on. Every shutdown,
  restore and wrong-password attempt is kept in a maintenance log, and the last
  15 entries are shown in the column. API: `GET /api/pdus/maintenance`,
  `POST /api/pdus/{id}/maintenance/shutdown`, `POST /api/pdus/{id}/maintenance/restore`.
- While a PDU is in maintenance, outlet on/cycle requests return 409 and are
  disabled in the PDU card and the detail page. Changing its IP or kind, or
  deleting it, also returns 409.
- Wrong maintenance passwords are throttled separately from login
  (10 failures per 5 minutes; 429 with `Retry-After`).
- 3D twin: an **Attention** tab and a kiosk dock list leaks, unreachable PDUs
  and KVMs, high temperature, high rack load, OPTs that are off, in an unknown
  state or missing from the DCIM labels, auto-placed or unplaced items,
  unmapped racks and equipment not scanned for over 30 days, sorted by
  severity. Clicking an entry focuses its rack or item. Identity shows when the
  device was last seen and how many trackers it has. Heat is off by default and
  remembered per browser. Refreshes keep the panel scroll position and any
  open edit.

### Fixed
- Restoring a PDU from maintenance only counts outlets that the PDU reports as
  on. Outlets missing from the status reading stay on the restore list instead
  of ending maintenance mode while still off.
- KVM ports marked in use on LX II and other units without live port status
  no longer lose the mark after two minutes. The mark stays until Mark free
  or expiry.
- A KVM that rejects the saved credentials now reports "Device API
  authentication failed" instead of appearing online with generic ports, and
  stops after the first refused sign-in.
- 3D twin labels, search results and inventory rows escape device names.

### Notes
- Maintenance mode is not a physical lockout. Disconnect power physically
  before hands-on work. Without accounts and without `LAB_MANAGER_PASSWORD`,
  maintenance actions are disabled.

---

## Unreleased — Unknown power readings and VM operations tools

### Added
- `scripts/diagnose-device-api.py`: a read-only VM check per PDU/KVM (DNS,
  route, TCP 443, TLS, HTTPS, proxy environment of the running backend) that
  separates connection failures from slow responses. It sends no credentials
  and makes no device changes. See `docs/device-api-diagnostics.md`.
- `scripts/lab-service.py`: `status` (backend PIDs, version, monitoring and
  alert state, inventory counts), idempotent `start`, safe `restart`, and an
  optional `@reboot` start (`install-boot` / `remove-boot`) that refuses to add
  a second boot mechanism and cannot start a second backend.
- `scripts/alerts-setup.py`: check, configure SMTP from approved values, send
  one test mail and show the relay's reply, enable alerts only after a matching
  successful test, verify the running worker, and an isolated alert simulation.
- `docs/vm-runbook.md`: ordered VM steps for install, diagnosis, SMTP, alerts,
  boot start and before/after inventory comparison.

### Fixed
- Missing or invalid PDU readings are shown as unknown instead of 0 W/V/A.
  Totals that include unknown outlets are marked partial; measured inlet
  current is kept when only outlet watts are incomplete.
- PDU and KVM API failures report fixed failure classes (authentication, HTTP
  status, connection/read/pool timeout, DNS, refused, unreachable, TLS, proxy).
  Device response bodies, RPC messages and raw connection errors are no longer
  returned by the API or included in monitor details and alert emails. The PDU
  sensor debug view returns status codes and numeric samples only.

---

## Unreleased — KVM console launch recovery

### Fixed
- When a browser refuses a new KVM tab, a port click opens the console inside
  the application instead of silently doing nothing. Closing it releases that
  port's in-use marker and keeps the existing application view intact.
- KVM cards and detail pages explain why Viewer accounts cannot open consoles.
  Operator/Admin permissions and saved device connections are unchanged.

---

## v3.1.1 — 2026-10-01

### Added
- Optional email alerts for persistent PDU/KVM API-check failures, with one
  notification per episode and a recovery message. Existing device-check schedules
  remain in use; SMTP configuration is still required to enable delivery.

### Fixed
- Monitor diagnostics distinguish connection, read and connection-pool timeouts.
  Connection failures no longer imply that the device replied too slowly.

---

## v3.1.0 — 2026-10-01

### Added
- An engineer directory seeded with the requested ten names, and Owner selection
  in Inventory, rack editors and the Twin. Admins can add, rename or disable
  engineers; Operators can assign owners. Existing ownership remains preserved.
- Reset View, Fit Lab and Focus Selection controls, with Hebrew navigation hints.

### Fixed
- Twin mouse input now uses the bundled official OrbitControls. Rotation, screen
  pan and bounded zoom share one controller; releasing or cancelling a drag stops
  navigation. Equipment only moves through explicit Edit → Move → destination.
- Monitor names follow inventory changes and can use a saved display alias.
  Server renames preserve monitoring history, port associations and ownership.
- PDU checks have sufficient time for multiple outlet requests and expose safe
  failure details instead of hiding the reason behind Check failed.
- KVM sign-in redirects to the same-origin viewer proxy; its HTTP/WebSocket
  traffic no longer requires opening the device's certificate warning page.

---

## v3.0.0 — 2026-09-30

### Added
- Real accounts with Admin, Operator and Viewer permissions, account settings,
  temporary passwords and user management. Activation reuses the existing site
  password for the first administrator and preserves the existing inventory.
- Optional email alerts for observed network outages and configured PDU inlet
  limits. Delivery remains disabled until SMTP and thresholds are configured.
- The Linux installer can activate accounts, test sign-in before changing the
  running site, and restore the previous login configuration on failure.

### Changed
- Integrated the v3 design into the existing application. Dashboard remains the
  default page; Racks, Inventory, monitoring, console controls and 3D Twin remain
  connected to the real APIs.
- Storage racks appear on Dashboard with their saved equipment. Compute rack
  placeholders do not create additional Dashboard cards for Rack 6 or Rack 7.
- Rack editing is explicit; opening a rack no longer adds cooling assignments.

---

## v2.36.0 — 2026-07-30

### Fixed
- **PDU environmental sensors** — rewrote sensor discovery to use the correct Raritan API path: PDU → `getPeripheralDeviceSlots` → `getConnectedDevice` → `getSensors`; previously used `getSensors` on the PDU root object which returned nothing on G4 firmware. Temperature, humidity, and leak detection now read from DX2 peripheral sensor modules.

### Changed
- **Temperature alert threshold** — 24°C triggers amber warning (was 28°C) across StatsBar and PDU detail panel

---

## v2.35.0 — 2026-07-30

### Fixed
- **PDU sensor crash** — `get_env_sensors()` rewrote to never throw: uses `isinstance` checks on all API responses, catches all exceptions, removed broken `asyncio.sleep(0, result=None)` pattern that crashed PDU status reads
- **Syntax error** — duplicate `finally:` block in `sensors-debug` endpoint removed
- **Temperature alert threshold** — changed from 28°C to 24°C across StatsBar and PduDetail
- **Sensor name matching** — flexible keyword matching (handles `temperature1`, `relativeHumidity`, `leakDetector` etc. across Raritan firmware versions)

### Added
- **Sensor debug endpoint** — `GET /api/pdus/{id}/sensors-debug` (with auth) tries multiple Raritan API methods to discover where environmental sensors are exposed; use `curl -u x:YOUR_SITE_PASSWORD http://localhost:8000/api/pdus/pdu-rack01/sensors-debug` to diagnose

---

## v2.34.0 — 2026-07-30

### Added
- **PDU sensor summary in top bar** — temperature (°C range), humidity (% range), and leak alert now visible in the StatsBar at the top of every page; color-coded amber above 28°C / 70% humidity, red above 35°C; ⚠ Leak pulses red; section hidden when no sensors are connected

### Fixed
- **Chiller save after refresh** — race condition where auto-seed ran before API load and overwrote saved U assignments; added `chillersLoaded` flag so seed only runs after the stored data is confirmed empty
- **Chiller unassign** — clicking ✕ on an assigned chiller now clears only the U slot (returns to pool), not the rack assignment (previously deleted the chiller entirely)

---

## v2.33.0 — 2026-07-30

### Fixed
- **Chiller disconnect** — click ❄ in right column reveals "✕ נתק"; clicking returns chiller to rack pool (u=null, rack kept)

---

## v2.32.0 — 2026-07-30

### Changed
- **Chiller — drag from within rack** — removed external cooling panel entirely; unassigned chillers appear at the bottom of their rack chassis (inside the rack body); drag from there to a specific U-row → chiller gets assigned to that U
- **Chiller right-column** — every OPT row has a right-side slot (14px column) showing ❄ and chiller name when a chiller is assigned to that U; empty slot is invisible unless hovered

---

## v2.31.0 — 2026-07-30

### Changed
- **Chiller always visible** — removed Cooling toggle button; Cooling units panel is always shown at the bottom of the Racks view; no mode switching
- **Chiller styled as OPT** — assigned chiller appears in the rack diagram as a full-height row identical in structure to an OPT row: U-rail, left cyan stripe, snowflake icon, name, "Cooling unit" sub-label
- Unassigned chillers shown with dashed border and "drag to shelf" hint

---

## v2.30.0 — 2026-07-30

### Changed
- **Chiller — U-slot assignment** — drag a chiller card onto a specific row (U-level) in the rack diagram; the ghost label shows "→ U03" while hovering; chiller appears as a cyan ❄ row at exactly that U position in the rack; Cooling panel shows "→ Rack / U03" assignment

---

## v2.29.0 — 2026-07-30

### Changed
- **Chiller — simplified drag** — removed SVG pipe visualization; chillers are now dragged directly onto a rack card to assign; assigned chillers appear as cyan badges in the rack footer; unassign via ✕ button on the chiller card in the Cooling panel
- **Rack cards wider** — grid minimum width 280→340px for more breathing room
- **Owner visible in rack** — each server row now shows the owner name as a purple label directly in the rack diagram, no need to open Inventory

---

## v2.28.0 — 2026-07-30

### Added
- **Chiller / Cooling system** — visual cooling pipe map in Racks view:
  - Toggle "❄ Cooling" button in the rack overview header to enter cooling mode
  - Each rack shows its chiller unit(s) below the rack card (Rack-04 has 2 chillers pre-seeded; all other racks get 1 automatically on first load)
  - **Drag to connect**: hover over a chiller badge and drag to any rack card or specific U-slot row to draw a pipe connection; release to save
  - Connections shown as animated cyan bezier pipe lines with U-slot label
  - Click the red ✕ button on a pipe midpoint to delete the connection
  - Press ESC during drag to cancel
  - Data persisted in `backend/chillers.json` via new `/api/chillers` GET+PUT endpoint

---

## v2.27.0 — 2026-07-29

### Added
- **Amps per rack card** — each rack card in Racks view now shows current draw (A) in the footer next to watts, and in the info line below the rack name; rack detail panel stats grid shows "Current" tile alongside "Power draw"

---

## v2.26.0 — 2026-07-29

### Added
- **Owner / Engineer assignment** — every OPT can have an assigned owner (engineer name):
  - Inventory table: new "Owner" column; click any cell to edit inline with autocomplete from existing names; click away or press Enter to save instantly; shows purple "+ assign" when unset
  - Server edit panel: "Owner / Engineer" field with autocomplete; saves on blur or Enter
  - Stored in `backend/opt_owners.json` via new `/api/opt-owners` GET+PUT endpoint; search in Inventory also filters by owner name
- **Amperage in PDU detail** — the Summary panel now shows "Current (A)" row alongside Total draw when inlet voltage is available
- **Changelog fix** — fixed path bug that caused Changelog tab to show "not found"

---

## v2.25.0 — 2026-07-29

### Added
- **PDU environmental sensors** — temperature, humidity, and leak detection from Raritan PDUs shown in UI for PDUs with sensors; hidden when none connected
  - PduCard footer: compact badges (🌡 temp, 💧 humidity, ⚠ Leak)
  - PduDetail sidebar: "Environment" card with color-coded thresholds (temp red >35°C, amber >28°C; humidity amber >70%)
- **Amperage tracking** — current draw visible at floor, rack, and PDU level
  - KPI bar: "Floor current" tile (total amps across all PDUs)
  - Power tab per-rack: amps shown alongside watts on each bar
  - Power tab "Amperage per PDU" table: voltage, current, load % bar, free outlets; color-coded
  - Power tab "Where to connect" panel: PDUs ranked by available headroom with tag (Plenty of room / Some room / Near capacity)

---

## v2.20.0 — 2026-07-21

### Changed
- **Switch stays with server** — in the DCIM rack diagram, the switch assignment for a server now renders as a dedicated cyan cell at the same U level as the server. When the server is reordered, the switch cell follows automatically. The small inline badge inside the server row has been removed.

---

## v2.15.0 — 2026-07-19

### Added
- **Edit PDU from DCIM** — the Edit Rack modal (pencil icon on rack card) now includes a PDU section for each PDU in the rack. You can update PDU name, IP address, username, and password. Leave credentials blank to keep existing values.

---

## v2.14.0 — 2026-07-19

### Added
- **Edit Rack** — hover over any rack card in the DCIM overview to reveal a pencil icon. Click it to open the Edit Rack modal where you can rename the rack and switch between Compute/Storage type. Changes are saved to all devices in that rack.
- **Delete Rack** — the Edit Rack modal has a "Delete Rack" button. Clicking it shows a confirmation step. For racks with PDUs, a warning is shown that PDU devices will also be removed. Confirms before deleting.

---

## v2.13.0 — 2026-07-19

### Fixed
- **"Move to rack" missing new DCIM racks** — the move dropdown in the OPT edit panel was built from `pdus` (kind="pdu" only), so racks added via "+ Add Rack" (kind="rack") were invisible. Now passes `rackDevices` (includes both kinds) through `ServerEditPanel` → `MoveOptSection`, so all racks appear in the dropdown.

---

## v2.8.0 — 2026-07-19

### Fixed
- **Add Rack modal typing bug** — `Field` was defined inside the component, so React unmounted/remounted the input on every keystroke (losing focus after 1 letter). Moved input class to a module-level constant and inlined inputs directly.
- **Add Rack simplified** — only rack name is required now. PDU name/IP/credentials removed; a placeholder PDU is auto-created. You can edit PDU details later via Add Device.

---

## v2.7.0 — 2026-07-19

### Added
- **Add Rack button** in DCIM overview — "+ Add Rack" button top-right of the rack grid. Opens a modal to enter Rack name, PDU name, PDU IP, and optional username/password. Saves directly to the database; rack appears immediately without page reload.

### Fixed
- **Rack detail right panel too narrow** — rack diagram was using `w-full` and expanding to fill the entire container, pushing the right panel to ~150px. Fixed with `fixed` prop (`flex-shrink-0` + `width: 480px`) on the detail view diagram, leaving the right panel the space it needs.

---

## v2.6.0 — 2026-07-19

### Added
- **Rack-08** — new empty rack added to DCIM. Use the VDI `curl` command to register it, then add OPTs via the UI. IP placeholder `10.7.30.203` — update when known.

---

## v2.5.0 — 2026-07-19

### Changed
- **Rack detail right panel redesign** — cleaner, more readable layout:
  - Action buttons (+ Equipment, + OPT) moved to the top as full-height buttons instead of being squeezed next to the rack name
  - Stats grid now uses 2-column layout with larger text (`text-lg font-bold`) and monospace uppercase labels — easier to scan at a glance
  - Added "Status" tile (Online / Offline / No PDU) so rack health is immediately visible
  - PDU section is now its own card with a green glow dot for online PDUs
  - Removed the previous cramped info card that mixed rack name, buttons, stats, and PDU info in a single block

---

## v2.4.0 — 2026-07-19

### Changed
- **Rack grid layout** — overview racks now use a responsive CSS grid (`auto-fill, minmax(280px, 1fr)`) instead of a horizontal scroll row. All racks are visible on screen without scrolling; they wrap to the next row on smaller screens.

---

## v2.3.0 — 2026-07-16

### Changed
- **Rack diagram visual overhaul** — complete redesign of the rack chassis, slot rows, and server/equipment cells:
  - U row height 38 → 48 px; empty row height 14 → 20 px — more breathing room per slot
  - Overview rack width 320 → 400 px; detail view rack 420 → 520 px
  - **Left U-rail column** — dedicated dark column (10 px wide) with U number (zero-padded `01`/`02`…) and screw-dot markers flanking the number on occupied rows
  - **Rack screw dots** — top and bottom cap bars each show four small screw dots (two per side) giving a realistic chassis look
  - **Server cell left stripe** — 4 px vertical stripe whose color matches power state (NVIDIA-green / red / zinc) for at-a-glance status without reading text
  - **ON/OFF badge** — small right-aligned state label so servers are readable even when the LED dot is hard to see
  - **Equipment cell left stripe** — matches the equipment type color, same stripe pattern as server cells
  - **PDU footer** — larger bar (1.5 px), bold "POWER" label, uppercase tracking, more contrast
  - **Rack header** — monospace rack name in 13 px, bold "ONLINE/OFFLINE/NO PDU" status badge, tighter metadata line

---

## v2.2.0 — 2026-07-16

### Fixed
- **Equipment save** — previously the modal closed immediately even if the backend PUT failed (silently). Now the save is confirmed server-side before closing; errors are shown in the modal.
- **Panel close race condition** — storing server ID instead of full object eliminates the 15-second PDU poll race that re-opened closed panels.
- **KVM removed from DCIM** — KVM is room-level, not rack-mounted; removed from all DCIM tables, KPI bar, and rack detail.
- **Browser cache** — `index.html` is now served with `Cache-Control: no-cache` so a normal page refresh always loads the latest bundle.

### Changed
- **Rack diagram bigger and more detailed** — U row height increased from 28 → 38 px; overview rack width 270 → 320 px; detail view rack 330 → 420 px. Each server cell now shows a second line with switch name and wattage.
- **Equipment shows next to server at same U** — items at the same U level are laid out **side-by-side** in one row: `[U#] [grip] [Server] [Switch] [Patch Panel] …` instead of stacking vertically.
- **All panels use React portals** — modals render directly into `document.body`, immune to any CSS stacking context from parent components.

---

## v2.1.0 — 2026-07-15

### Fixed
- **Close window after pressing OPT** — all modals (Add OPT, Add Equipment, Edit Equipment, Server Edit Panel) now close on: backdrop click, X button, Cancel button, and ESC key. Added `useEscClose()` hook used in every panel/modal.

### Added
- **Drag handles to reorder OPTs** — each server row in the rack now has a ⠿ grip icon on the left. Drag only activates by holding the grip (not the whole row), so clicking a row still opens the edit panel.
- **Inline rename** — double-click any OPT name directly in the rack diagram to edit it in place. Press Enter to confirm, Escape to cancel, or click away to commit. Changes save to the PDU outlet label immediately.
- **Multiple items per U slot** — any U level can now hold a server plus additional equipment. Use the "+ Equipment" button (inside rack detail view) to add: Switch, Patch Panel, Cable Management, PDU, KVM, UPS, Blank Panel, or Other. Each item has a name, type, U slot, and optional notes. Items persist in `backend/rack_items.json` via the new `/api/rack-items` GET+PUT endpoints. Click any custom item row to open its edit/delete panel.
- **Changelog always updated** — `CHANGELOG.md` documents every release with a dated entry. The Changelog tab in DCIM reads it live from disk.

---

## v2.0.0 — 2026-07-16

### Fixed
- **Add OPT modal could not be closed** — modal was rendered inside the rack's DnD context (which applies CSS transforms), making `fixed` positioning unreliable. Moved modal rendering to the parent `RacksView` level, completely outside any transform or overflow container. X button, backdrop click, and Cancel all work correctly now.

### Added
- **Rack drill-down** — click the rack name (↗) in overview to open a full detail view for that rack
  - Breadcrumb back button: "← All racks / Rack-01"
  - Left: large rack diagram (320 px wide, 30 px per U slot)
  - Right: info grid (servers, power draw, PDU capacity, outlets on, KVM active, PDU status)
  - PDU list with IP addresses
  - KVM list
  - **Server table** — all servers in the rack with U slot, state, watts, outlet, PDU, switch, KVM columns; click any row to open the edit panel
  - **"+ Add OPT" button** inside the detail view

---

## v1.9.0 — 2026-07-16

### Changed
- **Visual rack diagram** — each rack is now drawn as a physical cabinet with U-numbered slots. Servers appear as coloured blocks at their exact U position: NVIDIA-green gradient when powered on, dark zinc when off. Empty slots render as subtle separator rows. Racks are displayed side by side in a horizontal scroll for easy comparison.
- **Rack chassis look** — outer left/right borders with ear-strip caps give each rack a hardware-panel feel. The footer shows a per-PDU power bar with live utilisation %.
- **Cleaner KPI bar** — compact inline strip (total kW, servers on/total, racks, KVM sessions, alerts) instead of card grid.
- **Inventory U column** — explicit U positions are now shown in the Inventory table alongside outlet and switch columns.

---

## v1.8.0 — 2026-07-15

### Added
- **Rack Unit (U level) editing** — click any server in the Rack view and type the exact U slot number in the "Rack Unit" field. Saves to `/api/rack-slots` (persists across restarts). The rack diagram shows empty dashed rows between servers to visualise gaps in the layout.
- **Network switch assignment** — each server now has a Switch name + Port number field in the edit panel. Saved to `/api/switch-assignments`. Assigned ports appear as a teal `SW·12` badge in the rack slot row and in the Inventory table.
- **Improved rack row UI** — each slot row shows the U-slot label, a coloured power rail (green glow when on), KVM badge (purple), switch badge (cyan), live wattage, and an online/offline dot. Empty slots render as subtle dashed spacer rows.
- **Larger + clearer edit panel** — renamed to full right-side slide-out; sections: Power Control (On/Off/Cycle), Rack Unit, Rename, Network Switch, Connection details, Remove.
- **New backend endpoints** — `/api/rack-slots` GET+PUT and `/api/switch-assignments` GET+PUT, both auth-bypassed, storing JSON files in the backend directory.

### Not changed
- Dashboard, PDU detail, KVM detail, Add Device
- All 53 unit tests passing

---

## v1.7.0 — 2026-07-15

### Added
- **Click any server in Racks view** → right-side edit panel slides in
  - Status dot (green/red/zinc) + live wattage
  - **Power On / Off / Cycle** buttons with spinner while action is in flight
  - **Rename** — pre-filled input, Save writes to the PDU's outlet labels immediately
  - **Details grid** — rack, PDU name + IP, outlet #, KVM name + port (read-only)
  - **Remove from DCIM** — clears the outlet label, OPT disappears from all views
- **"+ Add OPT" button** on every rack card that has a PDU
  - Opens a modal: PDU selector (when multiple PDUs), outlet number (1–48), OPT name
  - Save creates the label in the database; OPT appears in Racks and Inventory immediately
- All label changes go through the existing `PATCH /api/devices/{id}/labels` endpoint and trigger a device + PDU status reload

### Not changed
- Dashboard, PDU detail, KVM detail, Add Device
- All 53 unit tests passing

---

## v1.6.0 — 2026-07-15

### Added
- **Drag-and-drop rack layout** — grab the ⠿ grip on any server slot in the Racks view and drag it up or down to reorder. Custom position is saved instantly to `/api/rack-positions` (a JSON file on disk) and persists across page refreshes and server restarts.
- **Inline rename** — double-click any server name in the rack card to edit it in-place. Press Enter to confirm, Escape to cancel.
- **U-slot numbers** — each server row now shows its rack unit number (`U01`, `U02`…) on the left edge, styled as a dark column.
- **`/api/rack-positions` endpoint (GET + PUT)** — stores custom rack slot order in `backend/rack_positions.json`; auth-bypassed like `/api/version`.
- **DragOverlay** — while dragging, a floating ghost card shows the server being moved with a green border.

### Not changed
- Dashboard, PDU detail, KVM detail, Add Device
- All 53 unit tests passing

---

## v1.5.0 — 2026-07-15

### Changed
- **DCIM full visual redesign** — professional dark-theme overhaul across all four sub-tabs
  - **Summary KPI bar** — always-visible strip at the top of DCIM showing Total Draw (kW), Servers Online, Racks Online, KVM Sessions, and Alerts; replaces scattered stats
  - **Rack cards** — redesigned with outlet-number badges (`#9`, `#17`…) on every server slot, capacity utilisation bar with percentage, PDU online/offline dot indicator, KVM session count, cleaner typography
  - **Inventory table** — new PDU IP column, outlet `#N` badges, KVM name shown as a purple pill, colour-coded rows (green tint for powered-on servers), right-aligned numeric columns, uppercase column headers
  - **Power view** — kW shown inline on bar chart labels (`1.23 kW · 42% capacity`), Peak Rack tile added, bar labels now show kW + capacity%
- **Version badge moved to top-right** of the header bar (was between logo and search bar)
- **All 53 unit tests passing**

### Not changed
- Dashboard, PDU detail, KVM detail, Add Device
- Backend API, drivers, database, auth

---

## v1.4.0 — 2026-07-15

### Added
- **7 racks in DCIM** — Rack-07 added to seed data with Optn29 and Optn149 (the two OPTs that previously had KVM port assignments but no PDU outlet). IP placeholder `10.7.30.202` — update in `seed.py` when the real IP is known.
- **Server slots always visible** — rack cards no longer collapse the OPT list. Each OPT is shown as a visual rack slot with a power LED (green glow when on, dark when off), KVM port badge, and wattage. Grid now fits 4 columns on wide screens.
- **Changelog tab** — new sub-tab inside DCIM → Changelog. Shows all versions with the current one highlighted. Fetches live from `/api/changelog` (reads `CHANGELOG.md` from disk — no restart needed to update).
- **`/api/changelog` endpoint** — serves `CHANGELOG.md` as JSON; auth-bypassed like `/api/version`.

### Not changed
- Dashboard, PDU detail, KVM detail, Add Device
- All 53 unit tests passing

---

## v1.2.0 — 2026-07-15

### Changed
- **DCIM now shows OPTs from saved labels immediately** — previously the Inventory and Racks views only populated assets when a PDU was online and its status had been polled. Now the asset list is built from the stored outlet labels (`device.labels`, persisted in the database) so every OPT you've named via Edit Labels appears in DCIM from the first page load, even if the PDU is currently offline.
- Power state (`on` / `off` / `unknown`) is still enriched from live PDU data when available; `unknown` is shown for any asset whose PDU hasn't responded yet.
- KVM port cross-referencing now also reads from stored KVM labels (same pattern), so KVM port assignments survive KVM downtime.

### Backend
- `Device` ORM model (`models.py`) — added `labels` Python property that parses `labels_json` into a dict.
- `DeviceOut` schema (`schemas.py`) — added `labels: dict` field; Pydantic reads it from the ORM property via `from_attributes=True`. The field is now included in every `GET /api/devices/` response.

### Tests
- Added 3 new tests in `DcimView.test.jsx` covering the stored-labels path:
  - OPTs visible with empty `pduStatuses` (PDU offline)
  - State shows `"unknown"` before first PDU poll
  - State updates to `"on"` / `"off"` once live data arrives
- Total: **51 tests / 51 passing**

---

All notable changes to this project are recorded here.
To roll back to a specific version, tell me "let's go back to vX.Y.Z".

---

## v1.1.0 — 2026-07-15

### Added
- **DCIM tab** — new top-level tab alongside the original Dashboard
  - **Racks sub-view**: card per rack showing online status, live power bar, outlet counts, KVM active ports, expandable server list
  - **Inventory sub-view**: auto-detected server table derived from PDU outlet labels, cross-referenced against KVM port labels; sortable by any column; filterable by rack, power state, and free-text search
  - **Power sub-view**: total draw summary tiles, per-rack horizontal bar chart sorted by consumption, top-10 power consumers list
- **Unit test suite** (Vitest + React Testing Library) — `npm run test:run`
  - `StatusDot.test.jsx` — 9 tests covering all status colors and fallback
  - `StatsBar.test.jsx` — 8 tests covering formatting, kW conversion, danger styling
  - `Header.test.jsx` — 7 tests covering name, version badge, search, and button callbacks
  - `DcimView.test.jsx` — 24 tests covering `isDefaultOutletLabel`, rack detection, inventory filtering, KVM cross-reference, and power calculations
- **Version badge** in header — `__APP_VERSION__` baked at build time from `backend/version.txt`, styled as a green NVIDIA-tinted chip; hover shows git hash
- **`backend/version.txt`** — authoritative version source (read by backend `/api/version` endpoint and injected into the frontend build)
- **`vite.config.js`** — now injects `__APP_VERSION__` and adds Vitest configuration (`environment: jsdom`, `globals: true`)

### Not changed
- Original Dashboard (PDU cards, KVM cards, search, rack filter)
- PDU detail page
- KVM detail page
- Add Device modal
- Backend API, drivers, database, auth, KVM proxy
- App name "Lab Manager" and all original header/footer text

---

## v1.0.0 — (original release)

### Features
- Dashboard grid of PDU and KVM device cards with live status
- PDU detail: outlet table with per-outlet wattage/amperage, power on/off/cycle, edit labels
- KVM detail: port grid with active-glow thumbnails, edit port labels
- KVM auto-login: server-side credential exchange opens console in new tab without password prompt
- KVM in-use tracking: marks ports in-use when console is open, 4-hour TTL, auto-clears on port idle
- KVM reverse proxy: transparent HTTP + WebSocket proxy, strips CSP/X-Frame headers, rewrites URLs
- Add / delete device management (name, IP, rack, model, encrypted credentials)
- 15-second background polling of all device statuses
- Startup cache warm-up (pre-fetches all statuses before first page load)
- Global stats bar: device count, outlets on/total, total kW, KVM ports active, alert count
- Search across device names, IPs, racks, outlet labels, and port labels
- Filter by device type (All / PDUs / KVMs) and rack
- NVIDIA green dark theme (Tailwind + custom `nv-*` palette, JetBrains Mono)
- FastAPI backend + async SQLite (aiosqlite) + Fernet-encrypted credentials
