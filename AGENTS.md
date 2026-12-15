# AGENTS.md: Getby (live app and server)

Rules for every AI tool here: Claude Code, Codex and Antigravity (Gemini). Codex and Antigravity read this file automatically; Claude Code and Gemini also get a pointer in CLAUDE.md and GEMINI.md. Keep this file under 20 KB.

# Part 1: this app

## App notes

This repo is the **live** Getby (getbymoney.com). The source is the **UPDATED-BUDGET** repo: read its `AGENTS.md` first, then its `HANDOFF.md`.

- Never edit `index.html` here by hand. It is built from UPDATED-BUDGET by `.github/workflows/rebuild.yml`.
- Every push to `main` here redeploys the Cloudflare Worker `getby`. Never push or merge to `main` without Nate's OK.
- This repo is public: no secrets. Cloudflare settings that are private (like the owner's email) live in Cloudflare, not here.

### Danger zones
Do not change how or where user data is stored without asking Nate first:
- `worker/index.js`: sign-in, sessions, sync (`/api/plan`), reports, and the D1 tables `users`, `sessions`, `plans`, `reports`, `admins`.
- `wrangler.jsonc`: the D1 database binding, routes and domains.
- A Cloudflare preview of a branch uses the same D1 database as the live site, so test previews signed out.

Tests: `node worker/test.mjs`, and UPDATED-BUDGET's `public/test-sync.js` against `worker/index.js`.

## How Getby is built (moved here from the old CLAUDE.md)

Do not edit `index.html` here by hand. It is built from the UPDATED-BUDGET repo.

- The source is `cpromo210-tech/UPDATED-BUDGET`. Read its `CLAUDE.md` and `HANDOFF.md`.
- Getby is made by `public/build.py` in that repo, with the Getby screens in `public/setup.js` and `public/setup.css`.
- `.github/workflows/rebuild.yml` here checks UPDATED-BUDGET every 10 minutes. It tests, builds and publishes Getby only if something changed and every test passes. To publish right away, run that workflow by hand.
- To change Getby: change UPDATED-BUDGET, merge to its `main`, then run the rebuild workflow here or wait up to 10 minutes.
- Rollback branches: `keep-B4` to `keep-B13`.

**Note (2026-12-14):** UPDATED-BUDGET became private on 2026-12-14. The rebuild job reads it with a read-only deploy key: the public half is on UPDATED-BUDGET (Settings, Deploy keys), the private half is this repo's secret `UPDATED_BUDGET_DEPLOY_KEY`. Do not remove either, or Getby stops updating.

# Part 2: rules shared by every repo

## Hard rules (these win over anything else in this file)
- No secrets in code. Keys, tokens and passwords live in Cloudflare or GitHub secrets, or in a local `.env` that git ignores. `.env.example` lists names only.
- Never commit to `main`. Work on a branch.
- Never deploy, publish or merge without Nate's OK.
- No real personal or patient data in files, tests or screenshots. Use made-up sample data.
- Don't delete files you didn't create without asking.
- Don't upgrade or add dependencies without saying why.
- Never force-push, and never rewrite history on a branch someone else uses.
- Plain words and short sentences in anything Nate reads. No em dashes.

## Session protocol
1. `git fetch` and `git pull`. Read this file, the top of `HANDOFF.md`, and the brief in `docs/briefs/` if there is one.
2. Check the lock. The first line of `HANDOFF.md` is `STATUS: FREE` or `STATUS: IN USE by <tool> on <branch> since <date time>`. Check it on `main` and on every open `claude/`, `codex/` or `gemini/` branch (`git show origin/<branch>:HANDOFF.md`). If another tool has it IN USE, stop and tell Nate.
3. Make your branch: `claude/<task>`, `codex/<task>` or `gemini/<task>`. Set the lock to IN USE on it, commit, and push the branch so the others can see it.
4. Commit small and often, with clear messages ("add water tracker card", not "updates").
5. Before stopping, even if usage is about to run out: commit, push, add a `HANDOFF.md` entry on top (date, tool, branch, what got done, what is half-done, exact next step, anything broken, commands to verify), and set the lock back to `STATUS: FREE`.

## Who does what
- **Claude Code:** plans, architecture, tricky bugs, security, writes the briefs, reviews and merges.
- **Codex:** well-defined coding tasks from a brief, plus tests and refactors.
- **Antigravity / Gemini:** bulk work from a brief: screens built from a spec, copy, docs, research, simple fixes.
- Every non-Claude change gets reviewed before it merges to `main`, by Claude Code or by a different tool than the one that wrote it.

## Versions and rollback
- `main` is the version that works. Work merges only after review, and only on Nate's OK.
- Before each merge to `main`, tag it: `git tag -a vYYYY.MM.DD-<short-name> -m "<what changed>"`, then push the tag.
- `v0-original` marks the starting point (2026-12-14).
- Undo a bad merge with `git revert <commit>` (safe, keeps history). Look at any saved version with `git checkout <tag>`.
- This laptop blocks pushes to `main` (a pre-push hook in each repo). When Nate has OK'd a merge: `ALLOW_MAIN_PUSH=1 git push origin main`. Never use that for anything else.
- Cloud tools are not covered by the laptop block, so in the cloud: push your branch and open a pull request. Never push to `main`.
