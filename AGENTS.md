# AGENTS.md: rules for every AI tool here

This repo is the **live** Getby (getbymoney.com). The source is the **UPDATED-BUDGET** repo: read its `AGENTS.md` first, then its `HANDOFF.md`.

- Never edit `index.html` here by hand. It is built from UPDATED-BUDGET by `.github/workflows/rebuild.yml`.
- Every push to `main` here redeploys the Cloudflare Worker `getby`. Never push or merge to `main` without Nate's OK.
- This repo is public: no secrets. Cloudflare settings that are private (like the owner's email) live in Cloudflare, not here.

## Danger zones
Do not change how or where user data is stored without asking Nate first:
- `worker/index.js`: sign-in, sessions, sync (`/api/plan`), reports, and the D1 tables `users`, `sessions`, `plans`, `reports`, `admins`.
- `wrangler.jsonc`: the D1 database binding, routes and domains.
- A Cloudflare preview of a branch uses the same D1 database as the live site, so test previews signed out.

Tests: `node worker/test.mjs`, and UPDATED-BUDGET's `public/test-sync.js` against `worker/index.js`.
