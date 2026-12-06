# DCIM-204 — מסירת העבודה ל-Orca (2026-10-14)

## בקצרה (למשתמש)
- **KVM:** גרסה v2.37.2 נדחפה ל-GitHub (b53e6b4), והמשתמש דיווח שהריץ את העדכון ב-VM.
- **סוכן שחרור:** מוגדר (`dcim-release`). אחרי כל שינוי שהושלם הוא מעלה גרסה, מעדכן את ה-CHANGELOG, דוחף ל-GitHub ומוודא שה-VM התעדכן.
- **עדכון אוטומטי ל-VM (v2.38.0):** התכנון מוכן, אבל הקוד עוד לא נכתב. זו המשימה הראשונה ל-Orca (סעיף 6).
- **חדר הצוות:** התכנון של תצוגת "מי עושה מה" מוכן, אבל היא עוד לא נבנתה. החדר עצמו עובד כרגיל.
- **PXE:** עוד לא שוחרר ל-VM: הקוד קיים רק בתיקייה הזאת, והצוות השני עוד ערך אותו (סעיף 6). רוב התהליך כבר עובד במצב הדמיה. החיבור האמיתי ל-KVM עוד לא רץ מול מכשיר. מיפוי הפערים וחלוקת המשימות נמצאים ב-`.team/briefs/PXE-GAP-result.md`. בדיקה על מחשב אמיתי תחכה עד שתבחר מחשב ייעודי.
- **איך מתחילים ב-Orca:** פותחים את התיקייה הזאת כ-workspace ב-Orca, מפעילים סוכן ראשי ב-worktree **הנוכחי**, ומדביקים לו את ההנחיה שבסעיף 1.

---

## 1. Opening prompt for the lead agent in Orca
Start ONE coordinator agent (Claude Code or Codex) in Orca with the **current** worktree, i.e. this folder
`C:\Users\aizyaguev\Documents\Codex\2026-09-28\git\work\DCIM-204`, and give it:

```text
You are the DCIM-204 team lead, now running inside Orca. Before anything else read, in this folder:
ORCA-HANDOFF.md, AGENTS.md, CLAUDE.md, docs/ai-team/PROTOCOL.md and .cursor/agents/dcim-team-lead.md.
Talk to me only in Hebrew; I talk only to you. Work autonomously; ask me only for indispensable input
or authorization. First set this repo's Orca base ref to origin/feat/lab-manager-v3-accounts (GitHub's
default branch is master), and confirm in the team room that the other Cursor team has stopped before
touching backend/, frontend/ or lab-twin/ (ORCA-HANDOFF.md section 3). Use Orca orchestration for workers:
one clear task and exclusive files per worker, writers in their own worktree, reviewers read-only, you
integrate and verify. Every worker prompt must tell the worker to read the absolute paths of AGENTS.md,
CLAUDE.md and its brief in this folder, because new worktrees do not contain these untracked files or the
uncommitted work. Report assignments and results to the team room (section 5). Continue with the open
tasks in section 6.
```

## 2. Where everything is
| Item | Location / state |
|---|---|
| Main workspace | this folder; branch `feat/lab-manager-v3-accounts`, local HEAD `79f4105` plus a large uncommitted change set (section 3) |
| GitHub | `https://github.com/aizyaguev-bot/DCIM-204.git`, branch `feat/lab-manager-v3-accounts` at `b53e6b4` (v2.37.2) |
| Release worktree | removed after v2.37.2 was pushed; the release agent creates a fresh one per release |
| Production VM | Linux, project in `~/DCIM-204`; site address in `.team/ops/release.local.json`; **SSH is blocked by policy** — the owner pastes commands on the VM |
| Laptop copy | `C:\Users\aizyaguev\lab-manager-v3` (local Lab Manager; has the v2.37.1 KVM fix, not v2.37.2) |
| Team room | http://127.0.0.1:4317 (server package `C:\Users\aizyaguev\Documents\Codex\2026-10-14\x20\outputs\team-room`) |
| Task briefs, reviews, screenshots | `.team/briefs/`, `.team/reviews/`, `.team/runs/`, `.team/screens/` (gitignored) |
| Role definitions | `.cursor/agents/*.md` (same content in `.claude/agents/`); usable as worker prompts in Orca |

## 3. Uncommitted work — read before creating worktrees
- The main workspace holds 32 modified tracked files and ~71 untracked files that exist **only here**:
  the PXE remote-install feature (`backend/app/pxe/**`, `backend/app/routers/pxe.py`, `frontend/src/pages/RemoteInstallView.jsx`, …),
  PDU maintenance, KVM changes, account changes, and the agent tooling (AGENTS.md, CLAUDE.md, `.cursor/`, `.claude/`, `docs/ai-team/`, `tools/`).
