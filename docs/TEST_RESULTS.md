# Test results
Owner: qa. Remove the TEMPLATE marker only when this file holds real content (see the docs-sync skill).

Only record runs that actually happened.

| Date (UTC) | Commit | Target (local/preview/staging) | Suite | Passed | Failed | Skipped | Report link |
|---|---|---|---|---|---|---|---|
| 2026-11-29 | working tree before 37252b2 (incl. uncommitted backend work) | local | e2e M0 grep (baseline) | 380 | 2 | 23 | WF-132 onboarding hydration race at 768/1440 (test fixed in 4cdde1e) |
| 2026-11-29 | 4cdde1e | local (clean worktree) | e2e M0 grep | 437 | 0 | 23 | — |
| 2026-11-29 | 6e148b9 | local (clean worktree) | lint / typecheck | pass | 0 | — | — |
| 2026-11-29 | 6e148b9 | local (clean worktree) | unit (vitest) | 183 | 0 | 0 | — |
| 2026-11-29 | 6e148b9 | local (clean worktree) | api (vitest, real PG) | 85 | 0 | 0 | — |
| 2026-11-29 | 6e148b9 | local (clean worktree) | db:migrate:check | pass | 0 | — | — |
| 2026-11-29 | 6e148b9 | local (clean worktree) | e2e M0 grep (5 viewports) | 457 | 0 | 23 | docs/reviews/M0/qa.md |
| 2026-11-29 | 6e148b9 | local (clean worktree) | e2e @smoke | 2 | 1 | 0 | stale HLTH-01 keys in smoke spec (fixed in d94a4b6) |
| 2026-11-29 | d94a4b6 | local (clean worktree) | e2e @smoke (5 viewports) | 15 | 0 | 0 | — |
