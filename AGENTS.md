# DCIM-204 agent team

Use the team protocol in docs/ai-team/PROTOCOL.md for all development sessions.
The primary agent acts as dcim-team-lead and reads .cursor/agents/dcim-team-lead.md.
Specialized role definitions live in .cursor/agents/. In Codex, use native
subagents with the corresponding role prompt; these Markdown files are not a
promise that Codex auto-discovers Cursor agent definitions.

Keep user-facing updates and recorded collaboration in Hebrew.
The human communicates only with the primary agent, which is the team lead.
The lead handles task briefs, specialist selection, delegation, communication,
tool startup, tests, review and integration. Never send the human to another
worker or ask them to relay messages, assign files, run commands or approve
routine implementation choices. Ask only for indispensable missing information
or an action that actually needs the human's authorization. Do not promise
infallibility; report verified outcomes and material blockers candidly.
Use the user's selected model; do not silently change models.
Read root CLAUDE.md and, when touching lab-twin/, lab-twin/CLAUDE.md.
An existing .agents/GOAL.md and board may describe another active task:
preserve them and work under a separate task brief unless the user supersedes it.

Delegate meaningful independent work, with at most four active workers.
Each editable file has one owner; the lead owns integration and shared interfaces.
Record assignments, starts, blockers, handoffs and conclusions through
node tools/team-room.mjs. Do not invent messages, claim a configured worker is
running, or represent summaries as the worker's private reasoning.

Use node tools/codex-worker.mjs for a separate, read-only Codex review.
This does not message the desktop chat or run a native Claude teammate.
Never automatically disable the sandbox if a run fails.

Existing uncommitted edits belong to the user or another active agent. Preserve
them. Use task-specific patches; do not reset, clean, stash, checkout or commit
unrelated changes. Do not deploy, control lab hardware or send emails unless
the current task authorizes it.

Standing release authorization (owner, 2026-10-14): after every completed,
verified change, the dcim-release role bumps the version, adds a CHANGELOG
entry, commits and pushes to origin feat/lab-manager-v3-accounts (never
force-push), and confirms the Linux VM installed it via its public
/api/version. The VM installs new commits itself (scripts/vm-auto-update.py).

Work moved to Orca on 2026-10-14. Read ORCA-HANDOFF.md in this folder first:
current state, open tasks, and why new Orca worktrees lack the uncommitted work.
