# Test plan
Owner: qa (kept in sync by tech-writer). Results of actual runs live in `docs/TEST_RESULTS.md`. Per-milestone QA reports are in `docs/reviews/M<N>/qa.md`. This file describes **how** we test. It does not claim any result.

## Principles
- No mocks of our own systems: API and e2e tests run against a real PostgreSQL and the real Next.js build (CLAUDE.md "no mocks"). External providers are replaced by their non-sending drivers: the email outbox and the local file driver.
- Every screen (WF-ID) reaches Done only with a passing Playwright test tagged `@WF-xxx`, server-side permission tests, and evidence in `docs/TRACEABILITY.md`.
- Tests are never deleted, skipped or loosened to get green. Viewport-specific `test.skip` (a desktop-only control on mobile, or the reverse) and run-once tests that mutate shared seed data are the only intended skips, and each must state its reason.

## Levels and tools
| Level | Tool | Location | Runs against | Command |
|---|---|---|---|---|
| Static | ESLint (flat config, 0 warnings), TypeScript strict | whole repo | — | `pnpm lint`, `pnpm typecheck` |
| Unit | Vitest project `unit` | `packages/*/src/**/*.test.ts`, `apps/web/src/**/*.test.ts` | pure functions: IDs, money, dates, permission matrix, status machines, flags, upload rules, workspaces, status-badge mapping, env validation, noindex, safe `next` | `pnpm test:unit` |
| API / contract | Vitest project `api` | `tests/api/**/*.api.test.ts` | route handlers called in-process against a fresh migrated database (`scripts/with-db.mjs`). Files run serially, 30 s timeout | `pnpm test:api` |
| DB / migration | Vitest (`tests/api/db/`) + `migrate-check.mjs` | `tests/api/db/*`, `scripts/migrate-check.mjs` | schema, constraints, append-only audit trigger, ID counters, seed. All migrations applied to an empty database, then a drift check against `schema.prisma` | `pnpm db:migrate:check` |
| Component | Playwright on the style guide (`/__styleguide`) | `e2e/design-system/*` | design-system components in a real browser. No jsdom: component logic is unit-tested as pure functions, behaviour in Playwright | via `pnpm e2e` |
| E2E | Playwright 1.65, chromium | `e2e/**/*.spec.ts` | production build (`next build && next start`, `APP_ENV=test`, port 3100 or `E2E_PORT`) on a fresh seeded database, or a deployed URL | `pnpm e2e` |
| Accessibility | `@axe-core/playwright` inside the e2e specs | `e2e/*/helpers.ts` | WCAG 2.1 A/AA, all rules, no exclusions, on each screen or open overlay | via `pnpm e2e` |
| Permission boundaries | Vitest + Playwright | `tests/api/permission-boundaries.api.test.ts`, `e2e/security/console-boundaries.spec.ts` | every role × endpoint and console matrix (see below) | via `pnpm test:api`, `pnpm e2e` |
| Performance | Lighthouse CI (**planned, M6**) | — | homepage, search, product detail, buyer dashboard on staging | — |
| Security | CI `security` workflow (osv-scanner, `pnpm audit --audit-level high`, TruffleHog, Dependabot) + `security` review agent | `.github/workflows/security.yml` | dependencies, secrets, code review | GitHub Actions |
| Staging smoke | Playwright `@smoke` + `curl /api/health` | `e2e/smoke.spec.ts` | deployed preview or staging | `PLAYWRIGHT_BASE_URL=<url> E2E_GREP=@smoke pnpm e2e` |

### Viewports
Every Playwright test runs in five projects, `chromium-375`, `-390`, `-768`, `-1280` and `-1440` (D-22). Each screen test asserts that the page has no horizontal overflow at that width.

