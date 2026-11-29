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

## Environment variable names per environment
Preview (staging): `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and the other `PG*`/`POSTGRES_*` names (Neon integration), `BLOB_READ_WRITE_TOKEN` (private Blob store `tenzen-staging-files`), `APP_ENV=staging`, `ROBOTS_NOINDEX=true`, `MARKETING_MODE=off`, `EMAIL_FROM`, `AUTH_SECRET`, `CRON_SECRET`, `BANK_DETAILS_ENCRYPTION_KEY`, `SEED_USER_PASSWORD` (set by the founder with `scripts/ops/staging-secrets.sh`, which never prints values). Not yet set (non-blocking): `EMAIL_PROVIDER_API_KEY` (staging uses the email outbox), `SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_*`.
GitHub Actions secrets: `VERCEL_AUTOMATION_BYPASS_SECRET`, `STAGING_SEED_USER_PASSWORD`.
Development/test: none required (embedded PostgreSQL, ADR-003).

## Monitoring and alerting
`vercel logs <deployment-url>` and `vercel inspect`; `GET /api/health` (`{"db":"ok"}`). Sentry once `SENTRY_DSN` exists.

## Rollback procedure
Revert the offending commit on a branch, PR into `develop`; the branch URL follows the new deployment. Database migrations are not rolled back automatically: write a forward fix migration.

## Production (not in V1, founder-only)
No production deployment, promotion, domain or DNS change is performed by Claude. `main` is not attached to any domain and is never built.
