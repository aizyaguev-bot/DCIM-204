# Where everything is

From v4.0.0 the site has one bar and four places: **Lab**, **Equipment**, **Power** and **Admin**. The Dashboard, Racks
and Manage pages are gone; what they did is on these pages. Old addresses still open the right page.

## The bar

| In the bar | What it opens |
|---|---|
| The logo, **Lab** | The lab on one screen: every rack, server, PDU and KVM |
| **Equipment** | Lists of every record (servers, units, PDUs, KVMs, racks, cooling units), then the tools: Consoles, Scan & Track, Ping monitor, PXE images, Remote install, and Deleted items |
| **Power** | Every PDU: readings, outlets, loads and maintenance |
| **Admin** | Users, Engineers, SSH, AI assistant, Help & About, What's new |
| The search field | On Lab it finds a server, a device, a unit, an owner, a P/N, an S/N or a barcode, on Power an outlet by its number, PDU, server or owner. On the lists it filters the list. Press **/** to go to it |
| **Lab display** | The read-only page for the TV at the entrance, in a new tab |
| **Assistant** | The lab assistant, when it is switched on |
| Your name | Account settings, Manage users (Admin) and Sign out |

A menu shows only what your role can use. On a phone the bar has the search and one menu with everything.

## Lab

- **Map** shows the racks as they stand: floors 1 (top) to 4 (bottom), each with its server and the unit under it, and
  the storage shelves at the side. Under the racks stand the PDUs and, below them, the KVMs, each under the racks it
  serves. **Table** shows the same servers as rows; click a heading to sort.
- **The line above the map** counts what needs a look: no reply, check failed, no address, no power reading. A click
  shows only those. **More** has the rest: off, in maintenance, no owner, no console port, not monitored, not on a floor.
- **Who uses a server** shows when an Admin has turned the check on (**Admin › SSH › SSH use**). Every server then says
  **In use**, **Job** (a program was left running), **Idle**, **Free** or **?** (not known), the line above the map counts
  them, and the table has the column **SSH use**. A server's details say who is connected, from which VM and what runs,
  with **Check now**; an Operator gives an address a name with **Name it**. See
  [SSH terminal, section 8a](ssh-terminal.md).
- **Assign**, beside Move in a server's details and in its window, marks the server as given to an engineer: since when,
  until when, and a note (Operator). It then stands out in violet on the map with the engineer's name, and with **late**
  after the day it was due back. It is not counted as free. The violet mark beside the server's name is the button from
  then on: **Returned** ends it. While any server is assigned, the table has the column **Assigned to** and the line
  above the map has the filter **assigned**.
- **PXE image** in a server's details says which image of the PXE menu it was installed from, and when. It stands where the
  recent activity was, which is in the More menu then: **History**. **Burn** installs another image of the menu on it, where an
  Admin allowed that. **All PXE images** opens the page with every server and the menu. See [PXE images](pxe-images.md).
- **Units** and **Connections** above the map switch what stands under each server: its unit, or its console port, PDU
  outlet and switch port.
- **Click a server, a floor, a PDU, a KVM or a rack** and its details open in the band at the bottom, with everything you
  can do there: Console, SSH, Power, Move, owner, address, switch port, units, history. **All details** in the More menu
  of a server or a rack opens the whole window; for a PDU or a KVM it is **Open PDU** or **Open KVM**.
- **A free floor** shows the form that adds a server there, and the outlets and console ports that are free for it.
- **+** on a floor or a shelf, under the pointer, scans units into it. **Scan barcode** and **Add unit** in its details do
  the same; on a free floor they are in More: **Scan a unit here** and **Add a unit here**. See
  [barcode scanning](barcode-scanning.md).
- **Move**: choose Move and then a floor on the map, or drag the server to it. A free floor moves it, a floor with a
  server swaps the two. Every move is shown first and saved only when you confirm.
- **Keyboard**: the arrow keys walk over the floors, Enter opens the console of the selected server, Escape goes back one
  step, **/** goes to the search.
- **The "..." menu** at the right end of the line: print shelf labels, save the table as a CSV file, cooling units, the
  lab display, and reading the devices again.

## Equipment

One list for every kind of record: servers, units, PDUs, KVMs, racks and cooling units. The search field in the bar
filters it. The lists beside it show what needs work: what does not answer, no location, no owner, no console port, no
outlet, free ports.

- **A click on a line** opens its details. The owner and the address of a server can be changed in the line itself.
- **Sort**: click a heading. In a window too narrow for headings the button **Sort** does it, on a phone the "..." menu.
  **Rack by rack** is the order of the lab.
- **A red word** in the column of a PDU is an alarm: a water leak, heat or a high load. **Offline** means that it does not
  answer. **No reading** means that Lab Manager could not read it; the PDU itself may be fine.
- **Tick several lines** to delete them together: an Operator can tick units, an Admin every kind. It asks first, and they
  stay in **Deleted items** for 90 days.
