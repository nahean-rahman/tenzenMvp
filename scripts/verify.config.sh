# shellcheck shell=bash disable=SC2034
# Filled in during kickoff (after ADR-001). Each command must exit non-zero on failure.
# Empty = "not configured", and verify.sh FAILS on it, so nothing is silently skipped.
# E2E_CMD receives the tag regex as $E2E_GREP and the target as $BASE_URL (empty = local app).
LINT_CMD=""          # e.g. "pnpm -r lint"
TYPECHECK_CMD=""     # e.g. "pnpm -r typecheck"
UNIT_CMD=""          # e.g. "pnpm -r test:unit"   (+ "./mvnw -q test" if Spring Boot)
API_CMD=""           # e.g. "pnpm test:api"       (contract + integration tests against a real Postgres)
MIGRATE_CHECK_CMD="" # e.g. "pnpm db:migrate:check" (clean DB → all migrations up)
E2E_CMD=""           # e.g. 'pnpm exec playwright test --grep "$E2E_GREP"'
