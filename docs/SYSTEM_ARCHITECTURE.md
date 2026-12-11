# System architecture
Owner: solution-architect (kept in sync by tech-writer). State as of M1 merged into `develop` (`a3196e6`); M2 design added on `m2-discovery` (30 Nov 2026). The stack is decided in ADR-001, and the related decisions are ADR-002 (environments), ADR-013 (cloud-first environments, supersedes ADR-003), ADR-004 (private file storage), ADR-005 (optimistic concurrency), ADR-006 (search and the public-visibility predicate), ADR-007 (SEO and public rendering) D-26 (staging hosting) and D-30 (cloud-first infrastructure). All of them are in `docs/DECISIONS.md`. Versions are in `docs/TECHNOLOGY_STACK.md`.

Sections describe what exists in the code now. Anything not built yet is marked **planned** with its milestone.

## Context diagram

```mermaid
flowchart LR
  buyer([Buyer]) --> web
  supplier([Supplier]) --> web
  staff([Staff: admin / support<br/>7 staff roles, TOTP]) --> web
  visitor([Visitor]) --> web

  subgraph vercel[Vercel Pro · project tenzen-mvp · Preview env = staging]
    web[Next.js 16 app<br/>apps/web<br/>pages + /api/v1 + /api/auth + /api/health<br/>+ /api/cron + /api/test-support non-prod]
  end

  web -->|Prisma 7 + pg adapter| neon[(Neon PostgreSQL 16<br/>tenzen-staging, Launch plan)]
  web -->|@vercel/blob, private store| blob[(Vercel Blob<br/>tenzen-staging-files)]
  web -.->|Resend HTTP API, staging redirect only<br/>not active until EMAIL_SANDBOX_REDIRECT set, B-45| resend[Resend]
  gha[GitHub Actions<br/>ci · security · e2e-preview · staging-cron · staging-monitor] -->|x-vercel-protection-bypass| web
  gha -->|staging-cron: daily GET /api/cron/documents-expiry<br/>with STAGING_CRON_SECRET; skips until B-54| web
  web -->|runtime logs, request ids| obs[Vercel Observability]
  gha -->|staging-monitor: GET /api/health every 2 h| web
```

Production is out of V1 scope. `main` is never built, and no domain points at this app (see `docs/DEPLOYMENT_GUIDE.md`).

## Components and module boundaries
The repo is a pnpm workspace with one Next.js app and three packages. Dependencies point one way: `apps/web` → `packages/ui`, `packages/db`, `packages/shared`, and `packages/db` → `packages/shared`. Packages never import from `apps/web`.