- A new Orca worktree is created from a commit, so it contains none of this. Until a baseline commit exists,
  run tasks that touch this work **in the current worktree** with exclusive file ownership, and give workers in
  new worktrees absolute paths to the rules and briefs in this folder.
- Another lead session (`cursor:c2eb3d79-…`, "ראש צוות DCIM-204", 9 workers) claimed `backend/**`, `frontend/**`
  and `lab-twin/**` in this workspace and was still editing there, including PXE files, at 16:49. The owner was asked
  to have it finish its round, write `.team/reports/TEAM9-FINAL.md` (done, half-done, which files) and stop. Do not edit those
  files until that team reports it has finished (team room); never reset, stash, checkout or clean them.
- Releases v2.37.0–v2.37.2 were built from parts of this work in separate worktrees, so the workspace is behind
  GitHub. Before committing a baseline, rebase it onto `origin/feat/lab-manager-v3-accounts` and expect conflicts in
  `backend/app/routers/kvm_proxy.py`, its tests, `CHANGELOG.md` and `backend/version.txt`
  (the exact v2.37.2 change is `.team/reviews/v2.37.2-final.diff`).

## 4. Build, test, run
- Python: `.venv\Scripts\python.exe` at the workspace root. Backend tests, from `backend/`:
  `..\.venv\Scripts\python.exe -m pytest tests -q -p no:cacheprovider --ignore=tests/test_kvm_regression.py`
  (`test_kvm_regression.py` needs a live backend on port 8000). Never put a `.env` in a test tree and run tests
  without `ACCOUNTS_*`, `PING_MONITOR_ENABLED`, `EMAIL_ALERTS_ENABLED` in the shell, or many tests fail.
- This machine is slow under load: the full suite takes ~30 minutes when several agents test at once, and the
  three `test_monitoring_installer.py::test_real_health_probe_*` tests can time out then (they pass alone).
- Frontend, from `frontend/`: `npm run test:changelog`, `npm run test:pxe`, `npm run test:inventory`, `npm run build`
  (the built `frontend/dist` is committed with each release).
- Local run: `start.bat` / `dev.bat`; installer for the VM: `scripts/install-monitoring.py`; service manager: `scripts/lab-service.py`.
- Orca base ref: GitHub's default branch is `master`; the work is on `feat/lab-manager-v3-accounts`. This clone now also
  tracks `origin/feat/lab-manager-v3-accounts` (fetch refspec added 2026-10-14), so set the repo's base ref to it:
  `orca repo set-base-ref --repo id:<repoId> --ref origin/feat/lab-manager-v3-accounts --json`.
- Orca workers: a fresh agent in this checkout is `orca terminal create --worktree active --command "claude" --json`;
  a worker in its own checkout is `orca worktree create --name <task> --agent claude|codex --prompt "<brief>" --json`;
  supervised coordination (task lists, messages, handoffs) uses `orca orchestration ...`. New worktrees are clean
  checkouts without `.venv` or `frontend/node_modules`: run Python through this folder's absolute `.venv\Scripts\python.exe`,
  share `frontend/node_modules` through Worktree Shared Paths (Settings → Repository) or run `npm ci`, and never copy
  `.env` or database files into a worker tree.

## 5. Team rules that carry over
- The owner talks only to the lead; Hebrew to the owner; the site's UI text stays English.
- Autonomous work; ask only for indispensable input or authorization. No force-push, ever.
- Standing authorization (2026-10-14): every completed, verified change is released — version bump, CHANGELOG entry,
  commit, push to `feat/lab-manager-v3-accounts`, confirm the VM installed it (`.cursor/agents/dcim-release.md`).
- Never print or log secrets, credentials or internal addresses in messages. Preserve other people's uncommitted work.
- Give every writer a folder it can write to (its own worktree, or the team-room package opened as its workspace).
  A background worker cannot answer approval prompts for paths outside its workspace; that is why v2.38.0 and the
  room overview were designed but not implemented in Cursor.
- Codex reviews are read-only; never disable a sandbox because a run failed (`node tools/codex-worker.mjs`, or an
  Orca Codex worker without write access).
- Team room reporting (the Cursor hooks do not fire in Orca, so report explicitly):
  `node .cursor/team-room/report.mjs --agent <stable id> --name "<Hebrew name>" --role "<role>" --session <run id> --parent <lead id> --status working|thinking|reviewing|blocked|done|idle --task "<task>" --message "<Hebrew sentence>" [--file <path>]`
  Task log: `node tools/team-room.mjs task|message|event` (usage: run it without arguments).
