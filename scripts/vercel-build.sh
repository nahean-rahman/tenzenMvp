#!/usr/bin/env bash
# Vercel build for Tenzen (ADR-002, ADR-004). Runs from apps/web (project root directory).
# - Refuses production builds (production is founder-only; see CLAUDE.md hard limits).
# - Preview builds (develop = staging, and milestone branches) share the Neon staging database:
#   apply migrations, run the idempotent fictional seed (spec 11), then build Next.js.
set -euo pipefail
if [ "${VERCEL_ENV:-}" = "production" ]; then
  echo "Refusing to build: production deployments are founder-only." >&2
  exit 1
fi
cd "$(dirname "$0")/.."
pnpm --filter @tenzen/db db:generate
pnpm --filter @tenzen/db db:migrate:deploy
pnpm --filter @tenzen/db db:seed
pnpm --filter @tenzen/web build
