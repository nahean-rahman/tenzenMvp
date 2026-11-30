// ADR-006 §10 statement timeout for public reads. Its own module so that the category tree, the sitemap, HELP search
// and product search can all use it without an import cycle (security review M2 L-1, M-3).
import { Prisma } from "@tenzen/db";
import { db } from "../../db";
import { trigramThresholdSql } from "../search/sql";

/**
 * Runs one read statement in its own short transaction with the ADR-006 §10 statement timeout (2 s) and the ADR-006 §5
 * trigram threshold (both transaction-local, so nothing leaks to the pooled connection).
 */
export async function timed<T>(sql: Prisma.Sql): Promise<T> {
  const client = db();
  const [, , rows] = await client.$transaction([
    client.$executeRaw(Prisma.sql`SET LOCAL statement_timeout = '2s'`),
    client.$queryRaw(trigramThresholdSql()),
    client.$queryRaw<T>(sql),
  ]);
  return rows as T;
}
