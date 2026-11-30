// Remote runs (preview / staging): PLAYWRIGHT_BASE_URL points at a deployed app and there is NO DATABASE_URL (CI must
// never touch the staging database). Tests that read or write the database directly skip themselves there with
// NEEDS_DB; they still run in full locally (`pnpm e2e`, throwaway database from scripts/with-db.mjs) and the same
// behaviour is covered by tests/api. T1-01 adds a test-support API so the whole suite can run against staging.
export const REMOTE = !!process.env.PLAYWRIGHT_BASE_URL;

export const NEEDS_DB =
  "needs direct DB access; covered locally and by tests/api — remote harness planned (T1-01)";

/** Staff TOTP must never be enrolled on staging seed accounts (first-come enrolment binds a secret we don't own). */
export const NEEDS_STAFF_FIXTURE =
  "needs a 2FA-enrolled staff account created in the DB; staff TOTP is never enrolled on staging seeds — covered locally and by tests/api — remote harness planned (T1-01)";

/** Tests that change shared seed state that a later remote run would rely on (not idempotent). */
export const NEEDS_FIXTURE_RESET =
  "mutates shared seed data non-idempotently and needs a fixture reset; covered locally and by tests/api — remote harness planned (T1-01)";

/**
 * The non-production test-support API (TSUP-01..05) is usable when the runner holds TEST_SUPPORT_SECRET (>= 32 chars):
 * remotely against preview/staging, and locally when the same variable is exported for `pnpm e2e` (the local app
 * inherits the runner's environment). Specs built only on TSUP fixtures (no direct DB access) run in both places.
 */
export const TSUP_AVAILABLE = (process.env.TEST_SUPPORT_SECRET ?? "").length >= 32;

export const NEEDS_TSUP =
  "needs the test-support API (TEST_SUPPORT_SECRET in the runner environment, TSUP-03/04); the same rules run locally in the DB-fixture specs (e2e/marketplace/m2-visibility.spec.ts, e2e/security/m2-permission-matrix.spec.ts)";
