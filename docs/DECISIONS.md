# Decisions and architecture decision records

Owner: CTO / solution-architect.

Founder rulings (D-IDs) and ADRs. The CTO and agents may add ADRs for engineering choices. Changes to stack, scope, budget or authority need the founder.

**Approval record.** On 29 Nov 2026 the founder approved the kickoff ("Kickoff is approved … execute Phase 2-4 (M0-M6) autonomously under the approved policies"). No item was changed, so every ★ recommendation in `docs/KICKOFF_QUESTIONNAIRE.md` is approved as written. The rulings below restate them; questionnaire IDs are in the Source column.

## Founder rulings
| D-ID | Topic | Decision | Date | Source (questionnaire item) |
|---|---|---|---|---|
| D-01 | Cart / checkout / payment (WF-020–023, WF-007 buttons) | **Tracking-only.** "Place order" (from an accepted quotation or a direct order request) creates an order in `Pending Supplier Acceptance` with recorded payment terms. No payment capture; WF-022 shows payment instructions and terms only. WF-007 "Add to Cart / Buy Now" become "Request order / Send inquiry". | 29 Nov 2026 | A1 (C-02) |
| D-02 | Carrier integration, AWB, labels | **WF-052 manual tracking entry + carrier links. WF-093 and WF-094 deferred to V2.** | 29 Nov 2026 | A2 (C-03) |
| D-03 | Payout request (WF-054) | **Settlement history only**; no payout request action. | 29 Nov 2026 | A3 (C-04) |
| D-04 | Localization settings (WF-075) | **Build; language locked to English** ("English only at launch"). | 29 Nov 2026 | A4 (C-06) |
| D-05 | Warehouse pick-pack (WF-092) | **Deferred to V2.** | 29 Nov 2026 | A5 (C-09) |
| D-06 | Returns and refunds (WF-096, WF-097) | **Deferred**; refunds are recorded as dispute outcomes. | 29 Nov 2026 | A6 (C-10) |
| D-07 | Payment gateway and FX (WF-103) | **FX display rates only (USD/BDT)**; no gateway. | 29 Nov 2026 | A7 (C-04) |
| D-08 | Chargebacks ledger (WF-104) | **Deferred.** | 29 Nov 2026 | A8 (C-04) |
| D-09 | Automated flagging (WF-090) | **Rule-based flags, admin-editable, no scoring.** | 29 Nov 2026 | A9 (C-07) |
| D-10 | Unspecified screens WF-010, 011, 013, 042, 043, 066, 081, 083, 084 | **Build per wireframe**, logged as `proposed` features behind named flags (default **on** on staging for review). | 29 Nov 2026 | A10 (G-04) |
| D-11 | Marketing integrations (GA4, Meta Pixel/CAPI, product feeds) | **Deferred to post-V1.** | 29 Nov 2026 | A11 (C-15) |
| D-12 | Product analytics | **PostHog free tier, test project, staging only.** No-op when not configured. | 29 Nov 2026 | A12 |
| D-13 | Duplicate dispute screens; workspace switcher | **One shared dispute implementation** (WF-106/107 = WF-072/073 in admin context). **Role-aware switcher** showing only the user's workspaces. | 29 Nov 2026 | A13 (C-11, C-14) |
| D-14 | Approved screen set | **The 132 bundled wireframes** are the approved set (6 deferred by D-02/05/06/08 → 126 in scope). | 29 Nov 2026 | B1 |
| D-15 | Display font | **Plus Jakarta Sans** (Outfit dropped). | 29 Nov 2026 | B2 |
| D-16 | Token conflicts | **Tokens win where defined; add missing spec-02 tokens** (error/danger, slate-teal-700, motion, mobile type). Recorded in ADR-DS-001. | 29 Nov 2026 | B3 (C-01) |
| D-17 | Logo | Founder supplies SVGs; until then the **stand-in from the design-system bundle**. | 29 Nov 2026 | B4 (G-01) |
| D-18 | Official contact details | Founder to confirm; until then a **labelled placeholder** on staging. | 29 Nov 2026 | B5 (C-05) |
| D-19 | Legal/policy pages, About text | **Placeholders marked "DRAFT – not legal advice"** on staging. | 29 Nov 2026 | B6 (G-02, G-03) |
| D-20 | Seed data | **Spec 11 fictional data only, labelled; sample images labelled; no real companies.** | 29 Nov 2026 | B7 (G-08, G-07) |
| D-21 | Staging deploys from `develop` | GOALS M6 wording corrected accordingly. | 29 Nov 2026 | G6 (C-08) |
| D-22 | Breakpoints tested | **375, 390, 768, 1280, 1440.** | 29 Nov 2026 | C-16 (report) |
| D-23 | Copyright year | Current year, computed. | 29 Nov 2026 | C-18 (report) |
| D-24 | Order payment status | Statuses kept as **tracking records set by Finance staff**; no funds move in the platform. | 29 Nov 2026 | C-13 (report) |
| D-25 | Open business-rule defaults | J1 quotation validity 14 days (supplier-editable); J2 RFQ expiry 30 days after publish; J3 ticket SLA per spec 07, else P1 4h / P2 24h / P3 72h first response; J4 bank details encrypted, last 4 shown, Owner + Finance only; J5 images ≤ 10 MB (jpg/png/webp), documents ≤ 20 MB (pdf), no AV scan in V1 (known issue). Recorded as `approved` in BUSINESS_RULES. | 29 Nov 2026 | J1–J5 |
| D-26 | Plans and staging hosting | **Free tiers only** (supersedes D1/D2 Pro recommendations and E2 pre-approved upgrades): Vercel **Hobby**, GitHub Free, Neon Free (`free_v3`), Vercel Blob (private store). Staging = the stable branch URL of `develop` on the Preview environment: `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app` (Vercel Authentication on for all deployments; Protection Bypass for Automation for CI). Resend, Sentry and PostHog are non-blocking: staging uses the email outbox and runs without Sentry/PostHog until keys exist. Hobby cron is limited to daily runs; frequent jobs are triggered by a scheduled GitHub Actions workflow calling `/api/cron/*` with `CRON_SECRET` (ADR in M4). | 29 Nov 2026 | founder message 29 Nov 2026 |
| D-27 | WF-113 milestone | **WF-113 (global search overlay with results) moves from M0 to M2** (CTO, within approved scope): its results list and the `/search` page depend on the M2 search API. M0 ships the overlay shell only (open/close, scope, recent searches); WF-113 is marked Done only when results work end to end in M2. | 29 Nov 2026 | CTO (review finding S8) |

