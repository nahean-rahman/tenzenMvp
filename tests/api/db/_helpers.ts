import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { createDb, getDb, type PrismaClient } from "@tenzen/db";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");

/** Runs the real seed against DATABASE_URL (a throwaway database from scripts/with-db.mjs). Idempotent. */
export function runSeed(url?: string): void {
  execFileSync("pnpm", ["--filter", "@tenzen/db", "db:seed"], {
    cwd: ROOT,
    env: {
      ...process.env,
      APP_ENV: "test",
      ...(url ? { DATABASE_URL: url, DATABASE_URL_UNPOOLED: url } : {}),
    },
    stdio: "pipe",
    timeout: 120_000,
  });
}

export async function tableCounts(
  tables: string[],
  db: PrismaClient = getDb(),
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tables) {
    const rows = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${t}"`);
    out[t] = Number(rows[0]!.n);
  }
  return out;
}

/** Expects a promise to fail with a message matching the pattern. */
export async function expectDbError(p: Promise<unknown>, pattern: RegExp): Promise<void> {
  let message = "";
  try {
    await p;
  } catch (e) {
    message =
      e instanceof Error
        ? `${e.message} ${JSON.stringify((e as { meta?: unknown }).meta ?? "")}`
        : String(e);
  }
  if (!pattern.test(message))
    throw new Error(`expected database error matching ${pattern}, got: ${message || "no error"}`);
}

/**
 * A fresh, migrated database next to the run database, for tests that need exact global row counts
 * (other API tests insert users, companies and categories into the shared run database). Local hosts only.
 */
export async function isolatedDatabase(suffix: string): Promise<{
  url: string;
  db: PrismaClient;
  drop: () => Promise<void>;
}> {
  const base = new URL(process.env.DATABASE_URL!);
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(base.hostname)) {
    throw new Error("isolatedDatabase: refusing to create databases on a non-local host");
  }
  const name = `${base.pathname.slice(1)}_${suffix}`.slice(0, 63);
  // CREATE/DROP DATABASE run outside a transaction on the run database's own connection.
  const sql = async (statement: string) => {
    await getDb().$executeRawUnsafe(statement);
  };
  await sql(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await sql(`CREATE DATABASE ${name}`);
  const target = new URL(base);
  target.pathname = `/${name}`;
  const url = target.toString();
  execFileSync("pnpm", ["--filter", "@tenzen/db", "exec", "prisma", "migrate", "deploy"], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: url },
    stdio: "pipe",
    timeout: 120_000,
  });
  const db = createDb(url);
  return {
    url,
    db,
    drop: async () => {
      await db.$disconnect();
      await sql(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}
