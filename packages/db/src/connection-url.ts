// Connection-URL helpers shared by the pg pools (`index.ts`) and the Prisma CLI config (`prisma.config.ts`). Pure: no
// import of the generated client, so the CLI config can load it before `prisma generate`.

/**
 * The role-level default `statement_timeout` that migration `20261205000000_m6_role_statement_timeout` sets for the
 * role running migrations, in the migrated database (T6-08, KNOWN_ISSUES Perf S7). On Neon the app and migrations use
 * the same role, so every server connection the pooler opens starts with this backstop. Must equal the app's
 * `STATEMENT_TIMEOUT_BACKSTOP_MS` (`apps/web/src/server/db.ts`); an API test checks both against the database.
 */
export const ROLE_STATEMENT_TIMEOUT = "5s";

/** Neon's pooled endpoint (PgBouncer, transaction mode) has `-pooler` in its host name. */
export function isPooledUrl(url: string): boolean {
  try {
    return new URL(url).hostname.includes("-pooler");
  } catch {
    return false;
  }
}

/**
 * The URL the Prisma CLI (migrate deploy / diff, db execute) connects with. On a direct connection it adds the startup
 * option `-c statement_timeout=0`, which overrides the role default above for that session only, so a long migration
 * (an index build on a grown table) or the advisory-lock wait is never cut off at 5 s. Existing `options` are kept.
 * A pooled URL is returned unchanged: PgBouncer refuses startup parameters (migrations use the unpooled URL anyway).
 */
export function migrationUrl(url: string): string {
  if (isPooledUrl(url)) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const existing = u.searchParams.get("options") ?? "";
  if (/statement_timeout/.test(existing)) return url;
  u.searchParams.set("options", [existing, "-c statement_timeout=0"].filter(Boolean).join(" "));
  return u.toString();
}
