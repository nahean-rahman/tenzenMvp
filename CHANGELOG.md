# Changelog
All notable changes are documented here ([Keep a Changelog](https://keepachangelog.com/en/1.1.0/), [SemVer](https://semver.org/)).

## [Unreleased] — M1 Supply side
Branch `m1-supply`, not yet merged into `develop`. Evidence: `docs/TEST_RESULTS.md`, `docs/TRACEABILITY.md` and the review reports in `docs/reviews/M1/`. The last recorded gate run is `./scripts/verify.sh M1` PASS at `c6be7c3` (unit 421, API 395, e2e 1420 passed / 0 failed / 180 skipped; traceability 50/50 screens and 146/146 APIs). The fixes after it (`587c370`, `350b0dd` and later docs commits) have no recorded gate run yet.

### Added
- **Supplier registration** (WF-031 to WF-033). `/onboarding/supplier` has three steps: company basics; legal and bank details (bank details encrypted with a dedicated `BANK_DETAILS_ENCRYPTION_KEY`, last 4 shown); factory, team and terms. It submits for verification (SONB-01..04).
- **Supplier portal.**
  - Dashboard (WF-035) and company profile with legal-field re-review (WF-036, SUP-01..05; BR-VER-08).
  - Team and access with invitations (WF-037, TEAM-01..07).
  - Verification center and resubmission (WF-034, WF-087; VER-01..05), and the public verification criteria page `/legal/verification-criteria` (WF-089, VPOL-01).
  - Products (WF-038 to WF-043; PRD-01..16): list, detail, add and edit with revisions while live, CSV import with image references that sends valid rows to Pending Review (BR-PRD-18, `FF_PRODUCT_CSV_IMPORT`), and moderation appeals (`FF_MODERATION_APPEALS`).
- **Invitations.** `/auth/invite/[token]` accepts supplier team and staff invitations (TEAM-06, TEAM-08, TEAM-09). Tokens are hashed, single-use and expire after 7 days; staff must enrol TOTP before console access.
- **Admin console.**
  - Users and staff (WF-059, WF-060; AUSR-01..13): filters, bulk suspend, staff invitations with several roles, reset access, and read-only, audit-logged impersonation (IMP-01..03, moved here from M5).
  - Suppliers (WF-061; ASUP-01..09) with a detail drawer, notes, suspend and reactivate, and manual level changes.
  - Verification console (WF-085, WF-062, WF-086, WF-088; VCASE-01..14): queue dashboard, case page, compliance review with a document viewer, per-document decisions, and an audit trail.
  - Product moderation queue and detail (WF-063, WF-064; MOD-01..09) with a 24-hour age target (BR-PRD-16).
  - Category taxonomy editor (WF-065; ACAT-01..08) and HS code mapping (WF-066; HS-01..07, `FF_HS_CODE_MAPPING`).
  - Automated flagging rules (WF-090; FLAG-01..06): rule-based, no scoring.
  - A role-specific staff console home (T1-00): each staff role lands on the first console page it can open.
- **Scheduled job.** CRON-01 document expiry (`/api/cron/documents-expiry`): 30-day warning, then expired, with notices. Auto-downgrade is behind `FF_AUTO_DOWNGRADE` (off). On staging it runs from the GitHub Actions workflow `staging-cron.yml`, because Vercel Cron only runs on production.
- **Test-support API** (TSUP-01..05, non-production). `/api/test-support/*` lets remote e2e runs read outbox mail and codes and manage namespaced fixtures. It is served only with `APP_ENV` test or staging and a matching `X-Test-Support-Secret`, and answers 404 otherwise. Startup refuses `TEST_SUPPORT_SECRET` in production.
- **Database.** Four migrations (`20261129050000_m1_supply` to `20261130000200_m1_invite_roles_category_image`): consents, flag hits, internal notes, appeals, product imports, `version` columns for optimistic concurrency (ADR-005), multi-role staff invites, category images. The fictional seed now covers suppliers in every verification state, products in every moderation state, a three-level category tree, flag rules and invites. It stores product images and verification documents so they can be opened.
- **Design system.**
  - New components: `StatusTimeline`, `ConflictBanner`, `DocumentChecklist`, `FieldDiff`, `RichTextEditor` (ADR-DS-004), `MediaGalleryEditor` and `TreeEditor`. They are shown on `/__styleguide/records`.
  - `DataTable` gains `tableFrom`, `mobileStatus` and `mobileFieldLimit`. `FileUpload` gains `label` and `itemExtra`.
- **API contract.** 116 M1 operations in `docs/api/openapi.yaml` (`1.0.0-m1`). Every one is implemented and API-tested (`docs/API_INVENTORY.md`).
- **Tests.** API tests for every M1 operation and Playwright journeys tagged `@WF-xxx` for all 27 M1 screens. Also a cross-role supply journey (`e2e/journeys/m1-supply.spec.ts`) and the M1 permission matrix (`e2e/security/m1-permission-matrix.spec.ts`).

### Changed
- **Container queries in portal and console layouts.** The portal and console `<main>` is now a CSS container. M1 screens and `DataTable` respond to the content width rather than the viewport, so layouts hold beside the sidebar at 768 px (UX-21, UX-22).
- **No `sm:` variant.** The remaining `sm:` classes, which generated no CSS, were replaced with `md:`, and ESLint now rejects `sm:` (UX-2).
- **CSP.** The Content Security Policy uses a nonce-based `script-src` with `strict-dynamic`.
- **Uploads.** Uploaded images are re-encoded, and non-image files download as attachments. Public files are served only while the entity that owns them is public (UPL-09).
- **Seed repairs.** Seed data already on staging is repaired only while each row still holds the old seed value: supplier categories and employee ranges, flag-rule conditions, names and descriptions, flag hits, and stored images.
- **Staging secrets script.** `scripts/ops/staging-secrets.sh` can now create `TEST_SUPPORT_SECRET` / `STAGING_TEST_SUPPORT_SECRET` and rotate `CRON_SECRET` into `STAGING_CRON_SECRET`. It prints names only.

### Fixed
- **Verification.** The assignee can start the review again on a resubmitted case (QA B1). Legal edits on an approved company can no longer bypass re-review (R1).
- **Product and company files.**
  - Images and documents of products and companies that are not public load for their suppliers and for moderators through the authorised UPL-05 path (R2, NF-1).
  - Files added in a product revision stay attached to the revision until it is approved, so they are not served publicly before moderation (M-1).
- **Appeals.** Appeal attachments are stored and shown to moderators, and a suspended supplier cannot appeal (S3, S4).
- **Impersonation audit.** Audit rows written during impersonation record the staff member (S5, M-2).
- **Document review.** A document can no longer be replaced while its case is in review, and a decision must name the file the reviewer viewed (M-3).
- **Re-review cases.** Reopening a case for re-review clears the assignee and notifies Verification (S2).
- **Test-support fixtures** use reserved `ns-…` namespaces and cannot touch seeded accounts (M-4); fixture resets also remove their stored files (L-6b).
- **Staff bank data.** Staff see only the bank name and last 4 digits (L-2).
- **Accessibility.** Focus is kept after removed triggers and invalid submits; required radio groups expose `aria-required`; the conflict banner is quieter (A11Y-01 to 08, 11, 12, 14).
- **Registration (NF-8).** The `legal_bank` step refuses only real legal changes during a re-review and shows a held-for-review notice.

### Security
- **Security review.** `docs/reviews/M1/security.md` reports CRITICAL=0 HIGH=0, and MEDIUM findings M-1 to M-4 are fixed.
- **Authorization.** Every M1 endpoint checks its permission key and ownership on the server. Another company's record returns 404.
- **Flagging rules.** The editor is limited to Super Admin and Verification (`admin.settings.verification`), and Moderator, Support and Finance are denied.

### Known issues
See `docs/KNOWN_ISSUES.md`:
- UX-34 wide admin tables at 1280 and 1440 px
- nits UX-35 to UX-38 and A11Y-09, 10 and 13
- security lows L-1, L-3 to L-5 and L-6a

Founder blockers:
- B-54: staging test-support and cron secrets not set
- B-55: the strictest-reading policy needs confirmation
- B-49 to B-53, B-56, B-57 and B-59: proposed defaults

## [M0] — 2026-11-30 — Foundations
Merged into `develop` as `2ce13e9` (PR #5) by `./scripts/merge-milestone.sh M0`. Evidence: `docs/TEST_RESULTS.md`, `docs/reviews/M0/qa.md`, `docs/TRACEABILITY.md`.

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
