// Performance review M2 S5 (connection-level statement_timeout backstop on the app's client) and N2 (`timed()` sets
// its 2 s budget and the trigram threshold in one statement, transaction-locally).
import { afterAll, describe, expect, it } from "vitest";
import { Prisma } from "@tenzen/db";
import { db as appDb, STATEMENT_TIMEOUT_BACKSTOP_MS } from "../../apps/web/src/server/db";
import {
  TIMED_STATEMENT_TIMEOUT,
  timed,
  timedSessionSql,
} from "../../apps/web/src/server/services/catalog/timed";
import { db } from "./_helpers";

afterAll(async () => db.$disconnect());

const setting = async (name: string) =>
  (await appDb().$queryRaw<{ v: string }[]>`SELECT current_setting(${name}) AS v`)[0]!.v;

describe("S5 connection-level statement_timeout backstop", () => {
  it("every app connection runs with a 5 s statement_timeout", async () => {
    expect(STATEMENT_TIMEOUT_BACKSTOP_MS).toBe(5000);
    // Several concurrent reads open several pool connections; each one carries the backstop.
    const values = await Promise.all(Array.from({ length: 4 }, () => setting("statement_timeout")));
    expect(new Set(values)).toEqual(new Set(["5s"]));
  });

  it("a statement that runs longer is cancelled by the server (57014)", async () => {
    await expect(appDb().$queryRaw`SELECT pg_sleep(6)`).rejects.toThrow(/statement timeout|57014/i);
    // The connection stays usable afterwards.
    expect(await setting("statement_timeout")).toBe("5s");
  }, 20_000);
});

describe("N2 timed(): one set_config round trip, 2 s budget, nothing leaks", () => {
  it("sets both values transaction-locally in one statement", async () => {
    const sql = timedSessionSql();
    expect(sql.sql.match(/set_config/g)).toHaveLength(2);
    expect(sql.sql.match(/SELECT/g)).toHaveLength(1);
    const rows = await timed<{ t: string; w: string }[]>(
      Prisma.sql`SELECT current_setting('statement_timeout') AS t, current_setting('pg_trgm.word_similarity_threshold') AS w`,
    );
    expect(rows[0]).toEqual({ t: TIMED_STATEMENT_TIMEOUT, w: "0.5" });
    expect(await setting("statement_timeout")).toBe("5s");
  });
});
