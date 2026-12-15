# Decisions

One line per big decision: date, what, why. Newest at the bottom.

- 2026-12-14: Code lives on GitHub under cpromo210-tech so Claude Code, Codex and Gemini can each continue the work.
- 2026-12-14: `v0-original` tag marks the version before the shared setup.
- 2026-12-14: Web app or Expo rebuild is decided later, one app at a time (see the Apps Master Plan in Nate's vault).
- 2026-12-14: BUDGET-APP stays public (the scan found no keys or personal data). Its source, UPDATED-BUDGET, became private because its history holds personal budget data.
- 2026-12-14: Getby stays a website for now; any Expo move waits for the redesign (the Getby UI chat's decision in UPDATED-BUDGET).
- 2026-12-14: The rebuild job reads private UPDATED-BUDGET with a read-only deploy key (secret UPDATED_BUDGET_DEPLOY_KEY). Chosen over a personal token: one repo, read-only, no expiry.
