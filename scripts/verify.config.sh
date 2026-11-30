# shellcheck shell=bash disable=SC2034
# Each command must exit non-zero on failure. Empty = "not configured", and verify.sh FAILS on it.
# E2E_CMD receives the tag regex as $E2E_GREP and the target as $BASE_URL (empty = local app).
LINT_CMD="pnpm lint"
TYPECHECK_CMD="pnpm typecheck"
UNIT_CMD="pnpm test:unit"
# Real PostgreSQL via scripts/with-db.mjs (fresh throwaway database per run).
API_CMD="pnpm test:api"
# Applies all migrations to an empty database, then fails on schema drift.
MIGRATE_CHECK_CMD="pnpm db:migrate:check"
# Playwright exits non-zero when zero tests match, so an empty selection cannot pass silently.
# PLAYWRIGHT_BASE_URL (set by verify.sh from --base-url) skips the local DB and server.
E2E_CMD='pnpm e2e --grep "$E2E_GREP"'
