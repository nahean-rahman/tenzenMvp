import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { getDb } from "@tenzen/db";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");

/** Runs the real seed against DATABASE_URL (a throwaway database from scripts/with-db.mjs). Idempotent. */
export function runSeed(): void {
  execFileSync("pnpm", ["--filter", "@tenzen/db", "db:seed"], {
    cwd: ROOT,
    env: { ...process.env, APP_ENV: "test" },
    stdio: "pipe",
    timeout: 120_000,
  });
}

export async function tableCounts(tables: string[]): Promise<Record<string, number>> {
  const db = getDb();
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
