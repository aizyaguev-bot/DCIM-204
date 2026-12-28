# Browser checks

They drive the built site in Microsoft Edge against real FastAPI routes with temporary data. Every PDU, KVM and SSH
target is simulated or refused, the server listens only on 127.0.0.1, and a check does nothing without the marker
`LOCAL PREVIEW - TEST DATA`. No live site and no hardware is ever used, so a console check does not prove that the
picture and the keyboard of a real KVM work.

## Run them

They need Python with the backend's requirements, Node, Microsoft Edge and Playwright's Node package.

```sh
cd frontend && npx vite build --outDir <folder> --emptyOutDir     # the working tree, without touching frontend/dist
node tests/browser/run.mjs --dist <folder>                        # every check, two at a time
node tests/browser/run.mjs --dist <folder> scan live-sync         # only these
```

`run.mjs` starts a fresh fixture for every check with the settings it needs (the list `SUITES` at its top), prints one
line per check and keeps the logs. `PYTHON` names another Python, `NODE_PATH` the folder with Playwright, `--jobs 1`
runs one at a time, `--limit 300` is the time in seconds one check may take.

## Look into one

Start its fixture by hand, with the settings of `SUITES`, then the check:

```sh
DCIM_TEST_ACCOUNTS=1 DCIM_PREVIEW_DIST=<folder> python tests/browser/preview-server.py 8770
DCIM_PREVIEW_URL=http://127.0.0.1:8770 node tests/browser/scan.cjs
```

The accounts are `admin`, `operator` and `viewer`, with the test password written in every check. Most checks undo what
they change; start a new fixture for every run all the same. The comment at the top of a check says what it protects.

## The 3D view

It is switched off in the site, so its checks run only by name (`navigation`, `selection-move`, `twin-*`), and they
still look for the pages of the layout before v3.0.0.

The 3D twin checks: `twin-safety.cjs` (power / console safety, KVM leases, moves, saves; it writes fixture
data, so use a fresh fixture per run), `twin-overlays.cjs` (read-only; overlays, outlet counts, search keys at
1440 and 375 px; start its fixture with `ASSISTANT_SHOW_IN_DEMO=1`, which its assistant-launcher check needs) and `twin-v3.cjs` (read-only; the redesigned top bar, rack bar, Issues / Racks / Data quality
panel, health colours and legend, injected maintenance / ping / offline states, rack front view, server drawer,
power confirmation, Viewer, and the phone bottom sheet with 44 px targets at 390 × 844) and `twin-shelves.cjs`
(read-only; the app's floor model in 3D: 4 floors per rack, Rack-05's derived floor 4, a 16-shelf storage rack; the
selected rack's shelf cards always shown with full detail and the same cards for the same camera; no card through
another rack's box or its drawn posts, shelves and equipment (mesh raycast, also on views grazing a corner post and
56 views around the racks), none from behind over the selected one; the server power legend, also at 1440, 1024 and
390 px; the 3D switch marking of generic units only) and `twin-nav.cjs` (read-only; navigation that never runs
away: button / key zoom, rotate and North up keep the rack clearance, quick presses add up, the Pan / Rotate switch,
keep-in-view after a canvas click, the hover tip, the camera cluster clear of every overlay on desktops and opened on
phones down to 360 × 560). All default to port
8770; `twin-v3.cjs` saves screenshots to `DCIM_QA_SHOTS` (default `C:/t/tv3-after`), `twin-shelves.cjs` too
(default `C:/t/twin-shelves`) and `twin-nav.cjs` too (default `C:/t/twin-nav`).
