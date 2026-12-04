# Deployment guide
Owner: devops-engineer.

## Environments and branch mapping
| Branch | Vercel environment | URL | Database |
|---|---|---|---|
| `develop` | Preview (staging, D-26) | `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app` | Neon `tenzen-staging` (free) |
| `m<N>-*` milestone branches | Preview | `https://tenzen-mvp-git-<branch>-nahean-rahman-s-projects.vercel.app` | same Neon database (shared staging DB) |
| `main` | Production | **never built** | — |

Vercel project `tenzen-mvp` (`prj_jAjKavgatOUytJ6bRtqKst8Qj31D`), scope `nahean-rahman-s-projects`, Hobby plan, root directory `apps/web`, Node 24, framework Next.js. Every deployment is behind Vercel Authentication (`ssoProtection: all`).

Production is blocked three ways:
1. Project "Ignored Build Step": skips when `VERCEL_GIT_COMMIT_REF=main` or `VERCEL_ENV=production` (tested 29 Nov 2026: `m0-foundations/preview` → build, `develop/preview` → build, `main/*` → skip, `*/production` → skip).
2. `apps/web/vercel.json` `git.deploymentEnabled.main=false`.
3. `scripts/vercel-build.sh` exits 1 when `VERCEL_ENV=production`.

## Staging deploy (develop → staging)
Merging a milestone PR into `develop` (via `scripts/merge-milestone.sh`) triggers a Git deployment of `develop`. The branch URL above always points at the latest `develop` deployment. A manual preview can be created with `vercel deploy` (never `--prod`; the guard hook blocks it).

## Migrations and seed
`apps/web/vercel.json` → install `pnpm@12.23.0` and `pnpm install --frozen-lockfile` at the repo root; build `scripts/vercel-build.sh`: `prisma generate` → `prisma migrate deploy` (uses `DATABASE_URL_UNPOOLED`) → idempotent fictional seed (requires `SEED_USER_PASSWORD` when `APP_ENV=staging`) → `next build`. Migrations are forward-only; milestone previews share the staging DB, so a milestone migration reaches staging before its merge (acceptable for staging; additive migrations only).

Statement timeout (T6-08): migration `20261205000000_m6_role_statement_timeout` gives the app's Neon role a 5 s default `statement_timeout` in the staging database, so reads through the pooled endpoint have the backstop. `prisma migrate deploy` itself runs with no timeout (`prisma.config.ts` adds `options=-c statement_timeout=0` to `DATABASE_URL_UNPOOLED`). Verify after the first staging build that applies it: in the Neon SQL editor (staging branch, app role) `SELECT setconfig FROM pg_db_role_setting WHERE setrole = (SELECT oid FROM pg_roles WHERE rolname = current_user)` lists `statement_timeout=5s`, and `SHOW statement_timeout` through the pooled URL returns `5s` once the pooler opens new server connections (after a compute suspend or restart). If the build log shows the WARNING `T6-08: could not set the role-level statement_timeout`, the role lacked the privilege: log a blocker; the app keeps its per-connection backstop. If Neon ever rejects the startup `options` on the unpooled URL, `migrate deploy` fails loudly in the build.

M1 adds four migrations: `20261129050000_m1_supply`, `20261130000000_m1_supply_fields`, `20261130000100_m1_flag_target_inquiry` (data only) and `20261130000200_m1_invite_roles_category_image`. Details are in `docs/DATABASE_SCHEMA.md` ("Migrations").

### Seed on an existing staging database
The seed is insert-only (`ON CONFLICT DO NOTHING`), so a staging database seeded by an earlier version keeps its old rows. Every build therefore also runs guarded repairs (`packages/db/seed/repair.ts`, `flag-rules.ts`, `product-images.ts`). Each repair changes a seeded row only while that row still holds the exact old seed value, so edits made through the app are never overwritten:
- supplier `main_categories` slugs become category ids, and old employee ranges become the accepted values (UX-5);
- the six flag rules get the API condition shape, and their names and descriptions are updated only while the old seed conditions are still in place (UX-26, NF-9); three seeded flag hits and the SUP-1014 risk flag are converged too;
- seeded products get stored PNG placeholder images and verification documents get openable files (UX-25). The bytes go to the private Blob store, so this step needs `BLOB_READ_WRITE_TOKEN`; without a storage driver it is skipped.

The repairs log their counts in the build output (`seed repairs (…)`).

