# Getby (public app): read this first

Read and follow AGENTS.md first.

Do not edit `index.html` here by hand. It is built from the UPDATED-BUDGET repo.

- The source is `cpromo210-tech/UPDATED-BUDGET`. Read its `CLAUDE.md` and `HANDOFF.md`.
- Getby is made by `public/build.py` in that repo, with the Getby screens in `public/setup.js` and `public/setup.css`.
- `.github/workflows/rebuild.yml` here checks UPDATED-BUDGET every 10 minutes. It tests, builds and publishes Getby only if something changed and every test passes. To publish right away, run that workflow by hand.
- To change Getby: change UPDATED-BUDGET, merge to its `main`, then run the rebuild workflow here or wait up to 10 minutes.
- Rollback branches: `keep-B4` to `keep-B13`.
