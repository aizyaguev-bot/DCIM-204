# Barcode scanning and shelf tracking

Open **Equipment › Scan & Track** in Lab Manager, or append `?tab=scan` to the site URL.
This page uses the existing rack equipment records, including their serial numbers.
There is no separate scanner inventory to reconcile.

## Connect the scanner

1. Connect a USB scanner or pair a Bluetooth scanner in keyboard / HID mode with
   the computer displaying the site.
2. Configure the scanner to send **Enter** or **Tab** after each barcode. Use an
   English keyboard layout for the scanner's input.
3. Open Scan & Track and scan. The large field at the top always takes the scan:
   nothing has to be clicked first. A barcode typed by hand, followed by Enter,
   works as well.

The computer needs access to the lab site. A keyboard scanner does not need a
browser plugin, camera permission, or a direct connection to the Linux VM.
The physical scanner must support the barcode symbology on the equipment. The
square QR code of the location labels needs a 2D scanner; the barcode beside it
holds the same value.

## Find and track equipment

The sentence above the field says what to scan next, and the answer to the last
scan stands under it: what it is, where it is, whether it was saved, and **Undo**.

1. **Scan the label of a place**: a floor, a shelf, a whole rack or Main storage. Or
   click the place on the small map beside the field. It stays chosen until another
   one is chosen or **Clear** is pressed. **Another place or a position** takes a rack
   and floor typed by hand and an optional position, for example `left / front`,
   `right` or `slot A`. Floor 1 and shelf 1 are the top ones.
2. **Scan every unit that lies there.** A unit the lab already knows waits in the
   list **Not saved yet**, so nothing moves by accident. Several places can wait in
   one list; each unit keeps the place it was scanned for.
3. **Save.** The place and the time are recorded for every unit in the list.

- **Register new barcodes automatically** is on by default. After a place is chosen, a
  new barcode is saved there at once, without a form. Its name is the barcode (up to
  160 characters) and the complete barcode is kept. A serial number becomes a switch,
  unless the code names another product. Name and type can be changed later
  (**Open and edit**).
- A new barcode scanned before any place is chosen waits. The label of a place then
  registers it. A place typed by hand counts only after **Use this place**.
- To link a new barcode to a unit that is already listed, turn off automatic
  registration before scanning it and use **Link it to a unit**. **Register it as new**
  registers it by hand, with a name and a type.
- A unit can be scanned first, to see where it is recorded. **Confirm it is in ...**
  records that it was seen at that place; **Put it in ...** moves it to the chosen
  place.
- A scan looks for the exact serial number, barcode or equipment ID, in capital or
  small letters; leading zeros count. A code that fits several units asks which one is
  meant.
- **Scanned in this session** lists every step with its own **Undo**. The chosen place,
  the waiting units and this list survive a reload of the page in the same tab.

Failed automatic registration shows an error and offers **Register barcode here** to
retry. The retry looks up the barcode again before creating a record, so a lost success
response or a record created by another client does not create a duplicate.

Below the desk stand all units as a table with search and sorting, the serial numbers
with **Import details**, and the location labels.

The page tracks rack equipment, such as switches and independently registered
computers. Servers that are known from outlet names, and their cable, power and KVM
connections, are managed on the Lab page. Moves of units do not issue power commands
or change those connections.

## Scan units into a floor on the Lab page

For units that stand in one place, the Lab page is quicker: point at the floor or the shelf on the map and press **+**,
or press **Scan barcode** in its details (on a free floor: More, **Scan a unit here**). For a whole rack or a storage
use **Scan units in** in its details.

1. Scan the units one after the other. Each code is looked up and joins a list that says what saving will do: the unit is
   new and is added here, it moves here from another place, or it is here already.
2. **Save**, or Enter in the empty field, writes the list. Nothing is written before that.
3. Every saved unit has its own **Undo**, and the message after the dialog was closed has one for the last save.

- A unit that the lab knows is moved, never added a second time. What its label says and the record does not have yet
  (S/N, P/N, model, MAC address) is added to it.
- A code that cannot be used stays in the list with the reason: it fits two units, it contradicts the unit it finds, or
  it only names a product.
- When the dialog was opened for a rack or a storage, the label of one of its floors or shelves chooses that floor.
- A new unit can get another type in the list before it is saved. **Add by hand** opens the form for a unit that has no
  barcode.
- On a phone or a computer with a camera, **Use the camera** reads the barcode, where the browser supports it.

## Location labels

