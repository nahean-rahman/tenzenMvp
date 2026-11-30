# Changelog
All notable changes are documented here ([Keep a Changelog](https://keepachangelog.com/en/1.1.0/), [SemVer](https://semver.org/)).

## [Unreleased] — M0 Foundations
Branch `m0-foundations`, not yet merged into `develop`. Evidence: `docs/TEST_RESULTS.md`, `docs/reviews/M0/qa.md`, `docs/TRACEABILITY.md`.

### Added
- **Development kit.** Claude Code orchestration, agents, skills, hooks, verification gates, program runner and documentation templates.
- **Kickoff and planning.**
  - Founder rulings D-01 to D-26 and ADR-001 to ADR-004.
  - Feature, wireframe, API, business-rule, roles and workflow inventories, the M0 task plan and the blocker log.
- **Repository.**
  - pnpm workspace with `apps/web`, `packages/shared`, `packages/db` and `packages/ui`.
  - Strict TypeScript, ESLint flat config and Prettier.
  - Exact-pinned dependencies, with an `effect` override for a Prisma transitive advisory.
- **Shared library** (`packages/shared`).
  - ID, money and date helpers.
  - The permission matrix (spec 12), status machines, workspace rules (D-13), feature-flag registry (D-10), upload rules (D-25 J5), auth policy constants.
  - Zod schemas shared by the API and the UI.
- **Database** (`packages/db`).
  - Prisma 7 with the `pg` adapter and the complete V1 schema: 58 models, `pg_trgm` and `citext`, ID counters.
  - Constraints and an append-only audit-log trigger.
  - M0 auth, upload, rate-limit and idempotency tables.
  - `writeAudit()` helper and an idempotent fictional seed (spec 11, D-20).
- **Design system** (`packages/ui`).
  - Tailwind v4 theme generated from `design/tokens`, self-hosted fonts.
  - Radix-based component library with status-badge mapping.
  - Non-production style guide at `/__styleguide` (WF-117 to WF-128) and ADR-DS-001.
- **App shell.**
  - Marketplace header, mega menu, search overlay, notifications panel, account menu with role-aware workspace switcher, and footer.
  - Buyer and supplier portal shells, and admin and support console shells.
  - 404, 500 and maintenance pages (WF-110 to WF-116, WF-122 to WF-124).
- **Auth.**
  - Better Auth server with email + password, 6-digit email verification code, password reset, and TOTP 2FA with backup codes.
  - Sign-in, sign-up, verify-email and buyer onboarding screens (WF-131, WF-132).
  - Admin and support staff sign-in with mandatory TOTP (WF-056, WF-057, WF-076).
  - Staff 30-minute idle timeout, failed-sign-in lock, OTP resend cooldown, and refusal of non-staff accounts on staff sign-in.
- **API layer** (`/api/v1`).
  - A `route()` wrapper with request ids, same-origin check, session and staff 2FA enforcement, permission checks, rate limits, Zod validation, ownership (404), idempotency keys and a shared error model.
  - M0 endpoints:
    - HLTH-01, CFG-01, CAT-01
    - AUTH-01..11, ME-01/02, ONB-01
    - UPL-01..09, NTF-01..04
  - OpenAPI 3.1 contract in `docs/api/openapi.yaml`.
- **File storage** (ADR-004).
  - Private Vercel Blob store with authorized, short-lived downloads and audit of private access.
  - Public-image route.
  - Local-disk driver for development and test.
- **Email.** Outbox driver, plus a Resend driver that redirects every staging message to a sandbox address.
- **Feature flags.** Database-backed overrides of the shared registry, exposed through CFG-01 and ME-01.
- **Tests.**
  - Vitest `unit` and `api` projects; the API tests run against a real PostgreSQL.
  - Local embedded PostgreSQL (ADR-003).
  - Playwright at 375, 390, 768, 1280 and 1440 with axe checks on every screen.
  - Server and browser permission-boundary suites.
- **CI and deployment.**
  - GitHub Actions `ci` (runs `verify.sh ci` on a `postgres:16` service), `security` (osv-scanner, `pnpm audit`, TruffleHog) and `e2e-preview` (runs against deployments with the protection-bypass header).
  - Vercel staging build (`scripts/vercel-build.sh`: migrate, seed, build). It refuses production.
  - Founder scripts for staging secrets and email.
- **Documentation.** System architecture, test plan, web route inventory, deployment guide, environment setup, design system, database schema and API reference.

### Changed
- Notification preferences and requester tickets moved to M2.
- Impersonation (IMP-01..03) moved to M1. Its endpoints return 404 in M0, which is tested.
- Staging email uses the outbox until `EMAIL_SANDBOX_REDIRECT` is set (B-45).

### Fixed
- AA-compliant contrast for primary button text.
- Next 16 static route handlers receive `params` as `{}`.
- Seed never uses the dev-only password on Vercel builds.
- Duplicate feature-flag names removed (`FF_BULK_IMPORT`, `FF_MODERATION_APPEAL`).
- Staff password reset returns to the right console.
- Portal 404 and 500 actions wrap at 768px.
- Account and region menus are non-modal.

### Security
- Staging and previews send `X-Robots-Tag: noindex, nofollow`, and `robots.txt` disallows everything.
- Production builds are blocked three ways: the ignored-build step, `git.deploymentEnabled.main=false`, and `vercel-build.sh`.
- Secrets live only in Vercel and GitHub secret stores. Staging rejects missing or dev-only secrets at startup.

### Known issues
Open QA findings are QA-01 to QA-07 in `docs/reviews/M0/qa.md`, none blocking:
- no staff session-timeout modal
- the console guard and the workspace switcher disagree on staff console access
- the FileUpload component has no API adapter yet
- BR-ACC-05 is enforced while still `proposed`
- `@smoke` is not part of the gate

Open blockers:
- B-44: the local network cannot reach the `*.vercel.app` edge
- B-45: staging email is in Resend test mode
