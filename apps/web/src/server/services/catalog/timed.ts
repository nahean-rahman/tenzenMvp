// ADR-006 §10 statement timeout for public reads. Its own module so that the category tree, the sitemap, HELP search
// and product search can all use it without an import cycle (security review M2 L-1, M-3).
import { Prisma } from "@tenzen/db";
import { db } from "../../db";
import { TRIGRAM_THRESHOLD } from "../search/sql";

/** ADR-006 §10 budget for one public search/listing statement (stricter than the 5 s connection backstop, S5). */
export const TIMED_STATEMENT_TIMEOUT = "2s";

/**
 * The statement timeout and the ADR-006 §5 trigram threshold, both transaction-local, in ONE round trip (performance
 * review M2 N2; was two statements).
 */
export const timedSessionSql = (): Prisma.Sql =>
  Prisma.sql`SELECT set_config('statement_timeout', ${TIMED_STATEMENT_TIMEOUT}, true), set_config('pg_trgm.word_similarity_threshold', ${String(TRIGRAM_THRESHOLD)}, true)`;

/**
 * Runs one read statement in its own short transaction with the ADR-006 §10 statement timeout (2 s) and the ADR-006 §5
 * trigram threshold (both transaction-local, so nothing leaks to the pooled connection).
 */
export async function timed<T>(sql: Prisma.Sql): Promise<T> {
  const client = db();
  const [, rows] = await client.$transaction([
    client.$queryRaw(timedSessionSql()),
    client.$queryRaw<T>(sql),
  ]);
  return rows as T;
}
