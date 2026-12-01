import { createDbWithTimeout, type PrismaClient } from "@tenzen/db";
import { getEnv } from "@/env";

/**
 * Connection-level backstop for every statement the app runs (performance review M2 S5): a session
 * `statement_timeout` of 5 s on each pooled connection. Public search keeps its stricter 2 s budget through
 * `timed()` (`SET LOCAL`, ADR-006 §10), which overrides this inside its own transaction.
 */
export const STATEMENT_TIMEOUT_BACKSTOP_MS = 5_000;

const globalForApp = globalThis as unknown as { __tenzenAppPrisma?: PrismaClient };

/** The shared Prisma client for server code (lazy; connects on first query). */
export function db(): PrismaClient {
  globalForApp.__tenzenAppPrisma ??= createDbWithTimeout(getEnv().DATABASE_URL, {
    statementTimeoutMs: STATEMENT_TIMEOUT_BACKSTOP_MS,
  });
  return globalForApp.__tenzenAppPrisma;
}
