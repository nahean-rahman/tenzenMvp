import { afterAll, describe, expect, it } from "vitest";
import { getDb } from "@tenzen/db";
import { resetEnvCache } from "../../apps/web/src/env";
import { GET } from "../../apps/web/src/app/api/health/route";

// Runs under scripts/with-db.mjs: DATABASE_URL points at a fresh, migrated throwaway database.
describe("GET /api/health", () => {
  afterAll(async () => {
    await getDb().$disconnect();
  });

  // HLTH-01 contract (components/schemas/Health): { status: ok|degraded, db: ok|error, version, time }.
  it("reports ok after a real SELECT 1 through Prisma", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "ok", db: "ok", version: "local", time: expect.any(String) });
    expect(new Date(body.time).toISOString()).toBe(body.time);
  });

  it("sees the migrated schema (id_counter) and extensions", async () => {
    const db = getDb();
    await db.idCounter.upsert({ where: { prefix: "ORD" }, update: {}, create: { prefix: "ORD" } });
    // The V1 migration starts counters at the spec 11 numbering (ORD-24018 is the last issued).
    expect(
      (await db.idCounter.findUniqueOrThrow({ where: { prefix: "ORD" } })).value,
    ).toBeGreaterThanOrEqual(24018n);
    const ext = await db.$queryRaw<
      { extname: string }[]
    >`SELECT extname FROM pg_extension WHERE extname IN ('pg_trgm','citext') ORDER BY 1`;
    expect(ext.map((e) => e.extname)).toEqual(["citext", "pg_trgm"]);
  });

  it("returns 503 with db=error when the database is unreachable", async () => {
    const original = process.env.DATABASE_URL;
    // The app's client (server/db.ts, with the perf S5 statement_timeout backstop) is its own singleton next to
    // @tenzen/db's getDb(); both are swapped so the route really meets an unreachable database.
    type Client = { $disconnect(): Promise<void> };
    const g = globalThis as unknown as { __tenzenPrisma?: Client; __tenzenAppPrisma?: Client };
    const saved = g.__tenzenPrisma;
    const savedApp = g.__tenzenAppPrisma;
    // Nothing listens on port 1.
    process.env.DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:1/none";
    delete g.__tenzenPrisma;
    delete g.__tenzenAppPrisma;
    resetEnvCache();
    try {
      const res = await GET();
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ status: "degraded", db: "error" });
    } finally {
      // Read back through a fresh view: TypeScript narrowed both fields to undefined at the `delete` above.
      const after = globalThis as unknown as { __tenzenPrisma?: Client; __tenzenAppPrisma?: Client };
      await after.__tenzenPrisma?.$disconnect();
      await after.__tenzenAppPrisma?.$disconnect();
      g.__tenzenPrisma = saved;
      g.__tenzenAppPrisma = savedApp;
      process.env.DATABASE_URL = original;
      resetEnvCache();
    }
  });
});
