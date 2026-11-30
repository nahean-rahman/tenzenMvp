#!/usr/bin/env bash
# Local developer setup (no Docker, ADR-003). Safe to re-run. See docs/ENVIRONMENT_SETUP.md.
set -euo pipefail
cd "$(dirname "$0")/.."
need() { command -v "$1" >/dev/null || { echo "Missing: $1 (see docs/ENVIRONMENT_SETUP.md)"; MISSING=1; }; }
MISSING=0; for c in git node pnpm; do need "$c"; done
[ "$MISSING" = 1 ] && exit 1
pnpm install --frozen-lockfile
pnpm db:generate
node scripts/db-local.mjs start
pnpm db:migrate:deploy
pnpm exec playwright install chromium
echo "Setup complete. Run ./scripts/verify.sh ci"
