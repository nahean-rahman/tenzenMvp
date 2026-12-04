import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { isPooledUrl } from "./connection-url";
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
 * A request waits at most this long for a pool connection (a free one, or a new one being opened), then fails instead
 * of hanging (security M4 L-6). 10 s, not 5: opening a connection is part of the budget, and a cold connect (Neon
 * waking a suspended compute, or the full API suite starting every worker at once) can take several seconds.
 */
export const POOL_CONNECTION_TIMEOUT_MS = 10_000;

export { ROLE_STATEMENT_TIMEOUT, isPooledUrl, migrationUrl } from "./connection-url";

export interface SessionSettings {
  /**
   * Session `statement_timeout` (ms), the app's backstop. Omitted for seed, tests and tools: on a direct connection they
   * then run with `statement_timeout=0` (startup option), overriding the role default (T6-08).
   */
  statementTimeoutMs?: number;
}

/**
 * The pg pool configuration for a URL (T4-43, security M4 L-6 and review N-1). How the UTC time zone and the
 * `statement_timeout` backstop reach every statement:
 * - **Direct connection** (local cluster, Neon's unpooled endpoint): libpq `options` startup parameters
 *   (`-c TimeZone=UTC -c statement_timeout=…`). The server applies them before the first query, they are the session's
 *   RESET defaults (a `RESET ALL` / `DISCARD ALL` keeps them), and no extra round trip is needed.
 * - **Pooled endpoint** (PgBouncer, transaction mode): PgBouncer refuses unknown startup parameters, so the values are
 *   sent as `SET`s when a pool connection opens (`onConnect`, awaited). PgBouncer tracks `TimeZone` per client and
 *   restores it on whichever server connection runs the client's next transaction, so the UTC pin holds there too; a
 *   session `statement_timeout` is not tracked, so reads outside a transaction rely on the role default (next item).
 * - **Role default** (T6-08, KNOWN_ISSUES Perf S7): migration `20261205000000_m6_role_statement_timeout` sets
 *   `statement_timeout = 5s` for the migrating role in the database (`ALTER ROLE … IN DATABASE`). On Neon that is the
 *   app's role, so every server connection PgBouncer opens starts with the backstop. Startup options and SETs override
 *   it: seed, tests and tools on a direct connection send `-c statement_timeout=0` (no budget, as before), and the
 *   Prisma CLI does the same (`migrationUrl`). Tools on the pooled URL keep the role default: a session `SET 0` there
 *   would leak onto a server connection the app shares, so none is sent.
 * - **Per transaction** (both): `runTradeTransaction` (every order, trade and job write) sets `TimeZone`,
 *   `statement_timeout` and `lock_timeout`, and `timed()` (public reads) sets `statement_timeout`, with
 *   `set_config(…, true)`, which PgBouncer's transaction mode always keeps for that transaction.
 * Every pool also bounds the wait for a free connection (`connectionTimeoutMillis`).
 */
export function poolConfig(url: string, settings: SessionSettings = {}): { config: pg.PoolConfig; onConnectSql: string | null } {
  const ms = settings.statementTimeoutMs;
  if (ms !== undefined && (!Number.isInteger(ms) || ms <= 0)) throw new Error("statementTimeoutMs must be a positive integer");
  const base: pg.PoolConfig = { connectionString: url, connectionTimeoutMillis: POOL_CONNECTION_TIMEOUT_MS };
  if (isPooledUrl(url)) {
    const sets = [...(ms ? [`SET statement_timeout = ${ms}`] : []), `SET TIME ZONE '${SESSION_TIME_ZONE}'`];
    return { config: base, onConnectSql: sets.join("; ") };
  }
  const options = `-c TimeZone=${SESSION_TIME_ZONE} -c statement_timeout=${ms ?? 0}`;
  return { config: { ...base, options }, onConnectSql: null };
}

/**
 * A pool built from `poolConfig`. On the pooled endpoint its new connections run the `SET`s BEFORE the pool hands them
 * out (pg-pool `onConnect`, awaited; the old fire-and-forget `on("connect")` raced the first query, T4-16b).
 */
function sessionPool(url: string, settings: SessionSettings = {}): pg.Pool {
  const { config, onConnectSql } = poolConfig(url, settings);
  const pool = new pg.Pool(
    onConnectSql
      ? {
          ...config,
          onConnect: async (client) => {
            await client.query(onConnectSql);
          },
        }
      : config,
  );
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
  return new PrismaClient({ adapter: adapterFor(sessionPool(connectionString)) });
}

export interface DbOptions {
  /**
   * Session `statement_timeout` (ms) on every pool connection: a backstop for statements that run outside a
   * transaction-local budget (performance review M2 S5). See `poolConfig` for how it is applied.
   */
  statementTimeoutMs?: number;
}

/**
 * A client whose connections carry `statement_timeout` and the UTC time zone (the web app's backstop, `server/db.ts`).
 * Caller owns the lifetime (`$disconnect` ends the pool).
 */
export function createDbWithTimeout(url: string, opts: Required<DbOptions>): PrismaClient {
  const ms = Math.trunc(opts.statementTimeoutMs);
  if (!Number.isInteger(ms) || ms <= 0) throw new Error("statementTimeoutMs must be a positive integer");
  return new PrismaClient({ adapter: adapterFor(sessionPool(url, { statementTimeoutMs: ms })) });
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
