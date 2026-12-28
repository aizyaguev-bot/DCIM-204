# Where everything is

From v3.0.0 the site has one bar and four places: **Lab**, **Equipment**, **Power** and **Admin**. The Dashboard, Racks
and Manage pages are gone; what they did is on these pages. Old addresses still open the right page.

## The bar

| In the bar | What it opens |
|---|---|
| The logo, **Lab** | The lab on one screen: every rack, server, PDU and KVM |
| **Equipment** | Lists of every record (servers, units, PDUs, KVMs, racks, cooling units), then the tools: Consoles, Scan & Track, Ping monitor, Remote install, and Deleted items |
| **Power** | Every PDU: readings, outlets, loads and maintenance |
| **Admin** | Users, Engineers, SSH, AI assistant, Help & About, What's new |
| The search field | Finds a server, a device, a unit, an owner, a P/N, an S/N or a barcode. Press **/** to go to it |
| **Lab display** | The read-only page for the TV at the entrance, in a new tab |
| **Assistant** | The lab assistant, when it is switched on |
| Your name | Account settings and Sign out |

A menu shows only what your role can use. On a phone the bar has the search and one menu with everything.

## Lab

- **Map** shows the racks as they stand: floors 1 (top) to 4 (bottom), each with its server and the unit under it, the PDUs above, the KVMs
  below, and the storage shelves at the side. **Table** shows the same servers as rows; click a heading to sort.
- **The line above the map** counts what needs a look: no reply, check failed, no address, no power reading. A click
  shows only those. **More** has the rest: off, in maintenance, no owner, no console port, not monitored, not on a floor.
- **Under each server** switches between its unit and its connections (owner, address, outlet, console port).
- **Click a server, a floor, a PDU, a KVM or a rack** and its details open in the band at the bottom, with everything you
  can do there: Console, SSH, Power, Move, owner, address, switch port, units, history. **All details** in its More menu
  opens the whole window.
- **A free floor** shows the form that adds a server there, and the outlets and console ports that are free for it.
- **Move**: choose Move and then a floor on the map, or drag the server to it. A free floor moves it, a floor with a
  server swaps the two. Every move is shown first and saved only when you confirm.
- **Keyboard**: the arrow keys walk over the floors, Enter opens the console of the selected server, Escape goes back one
  step, **/** goes to the search.
- **More** at the right end of the line: print shelf labels, save the table as a CSV file, cooling units, the lab display,
  and reading the devices again.

## Before and now

| Before | Now |
|---|---|
| Dashboard | **Lab**: the counts are the line above the map; a device's card is its details band |
| Dashboard, search or filter | The search field in the bar; the filters above the map |
| Racks, a rack | **Lab**; a click on the rack's name shows the rack |
| Racks, Edit and drag | **Lab**: a drag or Move works at once, and always asks before it saves |
| Racks, owner and switch port on a server | The server's details band: Owner, Console and network |
| Racks, Cooling units | **Equipment › Cooling units** |
| Racks, Print shelf labels | **Lab**, More |
| Manage | **Equipment**, every record in one list |
| Manage, Deleted | **Equipment › Deleted items** |
| Inventory | **Equipment** |
| Consoles, Scan & Track, Ping Monitor, Remote install | The **Equipment** menu |
| Changelog | **Admin › What's new** |

## Addresses

Every page, and what is open on it, has an address that can be shared.

| Address | Opens |
|---|---|
| `/?tab=lab` | The map. `&view=table`: the table. `&show=down`: only the servers with no reply. `&q=text`: a search |
| `/?tab=lab&srv=opt11` | A server. `&sec=activity`: its monitor and history. `&sec=units`: its units. `&sec=full`: the whole window |
| `/?tab=lab&open=rack:Rack-05` | A rack |
| `/?tab=lab&open=floor:Rack-05.2` | A floor of a rack, or a shelf |
| `/?tab=lab&open=dev:<device id>&port=3` | A PDU or a KVM, with one outlet or port chosen |
| `/?tab=inventory&type=server` | Equipment. Also `unit`, `pdu`, `kvm`, `rack`, `cooling`; `show=deleted`: the deleted items |
| `/?tab=power`, `consoles`, `scan`, `monitoring`, `pxe` | Power, Consoles, Scan & Track, Ping monitor, Remote install |
| `/?tab=admin&section=users` | Admin. Also `engineers`, `ssh`, `assistant`, `help` |
| `/?tab=display` | The lab display for the TV |

`/?tab=dashboard`, `/?tab=racks` (also with `rack=` or `item=`) and `/?tab=manage` still work and open the page that
replaced them.