## Tagging
- `@WF-xxx`: one or more per test, matching the screen's WF-ID in `docs/WIREFRAME_INVENTORY.md`. A test can carry several tags, for example `@WF-056 @WF-076`.
- `@J1`–`@J4`: the end-to-end journeys in `docs/GOALS.md`, which must pass by:
  - J2 by M3
  - J1, J3 and J4 by M5
  
  None exist yet; they are **planned** for M3–M5.
- `@smoke`: health and basic availability, for deployed URLs.

## How `verify.sh` selects tests
`./scripts/verify.sh M<N>` is the gate. It runs these steps:
1. Unless `--base-url` is given: lint, typecheck, unit, migration check and API tests.
2. `node scripts/program.mjs tags M<N>` builds a regex of every **in-scope** `@WF-xxx` tag whose milestone in `WIREFRAME_INVENTORY.md` is ≤ M<N>, plus the journeys due by then. The regex is exported as `E2E_GREP`, and `pnpm e2e --grep "$E2E_GREP"` runs it. Playwright fails when nothing matches.
3. `trace-check.mjs M<N>` and `docs-check.mjs M<N>`.

**Regression rule.** Tags are cumulative, so verifying M3 re-runs every M0–M3 screen test. A milestone cannot close while an earlier milestone's screen fails.

Current selection sizes (`program.mjs tags`, 29 Nov 2026): M0 24 tags, M1 51, M2 68, M3 81, M4 99, M5 and M6 130 (126 in-scope WF-IDs + 4 journeys).

**Known gap (QA-05).** `@smoke` is not part of the `verify.sh` selection. Adding it to the gate is a devops-lane change; until then the smoke spec is run explicitly.

## Environments and data
- **Local / CI database.**
  - Each `pnpm test:api`, `pnpm db:migrate:check` and local `pnpm e2e` run creates a uniquely named throwaway database with every migration applied, and drops it afterwards (`scripts/with-db.mjs`).
  - Locally `with-db.mjs` starts a private PostgreSQL 16 server for the run (`embedded-postgres`, in an OS temp directory on a free `127.0.0.1` port) and deletes it afterwards; nothing persists between runs (ADR-013). In CI it is the `postgres:16` service container. Tests never use the cloud development database `tenzen-dev`.
  - `with-db.mjs` refuses non-local hosts, so tests can never create databases on Neon.
- **Seed.**
  - E2E runs seed the throwaway database with the fictional spec-11 data (`packages/db/seed`, D-20). Accounts use `@example.test`, with the password from `SEED_USER_PASSWORD` (dev-only constant in development and test).
  - API tests create their own fixtures through helpers in `tests/api/_helpers.ts`.
- **Time.** Time-based rules use the injectable clock (`setClock` / `advanceClock`). It is disabled on staging and production. The M4 and M5 jobs (auto-cancel, auto-confirm, clearance) will be tested by moving this clock.
- **Email.** The outbox driver stores messages in `email_outbox`. Tests read OTPs and reset links from it, and no email is sent.
- **Files.** The local storage driver (`.local/uploads`, HMAC-signed URLs) is used when `BLOB_READ_WRITE_TOKEN` is absent and `APP_ENV=test`; it is allowed in automated tests only. `pnpm e2e` refuses to run locally if any `apps/web/.env*` file other than `.env.example` exists, so a local build never sees cloud credentials.
- **Staging runs.**
  - `PLAYWRIGHT_BASE_URL=<url>` (or `verify.sh M<N> --base-url <url>`) skips the local database and server.
  - Deployments are behind Vercel Authentication, so Playwright sends `x-vercel-protection-bypass` when `VERCEL_AUTOMATION_BYPASS_SECRET` is set.
  - `.github/workflows/e2e-preview.yml` runs the gate for the latest verified milestone on every successful deployment. It skips when the secret is absent.
  - **B-44:** the development Mac cannot reach the `*.vercel.app` edge IPs that DNS returns. Verify staging from GitHub Actions runners. Locally, pin the host to Vercel anycast `76.76.21.21` (`curl --resolve`, Chromium `--host-resolver-rules`).
