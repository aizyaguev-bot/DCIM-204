# DCIM-204 team protocol

## Roles and authority

The human is the product owner. The primary Cursor/Codex agent is team lead.
The primary agent is the human's only conversational interface. It owns worker
selection, briefs, routing messages, launching tools, verification and integration.
Do not send the human to other workers or ask them to execute routine commands,
relay messages or choose task ownership. Resolve routine ambiguity autonomously
within the requested outcome; ask only for indispensable input or authorization.
The room and native worker views are optional observation, not control duties.
Use .cursor/agents/dcim-team-lead.md as its operating instructions, then dispatch
native specialists. This keeps the lead at the top of the runtime agent tree.
A lead invoked as a subagent can delegate only within the runtime's nesting limits.

The project team contains architecture, backend, frontend, digital twin, QA,
security, operations, and an external read-only Codex reviewer. Role definitions
are reusable instructions, not persistent running processes.
Choose Claude in Cursor's model picker when you want Claude to lead.
All native role files inherit that selection. External Codex uses its own
configured model and saved login.

The lead may create a new narrowly scoped .cursor/agents/<name>.md when an actual
task needs a specialist missing from the roster. Required fields: name and
description; use model: inherit. Add it to docs/ai-team/roster.json and log the
reason. Reuse an existing specialist first. Maximum four simultaneously active
workers (the lead is additional); keep one layer of delegated workers where possible.
Never create agents merely to inflate the organization chart.

## Before editing

1. Read git status and the instructions for affected folders.
2. Define a task brief: goal, acceptance checks, context, editable files, excluded
   files, dependencies, and exact verification commands.
3. Read .agents/GOAL.md, board.md and log.md if present. They may belong to a
   different active task. Do not replace them. Store this goal in a dedicated brief.
4. Define API/data contracts before dependent implementation tasks.
5. Assign one owner per file. Shared application files and integration belong to
   the lead. Use isolated worktrees when concurrent work cannot be separated.
   Uncommitted setup/product changes do not automatically appear in a new worktree.
6. Record each task. The old Markdown board remains available for old tasks; the
   structured room is the source for new tasks. Do not maintain conflicting
   statuses for the same task in both systems.

## Visible collaboration

From the repository root:

```powershell
node tools/team-room.mjs task --id DCIM-101 --owner dcim-backend --title "API validation" --status queued --files "backend/app/routers/inventory.py"
node tools/team-room.mjs message --from dcim-team-lead --to dcim-backend --task DCIM-101 --text "המשימה והקבצים הוקצו; בדוק את חוזה ה-API לפני שינוי."
node tools/team-room.mjs event --from dcim-backend --kind started --task DCIM-101 --text "התחלתי בבדיקת הנתיב והבדיקות הקיימות."
node tools/team-room.mjs task --id DCIM-101 --owner dcim-backend --title "API validation" --status working --files "backend/app/routers/inventory.py"
node tools/team-room.mjs status
```

Use actual task IDs and facts, not the example above, in real runs.
Every worker records start, blockers, interface questions, handoff and conclusion.
For read-only workers the lead records returned messages on their behalf and
labels them as a returned report. Do not grant writes solely for logging.

Messages are intentionally shared coordination: who asks whom, what changed,
what was decided and what needs verification. They are not hidden chain of thought.
Cursor's native task cards expose native subagent execution; the room displays
explicitly recorded collaboration. Agent status reflects last logged activity,
not a process heartbeat. A configured/idle role may have no running session.

Structured events are separate atomic JSON files in the main checkout's .team/
(or DCIM_TEAM_DIR). This allows concurrent writers and shared worktree visibility.
The dashboard also reads the existing .agents board, goal and last log lines.
Legacy statuses are file records and may be stale.
Runtime records stay local and are excluded from Git. Never log secrets, tokens,
device credentials, internal IPs or full command output containing sensitive data.

## Live team room (http://127.0.0.1:4317)

