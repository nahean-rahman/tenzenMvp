-- M6 T6-08 (KNOWN_ISSUES Perf S7, carry-over C6-3). No schema change: a role-level default `statement_timeout` of 5 s
-- for the role running this migration, in this database only (`ALTER ROLE … IN DATABASE`).
--
-- Why: on Neon's pooled endpoint (PgBouncer, transaction mode) the app's session `SET statement_timeout` is not tracked
-- per client, so a read outside a transaction could run on a server connection without the 5 s backstop. A role
-- default is applied by Postgres itself to every server connection PgBouncer opens. On Neon the app (pooled
-- DATABASE_URL) and migrations (DATABASE_URL_UNPOOLED) authenticate as the same role, so `current_user` is the app role;
-- no role name is hard-coded, which keeps the migration identical in local, CI and staging databases.
--
-- Who is exempt: startup options override a role default for one session. The Prisma CLI connects with
-- `-c statement_timeout=0` (packages/db/src/connection-url.ts `migrationUrl`), and seed, tests and tools on a direct
-- connection do the same (`poolConfig`), so migrations, seeding and long tooling are never cut off. Transaction-local
-- budgets (`runTradeTransaction` 10 s, `timed()` 2 s) override it as before.
--
-- The value must equal ROLE_STATEMENT_TIMEOUT (connection-url.ts) and STATEMENT_TIMEOUT_BACKSTOP_MS
-- (apps/web/src/server/db.ts); tests/api/db-statement-timeout.api.test.ts checks it. A role may set its own session
-- defaults without superuser or CREATEROLE (also on Neon); if it cannot, the deploy continues with a warning and the
-- app keeps its per-connection backstop (verify with SHOW statement_timeout through the pooled URL, DEPLOYMENT_GUIDE).
-- Undo, if ever needed: ALTER ROLE <role> IN DATABASE <db> RESET statement_timeout (a new forward migration).
DO $$
BEGIN
  EXECUTE format('ALTER ROLE %I IN DATABASE %I SET statement_timeout = %L', current_user, current_database(), '5s');
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'T6-08: could not set the role-level statement_timeout for % in %: %', current_user, current_database(), SQLERRM;
END
$$;