- **Staging data** lives in the shared Neon database. Milestone previews and `develop` both write to it, so staging tests must not depend on an empty state.
- **Conditional skips on staging (review M0 N5).** A staging run (`PLAYWRIGHT_BASE_URL` set) has no `DATABASE_URL` (CI must never touch the staging database), no email outbox access and no local storage driver, so these e2e checks skip or narrow there. Each one runs in full locally and in CI on every `verify.sh` run (same test count as before), and the server rule behind it is covered by the API tests, which never run against staging. Until T1-01 (test-support API for OTP/outbox and fixtures) lands, staging runs cover the anonymous journeys and the seeded buyer and supplier owner journeys only.
  - The skip condition and reasons live in `e2e/remote.ts`: `test.skip(REMOTE, NEEDS_DB)` (direct database access), `NEEDS_STAFF_FIXTURE` (a 2FA-enrolled staff account; staff TOTP is never enrolled on staging seed accounts, because first-come enrolment would bind a secret nobody controls) and `NEEDS_FIXTURE_RESET` (non-idempotent change to shared seed data). Every reason ends with "remote harness planned (T1-01)".
  - `e2e/auth/helpers.ts` opens the database lazily (first use of `db`), so every spec still loads in a remote run. A test that touches `db` remotely without the skip fails with a message naming the missing `test.skip`.
  - Remote runs use 2 workers (`playwright.config.ts`). Seed accounts sign in once per run and share the session through the per-run cache in `e2e/shell/helpers.ts` (`E2E_RUN_ID`), which keeps the run under the 10/min per-IP auth limit. Vercel overwrites `X-Forwarded-For`, so `isolateClient` does not separate clients there.

  | Spec | What is skipped or narrowed on staging | Why | Still covered by |
  |---|---|---|---|
  | `e2e/auth/sign-in.spec.ts`: wrong password, `next` honoured, off-site `next`, timeout/suspended/unverified states, forgot-password reset journey | Whole tests (the render/validation test still runs) | `NEEDS_DB`: creates users in the run database, reads the reset link from the outbox, asserts audit rows | Local/CI e2e; `tests/api/auth.api.test.ts`, `tests/api/security-lockout.api.test.ts` |
  | `e2e/auth/sign-up.spec.ts` (all 3 tests) | Buyer sign-up + OTP + onboarding, existing-email non-disclosure, supplier sign-up | `NEEDS_DB`: reads the OTP from the outbox and asserts user/company rows | Local/CI e2e; `tests/api/auth.api.test.ts`, `tests/api/me-onboarding.api.test.ts`, `tests/api/security-otp-resend.api.test.ts` |
  | `e2e/auth/staff.spec.ts`: first staff sign-in enrols TOTP, later sign-in with code/backup code/trusted device, support agent sign-in | Whole tests (the admin sign-in render test still runs) | `NEEDS_STAFF_FIXTURE` | Local/CI e2e; `tests/api/staff-2fa.api.test.ts`, `tests/api/security-staff-2fa.api.test.ts` |
  | `e2e/auth/staff.spec.ts`: buyer refused on the admin sign-in | Whole test | `NEEDS_DB`: creates the buyer in the run database | Local/CI e2e; `tests/api/staff-2fa.api.test.ts` |
  | `e2e/auth/staff-recovery.spec.ts` (whole file) | Staff password reset, non-staff refusal audit row, verify-email code lifetime | `NEEDS_DB`: reads users, outbox links and audit rows from the run database | Local/CI e2e; `tests/api/staff-2fa.api.test.ts` |
  | `e2e/auth/staff-idle-timeout.spec.ts` (whole describe) | Staff 30-minute idle warning, expiry, server-side refusal, sign-out, refresh | `NEEDS_STAFF_FIXTURE` (one test also ages the session row in the DB) | Local/CI e2e; `tests/api/staff-2fa.api.test.ts` |
  | `e2e/security/console-boundaries.spec.ts`: "staff without 2FA", "a support agent's consoles", "console access equals the workspace switcher" (7 roles) | Whole describes (visitor guards, buyer denial, impersonation absence and the upload API still run) | `NEEDS_STAFF_FIXTURE` | Local/CI e2e; `tests/api/permission-boundaries.api.test.ts` |
  | `e2e/security/console-boundaries.spec.ts` "@WF-120 upload API" | Byte upload, complete and download after UPL-01 | Staging uses the Vercel Blob driver (no local PUT URL) | Local/CI e2e; `tests/api/uploads*.api.test.ts` |
  | `e2e/shell/console-shell.spec.ts` (whole describe) | Super admin console shell and switch to Support | `NEEDS_STAFF_FIXTURE` | Local/CI e2e; `tests/api/permission-boundaries.api.test.ts` |
  | `e2e/shell/review-a11y-ux.spec.ts`: staff navigation by role, enrolment wrong-code copy, idle-warning dialog | Whole tests (search shortcuts, buyer console denial, error summaries and verify-email still run) | `NEEDS_STAFF_FIXTURE` | Local/CI e2e; `apps/web` unit tests (`shell-a11y.test.ts`) |
  | `e2e/shell/notifications.spec.ts` "Mark All as Read" | Whole test | `NEEDS_FIXTURE_RESET`: marks SUP-1001's seeded unread notification read, so the next staging run would find nothing unread | Local/CI e2e; `tests/api/notifications.api.test.ts` |
  | `e2e/shell/notifications-states.spec.ts` (whole file) | Notification panel empty/error/many states | `NEEDS_DB`: creates accounts and notifications directly in the run database | Local/CI e2e; `tests/api/notifications*.api.test.ts` |
  | `e2e/shell/system-pages.spec.ts` "500 page" | Forced-error route | `__test` routes exist only in development and test | Local/CI e2e |
  | `e2e/shell/system-pages.spec.ts` "@WF-124 maintenance" | Toggling the maintenance setting and checking the banner/page | Writes the setting in the run database (`DATABASE_URL`) | Local/CI e2e |
  | `e2e/shell/mega-menu.spec.ts` | The CAT-01 response is not compared with a direct database query (the menu itself is still tested) | No database access | Local/CI e2e; `tests/api/config-categories.api.test.ts` |

  A new staging-only skip must use a reason from `e2e/remote.ts` and be added to this table in the same commit.
