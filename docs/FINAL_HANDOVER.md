# Final handover
Owner: release-manager. Draft written 5 Dec 2026 by tech-writer (T6-24) on `m6-hardening-staging` (code at `a342fd7`). **Status: draft, the release is NOT ready.**
- Security S6-1 (CRITICAL) is open until the founder acts on B-109.
- The staging gate (`verify.sh all --base-url` + D1 strict coverage) has not passed yet.
- M6 is not merged into `develop`.

The release-manager completes the sections marked *pending* after the T6-25 gate. Numbers in this file come from commands that were run. Nothing pending is counted as done.

## URLs (staging, API base, API docs, repo) and branch/tag
| What | Value |
|---|---|
| Staging (D-26) | `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`: the Vercel Preview branch URL of `develop`, behind Vercel Authentication, noindex. It serves M5 (`c53b7fc`, PR #41) until the M6 PR is merged. |
| M6 preview | `https://tenzen-mvp-git-m6-hardening-staging-nahean-rahman-s-projects.vercel.app` (branch pattern from DEPLOYMENT_GUIDE; same staging database) |
| API base | `/api/v1` on the staging host. Also `/api/auth/*` (Better Auth), `/api/health`, `/api/cron/*` (needs `CRON_SECRET`) and `/api/test-support/*` (staging and test only, secret header, 404 in production) |
| API contract | [`docs/api/openapi.yaml`](api/openapi.yaml) (OpenAPI 3.1, `info.version` `1.0.0-m6`, 448 operations); inventory [`docs/API_INVENTORY.md`](API_INVENTORY.md); guide [`docs/API_REFERENCE.md`](API_REFERENCE.md). A rendered `/api/docs` page is **planned**, not built. |
| Repository | `https://github.com/nahean-rahman/tenzenMvp` (public) |
| Branches | `develop` = staging; milestone branch `m6-hardening-staging` (PR to `develop` in T6-25); `main` belongs to the founder, is never built and was never pushed by agents |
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
- **ADR-002 (environments, amended by D-26).**
  - `develop` deploys to the Vercel Preview environment on the Hobby plan. All previews share the free Neon database `tenzen-staging`.
  - Staging runs with `APP_ENV=staging`, `ROBOTS_NOINDEX=true` and `MARKETING_MODE=off`.
  - Production builds are blocked in three ways (DEPLOYMENT_GUIDE).
  - Jobs: Hobby allows only daily cron and Vercel Cron runs only on production, so the jobs are meant to run from `staging-cron.yml` in GitHub Actions. That workflow does not run yet (B-83).
- **ADR-012 (remote test harness).**
  - Staging has no controllable clock.
  - Remote journeys create namespaced fixtures (TSUP-03), age only their own rows (TSUP-07), call the real cron routes with `CRON_SECRET`, read two stored facts (TSUP-08) and reset their namespace (TSUP-04).
  - Audit rows are never deleted.
  - Test-support answers 404 in production.
- Other ADRs:

  | ADR | Topic |
  |---|---|
  | ADR-003 | Local PostgreSQL without Docker |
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
Sources:
- `node scripts/trace-check.mjs all` → `TRACE all: PASS (wireframe files=132, screens 126/126 done, APIs 448/448 done)`, run 5 Dec 2026 in this session.
- `docs/WIREFRAME_INVENTORY.md`, `docs/API_INVENTORY.md` and `docs/FEATURE_INVENTORY.md`.

| Item | Required | Implemented | Tested (local gate evidence) | Verified on staging (D1) |
|---|---|---|---|---|
| Screens (WF-IDs) | 132 wireframes: 126 in scope (120 `in`, 5 tracking-only WF-020…023 and WF-054, 1 manual WF-052) + 6 deferred by ruling (WF-092, 093, 094, 096, 097, 104) | 126 / 126 Done in TRACEABILITY | 126 / 126 have a test tagged `@WF-xxx` and evidence | **pending**, nothing claimed. The count comes from `wf-coverage.mjs --strict` on the gate run. The last finished staging run (47440649595, `277b651`) failed 63 tests. |
| APIs | 448 rows: 355 in, 74 proposed (behind off flags), 7 test-only, 5 tracking-only, 7 manual | 448 / 448 done | every row lists its tests (trace-check) | covered only through the e2e staging run (pending) |
| Features | 210 rows: 163 in, 35 proposed, 12 deferred | see FEATURE_INVENTORY. Its status column was not back-filled for M0 (42 M0 rows still read `todo` although their screens are Done) and still carries "gate pending" labels from M3–M5, so screens and APIs are the reliable counts | — | — |
| Journeys | 4: J1 buyer, J2 RFQ, J3 supplier, J4 admin (`docs/GOALS.md`) | 4 / 4 have tagged e2e tests (trace-check) | passed locally and in remote mode against a local app (T6-16, TEST_RESULTS) | **pending** (zero skipped journey tests on staging, D1) |

The status machines for Order, Inquiry, RFQ, Quotation, Dispute and Ticket follow `docs/WORKFLOWS.md`, and every transition writes an audit row (BR-GEN-08).

## Test evidence, security audit, performance report, deployment verification
- **Local gates.**
  - M0–M5 were merged through `scripts/merge-milestone.sh` (PROGRAM_STATE: M0–M5 `verified`; PRs #5, #8, #9, #10, #25, #41).
  - The recorded gate runs are in `docs/TEST_RESULTS.md`. The M5 gate run itself has no counts row there.
  - The M6 local gate `./scripts/verify.sh M6` (T6-25) is **pending**.
- **M6 test work** (TEST_RESULTS):
  - Remote-mode runs against a local app: 37 staff spec files (T6-17), the journeys (T6-16) and the 22 staging smokes (T6-19).
  - T6-22 staging triage of run 47440649595: 1,797 passed, 63 failed, 2,742 skipped. The fixes are `427d80a`, `18bb97d` and `423b823`, verified against a local staging-like app.
- **Staging gate:** run 47466373246 at `a342fd7` was in progress at the time of writing. **Pending.**
- **Limits of the remote evidence** (reviewer N-4, KNOWN_ISSUES "Remote evidence depth"):
  - For the WF-IDs whose only remote test is a staging smoke, the staging evidence is render-level only: the screen renders for its role with no error state, no overflow and a clean axe scan. Those smokes run at 1280 only (WF-004 also at 375).
  - Their workflows are proven by the local suites and the API tests.
  - Remote auth calls are paced and wait out 429s. A rate-limit regression would therefore show as a slow run, not as a failure.
- **Security** (`docs/SECURITY_AUDIT.md`, `docs/reviews/M6/security.md`):
  - OWASP Top 10: A01 and A03–A10 PASS; A02 FAIL until S6-1 is closed.
  - Result: CRITICAL=1 (S6-1, open) HIGH=0 MEDIUM=0 LOW=1 (S6-4).
  - `pnpm audit`: 0 vulnerabilities at every severity.
- **Performance** (`docs/PERFORMANCE_REPORT.md`):
  - Staging Lighthouse, mobile: home 98, search 96, product 97, buyer 94; a11y 100 (run 47434731424).
  - The admin dashboard failed 3 of 4 six-page runs (76–87). The fix `63f04f5` measured 100 locally; the staging re-run is pending.
  - API p95 within the ADR-006 budgets. Bundle budget PASS.
- **Other review panels** (`docs/reviews/M6/`): reviewer, ux-reviewer, accessibility, performance and seo all end BLOCKING=0 after T6-22.
- **Deployment verification** (DEPLOYMENT_GUIDE, T6-15):
  - Migrations and seed on the staging DB are proven from `vercel inspect --logs` (m6 preview `eebe381`; `develop` `c53b7fc`).
  - `staging-noindex` and `staging-health` passed in run 47415454498.
  - The staging safety table covers noindex, no live marketing, the outbox email driver, no payment provider and no production builds.
  - Checklist with per-item status: `docs/RELEASE_CHECKLIST.md`.

## Monitoring configuration
- **Not configured:** Sentry (`SENTRY_DSN`) and PostHog (`NEXT_PUBLIC_POSTHOG_*`). D-26 allows staging to run without them until keys exist. No alerting is set up.
- **Available today:**
  - `vercel logs <deployment-url>` and `vercel inspect --logs`.
  - `GET /api/health`, which returns `{"status":"ok","db":"ok",…}` or 503.
  - GitHub Actions results for `ci`, `security`, `e2e-preview` and `lighthouse-staging`.
  - Audit rows (AUD-01 in the admin console) for every state change, test-support call, purge and export.

## Staging test accounts (location in password manager; no secrets here)
- **Who they are:** 46 fictional seed users on `@example.test`, covering buyers, suppliers and every staff role. They are listed in `docs/DATABASE_SCHEMA.md` "Seed accounts" and defined in `packages/db/seed/` (sample data per `docs/spec/11-sample-data.md`).
- **Password:** one shared staging password. It is kept in the founder's password manager, as the Vercel Preview variable `SEED_USER_PASSWORD` and as the GitHub Actions secret `STAGING_SEED_USER_PASSWORD`. It is due for rotation under B-109. The value is never written to the repository or to chat.
- **Staff 2FA:**
  - Staff need TOTP. Seeded staff accounts are not enrolled on staging; enrolment happens at the first sign-in.
  - CI uses throwaway test-support staff fixtures instead.
- **Access to the host:** staging is behind Vercel Authentication. Reviewers need access to the Vercel team, or the automation bypass (CI only).

## Known issues and blockers
- Full lists: [`docs/KNOWN_ISSUES.md`](KNOWN_ISSUES.md) and [`docs/BLOCKERS.md`](BLOCKERS.md).
- **Founder items that matter for this release:**
  - **B-109 (CRITICAL, security S6-1 / S6-4).** The founder must:
    - delete every existing workflow artifact;
    - rotate the staging Preview secrets and their GitHub copies (automation bypass, `TEST_SUPPORT_SECRET` / `STAGING_TEST_SUPPORT_SECRET`, `CRON_SECRET` / `STAGING_CRON_SECRET`, the seed user password);
    - review the staging audit rows for unexpected test-support use;
    - turn on Dependabot, secret scanning and CodeQL.

    This blocks the M6 merge.
  - **B-83.** The staging cron schedule never runs, because GitHub schedules run only from the default branch `main`, and dispatch answers 404. Fix: set the default branch to `develop`.
  - **B-107** (issue #43). A refund in a Failed settlement: logged only, behaviour unchanged.
  - **B-108** (issue #44). The meaning of "re-verified on staging". The CTO adopted the proposed default as D1.
  - **B-54.** `.env.example` still lacks the name `TEST_SUPPORT_SECRET`.
  - **B-45.** Email provider and sender domain.
  - **B-103.** The $50,000 two-person bar applies per batch (the aggregate flag is off).
  - **B-96…B-106.** M5 defaults behind off flags.
  - **B-84…B-95** and **B-49…B-59.** Earlier defaults, all listed in BLOCKERS.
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
  - Artifacts pass a secret scan before upload and are kept 3 days.
  - `security.yml` runs on PRs and weekly.
- **Jobs:**
  - `staging-cron.yml` lists CRON-01/02/03/04/05/07/08/09/10 and the `staging-flags` guard. It needs B-83 before it runs.
  - **Post-merge step for M6:** remove `rate-limits-purge` from `PENDING_ROUTES` and update the pin in `packages/shared/src/feature-flags.test.ts`.
- **Secrets:**
  - They are kept only in Vercel and GitHub and are set with `scripts/ops/staging-secrets.sh`, which prints names only.
  - Agents never read `.env*` files and never print a secret value.
- **Docs:**
  - `docs/PROJECT_STATUS.md` and `docs/PROGRAM_STATE.json` hold the program state.
  - `node scripts/docs-check.mjs <M>` and `node scripts/trace-check.mjs <M>` are the documentation gates.
- **Resilience and session recovery:** `docs/OPERATIONS_RESILIENCE.md`.

## Production-readiness assessment (explicit gaps)
Production is **out of V1 scope**. V1 targets a verified staging URL, and only the founder can create a production environment. The application is **not production-ready**. The known gaps are below.

| # | Gap | Source |
|---|---|---|
| 1 | S6-1: exposed staging secrets need rotation, and the repository security features are off (Dependabot alerts, secret scanning, CodeQL) | B-109, SECURITY_AUDIT |
| 2 | No production environment, domain, DNS or database. When one exists, `APP_ENV=production` refuses to start without an `https:` `APP_BASE_URL` (`31648b4`) | DEPLOYMENT_GUIDE "Production" |
| 3 | SEO-17: draft legal pages (D-19) and DRAFT help articles would be indexable and in the sitemap | KNOWN_ISSUES, SEO review M6 |
| 4 | Email: no verified sending domain or live provider setup. Staging uses the outbox (B-45). The per-company invitation cap (M1 L-5) is needed before live email | B-45, SECURITY_AUDIT |
| 5 | Payments: no payment provider. Statuses are tracking records set by Finance, and no funds move (D-24). Live payments would need a new integration, a new ADR and founder approval | D-24 |
| 6 | Monitoring: no Sentry or PostHog, no alerting | D-26 |
| 7 | Scheduled jobs: no production scheduler is set up (Vercel Cron on production would need a decision on the cron plan); staging jobs wait on B-83 | B-83, ADR-002 |
| 8 | Unapproved business rules: 74 proposed API rows and 35 proposed features sit behind off flags (B-49…B-106), and B-55 rules are enforced under a "strictest reading" policy without founder confirmation | BLOCKERS, BUSINESS_RULES |
| 9 | Finance controls: the two-person bar applies per batch (B-103, medium); any two holders of `admin.finance.settle` satisfy it (B-106) | SECURITY_AUDIT |
| 10 | Open low security items: M1 L-1 (bank-detail change needs no re-auth), L-3 rest, L-4 (invite token in the URL), L-6a (CDN cache after detach); M2 L-6/L-7 caps (B-67); M4 L-2 reminder cooldown (B-89) | SECURITY_AUDIT |
| 11 | Uploads are not virus-scanned | KNOWN_ISSUES |
| 12 | Marketing (GA4, Meta, feeds) is deferred to after V1 (D-11). Any feed must make image URLs absolute | D-11, SEO review M6 |
| 13 | Staging verification itself is not complete: the D1 per-WF staging count, J1–J4 on staging and the six-page Lighthouse gate are pending (T6-25) | this file |
| 14 | Perf P5: the staging and production DB collation has not been checked for the prefix searches | KNOWN_ISSUES |
