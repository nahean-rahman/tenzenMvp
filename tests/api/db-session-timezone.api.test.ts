// T4-16b timezone audit: every connection (the app's `db()`, `getDb()` / `createDb()` used by seed and tests) runs with
// the session time zone pinned to UTC, because the Prisma pg adapter sends Date parameters as zone-less UTC text and
// reads timestamptz values as UTC. On a non-UTC session a raw `col <= ${date}` comparison was shifted by the zone
// offset. The local cluster may run in any zone, so these checks are meaningful wherever the suite runs.
import { afterAll, describe, expect, it } from "vitest";
import { SESSION_TIME_ZONE, createDb } from "@tenzen/db";
import { db as appDb } from "../../apps/web/src/server/db";
import { runTradeTransaction } from "../../apps/web/src/server/services/trade-state";
import { db } from "./_helpers";

afterAll(async () => db.$disconnect());

describe("session time zone pinned to UTC", () => {
  it("every app connection, the shared test client and a separate client run in UTC", async () => {
    expect(SESSION_TIME_ZONE).toBe("UTC");
    const zones = await Promise.all(Array.from({ length: 4 }, async () => (await appDb().$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`)[0]!.tz));
    expect(new Set(zones)).toEqual(new Set(["UTC"]));
    expect((await db.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`)[0]!.tz).toBe("UTC");
    const other = createDb(process.env.DATABASE_URL!);
    try {
      expect((await other.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`)[0]!.tz).toBe("UTC");
    } finally {
      await other.$disconnect();
    }
  });

  it("a Date parameter compares with timestamptz at its real instant (no zone shift)", async () => {
    const at = new Date("2026-12-02T12:00:00.000Z");
    const [r] = await appDb().$queryRaw<{ before: boolean; after: boolean; same: boolean; day: string }[]>`
      SELECT ${at} < '2026-12-02T12:30:00Z'::timestamptz AS before,
             ${at} > '2026-12-02T11:30:00Z'::timestamptz AS after,
             ${at} = '2026-12-02T12:00:00Z'::timestamptz AS same,
             (('2026-12-02T23:30:00Z'::timestamptz)::date)::text AS day`;
    expect(r).toEqual({ before: true, after: true, same: true, day: "2026-12-02" });
  });

  it("a timestamptz written by the database (now()) reads back as the same instant as the app clock", async () => {
    const [r] = await appDb().$queryRaw<{ t: Date }[]>`SELECT now() AS t`;
    expect(Math.abs(r!.t.getTime() - Date.now())).toBeLessThan(60_000);
  });
});

// T4-43 (security M4 L-6, review M4 N-1): the pin must not depend on a session SET surviving, which Neon's pooled
// (transaction-mode) endpoint does not guarantee.
describe("UTC pin and statement_timeout survive what a pooler does to a session", () => {
  it("direct connections carry them as startup defaults: RESET ALL (PgBouncer's DISCARD ALL) keeps UTC and 5 s", async () => {
    const [r] = await appDb().$transaction(async (tx) => {
      await tx.$executeRaw`RESET ALL`;
      return tx.$queryRaw<{ tz: string; st: string }[]>`SELECT current_setting('TimeZone') AS tz, current_setting('statement_timeout') AS st`;
    });
    expect(r).toEqual({ tz: "UTC", st: "5s" });
  });

  it("a trade transaction pins UTC (and its own budgets) transaction-locally, even on a session in another zone", async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set("options", "-c TimeZone=Asia/Dhaka"); // a session whose pin was lost
    const other = createDb(url.toString());
    try {
      expect((await other.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`)[0]!.tz).toBe("Asia/Dhaka");
      const inTx = await runTradeTransaction(
        async (t) =>
          (await t.tx.$queryRaw<{ tz: string; st: string; lt: string }[]>`
            SELECT current_setting('TimeZone') AS tz, current_setting('statement_timeout') AS st, current_setting('lock_timeout') AS lt`)[0]!,
        { flags: {}, client: other },
      );
      expect(inTx).toEqual({ tz: "UTC", st: "10s", lt: "5s" });
      // Transaction-local: nothing leaks back to the session.
      expect((await other.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`)[0]!.tz).toBe("Asia/Dhaka");
    } finally {
      await other.$disconnect();
    }
  });
});