- **Remote runs in M1 (T1-01 test-support API).** The non-production test-support API (TSUP-01..05, `/api/test-support/*`) is built. The cross-role journey `e2e/journeys/m1-supply.spec.ts` (`@J3 @J4`) uses it through `e2e/journeys/harness.ts`:
  - Locally it reads staff, codes and fixtures from the run database.
  - Remotely, with `TEST_SUPPORT_SECRET` in the runner's environment, it gets the same records from the API. They are namespaced as `<role>.ns-…@example.test` and removed by TSUP-04 afterwards.
  - Remotely without the secret, it skips with `JOURNEY_NEEDS_HARNESS`.

  The other M1 specs that use the database directly still skip remotely with the `e2e/remote.ts` reasons above. The QA remote simulation recorded 802 passed, 0 failed and 723 skipped (`docs/TEST_RESULTS.md`). The staging secret is not set yet (B-54), so `e2e-preview` cannot use the harness until the founder runs `scripts/ops/staging-secrets.sh`.

## Permission-boundary suites
Every milestone extends both permission-boundary suites for its new endpoints and pages:
- `tests/api/permission-boundaries.api.test.ts` (server)
- `e2e/security/console-boundaries.spec.ts` (browser)

Each suite must cover:
- no session → 401 or a redirect to the right sign-in page with `?next=`
- forged cookie → 401
- wrong role → 403 or the Permission Denied page
- another tenant's resource → 404, never listed or counted, with no audit row for the access
- staff without TOTP in this session → 403 `two_factor_required`, or a redirect to the 2FA step
- staff idle for more than 30 minutes → 401 `session_idle_timeout`
- cross-origin mutation → 403 `origin_mismatch`
- endpoints not built yet (for example impersonation before M1) → 404

