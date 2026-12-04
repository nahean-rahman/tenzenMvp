// Performance review M2 S5 (connection-level statement_timeout backstop on the app's client) and N2 (`timed()` sets
// its 2 s budget and the trigram threshold in one statement, transaction-locally).
import { afterAll, describe, expect, it } from "vitest";
import { Prisma, ROLE_STATEMENT_TIMEOUT, createDb, migrationUrl } from "@tenzen/db";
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

// T6-08 (KNOWN_ISSUES Perf S7): the role-level default that covers connections the app does not configure itself, such
// as the server connections Neon's PgBouncer opens for the pooled endpoint.
describe("T6-08 role-level statement_timeout default", () => {
  // `options` in a URL replace the pool's startup options (as in db-session-timezone.api.test.ts), so a URL that pins
  // only the time zone gives a session with no statement_timeout of its own.
  const show = async (url: string) => {
    const c = createDb(url);
    try {
      return (await c.$queryRaw<{ v: string }[]>`SELECT current_setting('statement_timeout') AS v`)[0]!.v;
    } finally {
      await c.$disconnect();
    }
  };
  const withOptions = (options: string) => {
    const u = new URL(process.env.DATABASE_URL!);
    u.searchParams.set("options", options);
    return u.toString();
  };

  it("the migration set 5 s for the migrating role in this database, equal to the app's backstop", async () => {
    const rows = await db.$queryRaw<{ setconfig: string[] }[]>`
      SELECT s.setconfig FROM pg_db_role_setting s
      JOIN pg_roles r ON r.oid = s.setrole JOIN pg_database d ON d.oid = s.setdatabase
      WHERE r.rolname = current_user AND d.datname = current_database()`;
    expect(rows.flatMap((r) => r.setconfig)).toContain(`statement_timeout=${ROLE_STATEMENT_TIMEOUT}`);
    expect(ROLE_STATEMENT_TIMEOUT).toBe(`${STATEMENT_TIMEOUT_BACKSTOP_MS / 1000}s`);
  });

  it("a connection with no startup options and no SET (what PgBouncer opens) starts with the 5 s backstop", async () => {
    expect(await show(withOptions("-c TimeZone=UTC"))).toBe(ROLE_STATEMENT_TIMEOUT);
  });

  it("the app client keeps 5 s; seed/test/tool clients and the Prisma CLI URL opt out (no budget)", async () => {
    expect(await setting("statement_timeout")).toBe("5s");
    expect(await show(process.env.DATABASE_URL!)).toBe("0");
    expect(await show(migrationUrl(withOptions("-c TimeZone=UTC")))).toBe("0");
  });
});
