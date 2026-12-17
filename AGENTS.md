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
Claude Code, Codex and Antigravity (Gemini) all open this same folder and work on the same branch, one at a time. Use your own name below: `claude`, `codex` or `gemini`. Reading and reviewing need no turn. Run the commands from the top folder of this project.

Start, before any edit:
1. `node ../../Documents/Codex/SharedTools/project-turn.mjs start codex`. If it is refused, stop and tell Nate who has the turn. Never break a lock.
2. `git status`, then `git pull`. Unfinished changes you did not make belong to the last tool. Ask Nate before touching them.
3. Read the top entry of `HANDOFF.md`, and the brief in `docs/briefs/` if there is one.
4. Stay on the branch that is checked out, and do not make a second copy of the folder. Only if it is on `main`, make `work/<task>` and leave the folder on it.

Finish, every time, even if usage is about to run out:
1. Run the tests. Say so plainly if something fails.
2. Add a `HANDOFF.md` entry on top: date, tool, branch, what got done, what is half-done, exact next step, anything broken, commands to verify.
3. Commit only your own files, in small commits with clear messages. Push the branch. Never push `main`.
4. `node ../../Documents/Codex/SharedTools/project-turn.mjs finish codex`

If a tool stopped without finishing, Nate reopens that tool and asks it to finish its turn. Cloud tools cannot see the turn: there, use your own branch and open a pull request.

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