The M0 matrix and its evidence are in `docs/reviews/M0/qa.md`.

M1 adds a third suite for its pages and keys, `e2e/security/m1-permission-matrix.spec.ts`. It checks every staff role against each M1 admin page and list API (the page opens exactly when the role holds its key), write APIs without the key (403 `missing_permission`), customers on the admin console, staff without 2FA, supplier role limits on write APIs, and another supplier's product, document, member and import (404, nothing changes). The QA run reported 0 gaps (`docs/reviews/M1/qa.md`). Server-side role checks for each M1 endpoint are in the per-area API tests (`tests/api/supplier-*.api.test.ts`, `admin-*.api.test.ts`, `verification-console.api.test.ts`, `product-*.api.test.ts`, `impersonation.api.test.ts`, `invitations.api.test.ts`, `test-support.api.test.ts`).

## Coverage map
The authoritative per-WF-ID and per-API-ID mapping (specs, test names, status, commit) is `docs/TRACEABILITY.md` and the Tests column of `docs/API_INVENTORY.md`. `scripts/trace-check.mjs` enforces it.

| Milestone | Screens (WF) | APIs | Adds to the test suite |
|---|---|---|---|
| M0 Foundations | 24: WF-056, 057, 076, 110–128, 131, 132 | 30: HLTH, CFG, CAT-01, AUTH-01..11, ME-01/02, ONB-01, UPL-01..09, NTF-01..04 | unit tests for shared rules; API tests for auth, staff 2FA, workspaces, onboarding, uploads, notifications, config, DB constraints and seed; e2e for shell, auth, design system and console boundaries; axe on every screen |
| M1 Supply side (built; not yet merged) | 27 more (51 cumulative) | 116: SONB, SUP, TEAM, VER, VPOL, CAT-02, PRD, HS, AUSR, IMP, ASUP, VCASE, FLAG, MOD, ACAT, CRON-01, TSUP | API tests for every M1 operation; per-screen e2e tagged `@WF-xxx` for all 27 screens; the `@J3 @J4` supply journey; the M1 permission matrix; rule tests for BR-PRD-04, BR-CAT-03, BR-VER-14, BR-PRD-16, BR-ADM-09; design-system records page (`@T1-06`, `@T1-07`). Last gate: `verify.sh M1` PASS at `c6be7c3` (`docs/TEST_RESULTS.md`) |
| M2 Discovery (planned) | 17 more (68) | per `API_INVENTORY.md` | public pages, search/filter/sort, product and supplier detail, SEO metadata, structured data, sitemap, noindex checks; first accessibility/performance/SEO review |
| M3 Quoting (planned) | 12 more (80) | per `API_INVENTORY.md` | inquiry, RFQ and quotation state machines server-side with audit rows; journey `@J2` |
| M4 Fulfilment (planned) | 18 more (98) | per `API_INVENTORY.md` | order and shipment lifecycle; auto-cancel and auto-confirm jobs tested with the controllable clock |
| M5 Money, trust, support (planned) | 28 more (126) | per `API_INVENTORY.md` | clearance, settlements (second approval above $50,000), disputes, tickets with SLA, notification centre, audit search; journeys `@J1`, `@J3`, `@J4`; security review |
| M6 Hardening (planned) | — | — | `verify.sh all --base-url <staging>`; Lighthouse performance ≥ 85 and accessibility ≥ 95 on homepage, search, product detail and buyer dashboard; staging noindex and health checks; OWASP and dependency review with no open high/critical findings |

Cumulative screen counts are derived from `program.mjs tags` minus the journey tags (M3 adds `@J2`, M5 adds `@J1`, `@J3`, `@J4`; M5 and M6: 130 tags = 126 WF-IDs + 4 journeys).