## Authority and limits
- Auto-merge milestone PRs into develop: **yes** (G3), only through `scripts/merge-milestone.sh` after every gate passes.
- Monthly infrastructure budget cap (USD): **50** (E1). Expected spend: Vercel Pro 20 + GitHub Pro 4.
- Per-milestone Claude budget (USD): **none — founder's Claude subscription** (E3); `MILESTONE_BUDGET_USD` unset.
- Pre-approved plan upgrades: **none** — free tiers only (D-26). Neon Launch only if free limits block M4+, after a blocker issue (E2).
- Install policy: F1 machine tools `pnpm libpq shellcheck` (installed 29 Nov 2026); F2 project dependencies allowed when from npm, exact-pinned, ≥ 14 days old, official vendor or ≥ 100k weekly downloads with no open critical advisory, recorded in `pnpm-lock.yaml` and `docs/TECHNOLOGY_STACK.md`; F3 MCP: Vercel + Playwright (pinned) only; F4 no extra plugins/skills; F5 CI security: osv-scanner + `pnpm audit --audit-level high` + Dependabot + TruffleHog (pinned), no GHAS.
- Parallelism: max **3** concurrent agents (H1).
- Branches: `main` founder-only; `develop` = staging; `m<N>-<name>` per milestone (G1, G4).
- CODEOWNERS: `@nahean-rahman` (G5).
- Staging URL (D-26): **`https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`** — the Preview deployment of `develop` (Vercel project `tenzen-mvp`, `prj_jAjKavgatOUytJ6bRtqKst8Qj31D`). Builds of `main`/production are disabled in the project (ignored build step + `git.deploymentEnabled.main=false`); `scripts/vercel-build.sh` refuses `VERCEL_ENV=production`. Protected by Vercel Authentication; tests use the Protection Bypass for Automation header (I2).
- Production: not in V1 scope. main is founder-only and is not attached to the live tenzen.shop domain. The live tenzen.shop is never touched (I3).

