Whose turn it is: run the turn command in AGENTS.md with `status`.

# HANDOFF (newest entry on top)

Each entry: date, tool, branch, what got done, what is half-done, exact next step, anything broken, commands to verify.

## 2026-12-16 Claude Code, branch claude/shared-turns: one folder, one branch, take turns
- Done: Nate wants Claude Code, Codex and Antigravity to take turns in this folder, like Sunrush. `AGENTS.md` now uses one shared turn command in place of the STATUS line and separate branches. This branch was cut from the latest `main` and is now the shared working branch on the laptop. Not pushed yet: waits for Nate.
- No app code changed. Older notes below may still mention the STATUS line. Ignore that part.
- Exact next step: the same as in the entry below.

## 2026-12-14 Claude Code, branch setup/multi-agent
- Done: shared setup so Claude Code, Codex and Gemini can each continue this app: AGENTS.md (rules for all three), CLAUDE.md and GEMINI.md pointers, this lock line, docs/HOW-IT-WORKS.md, docs/DECISIONS.md, docs/briefs/, wider .gitignore and .env.example (names only). Built on the Getby UI chat's `ui-upgrade-docs` branch, so it includes that branch's docs commit.
- Half-done: the local pre-push hook that blocks pushes to `main` comes in the next setup step.
- Exact next step: Nate reviews this branch. Merge to `main` only on his OK, then tag it.
- Broken: nothing known.
- Verify: `node worker/test.mjs` and `node test.js index.html`
