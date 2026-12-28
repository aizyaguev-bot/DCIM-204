# Owners, monitor names and console sign-in

What is on which page: [where everything is](layout.md).

## Engineers and owners

Admins manage the directory of engineers in **Admin › Engineers**, independently of login
accounts. An owner is chosen from the active engineers: on a server's details in **Lab**,
in the row of a record in **Equipment**, or for several records at once there (Operator).
A unit has no owner of its own: it belongs to the owner of the server on its floor.

Assignments use engineer IDs, so renaming a directory entry updates the owner everywhere;
disabling an engineer keeps the existing assignments. Older names that are not in the
directory remain visible. Existing JSON ownership and equipment data remain intact as
migration fallbacks; cleared assignments keep a database marker so old names do not
reappear.

## Monitor names

Names in the Ping monitor follow the current inventory. A server's details there allow a
display name of its own or a return to the automatic name. A rename of a server in the
whole site keeps the monitor's ID, history, address, pause state and owner. A display name
does not change which outlets and ports belong to the server.

## PDU failures

PDU reads allow 45 seconds, KVM reads 20. HTTP request timeouts are distinguished from
connection errors even when the underlying exception has no message. Failed checks store a
safe explanation without response bodies or credentials, clear it on recovery and show it
in the Ping monitor. This does not establish which cause affects any particular live PDU;
check again on the VM for the current observation.

## KVM sign-in

KVM sign-in obtains a fresh console session on the server and redirects to the site's
existing HTTP/WebSocket proxy. Browser traffic stays on the site's origin; the browser does
not need to visit the KVM certificate warning page. The proxy handles already-rewritten
URLs once, compressed assets, binary/text messages, selected subprotocols and peer
disconnect cleanup. Saved device credentials and KVM console permissions are still required.

A console opens inside the page; **Open in new tab** moves it to a tab of its own. Closing it
clears only that port's in-use mark. A Viewer sees why the console buttons do not work: they
need the Operator role. See [layout.md](layout.md), "Consoles".

## The 3D view

The 3D view is switched off since 2026-11-25 (`TWIN_ENABLED`, off by default) and no page
links to it; its code stays in `lab-twin/`. The notes below are for whoever turns it on again.

The previous custom camera controller picked a different rotation pivot beneath each
pointer-down and projected pan onto the floor. Near-horizontal projections and a second
camera clamp could abruptly change the camera position/distance. Equipment drag could start
after camera movement, and gesture cancellation did not consistently stop document listeners
or view tweens.

The viewer now uses its own map-style controller (`lab-twin/map-controls.js`,
`THREE.LabMapControls`, which replaced OrbitControls). Left drag or one finger pans across
the floor and keeps the floor point under the pointer; right or middle drag (or
Ctrl/Shift/Alt + drag) rotates and tilts around a target that stays on the floor; the wheel
zooms towards the point under the pointer; pinch zooms, a two-finger twist rotates and two
fingers pushed up or down together tilt. Tilt and distance are clamped, the camera never
rolls, and a short glide follows a release (off with prefers-reduced-motion). Arrow keys pan,
the compass turns north up. Camera bounds translate the target and camera together, and a
swept ray prevents navigation from crossing equipment surfaces. Outside release, cancellation
and window blur clear input and residual motion. UI layers sit above labels, and controls do
not receive menu input. Hover and kiosk idle time cause no camera movement. See
`lab-twin/CLAUDE.md` for why the old orbit view drifted.

Canvas clicks select without moving the camera. Reset View, Fit Lab and Focus Selection
provide explicit recovery. Editing starts disabled; moving equipment requires Edit,
selection, Move and a destination.

## Repositories

Deployment comes from `aizyaguev-bot/DCIM-204`; `A7asaf-cloud/DCIM-204-Lab-Manager` is an
additional private copy. The repositories contain the built UI. Use the original repository's
pinned installer on the existing VM checkout; it preserves runtime inventory and backs it up
before updating. The VM project, deployment source and runtime data remain in their original
locations.