- **Export CSV** saves the list as a file. **The "..." menu** has the file of all servers with every feed and the earlier
  places of the cooling units; in a narrow window it has the file of the list too.

## Consoles

**Equipment › Consoles** shows every KVM with all its ports on one screen. The first line counts the free ports and the
ports in use now. Each port has its number, the server on it with its state, the place of the server and its owner. A
port without a name is **Free**. A name that is no server of the lab says **Not in the lab list**.

- **Click a server** to open its console. **Click a free port** to type the name of the server on it; what the name does
  is said before you save. **Open** on a free port opens its console all the same.
- **The menu of a port** has Open in a new tab (also Ctrl and a click), Rename or Name, and Show on the map.
- **The menu of a KVM** has Mark all free, Web page, Details and Show on the map.
- **The search field** in the bar leaves only the ports that match: a server, an owner, a rack, `port 5`, `free` or
  `in use`. Enter does the same as a click on the marked port.
- A Viewer sees the page. Opening a console and changing a name need the Operator role.

**The console opens inside the page**, also from the Console button of a server on the other pages:

- At the left stand the servers, rack by rack. A click on another server opens its console in place of this one. The
  search field in the bar finds a server in this list.
- The line above the picture has Connect again, Open in new tab, Full screen and Close.
- The line under the picture shows the owner, the place and the PDU outlet of the server, with On, Off and Cycle (each
  asks first), SSH, and Details. Details closes the console and shows the server on the Lab page. For a port without a
  name the line has Name this port instead.
- On a phone the list is behind the button at the left, and everything else but Close is in one menu.

**In use** means that somebody opened the console of this port in Lab Manager and may be working on it now. Opening it
then asks first. Lab Manager does not record who it is or since when.

- Close, Escape, Back, another page, **Sign out** and closing the browser tab all free the port. While you type in the
  picture, Escape goes to the server like every other key.
- A console in a tab of its own frees the port when that tab is closed, as long as the page that opened it is still open.
- A mark ends by itself after 4 hours at the latest, also when the console is still open. **Mark all free** clears every
  mark of a KVM at once; it asks first and disconnects nobody.

## Before and now

| Before | Now |
|---|---|
| Dashboard | **Lab**: the counts are the line above the map; a device's card is its details band |
| Dashboard, search or filter | The search field in the bar; the filters above the map |
| Racks, a rack | **Lab**; a click on the rack's name shows the rack |
| Racks, Edit and drag | **Lab**: a drag or Move works at once, and always asks before it saves |
| Racks, owner and switch port on a server | The server's details band: Owner, Console and network |
| Racks, **+** and Scan barcode | **Lab**: **+** on a floor or a shelf, or Scan barcode in its details. **Save** writes the list |
| Racks, Cooling units | **Equipment › Cooling units** |
| Racks, Print shelf labels | **Lab**, the "..." menu at the right end of the line above the map |
| Manage | **Equipment**, every record in one list |
| Manage, Deleted | **Equipment › Deleted items** |
| Inventory | **Equipment** |
| Consoles, Scan & Track, Ping Monitor, Remote install | The **Equipment** menu |
| Changelog | **Admin › What's new** |

## Addresses

Every page, and what is open on it, has an address that can be shared.

| Address | Opens |
|---|---|
| `/?tab=lab` | The map. `&view=table`: the table, `&sort=power` in the order of a column (`-power` from its other end). `&show=down`: only the servers with no reply. `&show=free`: only the free servers (also `inuse`, `job`, `idle`, `assigned`). `&q=text`: a search |
| `/?tab=lab&srv=opt11` | A server. `&sec=activity`: its monitor and history. `&sec=units`: its units. `&sec=full`: the whole window |
| `/?tab=lab&open=rack:Rack-05` | A rack |
| `/?tab=lab&open=floor:Rack-05.2` | A floor of a rack, or a shelf |
| `/?tab=lab&open=dev:<device id>&port=3` | A PDU or a KVM, with one outlet or port chosen |
| `/?tab=inventory&type=server` | Equipment. Also `unit`, `pdu`, `kvm`, `rack`, `cooling`; `show=deleted`: the deleted items; `sort=` as on Lab |
| `/?tab=power`, `consoles`, `scan`, `monitoring`, `images`, `pxe` | Power, Consoles, Scan & Track, Ping monitor, PXE images, Remote install |
| `/?tab=consoles&q=free` | Consoles, only the free ports. `&q=in%20use`: only the ports in use now |
| `/?tab=admin&section=users` | Admin. Also `engineers`, `ssh`, `assistant`, `help` |
| `/?tab=admin&section=ssh&show=use` | Who uses the servers over SSH: the option, the last check and the names of the addresses |
| `/?tab=display` | The lab display for the TV |

`/?tab=dashboard`, `/?tab=racks` (also with `rack=` or `item=`) and `/?tab=manage` still work and open the page that
replaced them.