## ADR-001 — Technology stack
- **Status:** Accepted (founder, 29 Nov 2026; C1–C9).
- **Context:** Four apps (marketplace/buyer, supplier, admin, support) share one design system and data model; SEO matters for the marketplace; one small team; Vercel hosting.
- **Options:** (a) Next.js full-stack TypeScript on Vercel; (b) Spring Boot API + Next.js front end; (c) hosted auth (Clerk) vs self-hosted (Better Auth).
- **Decision:** Next.js (App Router) + TypeScript, single app with route groups, pnpm workspace (`apps/web`, `packages/ui`, `packages/db`, `packages/shared`); Tailwind CSS mapped to `design/tokens` + Radix primitives; Route Handlers under `/api/v1/*` with an OpenAPI 3.1 contract written first and Zod validation shared with the UI; PostgreSQL (Neon via Vercel Marketplace) with Prisma ORM/migrations; Better Auth (email + password, email verification, mandatory TOTP for staff, 30-min staff idle timeout; Google sign-in off); Vercel Blob for files; Resend with staging sandbox redirect; Vercel Cron for jobs with an injectable clock; Postgres FTS + pg_trgm for search; Sentry free tier; Vitest, Playwright, axe-core, Lighthouse CI.
- **Consequences:** One deploy; shared Zod schemas; Spring Boot / JDK and Docker are not used. Local and CI tests run against a real PostgreSQL (CI: `postgres:16` service; local: `embedded-postgres` npm package, see ADR-003).
- **Sources:** nextjs.org/docs (App Router), prisma.io/docs, better-auth.com/docs, vercel.com/docs (Cron, Blob, Marketplace Neon) — consulted 29 Nov 2026.

## ADR-002 — Environments and staging
- **Status:** Accepted (I1–I4, C2).
- **Decision (amended by D-26, 29 Nov 2026):** `develop` deploys to the Vercel **Preview** environment on the Hobby plan; its stable branch URL is the staging URL. All previews share the Neon free database `tenzen-staging` (no per-PR branches). `APP_ENV=staging`, `ROBOTS_NOINDEX=true`, `MARKETING_MODE=off|test`. Every staging email is redirected to `EMAIL_SANDBOX_REDIRECT`. No custom domain.
- **Consequences:** Staging is blocked until the founder completes the §K steps (see `docs/PROGRESS.md` blockers).

## ADR-003 — Local PostgreSQL without Docker
- **Status:** Accepted (CTO, 29 Nov 2026).
- **Context:** F1 excludes Docker; tests must run against a real PostgreSQL (CLAUDE.md "no mocks"). Neon is not provisioned yet.
- **Decision:** Use the `embedded-postgres` npm devDependency (≈2.3M weekly downloads; real PostgreSQL binaries per platform) started by `scripts/db-local.mjs` on a fixed local port for development, API tests and Playwright. CI keeps the `postgres:16` service container.
- **Consequences:** No new machine install; identical SQL engine locally and in CI.

## ADR-004 — Private file storage and served-through-the-app downloads
- **Status:** Accepted (CTO, 29 Nov 2026; follows D-26 "Vercel Blob (private store)").
- **Context:** The Vercel Blob store provisioned for staging is private. Spec and BR-FILE-06 require private documents to be served only after an authorization check; product and company images are public content.
- **Decision:** Every object is written with `access: "private"` (`@vercel/blob` 2.9.0; the UPL-01 intent returns `access: "private"` for the client `put`). Raw blob URLs are never exposed. Private files are served only by UPL-05 (`GET /api/v1/uploads/{id}/content`) after the permission and ownership check, as a 302 to a 5-minute presigned GET; access to private purposes is audit-logged. Files whose logical `visibility` is `public` (product, company and category images, catalogs) are additionally streamed by a cached public route `GET /api/v1/files/{id}` that returns 404 for anything not `public` and `ready`/`attached`. Outside production without `BLOB_READ_WRITE_TOKEN`, a local-disk driver (`.local/uploads`, HMAC-signed PUT/GET URLs) stands in (B-01).
- **Consequences:** Downloads cost a function invocation; public images are cached at the CDN by the public route (`s-maxage=86400`). The local driver's upload URL (`PUT /api/v1/uploads/{id}/local-content`) and the public file route are not yet in `docs/api/openapi.yaml` (api-architect to add as non-production / public operations).

## ADR-005 — Optimistic concurrency for edited records
- **Status:** Accepted (CTO, 30 Nov 2026; M1 scope decision 3).
- **Context:** Suppliers, staff and team members can edit the same supplier profile, product or category at once (WF-033/035/059/066 show "changed by someone else" states). Only `Quotation` has a `version` column today.
- **Options:** (a) compare `updated_at` timestamps; (b) integer `version` column incremented on every write.
- **Decision:** (b). Edited aggregates (`SupplierCompany`, `Product`, `Category`, and any later editable aggregate) carry `version Int @default(1)`. PATCH/PUT bodies send the `version` they read; the update is a conditional `updateMany({ where: { id, version } , data: { ..., version: { increment: 1 } } })`. Zero rows → `409 CONFLICT` with `reason: "stale_version"` and `details.currentVersion`. Timestamps are not used because millisecond precision and clock skew make them unreliable as a token.
- **Consequences:** One migration adds the columns; responses include `version`; the UI shows the conflict state and offers a reload.