The live room is a separate local package (folder `team-room` with `server.mjs`
and `integration/`, currently under C:\Users\aizyaguev\Documents\Codex\2026-10-14\x20\outputs).
`.cursor/hooks.json` runs `.cursor/team-room/cursor-hook.mjs` on agent events; it sends
only event kinds, IDs and project-relative file paths, always answers Cursor, and gives up
after one second. Hooks observe actions; meaningful status comes from explicit reports:

```powershell
node .cursor/team-room/report.mjs --agent "<agentId>" --name "<name>" --role "<role>" --session "<sessionId>" --parent "<parentId>" --status working --task "<task>" --message "<one short public Hebrew sentence>"
```

- Session ID: the lead's `$env:CURSOR_CONVERSATION_ID`; lead agent ID: `cursor:<that ID>`.
- Subagent agent ID: `cursor:<the subagent's own $env:CURSOR_CONVERSATION_ID>`, which equals
  the agent ID returned by the Task tool. Without it, assign an explicit unique ID and keep it
  to the end. Give each subagent this rule, the parent ID, the session ID and the report.mjs path.
- External workers such as Codex get an explicit ID (`codex:<task>`); the lead reports for
  them only from actual tool output.
- Report at start, at significant phase changes, when blocked and at the end. Statuses:
  working, thinking (declared planning), reviewing, blocked, done, idle. Send `--progress`
  only from a real measure, such as 3 of 5 known checks.
- Never send reasoning, prompts, code, terminal output, file contents, secrets or keys;
  report.mjs forwards text and paths exactly as given.
- Silence is not completion. A `subagentStop` without an ID does not close a card; send
  `done` with the same agentId.
- Do not launch agents to fill the room. A failed report never stops the task.
- Local only: cloud or remote agents cannot reach this 127.0.0.1 and need a separate bridge.
  Never expose the room server to the internet.
- `node tools/team-room.mjs serve` also defaults to port 4317 and has no `/api/events`;
  give it `--port` while the live room runs.

## Verification and handoff

The developer returns changed files, the behavior implemented, exact checks and
their outcomes, remaining issues, and messages affecting other workers.
The lead inspects the patch and checks; QA tests the user-visible behavior.
Security reviews changes touching credentials, proxies, access control or writes.
For nontrivial changes request independent Codex review through the wrapper.
Fix substantiated findings and recheck the affected behavior.
Only set the task to done after acceptance checks pass, otherwise review/blocked.
Finish in Hebrew with outcome, verification and remaining material limitations.

## Project-specific checks

- Backend: FastAPI and SQLite/SQLAlchemy; verify the current .venv and execute
  from backend/: ..\\.venv\\Scripts\\python.exe -m pytest tests -q.
  Select tests appropriate to the change; do not operate real PDUs/KVMs.
- Frontend: React/Vite; from frontend/: npm run test:inventory, npm run build.
  JSX test files exist but are not all wired to a package test command; do not
  claim they ran just because the inventory test passed.
- Twin: classic Three.js with local vendor assets; node --check lab-twin/app.js.
  Follow lab-twin/CLAUDE.md: inventory in JSON, coordinate conventions, ETag
  If-Match on writes, shelf mapping, live data preservation, and offline support.
- Team tooling: node --test tools/team-room.test.mjs tools/codex-worker.test.mjs.

## Codex participation

```powershell
node tools/codex-worker.mjs --task DCIM-REVIEW-101 --brief docs/ai-team/codex-smoke.md
```

The wrapper launches codex exec in read-only mode, captures JSONL progress,
records actual coordination events, and saves the final report under .team/runs/.
The lead reads the report and logs its response. A follow-up is a fresh invocation
with a new brief/task ID; this wrapper does not pretend to resume shared history.
Login once with codex login if necessary. Never use a bypass flag or switch to
full access when the sandbox fails.
On Windows the wrapper discovers the Codex desktop-app binary or installed
Cursor/VS Code extension when Codex is absent from PATH. It resolves versioned
install directories at run time and does not change system/user PATH settings.

To ask this Codex desktop chat to implement code, select the same local folder as
a Codex project, or start Codex via its already installed Cursor extension in
that workspace. Share a task ID and editable files with the lead first.
Implementation workers then follow AGENTS.md and the same room.
