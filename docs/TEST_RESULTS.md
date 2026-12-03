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
| 2026-11-29 | 7469cbc | local | `./scripts/verify.sh M0` (CTO) | 612 e2e | 5 | 33 | FAIL: WF-116 footer counted 7 `/legal` links (duplicate link introduced by CTO); fixed in 9ede5e2 |
| 2026-11-29 | 9ede5e2 | local | `./scripts/verify.sh M0` (CTO): lint, typecheck | pass | 0 | — | VERIFY M0: PASS (8 checks) |
| 2026-11-29 | 9ede5e2 | local | unit (vitest) | 273 | 0 | 0 | verify.sh M0 |
| 2026-11-29 | 9ede5e2 | local | migrations (clean DB + drift check) | pass | 0 | — | verify.sh M0 |
| 2026-11-29 | 9ede5e2 | local | api (vitest, real PG) | 129 | 0 | 0 | verify.sh M0 |
| 2026-11-29 | 9ede5e2 | local | e2e M0 grep, 5 viewports, axe | 617 | 0 | 33 | verify.sh M0 (skips: per-viewport / run-once by design) |
| 2026-11-29 | 9ede5e2 | local | traceability / docs | 23/23 screens, 30/30 APIs | 0 | — | verify.sh M0 |
| 2026-11-30 | 37e26e3 | local (QA worktree, port 3202) | e2e full suite, 5 widths (QA baseline) | 1311 | 6 | 98 | 6 = trace-file ENOENT from a concurrent QA run sharing test-results (QA harness issue, not app); runs isolated afterwards |
| 2026-11-30 | e14d99b | local (QA worktree) | e2e/supplier/product-import-appeal.spec.ts (BR-PRD-18 update, b2becbe), 5 widths | 35 | 0 | 0 | docs/reviews/M1/qa.md |
| 2026-11-30 | 37e26e3 | local (QA worktree) | e2e/security/m1-permission-matrix.spec.ts (1280) | 14 | 0 | 0 | docs/reviews/M1/qa.md |
| 2026-11-30 | e14d99b + fc24ab3 tests | local (QA worktree, throwaway DB) | e2e full suite, 5 widths, all milestones | 1366 | 3 | 156 | 1148 passed in pass 1; 218 hit by an external kill of the app server were re-run with --last-failed and passed. The 3 failures = J3/J4 journey (375/768/1280), QA defect B1 |
| 2026-11-30 | e14d99b + fc24ab3 tests | local (QA worktree) | e2e/journeys (J3/J4) at 375/768/1280 | 0 | 3 | 0 | all 3 stop at 'Start Review' after resubmission: defect B1 (blocking, WF-062) |
| 2026-11-30 | 37e26e3 | local (QA worktree) | e2e/journeys with only the B1 step done via the VCASE assign API (not committed) | 3 | 0 | 0 | every other journey step passes at 375/768/1280 |
| 2026-11-30 | e14d99b + fc24ab3 tests | remote simulation (built app, no DATABASE_URL in runner) | e2e full suite, 5 widths | 802 | 0 | 723 | DB/fixture tests skip via e2e/remote.ts |
| 2026-11-30 | 37e26e3 | remote simulation with TEST_SUPPORT_SECRET (TSUP harness) | e2e/journeys (1280, B1 step via API, not committed) | 1 | 0 | 0 | journey harness works remotely |
| 2026-11-30 | fc24ab3 | local | `./scripts/verify.sh M1` (qa): lint, typecheck, migrations, docs | pass | 0 | — | VERIFY M1: FAIL (e2e, traceability) |
| 2026-11-30 | fc24ab3 | local | unit (vitest) / api (vitest, real PG) | 414 / 357 | 0 | 0 | verify.sh M1 |
| 2026-11-30 | fc24ab3 | local | e2e M1 grep (cumulative), 5 widths | 1304 | 50 | 156 | 47 = e2e helper originHeader() broke on PLAYWRIGHT_BASE_URL="" (fixed 9bb9a41); 3 = J3/J4 journey, defect B1. Traceability 49/50 (WF-062 in_progress, B1) |
| 2026-11-30 | 9bb9a41 | local | `./scripts/verify.sh M1` (qa): lint, typecheck, migrations, docs | pass | 0 | — | VERIFY M1: FAIL (e2e, traceability) |
| 2026-11-30 | 9bb9a41 | local | unit (vitest) / api (vitest, real PG) | 414 / 357 | 0 | 0 | verify.sh M1 |
| 2026-11-30 | 9bb9a41 | local | e2e M1 grep (cumulative), 5 widths | 1351 | 3 | 156 | 3 = J3/J4 journey stopped by defect B1 (WF-062, blocking); traceability 49/50 (WF-062 in_progress) — docs/reviews/M1/qa.md |
| 2026-11-30 | 661494f + rule tests | local (QA worktree, throwaway DB) | api: tests/api/product-image-rules.api.test.ts + tests/api/db/seed.api.test.ts (BR-PRD-04, BR-CAT-03) | 11 | 0 | 0 | — |
| 2026-11-30 | 661494f + rule tests | local (QA worktree, port 3391, throwaway DB) | e2e licence-format (WF-036/032, BR-ADM-09), verification-level-badge (WF-061, BR-VER-14), moderation-age (WF-063, BR-PRD-16), 5 widths | 20 | 0 | 0 | 2 of the 20 are expected failures (test.fail) at 375/390: queue cards show no age (BR-PRD-16 defect). First run: 5 failed on a wrong `ready()` wait in the new WF-036 test (test fixed) |
| 2026-11-30 | 661494f + rule tests | local (QA worktree) | eslint + tsc (root project: tests, e2e) on the changed files | pass | 0 | — | — |
| 2026-11-30 | 2d34f9d | local (CTO) | e2e journeys/m1-supply + verification, 5 widths | 56 | 0 | 34 | B1 fix confirmed (J3/J4 journey passes) |
| 2026-11-30 | 904911a | local (CTO) | `./scripts/verify.sh M1` | e2e 1387 | 2 | 156 | FAIL: transient axe document-title after client navigation (fixed 2ea44c5, helper waits for title) + trace artifact ENOENT from a parallel run; traceability 49/50 (WF-062) |
| 2026-11-30 | f34628f | local (CTO) | `./scripts/verify.sh M1` | unit 421 / api 392 / e2e 1409 | 5 | 156 | FAIL: WF-041 images at 5 widths (e2e server APP_BASE_URL pointed at :3000; fixed 15fcecf); traceability 49/50 |
| 2026-11-30 | c6be7c3 | local (CTO) | `./scripts/verify.sh M1` (lint, typecheck, unit, migrations, api, e2e, traceability, docs) | unit 421 / api 395 / e2e 1420 | 0 | 180 | **VERIFY M1: PASS (8 checks, commit c6be7c3)**; TRACE M1 50/50 screens, 146/146 APIs |
| 2026-11-30 | 42860cc | local (CTO) | `./scripts/verify.sh M1` (lint, typecheck, unit, migrations, api, e2e, traceability, docs) | unit 423 / api 398 / e2e 1435 | 0 | 195 | **VERIFY M1: PASS (8 checks, commit 42860cc)**; TRACE M1 50/50 screens, 146/146 APIs; final gate before PR |
| 2026-11-30 | 58bfe5b | local (QA worktree) | lint / typecheck (re-check M2 B3) | pass | 0 | — | docs/reviews/M2/qa.md |
| 2026-11-30 | 58bfe5b + 6262857 | local (QA worktree) | e2e/security/csp-nonce.spec.ts (+ JSON-LD pages) + e2e/marketplace/seo.spec.ts, 5 widths (re-check M2 B1, B4) | 36 | 0 | 44 | docs/reviews/M2/qa.md |
| 2026-11-30 | 58bfe5b + 222af45 | local (QA worktree) | e2e/journeys (M1 J3/J4 + M2 J1, T2-30), --repeat-each=2 | 12 | 0 | 8 | docs/reviews/M2/qa.md |
| 2026-11-30 | 6134944 code (main tree, docs-only commits on top) | local (tech-writer, throwaway DB via with-db) | api (`pnpm test:api`) | 637 | 0 | 19 | 3 suites that reseed in beforeAll (search-typo-tolerance, seeded-verification, db/constraints) failed to seed on the shared run DB (FK error, no test ran, counted as skipped); re-run alone: next row |
| 2026-11-30 | 6134944 code | local (tech-writer, throwaway DB) | api: the 3 reseeding suites alone | 19 | 0 | 0 | evidence for the M2 rows in API_INVENTORY (T2-33) |
| 2026-11-30 | 54c1516 + 39486e9 | local (QA worktree) | e2e/marketplace/m2-visibility.spec.ts + m2-visibility-tsup.spec.ts, all projects, two separate runs (gate failure at a2ff242: RATE-LIMITED) | 5 + 5 | 0 | 20 + 20 | docs/reviews/M2/qa.md |
| 2026-11-30 | a2ff242 | local (CTO, `./scripts/verify.sh M2`) | gate run 1 | e2e 1954 / api 637 | e2e 1 (m2-visibility RATE-LIMITED) / api 3 suites (reseed FK) | — | fixed in 39486e9, c5b3d7a, f1c73ba, fd52137 |
| 2026-11-30 | fd52137 | local (CTO, `./scripts/verify.sh M2`) | gate run 2 | e2e 1954 / api 657 | e2e 1 (wf-008 RATE-LIMITED: link prefetch spent the public-read budget) | — | fixed in f0a1b9a, 0e2c8a4 (D-28) |
| 2026-11-30 | 42c0360 | local (CTO, `./scripts/verify.sh M2`) | gate run 3 | e2e 1963 / api 659 / unit 717 | e2e 1 (A11Y-02 focus test at 375, not reproduced in 30 isolated runs) | 451 | efd67e8, 7e8f1cd |
| 2026-11-30 | 7e8f1cd | local (CTO, `./scripts/verify.sh M2`) | gate run 4: lint, typecheck, unit, migrations, api, e2e M0..M2 (5 widths), docs | e2e 1964 / api 659 / unit 717 | 0 | 451 (width/remote guards) | evidence for the 18 M2 TRACEABILITY rows; traceability itself failed only on the 6 rows awaiting this run |
| 2026-12-01 | f994fe2 | local (QA worktree, port 3101) | e2e/security/m3-permission-matrix.spec.ts (T3-34), chromium-1280 (+375 run: skipped by design), two runs | 12 | 1 (BQT-07 flag-off 401/403 instead of 404: app defect, routed to T3-37) | 13 (375) | docs/TASK_TRACKER.md T3-34 |
| 2026-12-01 | 43eb8a7 + T3-31 specs (6d8f79f, bb9041a) | local (QA worktree, port 3317, throwaway DB) | e2e M0–M2 grep (verify.sh tags), 5 widths, FF_RELEASE_M3_QUOTING on | 2110 | 74 | 461 | all 74 = e2e/shell/nav-no-404.spec.ts (new, D4) finding app defects: header Post RFQ / Messages and marketplace bottom nav lead signed-in non-buyers to the buyer-workspace denial; buyer viewer Post RFQ → RFQ-create denial; /support/search 404; footer Supplier login → /supplier denial for buyers. Rewritten M2 specs and C12 WF-011 pass; WF-062 passed at every width (C5). docs/TASK_TRACKER.md T3-31 |
| 2026-12-01 | cdac926 + 2603637 | local (QA worktree, port 3332, throwaway DB) | buyer M3 specs (wf-014-015, wf-016-017, wf-018, wf-019, m3-buyer-qa; T3-32), 5 widths | 220 | 10 (2 app defects × 5 widths: WF-016 viewer Post an RFQ → denial; WF-017 loading skeleton without status region) | 0 | docs/TASK_TRACKER.md T3-32 |
| 2026-12-01 | cdac926 + T3-33 specs (32f3123) | local (QA worktree, port 3133, throwaway DB) | e2e supplier + admin M3: wf-044-045, wf-046, wf-047-048, wf-044-048-roles-tabs (new), wf-067-trade-monitoring, wf-067-roles-states (new), 5 widths | 170 (+ re-run of the 2 new files 35) | 0 | 0 | docs/TASK_TRACKER.md T3-33; nits: rfq-detail loading without aria-busy, admin trade list stale ?q= |
| 2026-12-01 | f87c4ee | local (tech-writer T3-38, throwaway detached worktree, own DB cluster, 5 widths) | e2e `E2E_GREP="@WF-01[67]"`: wf-016-017-rfqs, m3-buyer-qa, m3-rfq-award (@J2), m3-permission-matrix | 74 | 0 | 31 (width guards) | evidence for TRACEABILITY WF-016 / WF-017 Done |
| 2026-12-01 | 002b26b (code = f87c4ee; docs-only commits on top) | local (tech-writer T3-38, main tree) | unit (`pnpm test:unit`), 95 files | 1075 | 0 | 0 | — |
| 2026-12-01 | 002b26b (code = f87c4ee) | local (tech-writer T3-38, throwaway DB via with-db) | api (`pnpm test:api`), 87 files | 890 | 0 | 20 | the 20 skipped are `tests/api/db/seed.api.test.ts`: its `pnpm` seed spawn hit the 120 s timeout (ETIMEDOUT, no assertion ran) while the machine was loaded; re-run alone: next row |
| 2026-12-01 | 002b26b (code = f87c4ee) | local (tech-writer T3-38, throwaway DB) | api: tests/api/db/seed.api.test.ts alone | 20 | 0 | 0 | together with the row above: 910/910 API tests passed |
| 2026-12-01 | — | — | **M3 gate `./scripts/verify.sh M3` (T3-39)** | pending | — | — | not run yet; also covers M3 nav-no-404 (80/80 recorded by QA, T3-31) and the M3 permission matrix (1,241 checks, T3-34) in a full run |
| 2026-12-01 | 5b1f7bb + 48e072e | local (QA worktree, port 7341, throwaway DB) | M3 QA pass: e2e/security/m3-concurrency.spec.ts (new) + e2e/journeys/m3-rfq-award.spec.ts (@J2), chromium-1280 | 6 | 0 | 0 | docs/reviews/M3/qa.md |
| 2026-12-01 | 5b1f7bb + 48e072e | local (QA worktree, port 7341, throwaway DB) | flake check: m3-concurrency + m3-rfq-award + m3-inquiry-quotation, chromium-375 + chromium-1280, --repeat-each=4 | 36 | 0 | 20 | width guards only; no flakes |
| 2026-12-01 | 5b1f7bb | local (QA worktree, port 7341, throwaway DB, run-only TEST_SUPPORT_SECRET) | e2e/marketplace/m2-visibility-tsup.spec.ts, 5 widths (skipped at every width in the gate: no secret) | 1 | 0 | 4 | width guards; docs/reviews/M3/qa.md N1 |
| 2026-12-02 | b2246df | local (QA throwaway worktree, `E2E_PORT=3472`, throwaway DB via scripts/with-db.mjs on the 54329 cluster, FF_RELEASE_M4_ORDERS on) | T4-40 `e2e/security/m4-permission-matrix.spec.ts` (chromium-1280) | 10 | 0 | 40 (run-once guards) | 1,284 checks: 1,168 matrix (62 M4 operations × 17 actors, cron, UPL-05 order purposes) + 116 targeted (cross-tenant, scope §7 cases, suspended supplier, view-as, no 2FA) |
| 2026-12-02 | b2246df | same run | T4-41 `e2e/journeys/m4-fulfilment.spec.ts`, 5 widths | 16 | 0 | 4 (cron test runs once) | UI journeys at 375/390/768/1280/1440; CRON-04/05 at 1280; earlier `--repeat-each=2` 32/32 |
| 2026-12-02 | b2246df | same run | `e2e/admin/wf-068-091-orders.spec.ts`, 5 widths (after the 332f49d Clear Flag label fix) | 30 | 0 | 0 | — |
| 2026-12-02 | b2246df | local (QA throwaway worktree) | lint / typecheck | pass | 0 | — | — |
| 2026-12-02 | b3cfccc + 7bae323 specs | local (QA throwaway worktree, `E2E_PORT=3473`, throwaway DB via scripts/with-db.mjs on the 54329 cluster) | M4 QA: `e2e/security/m4-concurrency.spec.ts` (chromium-1280) + `e2e/buyer/m4-buyer-qa.spec.ts` (chromium-1280), first run | 9 | 0 | 0 | docs/reviews/M4/qa.md |
| 2026-12-02 | b3cfccc + 7bae323 specs | same worktree | both new specs + `e2e/journeys/m4-fulfilment.spec.ts`, 5 widths, `--repeat-each=3` | 98 | 1 | 96 (width / run-once guards) | the failure is product defect S3 (buyer cancel losing to accept → 403, not 409); docs/reviews/M4/qa.md |
| 2026-12-02 | b3cfccc + race spec after S3 note | same worktree | `e2e/security/m4-concurrency.spec.ts`, chromium-1280, `--repeat-each=10` | 70 | 0 | 0 | — |
| 2026-12-02 | b3cfccc + new specs | same worktree | eslint (new specs) / `pnpm typecheck` | pass | 0 | — | — |
| 2026-12-02 | 2f4e4cf | local (`./scripts/verify.sh M4`, T4-37; log in that session's scratchpad `verify-m4-t437.log`) | **M4 gate**: lint, typecheck, unit (112 files), migrations, api (101 files), e2e M0–M4 (5 widths, 23.0 min), traceability, docs | unit 1517 / api 1126 / e2e 3114 | 0 | 581 (width / remote / run-once guards) | VERIFY M4: PASS (8 checks); docs/TASK_TRACKER.md T4-37. Last full gate run; the T4-43 fix loop changed code after it, so T4-45 re-runs the gate |
| 2026-12-03 | 05a7b81 | local (backend T4-43, throwaway DBs via scripts/with-db.mjs, cluster 54329) | lint / typecheck / unit | pass / pass / 1528 | 0 | 0 | docs/reviews/M4/qa.md "Fixes (T4-43)" |
| 2026-12-03 | 05a7b81 | same | api (`pnpm test:api`), 101 files | 1146 | 0 | 0 | the run before `05a7b81` had one pool connect timeout at suite start, fixed by `05a7b81`; docs/reviews/M4/qa.md |
| 2026-12-03 | 05a7b81 | local (throwaway worktree, `E2E_PORT=3291`) | e2e: m4-concurrency, wf-045 convert, wf-044-045, wf-044-048-roles-tabs, wf-069, wf-068-091, wf-026-095, request-order, wf-020-023 checkout, m4-permission-matrix, journeys/m4-fulfilment; 5 widths | 248 | 0 | 72 (width / run-once guards) | then m4-concurrency chromium-1280 `--repeat-each=5`: 35 passed, 0 failed; docs/reviews/M4/qa.md |
| 2026-12-03 | 0229972 (code 8ed63e4..7563cc9) | local (frontend T4-43, throwaway worktree, `E2E_PORT=3811`, throwaway DB) | 14 M4 screen specs (WF-020–027, WF-045, WF-049–052, WF-068–070, WF-091, WF-095, WF-098, m4-buyer-qa), 5 widths, first run | 350 | 5 | — | the 5 failures were one checkout heading-name assertion, fixed in `0229972`; docs/reviews/M4/ux-reviewer.md "Fixes (T4-43)" |
| 2026-12-03 | 0229972 | same | re-run `wf-020-023-checkout` + `wf-026-095-order-detail`, 5 widths | 75 | 0 | 0 | plus lint, typecheck, unit 1529/1529, api 92/92 (seed, buyer-orders, supplier-orders, admin-orders) |
| 2026-12-03 | 670cae1 | local (T4-F5 / perf M4 P1) | unit; `node scripts/bundle-budget.mjs`; e2e `e2e/marketplace`, `e2e/buyer/request-order.spec.ts`, `e2e/design-system`, `e2e/security/csp-nonce.spec.ts`, 5 widths | unit 1531 / bundle-budget PASS / e2e 970 | 0 | 200 | docs/reviews/M4/performance.md, PERFORMANCE_REPORT "Public first-load JS and Lighthouse" |
| 2026-12-03 | f221c7d (code 6a05569) | local (backend T4-43 perf part, throwaway DB) | api (`pnpm test:api`), 101 files; `scripts/migrate-check.mjs` | 1146 / migrate-check OK | 0 | 0 | the first run at `6a05569` failed only `schema.api.test.ts` (migration list), fixed in `f221c7d`; docs/reviews/M4/performance.md |
| 2026-12-03 | 6a05569 | local (worktree, `E2E_PORT=4519`) | e2e `wf-068-091-orders` + `wf-070-098-shipments`, 5 widths | 65 | 0 | 0 | docs/reviews/M4/performance.md |
| 2026-12-03 | — | — | **M4 gate `./scripts/verify.sh M4` after T4-43 (T4-45)** | pending | — | — | not run yet |
