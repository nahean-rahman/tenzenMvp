#!/usr/bin/env bash
# Vercel build for Tenzen (ADR-002, ADR-004). Runs from apps/web (project root directory).
# - Refuses production builds (production is founder-only; see CLAUDE.md hard limits).
# - Preview builds (develop = staging, and milestone branches) share the Neon staging database:
#   apply migrations, run the idempotent fictional seed (spec 11), then build Next.js.
# - Fails closed on the environment (security review M-6): only Preview deployments build, and only with an explicit
#   APP_ENV=staging (never development/test fallbacks, never production).
set -euo pipefail
if [ "${VERCEL_ENV:-}" = "production" ]; then
  echo "Refusing to build: production deployments are founder-only." >&2
  exit 1
fi
if [ "${VERCEL_ENV:-}" != "preview" ]; then
  echo "Refusing to build: VERCEL_ENV must be 'preview' (got '${VERCEL_ENV:-unset}')." >&2
  exit 1
fi
if [ "${APP_ENV:-}" != "staging" ]; then
  echo "Refusing to build: Preview deployments require APP_ENV=staging (got '${APP_ENV:-unset}')." >&2
  exit 1
fi
cd "$(dirname "$0")/.."
# Performance P3 (T6-22): the seed and the renditions backfill run on the direct (unpooled) endpoint when Neon provides
# DATABASE_URL_UNPOOLED (it does on Preview), so poolConfig sends startup options there (the seed: statement_timeout=0)
# instead of inheriting the pooled role's 5 s default through PgBouncer. Migrations already use it (prisma.config.ts).
# Only DATABASE_URL of that one command changes; nothing is printed.
direct_db() {
  if [ -n "${DATABASE_URL_UNPOOLED:-}" ]; then
    DATABASE_URL="$DATABASE_URL_UNPOOLED" "$@"
  else
    "$@"
  fi
}
pnpm --filter @tenzen/db db:generate
pnpm --filter @tenzen/db db:migrate:deploy
direct_db pnpm --filter @tenzen/db db:seed
# T6-15 (KNOWN_ISSUES Perf S4): WebP renditions for public images stored without them (DEPLOYMENT_GUIDE "Image
# renditions backfill"). Idempotent; it reads the same database as the seed (direct endpoint, where the app client's
# 5 s per-statement backstop is a startup option) and BLOB_READ_WRITE_TOKEN, and prints neither. Runs on `develop` (staging) builds only, because milestone previews share the same database and Blob
# store and build on every push (each run reads every public image's renditions from Blob). RENDITIONS_BACKFILL=1 in
# the build environment forces a run on any Preview build. Non-fatal: a failed image (original missing from storage)
# keeps the original as the `?w=` fallback, so it warns instead of blocking the staging deploy.
if [ "${VERCEL_GIT_COMMIT_REF:-}" = "develop" ] || [ "${RENDITIONS_BACKFILL:-}" = "1" ]; then
  echo "renditions backfill: start"
  if (cd apps/web && direct_db pnpm exec tsx src/server/images/backfill-cli.ts); then
    echo "renditions backfill: done"
  else
    echo "WARNING renditions backfill: exited non-zero (see 'skipped <id>' lines above); originals stay the ?w= fallback"
  fi
else
  echo "renditions backfill: skipped (runs on develop builds, or with RENDITIONS_BACKFILL=1)"
fi
pnpm --filter @tenzen/web build
