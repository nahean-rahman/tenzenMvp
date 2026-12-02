import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "./generated/client";

export { PrismaClient };
export * from "./generated/client";

const globalForPrisma = globalThis as unknown as { __tenzenPrisma?: PrismaClient };

/**
 * Every app, seed and test connection runs with the session time zone pinned to UTC (T4-16b timezone audit). The
 * Prisma pg adapter sends JS `Date` parameters as zone-less `YYYY-MM-DD HH:MM:SS` text in UTC and reads `timestamptz`
 * values back by replacing the offset with `+00:00`, i.e. it assumes a UTC session. On a non-UTC session (the local
 * embedded cluster inherits the machine zone) every raw-SQL comparison of a Date parameter with a `timestamptz` column
 * (deadlines, due dates, `created_at` windows, FX `effective_at`) was shifted by the zone offset, and `now()` defaults
 * read back wrong. Neon's default is already UTC, so this changes nothing there.
 */
export const SESSION_TIME_ZONE = "UTC";

/**
 * A pool whose new connections run `statements` BEFORE the pool hands them out (pg-pool `onConnect`, awaited). The
 * previous `pool.on("connect")` fire-and-forget query raced the first real query on the same client, which pg 8
 * reports as "Calling client.query() when the client is already executing a query" (T4-16b). A plain `SET` after
 * connect, not a startup parameter, because the Neon pooler (PgBouncer) refuses unknown startup parameters.
 */
function sessionPool(url: string, statements: readonly string[]): pg.Pool {
  const sql = statements.join("; ");
  const pool = new pg.Pool({
    connectionString: url,
    onConnect: async (client) => {
      await client.query(sql);
    },
  });
  // An idle connection the server ends (restart, DROP DATABASE … WITH (FORCE) in tests) must not crash the process; the
  // pool drops it and opens a new one on the next query.
  pool.on("error", (e: Error & { code?: string }) => {
    if (e.code !== "57P01") console.error("[db] idle connection error", e.message);
  });
  return pool;
}

/** Our pools are owned by the client: `$disconnect()` ends them (as the adapter does with a pool it creates). */
const adapterFor = (pool: pg.Pool) => new PrismaPg(pool, { disposeExternalPool: true });

function create(url?: string): PrismaClient {
  const connectionString = url ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: adapterFor(sessionPool(connectionString, [`SET TIME ZONE '${SESSION_TIME_ZONE}'`])) });
}

export interface DbOptions {
  /**
   * Session `statement_timeout` (ms) set on every new pool connection: a backstop for statements that run outside a
   * transaction-local `SET LOCAL statement_timeout` (performance review M2 S5). It is a plain `SET` after connect, not
   * a startup parameter, because the Neon pooler (PgBouncer) refuses unknown startup parameters.
   */
  statementTimeoutMs?: number;
}

/**
 * A client whose pool sets `statement_timeout` (and the UTC session time zone) on every new connection before first use
 * (the web app's backstop, `server/db.ts`).
 * Caller owns the lifetime (`$disconnect` ends the pool).
 */
export function createDbWithTimeout(url: string, opts: Required<DbOptions>): PrismaClient {
  const ms = Math.trunc(opts.statementTimeoutMs);
  if (!Number.isInteger(ms) || ms <= 0) throw new Error("statementTimeoutMs must be a positive integer");
  const pool = sessionPool(url, [`SET statement_timeout = ${ms}`, `SET TIME ZONE '${SESSION_TIME_ZONE}'`]);
  return new PrismaClient({ adapter: adapterFor(pool) });
}

/** A separate client for another database (tests that need an isolated database). Caller disconnects. */
export function createDb(url: string): PrismaClient {
  return create(url);
}

/** Lazy singleton so importing the package never connects or throws at import time. */
export function getDb(url?: string): PrismaClient {
  globalForPrisma.__tenzenPrisma ??= create(url);
  return globalForPrisma.__tenzenPrisma;
}

export * from "./ids";
export * from "./audit";
