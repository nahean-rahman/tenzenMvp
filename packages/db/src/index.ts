import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "./generated/client";

export { PrismaClient };
export * from "./generated/client";

const globalForPrisma = globalThis as unknown as { __tenzenPrisma?: PrismaClient };

function create(url?: string): PrismaClient {
  const connectionString = url ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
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
 * A client whose pool sets `statement_timeout` on every new connection (the web app's backstop, `server/db.ts`).
 * Caller owns the lifetime (`$disconnect` ends the pool).
 */
export function createDbWithTimeout(url: string, opts: Required<DbOptions>): PrismaClient {
  const ms = Math.trunc(opts.statementTimeoutMs);
  if (!Number.isInteger(ms) || ms <= 0) throw new Error("statementTimeoutMs must be a positive integer");
  const pool = new pg.Pool({ connectionString: url });
  pool.on("connect", (client) => {
    // Queued before any query handed to this client, so it always runs first on the connection.
    client.query(`SET statement_timeout = ${ms}`).catch((e: unknown) => {
      console.error("[db] could not set statement_timeout", e instanceof Error ? e.message : e);
    });
  });
  return new PrismaClient({ adapter: new PrismaPg(pool) });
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
