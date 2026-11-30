import { getDb, type PrismaClient } from "@tenzen/db";
import { getEnv } from "@/env";

/** The shared Prisma client for server code (lazy; connects on first query). */
export function db(): PrismaClient {
  return getDb(getEnv().DATABASE_URL);
}
