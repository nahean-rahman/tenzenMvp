# Final handover
Owner: release-manager. Draft written 5 Dec 2026 by tech-writer (T6-24) at `a342fd7`; completed 5 Dec 2026 by tech-writer on `m6-hardening-staging` (`211090a` + docs) from the gate evidence the CTO ran in this session; updated 6 Dec 2026 by tech-writer on `chore/m6-post-merge` with the post-merge evidence (M6 merged into `develop` as `6dbf8c5`, PR #46). Updated 11 Dec 2026 by the CTO on `chore/cloud-first-infra` for the cloud-first infrastructure ruling (D-30, ADR-013), the closed post-merge items and the B-109 follow-ups. Every number in this file comes from a command that was run; nothing pending is counted as done.

**Status (18 Dec 2026): V1 verified on staging; preparing a controlled production soft launch at app.tenzen.shop (mission `.tenzen/MISSION-2026-12-18.md`). Production go-live needs the founder's approval and the reply "deploy now"; see `docs/FINAL_PRODUCTION_READINESS_AUDIT.md` (verdict: NO-GO today, CONDITIONAL GO once the P0 items are closed) and `docs/FINAL_PRODUCTION_CHECKLIST.md`.** History: until 18 Dec 2026 the status was "V1 verified on staging; founder sign-off pending; not production-ready".
- **18 Dec 2026:** PR #68 (end-to-end findings) merged as `9dbf2ec3`. QA baseline on `9dbf2ec3`: lint and typecheck clean, unit 2052/2052, API 1463/1463, migrate-check OK, `pnpm build` OK; the `e2e-preview` run on `9dbf2ec3` (50300577424) was still running when this was written. Staging DB at 32/32 migrations. Launch PRs merged into `develop` on 18 Dec 2026 with green CI: #70 (soft-launch guards: D-32 flags, D-33 invite-only, e-mail hardening; `af89332a`), #73 (security fixes; `b4295233`), #72 (production release gate, crons, prod monitor, bootstrap-admin; `9d5ca576`), #69 (Actions cost; `0adec1a6`). Still open: #71 (legal draft gate). The lead also deleted stale local branches, worktrees and stashes after a backup bundle `~/tenzenMvp-backups/refs-2026-12-18.bundle` (67 refs; restore with `git fetch <bundle> 'refs/*:refs/*'`), and recorded one force-push to the #71 feature branch in the audit's process notes. The six launch documents are listed under "Production-readiness assessment".
- Merge: `./scripts/merge-milestone.sh M6` → `VERIFY M6: PASS (8 checks, commit da868cd)` (lint, typecheck, unit, migrations, api, e2e, traceability, docs), CI checks green, state commit `8ba39eb` ("chore(program): M6 verified"), `MERGE M6: MERGED PR #46 into develop` (squash `6dbf8c5`, 5 Dec 2026). The pre-merge `e2e-preview` run 47556083718 on `8ba39eb`: `VERIFY all: PASS (5 checks, commit 8ba39eb)`.
- Staging deployment: `develop` at `6dbf8c5` (`tenzen-l3hjmjc9p…vercel.app`, target `preview`, Ready) is aliased to the staging URL. Its build log shows 26 migrations with none pending, the fictional seed (`seed: users 46`, `seed: products 15`) and the renditions backfill (`scanned 211, updated 196 (392 renditions), already complete 15, failed 0`).
- Staging gate on `develop`: `e2e-preview` run 47571452874 (`6dbf8c5`) → `VERIFY all: PASS (5 checks, commit 6dbf8c5)`, and `wf-coverage.mjs --strict` (D1) green: J1 6/6, J2 3/3, J3 6/6, J4 9/9 with zero skips, 0 in-scope WF-IDs without a passed staging test.
- Lighthouse six-page gate on `develop`: `LIGHTHOUSE GATE: PASS` (run 47571452831 at `6dbf8c5`; earlier runs 47521248246, 47495601048 and 47480643027 also passed).
- Local gate: `./scripts/verify.sh M6` → `VERIFY M6: PASS (8 checks, commit d11f1f9)`, and again at `da868cd` inside the merge script.
- Security (at the M6 merge): `CRITICAL=0 HIGH=0 MEDIUM=1 LOW=1`. Superseded 11 Dec 2026: `CRITICAL=0 HIGH=0 MEDIUM=0 LOW=1` (S6-1R closed; S6-4 CodeQL remains). The 18 Dec 2026 security review found no critical or high code vulnerability (`pnpm audit --prod`: 0). S6-1 is closed (B-109 steps 1–2, `ba9ee71`). Every other M6 review report ends BLOCKING=0.
- **Infrastructure (D-30, ADR-013, 11 Dec 2026):** cloud-first. Development uses the cloud Development environment (Neon `tenzen-dev`, Blob `tenzen-dev-files`); staging uses Preview-only resources (Neon `tenzen-staging`, Blob `tenzen-staging-files`); nothing is connected to Production. The Mac keeps no database (tests use a throwaway server per run). `develop` is the default branch, so `staging-cron` runs daily (run 48743966801: 9/9 routes 200) and `staging-monitor` checks health every 2 hours. Plans: Vercel Pro + Observability Plus, Neon Launch (details and budget: `docs/ACCESS.md`).
- **Closed since 6 Dec 2026:** B-109 follow-up (b) (secrets rotated, `develop` redeployed, `e2e-preview` run 47589841519 and `lighthouse-staging` run 47589841477 passed on `6dbf8c5`); B-109 step 3 / S6-1R (no audit row outside CI runs); B-83 (default branch `develop`); B-54 (`.env.example`); PR #47 merged (`5a6fe9c`); PR #42 closed as superseded; SF-6 / B-02 GitHub Pro and B-45 Resend deferred by D-30. Superseded 18 Dec 2026: B-45 (e-mail) is reopened for the soft launch; real e-mail delivery is required for sign-up, password reset and invitations.
- **D-31 (12 Dec 2026): every proposed business rule approved and built.** The founder approved every proposed default in `docs/BLOCKERS.md`. 77 flags whose approved default enables a behaviour are now on outside production (APPROVED_FLAGS); 13 stay off because their approved default rejects the behaviour. The partly built features were completed (discovery and reviews, trade screens, orders and shipments, finance, account and policy; per-document unlock B-85; lockout fix B-24; Support "View as Requester"). FEATURE_INVENTORY: 192 done, 8 rejected by D-31, 12 deferred. Local on `feat/d31-approved-rules`: unit 2052/2052, API 1463/1463, Playwright chromium-1280 920 passed / 0 failed. Staging verification on `9a1e10e` (13 Dec 2026): e2e-preview run 49066028400 `VERIFY all: PASS`, 1867 passed, 0 failed, 126/126 in-scope WF-IDs; Lighthouse and staging-monitor green. It took four fix rounds: five specs still expected the pre-D-31 behaviour, and the saved-replies loader had an a11y defect. After the batched Dependabot updates (#66), staging passed again on `b1b33b0` (e2e-preview run 49083838261: `VERIFY all: PASS`, 1866 passed, 0 failed, 2 flaky passed on retry).
- **Final staging verification (11 Dec 2026):** `e2e-preview` run 48785486336 on `9cfa651` (PR #50, key-action analytics): `VERIFY all: PASS (5 checks, commit 9cfa651)`, Playwright 1864 passed, 0 failed, 4 flaky, 2742 skipped (remote guards); `wf-coverage --strict`: every journey fully passed, 0 in-scope WF-IDs without a passed test; `lighthouse-staging` run 48785486492 success; `staging-monitor` run 48815846564: `HTTP 200, status=ok, db=ok, version=9cfa651`.
- **Re-verified after the cloud-first merge (11 Dec 2026):** `e2e-preview` run 48754598065 on `fdad481` (PR #48, cloud-first): `VERIFY all: PASS (5 checks, commit fdad481)`, Playwright 1867 passed, 0 failed, 1 flaky, 2742 skipped (remote guards); `wf-coverage --strict`: every journey fully passed, 0 in-scope WF-IDs without a passed test; `lighthouse-staging` run 48754598167 success; `staging-monitor` run 48755458815: `HTTP 200, status=ok, db=ok, version=fdad481`. Spending approved by the founder (11 Dec 2026).
- **Still open:** founder sign-off; B-03 content (logo, official contact details); S6-4 remainder (CodeQL deferred by D-30; repository public until GitHub billing is fixed). The proposed business rules were all approved by D-31 (12 Dec 2026) and are built.
- **Still open for production (18 Dec 2026):** the 19 founder decisions in `docs/FINAL_PRODUCTION_CHECKLIST.md` (payment model A vs B, the D-32 flag list, legal texts, e-mail provider and DNS, production infrastructure, Standard Protection, the `app` CNAME, the release gate, repository private, the allowlist, …); approved legal texts (D-19); live e-mail (B-45 reopened); production bootstrap (first Super Admin, categories, FX rate, help articles); merging PR #71 (#69, #70, #72 and #73 merged on 18 Dec 2026); the mobile audit (founder condition, 18 Dec 2026).
- Production blockers: see "Production-readiness assessment" at the end.

## URLs (staging, API base, API docs, repo) and branch/tag
| What | Value |
|---|---|
| Staging (D-26) | `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`: the Vercel Preview branch URL of `develop`, behind Vercel Authentication, noindex (`X-Robots-Tag: noindex` header and robots.txt `Disallow: /`, both checked by `verify.sh` `staging-noindex`). It serves M6 (`6dbf8c5`, PR #46) since 5 Dec 2026. Superseded 18 Dec 2026: it serves `develop` @ `9dbf2ec3` (PR #68). |
| Production (planned) | `https://app.tenzen.shop`: not created yet (founder approval; `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`). tenzen.shop and www stay the WordPress site. |
| M6 preview | `https://tenzen-mvp-git-m6-hardening-staging-nahean-rahman-s-projects.vercel.app` (branch pattern from DEPLOYMENT_GUIDE; same staging database and environment). The pre-merge M6 staging gates ran against this branch's preview deployment. |
| API base | `/api/v1` on the staging host. Also `/api/auth/*` (Better Auth), `/api/health`, `/api/cron/*` (needs `CRON_SECRET`) and `/api/test-support/*` (staging and test only, secret header, 404 in production) |
| API contract | [`docs/api/openapi.yaml`](api/openapi.yaml) (OpenAPI 3.1, `info.version` `1.0.0-m6`, 448 operations at M6; 464 since D-31, 18 Dec 2026 recount); inventory [`docs/API_INVENTORY.md`](API_INVENTORY.md); guide [`docs/API_REFERENCE.md`](API_REFERENCE.md). A rendered `/api/docs` page is **planned**, not built. |
| Repository | `https://github.com/nahean-rahman/tenzenMvp` (public until GitHub billing is fixed; default branch `develop` since 11 Dec 2026) |
| Branches | `develop` = staging (M6 merged as `6dbf8c5`, PR #46); post-merge branch `chore/m6-post-merge` (`4d55dfc`; superseded: merged with PR #47 as `5a6fe9c`); latest `develop` `9dbf2ec3` (PR #68, 18 Dec 2026); `main` belongs to the founder, is never built and was never pushed by agents |
| Tag | none (no release tag created) |

## Confirmed architecture
As built, with the decisions that govern it:
- **ADR-001 (stack).**
  - One Next.js 16 App Router app (TypeScript, React 19) with four route groups: marketplace + buyer, `/supplier`, `/admin`, `/support`.
  - A pnpm workspace with `apps/web`, `packages/ui`, `packages/db` and `packages/shared`.
  - Tailwind CSS v4 from `design/tokens`, with Radix primitives.
  - Route handlers under `/api/v1` against an OpenAPI-first contract, with Zod schemas shared with the UI.
  - PostgreSQL 16 with Prisma 7 (Neon on staging), Better Auth (email + password, email OTP, mandatory staff TOTP, 30-minute staff idle timeout), and a private Vercel Blob store.
  - Tests: Vitest, Playwright and axe-core.
  - Where the build differs from the ADR text:
    - Lighthouse runs through its Node API in `scripts/lighthouse-staging.mjs`, not through Lighthouse CI (T6-13).
    - Sentry is not configured.
    - Staging email uses the outbox driver, not a sandbox redirect (B-45).
    - 18 Dec 2026: the production e-mail provider (Resend, recommended) and error tracking are decided in the soft-launch mission (audit E-04, M-03).
- **ADR-002 (environments, amended by D-26).**
  - `develop` deploys to the Vercel Preview environment (team plan: Pro since 30 Nov 2026, D-30). All previews share the Neon database `tenzen-staging` (Launch plan, Preview only). Development has its own Neon `tenzen-dev` and Blob `tenzen-dev-files` (ADR-013).
  - Staging runs with `APP_ENV=staging`, `ROBOTS_NOINDEX=true` and `MARKETING_MODE=off`.
  - Production builds are blocked in three ways (DEPLOYMENT_GUIDE).
  - Jobs: Vercel Cron runs only on production, so the jobs run from `staging-cron.yml` in GitHub Actions, daily since the default branch became `develop` (B-83 resolved 11 Dec 2026).
- **ADR-012 (remote test harness).**
  - Staging has no controllable clock.
  - Remote journeys create namespaced fixtures (TSUP-03), age only their own rows (TSUP-07), call the real cron routes with `CRON_SECRET`, read two stored facts (TSUP-08) and reset their namespace (TSUP-04).
  - Audit rows are never deleted.
  - Test-support answers 404 in production.
- Other ADRs:

  | ADR | Topic |
  |---|---|
  | ADR-003 | Local PostgreSQL without Docker (superseded by ADR-013, 11 Dec 2026: no local database; throwaway servers for tests) |
  | ADR-004 | Private file storage |
  | ADR-005 | Optimistic concurrency |
  | ADR-006 | Search and visibility |
  | ADR-007 | SEO; the §8 release switches are all removed |
  | ADR-008 | Trade state machines |
  | ADR-009 | Private trade file reads |
  | ADR-010 | Orders and shipments |
  | ADR-011 | Money, disputes and support |

  The architecture overview is in `docs/SYSTEM_ARCHITECTURE.md`.

## Counts (required / implemented / tested / verified): screens, features, APIs, workflows
Sources (all counted 5 Dec 2026 in this session, not estimated):
- `docs/WIREFRAME_INVENTORY.md`: 132 WF rows; Scope `in` 120, `tracking-only` 5, `manual` 1, `deferred` 6; Status `done` 126, `todo` 6 (the deferred rows).
- `docs/TRACEABILITY.md`: 132 WF rows; Status `Done` 126, `todo` 6; every Done row lists tests; the 6 `todo` rows (WF-092, 093, 094, 096, 097, 104) have no tests and no route.
- `docs/API_INVENTORY.md`: 448 rows; Scope `in` 355, `proposed` 74, `test-only` 7, `tracking-only` 5, `manual` 7; Status `done` 448; no row without tests. Superseded 18 Dec 2026 (recount): 464 rows, equal to the 464 OpenAPI operations; Scope `in` 361, `in (D-31)` 42, `proposed` 42 (D-10 screens plus CRON-06 and ADSP-13, whose flags are approved-off), `test-only` 7, `tracking-only` 5, `manual` 7; Status `done` 464. Route handlers: 448 concrete + AUTH-01…15 via `/api/auth/[...all]` + SLA-03 (no route, B-101).
- `docs/FEATURE_INVENTORY.md`: 210 rows; Scope `in` 163, `proposed` 35, `deferred` 12. Superseded 13 Dec 2026 (after D-31): 212 rows: 192 done, 8 rejected by D-31, 12 deferred.
- `node scripts/trace-check.mjs M6` → `TRACE M6: PASS (wireframe files=132, screens 126/126 done, APIs 448/448 done)`.
- Staging run 47571452874 on `develop` (`6dbf8c5`), `wf-coverage.mjs --strict` (D1); the same counts held on the M6 preview run 47521248247.

| Item | Required | Implemented | Tested (local gate `d11f1f9`) | Verified on staging (D1, `develop` run 47571452874 at `6dbf8c5`) |
|---|---|---|---|---|
| Screens (WF-IDs) | 132 wireframes: 126 in scope (120 `in`, 5 tracking-only WF-020…023 and WF-054, 1 manual WF-052) + 6 deferred by ruling (WF-092, 093, 094, 096, 097, 104) | 126 / 126 Done in TRACEABILITY | 126 / 126 have a passing test tagged `@WF-xxx` (TRACE M6 126/126; e2e 3599 passed / 0 failed) | **126 / 126** in-scope WF-IDs have at least one passed staging test (0 with zero passed). For the 22 smoke-only WF-IDs the staging evidence is render-level (see "Limits of the remote evidence") |
| APIs | 448 rows: 355 in, 74 proposed (behind off flags), 7 test-only, 5 tracking-only, 7 manual | 448 / 448 done | 448 / 448 list their tests (TRACE M6 448/448); API suite 1372 passed | exercised through the staging e2e run (1867 passed, 0 failed); there is no per-API staging count |
| Features (at the M6 gate, 5 Dec 2026; superseded: see the note under this table) | 210 rows: 163 in, 35 proposed, 12 deferred | statuses re-synced 11 Dec 2026: **all 163 in-scope features done**; overall 168 `done`, 6 `done (API)`, 17 built or partly built behind off flags (proposed rules), 7 not built (proposed, flag off), 12 deferred by rulings (see FEATURE_INVENTORY) | covered by the screen and API counts above | covered by the staging gate |
| Journeys | 4: J1 buyer, J2 RFQ, J3 supplier, J4 admin (`docs/GOALS.md`) | 4 / 4 have tagged e2e tests | passed in the local gate | **4 / 4**: J1 6/6, J2 3/3, J3 6/6, J4 9/9 ran and passed, 0 skipped, 0 failed |

Superseded 18 Dec 2026: APIs 464 (448 route handlers + 15 AUTH via the catch-all + SLA-03 without a route; 0 proposed business rules, D-31); features 192 done / 8 rejected / 12 deferred; unit 2052/2052, API 1463/1463 on `9dbf2ec3`; latest completed staging e2e run 49083838261 on `b1b33b0` (1866 passed, 0 failed). The table above is the M6 gate record.

The status machines for Order, Inquiry, RFQ, Quotation, Dispute and Ticket follow `docs/WORKFLOWS.md`, and every transition writes an audit row (BR-GEN-08).

## Test evidence, security audit, performance report, deployment verification
- **Local gates.**
  - M0–M6 were merged through `scripts/merge-milestone.sh` (PRs #5, #8, #9, #10, #25, #41, #46). M6: `VERIFY M6: PASS (8 checks, commit da868cd)`, CI green, state commit `8ba39eb`, `MERGE M6: MERGED PR #46 into develop` (squash `6dbf8c5`).
  - M6: `./scripts/verify.sh M6` → `VERIFY M6: PASS (8 checks, commit d11f1f9)`: lint, typecheck, unit 1974, migrations, API 1372, e2e 3599 passed / 0 failed (M0–M6 regression), TRACE M6 126/126 screens and 448/448 APIs, DOCS PASS (`docs/TEST_RESULTS.md`). `d11f1f9` includes `9c7817f`, `d53f660`, `325f90b` and `ffffa5a`.
  - History: the earlier local gate `VERIFY M6: PASS (8 checks, commit 58e411c)` (e2e 3594 passed) predates those commits.
- **Staging gate on `develop`** (run 47571452874, `e2e-preview`, `deployment_status` on `6dbf8c5`, `verify.sh target: all`): `passed: e2e traceability docs staging-noindex staging-health`, `failed: none`, `VERIFY all: PASS (5 checks, commit 6dbf8c5)`.
  - Playwright: 1867 passed, 0 failed, 1 flaky, 2742 skipped (2.4 h). The skips are remote-mode guards and by-design width guards; `--strict` counts any `NEEDS_*` journey skip as a failure, and there were none.
  - `wf-coverage.mjs --strict`: J1 6/6, J2 3/3, J3 6/6, J4 9/9 with zero skips; 0 in-scope WF-IDs without a passed test; 0 journeys not fully passed.
  - Report handling: redaction replaced 5 bypass values, the secret scan found 0 hits, and the artifact was uploaded.
  - Pre-merge: run 47556083718 on `8ba39eb` (`VERIFY all: PASS (5 checks, commit 8ba39eb)`; 1866 passed, 2 flaky; strict coverage J1–J4 complete; scan 0 hits) and the M6 preview run 47521248247 on `ffffa5a` (`VERIFY all: PASS (5 checks, commit ffffa5a)`; 1866 passed, 0 failed, 2 flaky, 2742 skipped; redaction 5 values, scan 0 hits).
  - History: run 47505419563 (head `ba9ee71`) — its verify step passed (`VERIFY all: PASS (5 checks, commit ba9ee71)`; Playwright 1867 passed, 0 failed, 1 flaky `@WF-120`), but its CI conclusion was `failure` at the pre-upload secret-scan step: the bypass header appeared in a failed request's error text in `results.json`. The upload was skipped and nothing was published. That is why `ffffa5a` was made (redaction before the scan; no HTML report on remote runs).
- **Limits of the remote evidence** (reviewer N-4, KNOWN_ISSUES "Remote evidence depth"):
  - For the WF-IDs whose only remote test is a staging smoke, the staging evidence is render-level only: the screen renders for its role with no error state, no overflow and a clean axe scan. Those smokes run at 1280 only (WF-004 also at 375).
  - Their workflows are proven by the local suites and the API tests.
  - Remote auth calls are paced and wait out 429s. A rate-limit regression would therefore show as a slow run, not as a failure.
- **Security** (`docs/SECURITY_AUDIT.md`, `docs/reviews/M6/security.md`):
  - Final line after the re-check at `ba9ee71`: `SECURITY: CRITICAL=0 HIGH=0 MEDIUM=1 LOW=1`.
  - S6-1 (CRITICAL) closed: code fix `277b651` plus B-109 steps 1–2 (`ba9ee71`: all earlier artifacts deleted, staging secrets rotated).
  - S6-1R closed 11 Dec 2026: every IP-bearing `audit_logs` row since 29 Nov 2026 (72,109) falls inside a GitHub Actions run window, 0 outside. S6-4 (LOW) partly resolved: Dependabot alerts on, secret scanning with push protection on; CodeQL deferred (D-30). Current line: `CRITICAL=0 HIGH=0 MEDIUM=0 LOW=1` (CTO evidence, `docs/SECURITY_AUDIT.md`).
  - S6-5 fixed (`minimatch` 11.0.10, `325f90b`). `pnpm audit`: no known vulnerabilities.
- **Performance** (`docs/PERFORMANCE_REPORT.md`): staging Lighthouse run 47571452831 on `develop` (`6dbf8c5`), mobile median, `LIGHTHOUSE GATE: PASS` (perf ≥ 85, a11y ≥ 95):

  | Page | Perf | A11y |
  |---|---|---|
  | home | 99 | 100 |
  | search `/search?q=jute` | 97 | 100 |
  | product PRD-5203 | 98 | 100 |
  | buyer dashboard | 99 | 100 |
  | supplier dashboard | 100 | 100 |
  | admin dashboard | 96 | 100 |

  History: runs 47521248246 (`ffffa5a`, home 100, the other pages as above), 47495601048 (`d53f660`) and 47480643027 (`68b74b7`) also passed. API p95 is within the ADR-006 budgets; bundle budget PASS.
- **Review panel** (`docs/reviews/M6/`): reviewer, ux-reviewer, accessibility, performance, seo and qa end BLOCKING=0 after fixes; security as above.
- **Deployment verification** (DEPLOYMENT_GUIDE, T6-15):
  - Migrations and the fictional seed on the staging DB are proven from `vercel inspect --logs`. The `develop` deployment `tenzen-l3hjmjc9p…vercel.app` (`Cloning … (Branch: develop, Commit: 6dbf8c5)`, target `preview`, Ready, aliased to the staging URL) logs `26 migrations found in prisma/migrations`, `No pending migrations to apply.`, `seed: fictional sample data (docs/spec/11), APP_ENV=staging`, `seed: users 46`, `seed: products 15`, then `Build Completed` and `Deployment completed` (RELEASE_CHECKLIST items 1 and 3). Earlier: gate deployment `tenzen-5qgdz4t4y` (`ffffa5a`), m6 preview `eebe381`, `develop` `c53b7fc`.
  - Renditions backfill, same `develop` build log: `renditions backfill: start`, `scanned 211, updated 196 (392 renditions), already complete 15, failed 0`, `renditions backfill: done` (RELEASE_CHECKLIST item 4).
  - `staging-noindex` and `staging-health` passed on `develop` in run 47571452874 (and on the M6 preview in run 47521248247).
  - Staging safety (DEPLOYMENT_GUIDE "Staging safety", DECISIONS): `MARKETING_MODE=off` on Preview and `live` refused outside production; no pixels or feeds (D-11); email uses the `outbox` driver (stored, never sent; B-45); no payment provider, payment statuses are Finance tracking records (D-24); no SMS integration; production builds blocked.
  - Checklist with per-item status and owners: `docs/RELEASE_CHECKLIST.md`.

## Monitoring configuration
- **Configured (D-30, ADR-013):** Vercel runtime logs and Observability (Pro, Observability Plus); server errors logged with the request id that clients get as `X-Request-Id`; `GET /api/health` (status, DB check, commit); `staging-monitor.yml` every 2 hours, which opens a `staging-down` GitHub issue (e-mail to the owner) and closes it on recovery. Details: `docs/DEPLOYMENT_GUIDE.md` "Monitoring and logs".
- **Deferred (D-30):** Sentry (`SENTRY_DSN`) and PostHog (`NEXT_PUBLIC_POSTHOG_*`).
- **Available today:**
  - `vercel logs <deployment-url>` and `vercel inspect --logs`.
  - `GET /api/health`, which returns `{"status":"ok","db":"ok",…}` or 503.
  - GitHub Actions results for `ci`, `security`, `e2e-preview` and `lighthouse-staging`.
  - Audit rows (AUD-01 in the admin console) for every state change, test-support call, purge and export.

## Staging test accounts (location in password manager; no secrets here)
- **Who they are:** 46 fictional seed users on `@example.test`, covering buyers, suppliers and every staff role. They are listed in `docs/DATABASE_SCHEMA.md` "Seed accounts" and defined in `packages/db/seed/` (sample data per `docs/spec/11-sample-data.md`; `database/seed/` holds the seed assets and README).
- **Password:** one shared staging password. It is kept in the founder's password manager, as the Vercel Preview variable `SEED_USER_PASSWORD` and as the GitHub Actions secret `STAGING_SEED_USER_PASSWORD`. It was rotated under B-109 step 2 (`ba9ee71`); B-109 follow-up (b) (rotate it once more now that M6 is merged, then redeploy `develop`) is still open with the founder. Superseded: it was rotated under follow-up (b) on 6 Dec 2026 (`develop` redeployed; `e2e-preview` run 47589841519 passed). The value is never written to the repository or to chat.
- **Staff 2FA:**
  - Staff need TOTP. Seeded staff accounts are not enrolled on staging; enrolment happens at the first sign-in.
  - CI uses throwaway test-support staff fixtures instead.
- **Access to the host:** staging is behind Vercel Authentication. Reviewers need access to the Vercel team, or the automation bypass (CI only).

## Known issues and blockers
- Full lists: [`docs/KNOWN_ISSUES.md`](KNOWN_ISSUES.md) and [`docs/BLOCKERS.md`](BLOCKERS.md).
- **Founder items that matter for this release:**
  - **B-109** (security S6-1 / S6-1R / S6-4). Steps 1–3 and follow-up (b) are done (see "Closed since 6 Dec 2026" above and `docs/BLOCKERS.md`). Left: CodeQL (deferred, D-30) and making the repository private once GitHub billing is fixed.
  - **SF-6 / B-02** (branch protection needs GitHub Pro): deferred by D-30; guard hooks and `merge-milestone.sh` remain the control.
  - **B-83:** resolved 11 Dec 2026 (default branch `develop`).
  - **B-107** (issue #43). A refund in a Failed settlement: logged only, behaviour unchanged. Superseded: approved by D-31 and built 12 Dec 2026: PAY-08 refuses a refund while the payment's settlement is Scheduled, Processing or Failed (`finance/payments.ts` `UNPAID_SETTLEMENT`; verified in code 18 Dec 2026).
  - **B-108** (issue #44). The meaning of "re-verified on staging". The CTO adopted the proposed default as D1, which the staging gate applied.
  - **B-45.** Email provider and sender domain: deferred by D-30; staging uses the outbox. Superseded 18 Dec 2026: reopened as a production blocker (Resend on `notify.tenzen.shop`, founder decision 6).
  - History (before D-31): **B-55** (strictest reading without founder confirmation), **B-103** (two-person bar per batch, aggregate flag off), **B-96…B-106** (M5 defaults behind off flags), **B-84…B-95** and **B-49…B-59** (earlier defaults).
  - **B-49…B-106.** Superseded 12 Dec 2026: approved by D-31 and built; B-55 (strictest reading for restrict-only rules) confirmed by D-31 §5; the B-103 aggregate bar and the B-106 Finance-role second approver are in force outside production (FF_SETTLEMENT_AGGREGATE_THRESHOLD on; B-106 has no flag). In production every flag is off until the D-32 release list (PR #70, pending founder signature).
- **Test and CI issues:**
  - `@WF-120` upload test (`e2e/design-system/upload.spec.ts:79`) is flaky at chromium-1280 (runs 47440649595 and 47505419563, passed on retry; runs 47521248247 and 47556083718 had 2 flaky tests, the `develop` run 47571452874 had 1): should-fix, qa lane. Mitigated 13 Dec 2026 (`9a1e10e`, PR #64: the test retries the Browse Files press).
  - CI report redaction (`ffffa5a`): remote runs redact the known secret values before the scan and write no HTML report, so the remote artifact holds `results.json` and `verify-output.log` only. Confirmed in run 47521248247 and on `develop` in run 47571452874: 5 values redacted, secret scan 0 hits, upload done.
- **Open review notes** (non-blocking): UX-M6-4, A11Y-M6-07, SEO-M6-03/04, perf P5 (staging DB collation), reviewer N-3 (the export audit count is taken at start), and N-4 (above).
- **Operational notes:**
  - A full staging e2e run takes about 2.5 hours.
  - A 2FA verify that returns 429 still counts toward the 5-attempt limit.

## Maintenance and operations
- **Deploy:** merge a PR into `develop`. Vercel builds it with `scripts/vercel-build.sh`: generate, `prisma migrate deploy` on the unpooled URL, the idempotent fictional seed with guarded repairs, the renditions backfill (on `develop` builds), then `next build`.
- **Rollback:** revert on a branch and open a PR into `develop`. Migrations are forward-only, so write a fix migration (DEPLOYMENT_GUIDE "Rollback procedure").
- **CI on every staging deployment:**
  - `e2e-preview.yml` runs `verify.sh all --base-url` and then `wf-coverage.mjs --strict`.
  - `lighthouse-staging.yml` runs the six-page gate.
  - Both share the `staging-shared-db` concurrency group.
  - Remote reports are redacted (`scripts/ci/redact-artifact-secrets.mjs`, `ffffa5a`), then pass a secret scan before upload (the scan is the gate), and are kept 3 days. Remote runs write no HTML report.
  - `security.yml` runs on PRs and weekly.
- **Jobs:**
  - `staging-cron.yml` lists CRON-01/02/03/04/05/07/08/09/10 and the `staging-flags` guard. It runs daily (B-83 resolved 11 Dec 2026; run 48743966801: all 9 routes 200). Superseded: since D-31 it calls 10 routes (CRON-11 `supplier-metrics` added); production uses Vercel Cron from `apps/web/vercel.json` (PR #72).
  - The M6 post-merge step (`4d55dfc`, merged with PR #47 as `5a6fe9c`) removed `rate-limits-purge` from `PENDING_ROUTES`; no cron route is pending.
- **Secrets:**
  - They are kept only in Vercel and GitHub and are set with `scripts/ops/staging-secrets.sh`, which prints names only.
  - Agents never read `.env*` files and never print a secret value.
- **Docs:**
  - `docs/PROJECT_STATUS.md` and `docs/PROGRAM_STATE.json` hold the program state.
  - `node scripts/docs-check.mjs <M>` and `node scripts/trace-check.mjs <M>` are the documentation gates.
- **Resilience and session recovery:** `docs/OPERATIONS_RESILIENCE.md`.

## Production-readiness assessment (explicit gaps)
**V1 is verified on staging; founder sign-off is pending. It is not production-ready.** Production is out of V1 scope: V1 targets a verified staging URL, and only the founder can create a production environment.

Superseded 18 Dec 2026: the founder's soft-launch mission brings a controlled production launch at app.tenzen.shop into scope. Production changes (deploy, database, DNS, billing) still need founder approval, and production deploys only after the founder replies "deploy now". The current assessment and plan are in:
- `docs/FINAL_PRODUCTION_READINESS_AUDIT.md` (findings P0–P3, verdict)
- `docs/FINAL_PRODUCTION_CHECKLIST.md` (engineering, owner, provider and operations rows; the 19 founder decisions; the final gate)
- `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md` (exact steps and rollback)
- `docs/PRODUCTION_CUTOVER_AND_ROLLBACK.md` (DNS for app.tenzen.shop; Phase 2 plan for the root domain)
- `docs/SOFT_LAUNCH_OPERATIONS_GUIDE.md` (team procedures, manual payments under Model A)
- `docs/POST_LAUNCH_ROADMAP.md`

The table below is the 5–11 Dec 2026 record; each row says where it stands on 18 Dec 2026. The staging verification rests on the post-merge `develop` evidence above (`6dbf8c5`: run 47571452874 `VERIFY all: PASS`, Lighthouse run 47571452831 PASS).

Production blockers and known gaps:

| # | Gap | Source |
|---|---|---|
| 1 | SEO-17: draft legal pages (`/legal/*`, D-19 placeholders) and DRAFT help articles would be indexable and listed in the sitemap in production. 18 Dec 2026: gated by `LEGAL_TEXT_APPROVED` in PR #71 (open); the approved texts are founder decision 3 | KNOWN_ISSUES (SEO-17 / SEO-M6-05), SEO review M6, audit L-01/L-02 |
| 2 | No production environment, domain, DNS or database. `APP_ENV=production` must be set with an `https:` `APP_BASE_URL`, or the app refuses to start (`31648b4`); `MARKETING_MODE` must be decided. 18 Dec 2026: planned at app.tenzen.shop (runbook) | DEPLOYMENT_GUIDE "Production", PRODUCTION_DEPLOYMENT_RUNBOOK |
| 3 | ~~S6-1R~~ closed 11 Dec 2026 (no audit row outside CI runs). For production: staging secrets and the test-support API must never be configured there (the app refuses `TEST_SUPPORT_SECRET` with `APP_ENV=production`) | B-109 step 3, SECURITY_AUDIT |
| 4 | S6-4: CodeQL is off (GHAS deferred, D-30) and the repository is public; Dependabot alerts and secret scanning are on | B-109 step 4, SECURITY_AUDIT |
| 5 | Open founder blockers: none from B-03…B-108 except B-03 content (B-107 and B-108 approved by D-31; B-107 built: PAY-08 refuses while the settlement is Failed); a production scheduler (Vercel Cron `crons` in `apps/web/vercel.json`, PR #72, merged 18 Dec 2026; runs once production exists). History: "B-107 (refund in a Failed settlement), B-108 (meaning of staging re-verification; D1 adopted by the CTO); a production scheduler (Vercel Cron on production, or keep GitHub Actions)" | BLOCKERS |
| 6 | ~~Unapproved business rules: 119 rules are `proposed` in BUSINESS_RULES; 74 proposed API rows and 35 proposed features sit behind off flags (B-49…B-106); B-55 rules are enforced under a "strictest reading" policy without founder confirmation~~ Closed by D-31 (12 Dec 2026): 0 rules are `proposed` (359 approved, 22 rejected, 381 total; of the 119 proposed rules, 115 were approved and 4 rejected). 77 approved flags are on outside production and 13 approved-off flags stay off everywhere; B-55 was confirmed by D-31 §5. For production every flag is off until the founder's production flag release list (D-32, `PRODUCTION_FLAGS`, PR #70 merged 18 Dec 2026, founder signature pending) | BUSINESS_RULES, API_INVENTORY, FEATURE_INVENTORY, BLOCKERS |
| 7 | Email: no verified sending domain or live provider setup; staging uses the outbox (B-45). The per-company invitation cap (M1 L-5) is needed before live email. 18 Dec 2026: required for the soft launch (B-45 reopened; Resend on `notify.tenzen.shop`; PR #70, merged 18 Dec 2026, makes production fail closed without a provider key and hardens the driver); M1 L-5 still open, mitigated by invite-only sign-up | B-45, SECURITY_AUDIT, audit E-01…E-05 |
| 8 | Payments: no payment provider. Statuses are tracking records set by Finance, and no funds move (D-24). Live payments need a new integration, ADR and founder approval. 18 Dec 2026: soft launch with manual bank transfers outside Tenzen; Finance records and verifies; Model A (buyer pays the supplier) vs Model B (Tenzen collects) is founder decision 1 | D-24, audit F-01, SOFT_LAUNCH_OPERATIONS_GUIDE §8 |
| 9 | Monitoring: Vercel logs/Observability, health endpoint and the `staging-monitor` alert issue exist (D-30); Sentry, PostHog and paging-grade alerting are deferred. 18 Dec 2026: production adds `prod-monitor.yml` (hourly, PR #72, merged 18 Dec 2026; inert until `vars.PRODUCTION_URL` is set) and Vercel Observability alerts; Sentry remains an owner decision | D-30, DEPLOYMENT_GUIDE, audit M-01…M-03 |
| 10 | Finance controls: B-103 (aggregate bar, FF_SETTLEMENT_AGGREGATE_THRESHOLD) and B-106 (second approver must hold the Finance role, no flag) are built; production needs the D-32 flag list to switch on B-103, FF_SETTLEMENT_GUARDS and FF_PAYMENT_INSTALMENTS (receipt before clearance). History: "the two-person bar applies per batch (B-103, medium); any two holders of `admin.finance.settle` satisfy it (B-106)" | SECURITY_AUDIT, business-rules review 18 Dec 2026 |
| 11 | Open low security items: M1 L-1 (bank-detail change needs no re-auth), L-3 rest, L-4 (invite token in the URL), L-6a (CDN cache after detach); M2 L-6/L-7 caps (B-67); M4 L-2 reminder cooldown (B-89); M5 S7 (B-19, flag off). 18 Dec 2026: M5 S7 fixed by D-31 (`payment_receipt` purpose enforced, `finance/invoices.ts:392`); M1 L-1 re-authentication built in PR #73 (merged 18 Dec 2026: SUP-04 needs the current password) | SECURITY_AUDIT |
| 12 | Uploads are not virus-scanned. 18 Dec 2026: proposed as accepted for the soft launch with the existing compensating controls (founder decision 16) | KNOWN_ISSUES, audit ST-03 |
| 13 | Marketing (GA4, Meta, feeds) is deferred to after V1 (D-11). Any feed must make image URLs absolute | D-11, SEO review M6 |
| 14 | Perf P5: the staging and production DB collation has not been checked for the prefix searches | KNOWN_ISSUES |
| 15 | Release steps for staging: all done (M6 merge, `develop` build log incl. the renditions backfill, `develop` verify and Lighthouse, B-109 follow-up (b), PR #42 closed, PR #47 merged). Founder sign-off pending. 18 Dec 2026: PR #68 merged (`9dbf2ec3`) | RELEASE_CHECKLIST items 22, 23 |
