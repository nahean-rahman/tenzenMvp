#!/usr/bin/env bash
# Developer setup on a coding machine (cloud-first, ADR-013 / D-30). Safe to re-run. See docs/ENVIRONMENT_SETUP.md.
# The machine keeps no database: development uses the Vercel Development environment (Neon `tenzen-dev`, Blob
# `tenzen-dev-files`); automated tests start a throwaway PostgreSQL per run (scripts/with-db.mjs).
set -euo pipefail
cd "$(dirname "$0")/.."
need() { command -v "$1" >/dev/null || { echo "Missing: $1 (see docs/ENVIRONMENT_SETUP.md)"; MISSING=1; }; }
MISSING=0; for c in git node pnpm vercel; do need "$c"; done
[ "$MISSING" = 1 ] && exit 1
pnpm install --frozen-lockfile
pnpm db:generate
pnpm exec playwright install chromium
if vercel whoami >/dev/null 2>&1; then
  [ -f .vercel/project.json ] || vercel link --yes --project tenzen-mvp
  pnpm env:pull
  pnpm db:dev:migrate
else
  echo "Not logged in to Vercel: run 'vercel login', then 'pnpm env:pull && pnpm db:dev:migrate' for the cloud dev database."
fi
echo "Setup complete. Gate: ./scripts/verify.sh ci   Dev server: pnpm dev (uses the cloud dev database)"