| Module | Holds | Must not hold |
|---|---|---|
| `apps/web/src/app` | App Router tree: route groups `(marketplace)`, `auth`, `buyer`, `supplier`, `admin/(console)`, `support/(console)`, the non-production `__styleguide` and `__test` routes, and route handlers under `api/`. Full list: `docs/WEB_ROUTE_INVENTORY.md`. | Business logic. Handlers call services. |
| `apps/web/src/server` | Server-only code. `http/` (the `route()` wrapper, errors, rate limit, idempotency, params), `session.ts` (session resolution), `guards.ts` (page guards), `auth.ts` + `auth-handler.ts` (Better Auth and Tenzen rules), `services/` (M0: catalog-config, me, notifications, onboarding, uploads; M1: supplier-company, team, verification, verification-review, verification-policy, document-expiry, products, product-imports, product-moderation, flag-rules, hs-codes, admin-users, admin-suppliers, admin-categories, impersonation, test-support, and the supplier and verification notifiers; M3: `trade-state` (ADR-008, the only writer of inquiry, RFQ and quotation status), `trade-access/` (ADR-009, the only read predicates for them), `trade-notify`, `trade-expiry` (CRON-02/03); M4 (planned, ADR-010): `order-state/` (the only writer of order, shipment and payment status; shares `trade-state`'s transaction and lock order RFQ → quotations → inquiry → order → shipment → payment), `order-access/` (the only order, shipment, document and order-file read rules), `order-jobs` (CRON-04/05); M5 (planned, ADR-011): `finance/` (clearance predicate, settlements with the two-person rule, invoice records), `finance-access/` (finance reads and amount masking), `dispute-state/` + `dispute-access/`, `ticket-state/` (with `ticket-sla`), admin dashboard / audit search / roles / notification templates; lock order extends to … → payment → dispute → settlement), `storage/`, `email/`, `flags.ts`, `clock.ts`, `env` validation (`src/env.ts`). | Client components. |
| `apps/web/src/components` | `auth/` screens (sign-in, sign-up, verify, staff sign-in with TOTP, invitation acceptance), `shell/` (marketplace header, mega menu, search overlay, notifications panel, account menu, portal and console shells, footer, system pages), `supplier/` (registration, dashboard, company, team, verification, products), `admin/` (users, suppliers, moderation, catalog, flag rules), `verification/` (console, case workspace, document viewer, audit trail) and `content/` (draft legal texts). | Direct database access. |
| `apps/web/src/lib` | Helpers shared by client and server code: Better Auth client, `safe-next` redirect validation, country list, and the role-specific console home (`withRoleHomes`, T1-00). | Secrets. |
| `apps/web/src/server/catalog/visibility.ts` (**planned M2**, T2-09, ADR-006) | The one public-visibility predicate (BR-DISC-05) in three forms: Prisma `where` fragments, `Prisma.sql` fragments, pure row checks. Imported by every public read, the sitemap, JSON-LD and UPL-09. | Inline copies of the rule anywhere else. |
| `apps/web/src/server/services/search/` (**planned M2**, ADR-006) | Query parsing, synonym expansion (60 s cache), FTS + trigram SQL builder, facet and sort builders for CATL-02/05 and SRCH-01. | String-concatenated SQL. |
| `apps/web/src/server/seo/` (**planned M2**, T2-26, ADR-007) | Canonical URL builder, robots decision, JSON-LD builders, sitemap queries. | Hosts from the request `Host` header; hard-coded domains. |
| `apps/web/src/proxy.ts` | Next 16 proxy (formerly middleware). It adds `X-Robots-Tag: noindex, nofollow` when noindex is on, and passes `x-tz-pathname` to layouts so guards can build `?next=` redirects. | Auth decisions. Those happen in layouts and handlers. |
| `packages/shared` | Zod schemas shared by API and UI (`schemas/`), the permission matrix (`permissions.ts`, `permission-data.ts`, from spec 12), status machines, workspace rules (D-13), feature-flag registry, upload rules (D-25 J5), auth policy constants, ID / money / date helpers. | I/O. It is pure and unit-tested. |
| `packages/db` | Prisma schema (63 models) and migrations (`prisma/`), generated client, `writeAudit()`, human-ID allocation (`ids.ts`), fictional seed (`seed/`). | HTTP concerns. |
| `packages/ui` | Design-system components on Radix primitives, Tailwind v4 theme generated from `design/tokens`, self-hosted fonts, status-badge mapping. See `docs/DESIGN_SYSTEM.md`. | Data fetching. |
| `scripts/` | `verify.sh` gate, `program.mjs`, `docs-check.mjs`, `trace-check.mjs`, `with-db.mjs` (throwaway test database per run), `with-dev-env.mjs` (loads the pulled Vercel Development env for `pnpm dev` and `pnpm db:dev:*`), `setup.sh`, `e2e.mjs`, `migrate-check.mjs`, `vercel-build.sh`, `ops/` founder scripts, `hooks/` (Claude Code guard hooks). | Application code. |

## Request, auth and session flow

### API request (`/api/v1/*`)
```mermaid
sequenceDiagram
  participant C as Browser
  participant P as proxy.ts
  participant R as route() wrapper
  participant S as service
  participant DB as PostgreSQL
  C->>P: request (cookie)
  P->>R: + x-tz-pathname, X-Robots-Tag
  R->>R: request id (X-Request-Id)
  R->>R: same-origin check for POST/PUT/PATCH/DELETE (403 origin_mismatch)
  R->>DB: resolveSession: Better Auth cookie → user, memberships, staff roles
  R->>R: staff idle > 30 min → 401 session_idle_timeout · staff without TOTP → 403 two_factor_required
  R->>R: auth mode (public/user/staff) + permission key via can() (403)
  R->>DB: rate limit (fixed window, rate_limits table, 429 + Retry-After)
  R->>R: Zod validation of query and body (400 VALIDATION_ERROR)
  R->>R: ownership check (404 when not the caller's)
  R->>DB: Idempotency-Key begin/replay (24 h)
  R->>S: handler(args)
  S->>DB: prisma.$transaction: state change + writeAudit(tx, …)
  R-->>C: JSON (no-store unless the handler sets caching) or shared error model
```

- Every `/api/v1` handler is wrapped by `route()` in `apps/web/src/server/http/route.ts`. Its options are `auth`, `permission`, `ownership`, `body`, `query`, `rateLimit`, `idempotency` and `allowStaffWithout2fa`.
- Role checks fail with 403. Resource-ownership checks fail with 404, so the response does not reveal that another tenant's resource exists.
- Unexpected errors return `INTERNAL_ERROR` with the request id. The detail is logged on the server only.
- State changes and their audit rows are written in **one transaction**: `writeAudit(tx, …)` in `packages/db/src/audit.ts`. A database trigger makes `audit_logs` append-only.
- `/api/auth/*` is the Better Auth handler wrapped by `auth-handler.ts`. The wrapper adds Zod body validation, the failed-sign-in lock, the OTP resend cooldown, the staff rules, refusal of non-staff accounts on staff sign-in, audit rows and request ids.
- `/api/health` (HLTH-01) runs a real `SELECT 1` and returns `status`, `db`, `version` and `time`.

### Pages
Layouts call the guards in `apps/web/src/server/guards.ts`, using `requireUser()` and `requireWorkspaceAccess("buyer" | "supplier" | "admin" | "support")`. The pure `decideAccess()` decides the outcome:
- no session → redirect to the workspace's sign-in page with `?next=` (plus `reason=timeout` or `reason=suspended`)
- staff without TOTP in this session → redirect to `/admin/sign-in?step=two-factor` or `/support/sign-in?step=two-factor`
- signed in without access → an in-shell Permission Denied state, or onboarding for a missing buyer or supplier company

Unknown paths under `/buyer`, `/supplier`, `/admin` and `/support` pass through the same guard before the in-shell 404 renders.

**Engineering rule: every page guards itself** (review M0 S2). The App Router renders a layout and its page in parallel, so a layout guard does not stop the page's server code from running or fetching data. Every `page.tsx` under `/buyer`, `/supplier`, `/admin` and `/support` therefore calls its own guard first: `requireWorkspace(kind)` at minimum, and `requirePermission(kind, key)` (or `can()` on the guard's context) when the page needs a specific key. When the workspace guard denies, the page returns nothing (the layout renders the denied state); when only the page key is missing, the page renders its own `PermissionDenied` (`data-testid="page-permission-denied"`) with a safe exit. Examples: `/admin` needs `admin.dashboard.view`; `/support` needs `support.dashboard.view` and points other ticket-working staff to the ticket queue. Reviewers treat a page without its own guard as blocking.

### Auth and session model
- **Better Auth 1.7.25** with the Prisma adapter. It uses email + password, a 6-digit email OTP for verification, password reset, and TOTP 2FA with backup codes. Social sign-in is off. Its built-in rate limiting is stored in the database.
- **Sessions** are cookies (HttpOnly, SameSite=Lax, `__Secure-` over HTTPS). Tenzen adds three session fields: `activeWorkspace`, `twoFactorVerified` and `lastActiveAt`.
- **Staff** are users with at least one `StaffRole` row (7 roles in `packages/shared/src/permissions.ts`):
  - TOTP is mandatory.
  - Until it passes in the current session, the session is restricted to the enrolment and verification endpoints.
  - The idle timeout is 30 minutes and slides. Activity is written at most every 15 s. The timeout uses the injectable clock.
  - Staff accounts hold no company membership (BR-ACC-05, currently `proposed`; see QA-04 in `docs/reviews/M0/qa.md`).
- **Workspaces** (D-13) are derived from memberships and staff roles (`packages/shared/src/workspaces.ts`). ME-01 returns them, and ME-02 switches the active one, accepting only the caller's own workspaces.
- **Console homes (T1-00).** The home of a staff console is the first sidebar item the caller's role can open (`consoleHomePath` in `apps/web/src/lib`). The workspace switcher, the logo link and every Permission Denied exit use it, so a Support Agent no longer lands on the denied `/admin` dashboard. This settles QA-02 for the console entry.
- **Impersonation** (IMP-01..03, M1). Super Admin and Support (`admin.users.impersonate`) can start a read-only "view as" overlay on a user. `resolveSession` applies the overlay: the effective keys are the target's read-only keys, every write returns 403 `impersonation_read_only`, the shell shows a banner, and ME-01 reports the session. Start, end and every audited read record the staff member (`impersonatorId`).
- **Optimistic concurrency (ADR-005).** `SupplierCompany`, `Product` and `Category` carry a `version`. Edits send it back, and a stale write gets 409 `stale_version`; the UI shows `ConflictBanner` with a Reload action.

## Feature flags
- **Registry and defaults.** `packages/shared/src/feature-flags.ts` holds the registry. Flags for D-10 screens default to on outside production. All other `proposed` rules default to off.
- **Overrides.** Rows in the `feature_flags` table override the defaults. `apps/web/src/server/flags.ts` resolves them with a 10 s in-process cache.
- **Exposure.** Flags reach the UI through CFG-01 (`GET /api/v1/config`) and ME-01.
- **Example.** `FF_AUTH_POLICY` gates the proposed auth-policy values (B-24). The Better Auth instance is rebuilt when that flag changes.
- **Release switches (planned M2, ADR-007, D2).** A third kind, `release`: `FF_RELEASE_M3_QUOTING` (Post RFQ, Request quote) and `FF_RELEASE_M4_ORDERS` (Request order). They are off in every environment, ignore `feature_flags` overrides, and are flipped in code by the milestone that ships the target, which re-runs the M2 e2e suite with them on. They are not business rules.

## Search and discovery (planned M2, ADR-006)
- **Engine:** Postgres only, with no external search service (ADR-001, D-26).
  - Stored generated `tsvector` columns use the `english` config: `products.search_vector` (name A, keywords and materials B, description C, attributes D) and `supplier_companies.search_vector` (names A, main products B, about C). Both have GIN indexes.
  - pg_trgm GIN indexes on product and supplier names provide typo tolerance (`$q <% name`, word similarity 0.6).
- **Synonyms:** expanded at query time from `search_synonyms`. Expansion is symmetric, one hop, at most 6 alternatives per group, and cached for 60 s, so list changes need no reindex.
- **Ranking:** text only. `ts_rank_cd` (normalisation 32) + 0.3 × trigram word similarity, with ties broken by `published_at DESC, id`. Verification-level and freshness boosts exist only behind `FF_SEARCH_RANKING_BOOSTS` (off, proposed).
- **Facets:** one statement with per-row filter booleans and `count(*) FILTER (…)` (disjunctive). Category counts roll up the tree in the service.
- **Pagination:** offset `page`/`pageSize` (24 default, 48 max, page ≤ 100) for public result lists, and keyset cursors for per-user and console lists and for sitemap chunks.
- **Budget:** p95 server time, warm, on seed data: suggest 150 ms, results + facets 300 ms (spec 10 §4), detail 200 ms. Neon Free cold starts are excluded and recorded as a known issue.

```mermaid
flowchart LR
  ui[Search page / overlay / category page<br/>Server Component or client island] -->|in-process call or GET /api/v1/catalog/*, /api/v1/search| svc[services/search]
  svc --> parse[parse q: lower-case, ≤100 chars, ≤8 tokens]
  parse --> syn[synonym expansion<br/>search_synonyms, 60 s cache]
  syn --> sql[Prisma.sql builder<br/>phraseto_tsquery OR-groups AND-ed<br/>+ trigram arm]
  vis[catalog/visibility.ts<br/>BR-DISC-05 predicate] --> sql
  fx[FX-01 rate, 60 s cache<br/>BR-DISC-01] --> sql
  sql -->|results: score, sort, OFFSET, count over| pg[(PostgreSQL<br/>GIN tsvector + gin_trgm_ops)]
  sql -->|facets: one statement, FILTER per group| pg
  pg --> dto[public DTOs] --> ui
```

## Public rendering and SEO (planned M2, ADR-007)
- **Rendering:** public pages are Server Components rendered per request. They call the same services as the CATL/SRCH handlers in-process. There is no ISR, no `use cache` and no full-route cache in V1, because visibility must be correct on the next request and the header varies by session.
- **Caching:** limited to static assets, UPL-09 public files, sitemap responses (`s-maxage=3600`) and in-process TTL caches (flags 10 s, synonyms and FX 60 s). CATL/SRCH JSON stays `no-store`.
- **URLs:** canonical, `metadataBase`, sitemap and JSON-LD URLs come from `primaryBaseUrl()` (`APP_BASE_URL`, else the Vercel branch URL). They never come from `Host` and never hard-code tenzen.shop.
  - A wrong slug on `/p/:slug-:id` or `/s/:slug-:id` gets a 308 to the current slug.
  - Category and supplier listings are self-canonical, with `?page=N` kept.
  - Any filter, sort or view parameter makes the page `noindex, follow`, with the canonical set to the bare path.
  - `/search` is always `noindex, follow`.
- **Structured data:** Product (`AggregateOffer`, no rating or review), Organization (Tenzen on the homepage without contact details, D-18; each listable supplier on its profile, without phone or email) and BreadcrumbList. Unavailable products, suspended-supplier products and unverified profiles carry no JSON-LD and are noindex.
- **Sitemap:** `/sitemap.xml` is an index of segments under `/sitemaps/` (static, categories, products and suppliers in 10,000-URL chunks, help, collections while `FF_COLLECTIONS` is on). Every URL passes the visibility predicate.
- **Noindex:** `isNoindex()` is true whenever `APP_ENV ≠ production`. It drives `robots.txt` (disallow all, no sitemap line), the `X-Robots-Tag` header that `proxy.ts` adds to every response (sitemap included) and the root-layout robots metadata.
- **Marketing:** no GA4, Meta or feeds in V1, whatever `MARKETING_MODE` says (D-11). PostHog is a no-op without its key (D-12).

```mermaid
sequenceDiagram
  participant B as Browser / crawler
  participant P as proxy.ts
  participant Pg as page.tsx (Server Component)
  participant S as catalog service
  participant DB as PostgreSQL
  B->>P: GET /p/jute-tote-PRD-5101
  P->>Pg: + X-Robots-Tag noindex (non-production), CSP nonce
  Pg->>S: getPublicProduct(id)
  S->>DB: live products row + visibility predicate
  alt slug differs
    Pg-->>B: 308 to the current slug
  else public
    Pg-->>B: HTML + generateMetadata (canonical from primaryBaseUrl) + Product/BreadcrumbList JSON-LD
  else unavailable or supplier suspended
    Pg-->>B: 200 notice, noindex, no JSON-LD, actions hidden
  end
```

## Jobs and cron
- **Clock.** Every time-based rule reads `now()` from `apps/web/src/server/clock.ts`. Tests move time with `setClock`/`advanceClock`. Both throw on staging and production.
- **Built (M1): CRON-01 document expiry.** `GET /api/cron/documents-expiry`, wrapped by `cronRoute` (`apps/web/src/server/http/cron.ts`), which checks `Authorization: Bearer $CRON_SECRET`. It accepts a `now` parameter only in development and test. The job moves approved documents within 30 days of expiry to `expiring`, and past-date documents to `expired`, with notices and system-actor audit rows. Auto-downgrade after the grace period runs only with `FF_AUTO_DOWNGRADE` (off, BR-VER-12).
- **Scheduling on staging.** Vercel Cron only invokes production deployments, so `apps/web/vercel.json` declares no cron. `.github/workflows/staging-cron.yml` calls the route daily at 03:17 UTC with the protection-bypass header and `STAGING_CRON_SECRET`. It skips until the founder has set that secret (B-54).
- **Built (M3): CRON-02 `quotations-expire`, CRON-03 `rfqs-expire`** (ADR-008 items 5–6, `services/trade-expiry.ts`).
- **Planned (M4, ADR-010 item 7): CRON-04 `orders-auto-cancel`** (Pending Supplier Acceptance with `acceptance_deadline ≤ at` → Cancelled) **and CRON-05 `orders-auto-confirm`** (Delivered, unconfirmed, no open dispute, `auto_confirm_due_at ≤ at` → delivery confirmed, payment → Pending Clearance), in `services/order-jobs.ts`. Batches of 50 orders, each one transaction with `SET LOCAL` lock and statement timeouts that selects and locks with `FOR UPDATE SKIP LOCKED`; at most 20 batches and 40 s per run; batched notification fan-out; idempotent. Writes apply the same effective deadline, so the result does not depend on when the job runs.
- **Planned (M5, ADR-011):** clearance eligibility is a read-time predicate (`payments.clearance_eligible_at ≤ at`, no open dispute, not on hold), not a job; CRON-06 runs only under FF_AUTO_CLEAR (B-14). CRON-07 `tickets-sla` stamps at-risk / breached events and auto-closes Resolved tickets after 5 days; CRON-08 `disputes-auto-close` closes Resolved disputes after 7 days. SLA indicators are computed at read time, so no read depends on a job having run.

  All jobs share the one daily GitHub Actions run. Every job writes audit rows with a `system` actor.

## Storage and files (ADR-004)
- **Drivers.** `apps/web/src/server/storage/index.ts` has two:
  - `blob`: `@vercel/blob`, used when `BLOB_READ_WRITE_TOKEN` is set.
  - `local`: files under `.local/uploads` with HMAC-signed PUT/GET URLs, for automated tests only (`APP_ENV=test`; development uses the Blob store `tenzen-dev-files`, ADR-013). Development, staging and production never fall back to it (Vercel's disk is ephemeral): without a Blob token UPL-01 answers 503 `storage_unavailable` and the local-content endpoints are 404 (review M0 N4).
- **Upload flow.**
  1. UPL-01 creates an intent and validates purpose, MIME type and size (D-25 J5: images ≤ 10 MB jpg/png/webp, documents ≤ 20 MB pdf).
  2. The browser PUTs the bytes with a client token bound to that upload.
  3. UPL-02 completes the upload. The server re-checks the stored size, sniffs the content type and hashes the file.
- **Private files.** Every Blob object is `access: "private"`, and raw blob URLs are never returned. Downloads go through UPL-05 after the permission and ownership check, as a 302 to a 5-minute presigned URL. Access to private purposes is audit-logged.
- **Permissions.** Each upload purpose maps to the permission key of its area (ROLES_AND_PERMISSIONS "Upload purposes"). UPL-01 checks it in the active workspace; complete and delete are for the uploader or a key holder in the upload's company (review M0 B3). Completion is a conditional update on `pending`, so parallel completes cannot double-complete (S9).
- **Public files.** Files with `visibility = public` (product, company and category images, catalogs) are served by UPL-09 (`GET /api/v1/files/{id}`) only while they are attached (status `attached`) **and** their owner entity is public: an approved, not archived product of an active supplier; an active supplier company; an active category with public visibility. Cached briefly (`public, max-age=300, s-maxage=3600`, never `immutable`) because a file can be detached or deleted (up to an hour of CDN caching after detach is security finding L-6a).
- **Files of non-public entities.** Product, revision, appeal and company files that are not publicly servable are returned as the UPL-05 path. `canReadAttachedEntity` grants them to the owning company's members with the area key and to staff with the matching view key. Revision files stay attached to the `ProductRevision` until approval (M1 review R2, M-1).
- **Processing.** Uploaded images are re-encoded with `sharp` (EXIF and other metadata dropped). Product images must have a shortest side of at least 800 px and a ratio of 1:1 or 4:3 (BR-PRD-04; readings in B-59). Non-image files download as attachments.
- **No antivirus scan in V1** (D-25 J5, a known issue).

## Email
`apps/web/src/server/email/index.ts` has two drivers:
- `outbox`: writes the message to `email_outbox` and sends nothing. It is always used in development and test, and whenever `EMAIL_PROVIDER_API_KEY` is absent.
- `resend`: Resend HTTP API via `fetch`, with no SDK. It refuses to run in development and test.
  - On staging, every message is redirected to `EMAIL_SANDBOX_REDIRECT` with a "[Staging sandbox] Original recipient" banner. It refuses to send if that variable is missing.
  - Staging currently uses the outbox until the redirect is configured (B-45).

Templates live in `email/templates.ts`.

## Environments (local, preview, staging, production-not-in-V1)
| Environment | `APP_ENV` | Database | Files | Email | Notes |
|---|---|---|---|---|---|
| Development (Vercel Development env, D-30 / ADR-013) | `development` | Neon `tenzen-dev` (sin1, connected to Development only) | private Blob store `tenzen-dev-files` (sin1, Development only) | outbox | `pnpm dev` on :3000 on the coding machine, with the env pulled by `pnpm env:pull` (`scripts/with-dev-env.mjs`). The machine keeps no database |
| Local tests | `test` | throwaway PostgreSQL 16 server per run (`scripts/with-db.mjs`, `embedded-postgres` in an OS temp dir, deleted afterwards; ADR-013), migrated, seeded for e2e | local test driver (`.local/uploads`, `APP_ENV=test` only) | outbox | Playwright builds and starts the app on :3100 |
| CI (GitHub Actions) | `test` | `postgres:16` service container. `with-db.mjs` creates databases only on local hosts | local test driver | outbox | `./scripts/verify.sh ci` |
| Preview / staging (Vercel Pro) | `staging` | Neon `tenzen-staging` (iad1, Preview only), shared by `develop` and milestone previews | private Blob store `tenzen-staging-files` | outbox (Resend redirect once B-45 is closed) | `develop` branch URL is staging (D-26). Vercel Authentication on every deployment; automation uses the protection-bypass header. Build runs migrate + seed + build (`scripts/vercel-build.sh`) |
| Production | — | none yet (would need its own Neon resource and Blob store connected to Production only) | — | — | Not in V1. Blocked by the ignored-build step, `git.deploymentEnabled.main=false`, and `vercel-build.sh` refusing `VERCEL_ENV=production` |

`apps/web/src/env.ts` validates environment variables at startup. On staging and production, missing or dev-only secrets fail fast, as does an `AUTH_SECRET` or `BANK_DETAILS_ENCRYPTION_KEY` under 32 characters. `BANK_DETAILS_ENCRYPTION_KEY` must differ from `AUTH_SECRET`. `TEST_SUPPORT_SECRET` is refused when `APP_ENV=production`. `MARKETING_MODE=live` is rejected unless `APP_ENV=production`.

**Test-support harness (T1-01, non-production).** `/api/test-support/*` (TSUP-01..05) lets remote Playwright runs read the outbox and OTP codes and manage namespaced fixtures. It is served only when `APP_ENV` is `test` or `staging`, `VERCEL_ENV` is not `production` and `X-Test-Support-Secret` matches `TEST_SUPPORT_SECRET`, compared in constant time over SHA-256 digests. Otherwise it answers 404. It acts only on `<role>.ns-…@example.test` fixture addresses and audit-logs every call.

## Security controls (M0, extended in M1)
- Server-side authorization on every endpoint: auth mode + permission key (`can()`, spec 12 matrix) + ownership (404). The UI only mirrors it. Covered by `tests/api/permission-boundaries.api.test.ts`, `e2e/security/console-boundaries.spec.ts` and, for M1, `e2e/security/m1-permission-matrix.spec.ts`.
- CSRF: same-origin check on every mutating `/api/v1` request. Better Auth trusted origins on `/api/auth/*`.
- Staff: mandatory TOTP, 30-minute idle timeout, 2FA cannot be disabled, staff sign-in refuses non-staff accounts with the generic error.
- Failed sign-in lock, OTP resend cooldown, rate limits per class (`public-read`, `read`, `write`, `upload`, `auth`, …) stored in Postgres.
- Idempotency keys on creating endpoints (24 h replay window).
- Zod validation at every boundary with schemas shared with the UI. Generic error bodies with a request id.
- Append-only audit log written in the same transaction as the state change.
- Private file storage with authorized, short-lived downloads.
- Security headers on every response (`next.config.ts` → `src/security-headers.ts`, review M0 M-5): CSP `frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and HSTS (`max-age=63072000; includeSubDomains`) on staging and production.
- Nonce-based script policy (M1, T1-20): `proxy.ts` creates a fresh 128-bit nonce per request and sets `script-src 'self' 'nonce-…' 'strict-dynamic'; script-src-attr 'none'`. Next.js adds the nonce to every script it renders. Development also allows `'unsafe-eval'`.
- Supplier bank details are encrypted with a key derived from `BANK_DETAILS_ENCRYPTION_KEY` (D-25 J4). Only the last 4 digits and the bank name are stored in clear or returned to staff.
- Rich text (product descriptions, company profile) is sanitised on the server with the same allowlist as `RichTextEditor` (ADR-DS-004).
- Staging is noindex: `X-Robots-Tag` on every response, and `robots.txt` disallows everything. `ROBOTS_NOINDEX=false` is ignored unless `APP_ENV=production` (review M0 S6). The style guide and `__test` routes are unavailable in production (`__test` exists only in development and test).
- No real email from staging (outbox or sandbox redirect). No payments (D-01). No marketing pixels (D-11).
- Secrets only in Vercel / GitHub secret stores. `.env.example` lists names only.
- CI security job: osv-scanner, `pnpm audit --audit-level high`, Dependabot, TruffleHog (F5).

## Observability
- **Now:** every API response carries `X-Request-Id`, and unexpected errors are logged with that id (`[req-id]`) in the Vercel runtime logs and Vercel Observability (Pro, Observability Plus). HLTH-01 is used for liveness and DB checks. `.github/workflows/staging-monitor.yml` calls it on staging every 2 hours and opens (or closes) a GitHub issue labelled `staging-down`. Details: `docs/DEPLOYMENT_GUIDE.md` "Monitoring and logs".
- **Product analytics (BR-MKT-03/05):** `server/analytics` sends 10 key-action events (onboarding, inquiry, RFQ publish, quotation submit/accept, order submit/accept, shipment, delivery confirmation, dispute) from the route wrapper (`analyticsEvent` route option) after a successful write, via `after()`, to the PostHog capture API. It sends only with `NEXT_PUBLIC_POSTHOG_KEY` + `MARKETING_MODE=test` + `APP_ENV=staging`, never personal data.
- **Deferred (D-30):** Sentry (`SENTRY_DSN`) and the PostHog test project itself (D-12), so analytics is a no-op today.
