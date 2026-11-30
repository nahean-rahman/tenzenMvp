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

M1 adds four migrations: `20261129050000_m1_supply`, `20261130000000_m1_supply_fields`, `20261130000100_m1_flag_target_inquiry` (data only) and `20261130000200_m1_invite_roles_category_image`. Details are in `docs/DATABASE_SCHEMA.md` ("Migrations").

### Seed on an existing staging database
The seed is insert-only (`ON CONFLICT DO NOTHING`), so a staging database seeded by an earlier version keeps its old rows. Every build therefore also runs guarded repairs (`packages/db/seed/repair.ts`, `flag-rules.ts`, `product-images.ts`). Each repair changes a seeded row only while that row still holds the exact old seed value, so edits made through the app are never overwritten:
- supplier `main_categories` slugs become category ids, and old employee ranges become the accepted values (UX-5);
- the six flag rules get the API condition shape, and their names and descriptions are updated only while the old seed conditions are still in place (UX-26, NF-9); three seeded flag hits and the SUP-1014 risk flag are converged too;
- seeded products get stored PNG placeholder images and verification documents get openable files (UX-25). The bytes go to the private Blob store, so this step needs `BLOB_READ_WRITE_TOKEN`; without a storage driver it is skipped.

The repairs log their counts in the build output (`seed repairs (…)`).

## Environment variable names per environment
Preview (staging): `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and the other `PG*`/`POSTGRES_*` names (Neon integration), `BLOB_READ_WRITE_TOKEN` (private Blob store `tenzen-staging-files`), `APP_ENV=staging`, `ROBOTS_NOINDEX=true`, `MARKETING_MODE=off`, `EMAIL_FROM`, `AUTH_SECRET`, `CRON_SECRET`, `BANK_DETAILS_ENCRYPTION_KEY`, `SEED_USER_PASSWORD` (set by the founder with `scripts/ops/staging-secrets.sh`, which never prints values). Not yet set (non-blocking): `EMAIL_PROVIDER_API_KEY` (staging uses the email outbox), `SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_*`.

`BANK_DETAILS_ENCRYPTION_KEY` must be at least 32 characters and must differ from `AUTH_SECRET`; staging refuses to start with a dev-only value (`apps/web/src/env.ts`).

GitHub Actions secrets: `VERCEL_AUTOMATION_BYPASS_SECRET`, `STAGING_SEED_USER_PASSWORD`.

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
Vercel Cron only invokes production deployments, so `apps/web/vercel.json` declares no cron schedule. `.github/workflows/staging-cron.yml` runs daily at 03:17 UTC (and on manual dispatch). It calls `GET /api/cron/documents-expiry` (CRON-01) on the fixed staging URL with the `x-vercel-protection-bypass` header and `Authorization: Bearer $STAGING_CRON_SECRET`. The job fails when the route does not answer 200. It skips cleanly while `STAGING_CRON_SECRET` or `VERCEL_AUTOMATION_BYPASS_SECRET` is missing. Secrets are scoped to the step and are never printed.

## Monitoring and alerting
`vercel logs <deployment-url>` and `vercel inspect`; `GET /api/health` (`{"db":"ok"}`). Sentry once `SENTRY_DSN` exists.

## Rollback procedure
Revert the offending commit on a branch, PR into `develop`; the branch URL follows the new deployment. Database migrations are not rolled back automatically: write a forward fix migration.

## Production (not in V1, founder-only)
No production deployment, promotion, domain or DNS change is performed by Claude. `main` is not attached to any domain and is never built.
