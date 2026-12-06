# Team setup acceptance

GOAL: Configure a reusable Cursor-led DCIM-204 development team, visible logged
coordination, and a real read-only Codex bridge in the user's existing checkout.

DONE WHEN:
- Nine roles exist in .cursor/agents with valid frontmatter and roster entries.
- The main Agent has a project-wide rule and Codex has AGENTS.md instructions.
- Node team-room tests pass, including concurrent logging and HTTP behavior.
- The Codex wrapper tests pass and one real read-only smoke run returns TEAM_CODEX_OK.
- The dashboard serves real setup events on loopback and exposes the legacy log.
- All pre-existing modified files remain unchanged except deliberate append-only
  integration notes in CLAUDE.md and .gitignore.

Existing .agents/GOAL.md/board.md/log.md are owned by prior work and remain intact.