### Image renditions backfill (T4-F7)
Since T4-F7, UPL-02 writes WebP renditions 320 / 640 / 1200 px wide next to every public image it completes (purposes `product_image`, `company_logo`, `company_cover`, `company_photo`, `category_image`), and UPL-09 serves them at `?w=` (`docs/api/openapi.yaml`). Images stored earlier (the seed's placeholders, which the seed writes straight to storage, and any image uploaded before the deploy) have none: UPL-09 then answers the original for `?w=`, so pages still work, only heavier. The backfill creates the missing renditions:

```sh
cd apps/web
pnpm exec tsx src/server/images/backfill-cli.ts --dry-run   # lists what it would write
pnpm exec tsx src/server/images/backfill-cli.ts             # writes them; exit 1 if any image failed
```

- It reads `DATABASE_URL` and the storage settings from the environment like the app: `BLOB_READ_WRITE_TOKEN` for the private Blob store, or the local driver under `APP_ENV` development / test. Run it in a shell where those are set from the platform secret store (for example `vercel env run`); never paste them.
- It is idempotent and re-runnable: it scans live public images (`ready` or `attached`, not deleted) by id in batches (`--batch-size=`, default 100) and renders only the widths that are missing and narrower than the original. A second run writes nothing.
- It never changes an original, a database row or an audit row. It only adds `<storage key without extension>.w<width>.webp` objects next to originals, which UPL-06 removes together with the original.
- Run it after a deploy that includes T4-F7, and again after a seed that adds images. Locally: `node scripts/with-db.mjs sh -c 'pnpm --filter @tenzen/db db:seed && cd apps/web && pnpm exec tsx src/server/images/backfill-cli.ts'`.

## Environment variable names per environment
Preview (staging): `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and the other `PG*`/`POSTGRES_*` names (Neon integration), `BLOB_READ_WRITE_TOKEN` (private Blob store `tenzen-staging-files`), `APP_ENV=staging`, `ROBOTS_NOINDEX=true`, `MARKETING_MODE=off`, `EMAIL_FROM`, `AUTH_SECRET`, `CRON_SECRET`, `BANK_DETAILS_ENCRYPTION_KEY`, `SEED_USER_PASSWORD` (set by the founder with `scripts/ops/staging-secrets.sh`, which never prints values). Not yet set (non-blocking): `EMAIL_PROVIDER_API_KEY` (staging uses the email outbox), `SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_*`.

`BANK_DETAILS_ENCRYPTION_KEY` must be at least 32 characters and must differ from `AUTH_SECRET`; staging refuses to start with a dev-only value (`apps/web/src/env.ts`).

GitHub Actions secrets (names checked with `gh secret list`, 5 Dec 2026): `VERCEL_AUTOMATION_BYPASS_SECRET`, `STAGING_SEED_USER_PASSWORD`, `STAGING_TEST_SUPPORT_SECRET`, `STAGING_CRON_SECRET`.

### M1 additions (pending founder action, B-54)
`scripts/ops/staging-secrets.sh` was extended in M1. When the founder re-runs it, it adds:

| Name | Where | Purpose |
|---|---|---|
| `TEST_SUPPORT_SECRET` | Vercel Preview (sensitive) | Enables the non-production test-support API `/api/test-support/*` (TSUP-01..05) for remote e2e. `apps/web/src/env.ts` refuses it when `APP_ENV=production`; the routes answer 404 without it. |
| `STAGING_TEST_SUPPORT_SECRET` | GitHub Actions | The same value, passed to `e2e-preview.yml` as `TEST_SUPPORT_SECRET`. |
| `STAGING_CRON_SECRET` | GitHub Actions | A copy of `CRON_SECRET` for `staging-cron.yml`. Because GitHub cannot read the Vercel value, the script rotates `CRON_SECRET` on Vercel Preview and stores the new value in both places. |

The script skips each name that already exists and prints names only. Until it has run, `e2e-preview` skips the database and fixture tests on remote runs and `staging-cron` exits without calling anything. These variables are not set yet (B-54, issue #6).
Development/test: none required (embedded PostgreSQL, ADR-003).

## Scheduled jobs on staging
Vercel Cron only invokes production deployments, and Hobby allows daily cron only (D-26), so `apps/web/vercel.json` declares no cron schedule. `.github/workflows/staging-cron.yml` runs daily at 03:17 UTC (and on manual dispatch). Its `cron` job calls, on the fixed staging URL with the `x-vercel-protection-bypass` header and `Authorization: Bearer $STAGING_CRON_SECRET`:

| ID | Route | Since |
|---|---|---|
| CRON-01 | `GET /api/cron/documents-expiry` | M1 |
| CRON-09 | `GET /api/cron/saved-search-alerts` | M2 (T2-27) |
| CRON-02 | `GET /api/cron/quotations-expire` | M3 (T3-19; route T3-17) |
| CRON-03 | `GET /api/cron/rfqs-expire` | M3 (T3-19; route T3-17) |
| CRON-04 | `GET /api/cron/orders-auto-cancel` | M4 (T4-12) |
| CRON-05 | `GET /api/cron/orders-auto-confirm` | M4 (T4-12) |
| CRON-07 | `GET /api/cron/ticket-sla` | M5 (T5-31) |
| CRON-08 | `GET /api/cron/disputes-auto-close` | M5 (T5-31) |

CRON-06 `GET /api/cron/clearance-eligibility` is deliberately not scheduled: it answers 404 unless the proposed `FF_AUTO_CLEAR` (B-14) is on, and clearance eligibility is a query predicate (M5 CTO D2), so nothing needs to run while the flag is off.

GitHub runs `schedule` only from the default branch (`main`), so until B-83 is resolved the daily run never fires; run it by hand with `gh workflow run staging-cron.yml --ref develop` (needs the B-54 secrets).

The job fails when a route does not answer 200, except that a route listed in `PENDING_ROUTES` (currently CRON-07/08, until M5 is merged to `develop`; CRON-04/05 left the list in `6dd2e91`) may answer 404 with a warning; 401, 5xx and timeouts still fail. Remove a route from `PENDING_ROUTES` once its milestone is on staging. It skips cleanly while `STAGING_CRON_SECRET` or `VERCEL_AUTOMATION_BYPASS_SECRET` is missing (B-54). Secrets are scoped to the step and are never printed.

### Staging flag guard
Flags resolve from code defaults in `packages/shared/src/feature-flags.ts` (D-10 flags on outside production; proposed flags and release switches off everywhere) plus override rows in `feature_flags`. The seed writes proposed and release rows `enabled: false` with `skipDuplicates` (an existing row is never flipped), and release-switch rows are ignored (ADR-007 §8). So no repo or Vercel env setting turns a flag on in staging; only an admin override row can. The `staging-flags` job of the same workflow reads the live resolved values from public CFG-01 `GET /api/v1/config` (`features`) and fails if any key in `MUST_BE_OFF` is `true`: the M3 proposed flags (FF_NOTIFY_TRADE_EVENTS, FF_ACCEPT_SHIP_TO, FF_TRADE_HOLD, FF_RFQ_MESSAGES, FF_RFQ_FEED_RULES, FF_SAVED_REPLIES, FF_QUOTATION_REASON_CODES, FF_TRADE_ESCALATION, FF_NOTIFY_INQUIRY_MESSAGES, FF_SUSPENDED_SUPPLIER_QUOTES), the M4 proposed flags (B-84..B-92, B-94, B-95), the M5 proposed flags (new in T5-07: FF_ESCALATION_ROUTING, FF_REFUND_OUTCOMES, FF_INVOICE_STATUS, FF_SETTLEMENT_GUARDS, FF_EDITABLE_PLATFORM_SETTINGS, FF_DISPUTE_PARTY_RESUME, FF_BANK_CHANGE_ALERTS; registered earlier: FF_AUTO_CLEAR, FF_COMPLETE_ON_SETTLEMENT, FF_BANK_RECONCILIATION, FF_PLATFORM_FEE, FF_INVOICE_PDF, FF_PAYMENT_RECEIPTS, FF_DISPUTE_MEDIATION, FF_DISPUTE_APPEAL, FF_DISPUTE_WINDOW_EXTENDED, FF_TICKET_AUTO_ROUTING, FF_EXTRA_EXPORTS, FF_NOTIFY_EXTRA, FF_EDITABLE_ORDER_RULES) and FF_RELEASE_M5_MONEY_SUPPORT. A key the deployed build does not register yet prints `absent` (resolves off). Since T5-31 it also checks `MUST_BE_ON`, the M5 D-10 screen flags FF_SLA_ESCALATION_RULES (WF-081), FF_KB_EDITOR (WF-083) and FF_SUPPORT_SETTINGS (WF-084), which stay on in staging for review (code default outside production plus seed rows `enabled: true`): `false` fails, `absent` (build predates M5) only warns. It needs only `VERCEL_AUTOMATION_BYPASS_SECRET` and skips without it.

## CI bundle budget
The `bundle-budget` job in `.github/workflows/ci.yml` builds the app (`node scripts/with-db.mjs pnpm build`, APP_ENV=test) and runs `node scripts/bundle-budget.mjs`. Per route it sums the gzip size of the first-load scripts from the Turbopack manifests (`rootMainFiles` + the route's `entryJSFiles`, polyfills excluded) and fails when a route exceeds `scripts/bundle-budget.json` or its manifest is missing. Budgets (gzip KB, set in T3-19 from 3b0d77f): `/` 355, `/search` 360, `/suppliers` 360, `/c/:category` 360, PDP 365, profile 355, collection 355 (measured 341.5–350.6). Perf M2 S1 in `docs/KNOWN_ISSUES.md`. Lower a budget after a size win; raise one only with a reason in the commit message.

## Staging gate, Lighthouse and dependency scan (M6)
All three run on `deployment_status` (a successful Vercel deployment of `develop` or an `m<N>-*` branch), never on `workflow_dispatch`: GitHub dispatches only workflows that exist on the default branch `main`, which agents never touch (M6 R1, B-83).

- **`e2e-preview.yml`** runs `./scripts/verify.sh <M> --base-url <deployment>`. When the selected milestone is M6 (an `m6-*` branch, or `develop` once M6 is verified) it runs `./scripts/verify.sh all --base-url …` instead (M6 e2e scope plus `staging-noindex` and `staging-health`). The verify step gets `VERCEL_AUTOMATION_BYPASS_SECRET`, `SEED_USER_PASSWORD`, `TEST_SUPPORT_SECRET` and `CRON_SECRET` (from `STAGING_CRON_SECRET`; journeys call `/api/cron/*` with it, ADR-012 H6). The full verify output is in the log and in the `playwright-report` artifact (`verify-output.log`). The staging curls in `verify.sh` send `x-vercel-protection-bypass` (and `x-vercel-skip-toolbar: 1`) when `VERCEL_AUTOMATION_BYPASS_SECRET` is set; the assertions are unchanged and the value is never printed.
- **`lighthouse-staging.yml`** runs `node scripts/lighthouse-staging.mjs` (Lighthouse 13.7.0 Node API, Playwright's Chromium on a remote-debugging port) on `/` (WF-001), `/search?q=jute` (WF-003), the canonical page of seeded `PRD-5203` (WF-006) and `/buyer` (WF-024, signed in as seeded buyer `emma.schneider@example.test` with `STAGING_SEED_USER_PASSWORD`). The **mobile** preset (Lighthouse default emulation and simulated throttling, median of 3 runs) is the gate: performance ≥ 85 and accessibility ≥ 95 on every page, and the page must not redirect (for example to sign-in). The **desktop** preset (`desktop-config.js`), best-practices and SEO are informational (staging is noindex). Lines `LIGHTHOUSE <page>:<preset> perf= a11y= bp= seo=` and a table go to the log and the job summary; JSON and HTML reports are uploaded as artifact `lighthouse-reports`. The bypass secret is exchanged for Vercel's bypass cookie (`x-vercel-set-bypass-cookie`), and request headers are scrubbed from the reports. Local run: `BASE_URL=http://localhost:3100 SEED_USER_PASSWORD=… LH_RUNS=1 node scripts/lighthouse-staging.mjs`.
- **`security.yml`**, job `pnpm-audit`: `pnpm audit --prod --audit-level high` (gate), `pnpm audit --audit-level high` on the whole tree (gate, unchanged) and a full informational report (artifact `pnpm-audit`). Runs on PRs to `develop` and weekly.

## Monitoring and alerting
`vercel logs <deployment-url>` and `vercel inspect`; `GET /api/health` (`{"db":"ok"}`). Sentry once `SENTRY_DSN` exists.

## Rollback procedure
Revert the offending commit on a branch, PR into `develop`; the branch URL follows the new deployment. Database migrations are not rolled back automatically: write a forward fix migration.

## Production (not in V1, founder-only)
No production deployment, promotion, domain or DNS change is performed by Claude. `main` is not attached to any domain and is never built.