- PXE decisions by the owner: reboot through the KVM's Ctrl+Alt+Del by default; a PDU power cycle only after a
  separate explicit confirmation; "completed" = the installed OS's login screen after the reboot, or a manual mark;
  no real hardware until the owner picks a dedicated machine; never use port 8000 for PXE tests.

## 6. Open work
| Task | State | Next step | Brief / evidence |
|---|---|---|---|
| KVM console v2.37.2 | pushed `b53e6b4`; Codex finding (byte ranges) fixed; 607 tests passed | owner reported running the VM command (2026-10-14 16:43); confirm the version once `/api/version` is public (v2.38.0) | `.team/reviews/v2.37.2-final.diff`, `.team/screens/kvm-cache-3-v2.37.2-same-browser.png` |
| Release agent | defined in `.cursor/agents/` and `.claude/agents/`, roster and rules updated | use after every change | `.cursor/agents/dcim-release.md` |
| VM auto-update v2.38.0 | **designed, not implemented** (the Cursor worker could not write outside the workspace); design and tests in the brief's Result | implement in a new Orca worktree from `origin/feat/lab-manager-v3-accounts` (b53e6b4), review, release v2.38.0; then the owner runs once on the VM: `backend/.venv/bin/python scripts/vm-auto-update.py install` | `.team/briefs/OPS-AUTOUPDATE.md` |
| Team room overview | **designed, not implemented** (same reason); room unchanged and working, backup in `backups/2026-10-14-overview/` | run a worker with the team-room package folder as its workspace | `.team/briefs/ROOM-OVERVIEW.md`, `.team/screens/room-overview-1440.png` |
| PXE plan vs. code | analysis done: most of the plan works in simulation; the real KVM path never ran on a device and will most likely fail at the GRUB edit (safely: the edit is discarded and the job stops) | split PXE-P2-BE / PXE-P2-FE (in the result) after the other team frees `backend/**` and `frontend/**` | `.team/briefs/PXE-PLAN-2026-10-14.md`, `.team/briefs/PXE-GAP-result.md` |
| PXE takeover screen | backend now answers takeover with `{console_url, simulated, job}` (`console_url=null`, `simulated=true` for simulated jobs; PXE-P1-BE-FIX: 121 PXE/PDU tests, 695 full suite passed) | `RemoteInstallView.jsx` must handle that response; check whether the other team already did, as part of PXE-P2-FE | PXE-GAP result, section 2 |
| PXE on the VM site | **not released**: PXE phase 1 (simulation) exists only as uncommitted work in this folder (`CHANGELOG.md` "Unreleased"); GitHub `b53e6b4` has no PXE file. The other Cursor team (c2eb3d79) is still editing the PXE files and wrote in the room that it will not commit or push this round, believing the release authorization came from an Orca session (it was written by lead session 3f9dd17d at the owner's request) | when that team has stopped (read `.team/reports/TEAM9-FINAL.md` first if it exists), verify and release PXE as a new minor version (`PXE_ENABLED` off by default, simulated driver), confirm the VM installed it, then give the owner the one command that turns `PXE_ENABLED` on | room task PXE-RELEASE |
| PXE on real hardware | blocked on the owner | owner picks a dedicated computer (with its KVM port and PDU outlet) | PXE-GAP result |
| Workspace sync | workspace `kvm_proxy.py` and tests are behind v2.37.2 | apply `.team/reviews/v2.37.2-final.diff` once the other team frees `backend/**` | section 3 |
| Laptop copy | at the v2.37.1 fix | optional: apply v2.37.2 and restart | — |

## 7. VM command for v2.37.2 (owner pastes it once on the VM)
```bash
cd ~/DCIM-204 && R=b53e6b4e694fabf7c6534062427d20e8e02bf89c && T=$(mktemp -d) && curl -fsSL -o $T/lab-service.py https://raw.githubusercontent.com/aizyaguev-bot/DCIM-204/$R/scripts/lab-service.py && curl -fsSL -o $T/install-monitoring.py https://raw.githubusercontent.com/aizyaguev-bot/DCIM-204/$R/scripts/install-monitoring.py && mkdir -p .monitor-backups && backend/.venv/bin/python $T/lab-service.py --project $PWD status --json > .monitor-backups/before-v2.37.2.json && A=$(grep -Eq accounts_enabled...true .monitor-backups/before-v2.37.2.json && echo --enable-accounts || true) && backend/.venv/bin/python $T/install-monitoring.py $R --project $PWD --backup-frontend-lock $A --finish-stuck-shutdown && cat backend/version.txt
```
Expected last line: `v2.37.2`. If the console shows a black screen with the "no picture" notice, move the mouse over it:
the server's screen was asleep.
