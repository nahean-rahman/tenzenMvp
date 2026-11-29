#!/usr/bin/env bash
# Local developer setup. Kickoff/M0 extends this for the chosen stack. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."
need() { command -v "$1" >/dev/null || { echo "Missing: $1 — see docs/ENVIRONMENT_SETUP.md"; MISSING=1; }; }
MISSING=0; for c in git node gh vercel docker; do need "$c"; done
[ "$MISSING" = 1 ] && exit 1
corepack enable >/dev/null 2>&1 || true
[ -f pnpm-lock.yaml ] && pnpm install --frozen-lockfile
[ -f .env.local ] || cp .env.example .env.local   # names only; fill local values yourself
[ -f docker-compose.yml ] && docker compose up -d
[ -f pnpm-lock.yaml ] && pnpm exec playwright install chromium || true
echo "Setup complete. Run ./scripts/verify.sh ci"
