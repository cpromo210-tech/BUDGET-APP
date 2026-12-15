# How Getby works (plain English)

For Nate. Updated whenever the way the app works changes.

Getby is the free public money tracker at https://getbymoney.com.

- **Two repos make Getby.** UPDATED-BUDGET holds the source (your private tracker plus the Getby parts). This repo, BUDGET-APP, holds the built page and the server.
- **How a change goes live:** change UPDATED-BUDGET, merge it to its `main`, then this repo's rebuild job builds Getby, tests it, and publishes it. Every push to this repo's `main` redeploys the Cloudflare Worker named `getby`.
- **Where data lives:** a person's numbers stay on their phone. If they sign in, the server (`worker/index.js`) keeps their synced plan in a Cloudflare D1 database called `getby-accounts` (tables `users`, `sessions`, `plans`, `reports`, `admins`).
- **What each folder does:** `index.html` is the built app (never edit by hand). `worker/` is the server and its tests. `wrangler.jsonc` connects the server to the database and the domain. `privacy.html` and `terms.html` are the legal pages.
- **Private source (2026-12-14):** UPDATED-BUDGET is private, so the rebuild job uses a read-only key to read it. See AGENTS.md.

## How the AIs share this repo
- Three tools can work here: Claude Code, Codex and Antigravity (Gemini). Each one reads `AGENTS.md` first.
- `HANDOFF.md` is the baton. Its first line says whether someone is working (`STATUS: IN USE ...`) or not (`STATUS: FREE`). The newest note is on top and always says the exact next step.
- Each tool works on its own branch (`claude/...`, `codex/...`, `gemini/...`). `main` only changes when you say OK.
- Every saved version before a merge gets a tag like `v2026.12.14-short-name`. `v0-original` is where everything started.

## Working in the cloud (saves laptop RAM)
Once a repo is on GitHub, these tools can work on it without running on the laptop. Use them only for repos with no personal or patient data.

**Claude Code on the web** (Claude Pro, Max, Ultra or Team plan)
1. Go to https://claude.ai/code and sign in.
2. Connect GitHub when it asks, and approve on GitHub's page.
3. For private repos, install the Claude GitHub App (https://github.com/apps/claude) and pick this repo. Another way: in a terminal run `gh auth login`, then `/web-setup` inside Claude Code.
4. It works on its own branch and pushes it. The "Create PR" button opens a pull request. Merging still needs your OK.

**Codex cloud** (ChatGPT Plus or higher)
1. In ChatGPT on the web or the desktop app, start a chat and choose Work in > Cloud.
2. Pick or make an environment for this repo, and connect GitHub when it asks. Environments live under Settings > Codex Cloud > Environments.
3. When it is done, it can commit or open a pull request. Claude Code reviews it before you merge.

The laptop push block does not reach the cloud. The rule in AGENTS.md (branches and pull requests only) still applies.