Open the tab **Location labels**, choose **Floors or shelves**, **Whole rack** or **Main
storage**, and print. Attach the labels to the corresponding physical shelves or slots.
Short position names keep labels easy to scan. Labels use Code 128, rendered locally
with [JsBarcode](https://github.com/lindell/JsBarcode), and a QR code with the same
value; generation works without an external service.

Each label encodes `LOC:<URL-encoded rack>:<shelf number>:<URL-encoded position>`.
The `LOC:` prefix is reserved for locations. Rack names in labels must match existing
racks. Reprint labels after renaming a rack.

**Whole rack** prints `RACK:<URL-encoded rack>`. It selects the rack without a floor
(`u: 0`). A floor label scanned afterwards refines the place.

**Main storage** prints `STORE:MAIN`. It selects one shared inventory location
(saved as `Storage-Main`) for the entire storage unit, without shelves or positions. No new device
credentials or PDU records are created. The same equipment ID and history are kept when
moving between a shelf, a whole rack and main storage. The physical storage unit is
whichever unit receives this single label.

All three prefixes (`LOC:`, `RACK:`, `STORE:`) are reserved and cannot be linked to
equipment.

The labels for the equipment on a shelf (name, P/N, S/N) are something else: **Print
shelf labels** on the Lab page, in the "..." menu at the right end of the line above
the map.

For the Lab 204 printable set, the physical model lists Rack-01 through Rack-07,
four shelves each except Rack-05 with three: 7 rack labels, 27 shelf labels and
one main-storage label. Rack-08 is marked planned/unplaced in that model and is
not included. Confirm the physical shelf counts before attaching the labels.
Print the A4 PDF at 100% / Actual size; its 92 x 46 mm cut lines are for plain
paper or full-sheet adhesive A4, not a particular pre-cut label stock.

## Shared state and history

Barcode, serial number, location, last scan confirmation and the latest 100
tracking events stay on the same record in `backend/rack_items.json`. Moves from
the Lab and Equipment pages also appear in the history. Existing history is
server-managed.

Every scan reads the current inventory, and changes made elsewhere appear on the page
within a few seconds. Writes are atomic and version checked. If another client moved a
waiting unit, the page says so before anything is saved. Disconnected or failed writes
display an error and do not show success.

## Install on the existing Linux VM

The repository includes a built frontend and `scripts/install-barcode.py`.
Use the existing `backend/.venv/bin/python`, not the VM's system Python 3.6.
The installer takes the full reviewed commit SHA and defaults to `~/DCIM-204`:

```bash
"$HOME/DCIM-204/backend/.venv/bin/python" /tmp/install-barcode.py FULL_COMMIT_SHA
```

Download the installer from that same reviewed commit first. It:

1. Verifies the repository and refuses staged changes, local source edits,
   diverged Git history or a port owned by an unrelated process.
2. Fetches the exact commit and tests it with an empty database on a temporary
   local port using the VM's Python environment.
3. Stops only the current user's uvicorn process in this project's backend
   directory on port 8000, then backs up `.env`, databases, runtime JSON files,
   deployment version and live Twin data under a private `.barcode-backups/`.
4. Fast-forwards the local checkout, restores the live Twin inventory and starts
   the backend in the background. No sudo or dependency installation is needed.
5. Checks the version and inventory endpoint. If startup fails, rolls back its
   update and restarts the old backend, provided no new source edits intervene.

The installer keeps the existing inventory and Python environment. Reload open
browser tabs after installation. It does not configure startup after a VM reboot.
Shutdown checks distinguish a running process from an exited process still listed
as a Linux zombie. The installer waits up to 20 seconds for graceful shutdown and
checks that port 8000 is free before changing application files. It does not
force-kill an existing backend. If shutdown finishes while an error is raised,
rollback restarts the previous backend when the port is free.

If installation stops because of local `frontend/package-lock.json` edits, use
`--backup-frontend-lock` to save that file under the private backup's
`local-source/frontend/package-lock.json` and install the reviewed lockfile.
The bundled frontend is already built; no npm install is performed on the VM.
The option preserves the original bytes for review and restores them if the
update fails. Staged changes and edits to any other source file still stop the
installer before the running backend is stopped.

For the barcode feature branch, fetch the installer and run it from the same
commit (without sudo):

```bash
cd "$HOME/DCIM-204" && git fetch origin feat/barcode-inventory && git show FETCH_HEAD:scripts/install-barcode.py | backend/.venv/bin/python - "$(git rev-parse FETCH_HEAD)" --backup-frontend-lock
```

## API compatibility

`GET /api/rack-items` still returns the existing rack-to-items mapping and now
includes an `ETag`. `PUT /api/rack-items` requires that ETag in `If-Match`, returns
the saved mapping and a new ETag, and records location changes. Missing versions
return 428; stale versions return 409. The pages of the site use this contract. Existing third-party writers must also send the version.

A whole-list save is checked in this order, and nothing is written when a check
fails:

1. Version: a missing `If-Match` returns 428, a stale one returns 409.
2. Shape and U slot: every new item, and every item whose `u` changed, needs a
   whole-number `u` from 0 to 42. Otherwise the save returns 422 with
   `U slot must be a whole number from 0 to 42.` Booleans, decimals (`1.5`, or
   `1.0` for a stored `1`), text such as `"3"`, `null` and a missing `u` count as
   invalid. An existing item whose `u` is sent back unchanged is accepted as it
   is, even if that older value is outside the range, so editing another item
   never fails because of it.
3. Uniqueness: a barcode or serial number that already belongs to another item
   returns 409.

A linked barcode is kept. When an item already has a `barcode` and the saved
copy omits it, sends it blank or `null`, or sends a different value, the stored
barcode stays and the rest of the edit (for example a new `u`) is saved. This
protects a barcode linked by Scan & Track from a copy of the list that was
loaded before the scan. Barcodes are linked only through
`POST /api/inventory/{id}/barcode`, which also refuses to replace an existing
one. A whole-list save can still give an item its first barcode. Serial numbers
and shelf positions are not locked this way.

Scanner endpoints are `GET /api/inventory?code=...`, `POST /api/inventory`,
`POST /api/inventory/{id}/barcode`, and `POST /api/inventory/{id}/location`.
All writes use `If-Match`. When the shared site password is configured, scanner
endpoints and writes require the same site login; existing public metadata reads
remain available. Corrupt inventory and disk errors are surfaced, never treated
as a successfully saved empty inventory.

## Validation

```bash
cd backend
python -m pytest tests/ --ignore=tests/test_kvm_regression.py -q
cd ../frontend
npm run test:inventory
npm run build
```

Browser verification uses fake equipment to exercise keyboard input, Enter / Tab
suffixes, linking, registration, precise shelf moves, stale-session rejection,
network failures, reload persistence, shelf placement and printable labels.
Physical hardware scanning still requires a check with the user's scanner.
