// CRON-10 rate_limits purge (M6 T6-06, carry-over C6-8). The job runs at an injected clock (`now`, development/test
// only). Every row here carries a `last_request` in 2001–2004, far before any row another test writes at the real
// clock, so a run at a 2001–2004 clock only ever touches this file's rows.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { RATE_LIMIT_PURGE_BATCH, RATE_LIMIT_RETENTION_MS } from "@tenzen/shared";
import { GET as cron } from "../../apps/web/src/app/api/cron/rate-limits-purge/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { runRateLimitsPurge } from "../../apps/web/src/server/services/rate-limits-purge";
import { call, db, json } from "./_helpers";

afterAll(async () => db.$disconnect());

const PATH = "/api/cron/rate-limits-purge";
const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };
const ANCIENT = Date.UTC(2005, 0, 1);

beforeEach(async () => {
  await db.$executeRaw`DELETE FROM rate_limits WHERE last_request < ${BigInt(ANCIENT)}`;
});

async function row(key: string, lastRequestMs: number) {
  await db.rateLimit.create({ data: { key, count: 3, lastRequest: BigInt(lastRequestMs) } });
  return key;
}
const exists = async (key: string) => (await db.rateLimit.count({ where: { key } })) === 1;
const purgeAudits = (cutoff: Date) =>
  db.auditLog.findMany({ where: { action: "rate_limit.purged", metadata: { path: ["cutoff"], equals: cutoff.toISOString() } } });
const run = (at: Date) => call(cron, `${PATH}?now=${at.toISOString()}`, { origin: null, headers: auth });

describe("CRON-10 authorization", () => {
  it("401 without, with a wrong or a non-Bearer secret (nothing deleted); 422 for a malformed now", async () => {
    const at = new Date("2001-02-01T00:00:00Z");
    const key = await row(`tz:2fa-session:${randomUUID()}`, at.getTime() - RATE_LIMIT_RETENTION_MS - 1);
    expect((await call(cron, `${PATH}?now=${at.toISOString()}`, { origin: null })).status).toBe(401);
    expect(
      (await call(cron, `${PATH}?now=${at.toISOString()}`, { origin: null, headers: { authorization: "Bearer wrong" } }))
        .status,
    ).toBe(401);
    expect(
      (await call(cron, `${PATH}?now=${at.toISOString()}`, { origin: null, headers: { authorization: DEV_ONLY_CRON_SECRET } }))
        .status,
    ).toBe(401);
    expect(await exists(key)).toBe(true);
    expect((await call(cron, `${PATH}?now=yesterday`, { origin: null, headers: auth })).status).toBe(422);
    expect(await exists(key)).toBe(true);
  });
});

describe("CRON-10 purge", () => {
  it("deletes rows of every key kind older than 7 days, keeps newer ones, never returns keys, audits once", async () => {
    const at = new Date("2002-06-15T03:17:00Z");
    const cutoff = at.getTime() - RATE_LIMIT_RETENTION_MS;
    const id = randomUUID().slice(0, 8);
    const old = [
      await row(`tz:2fa-session:${randomUUID()}`, cutoff - 1),
      await row(`tz:signin-fail:${id}a`, cutoff - 86_400_000),
      await row(`tz:otp-resend:${id}b`, cutoff - 5_000),
      await row(`tz:lock-mail:${randomUUID()}`, cutoff - 1),
      await row(`v1:write:${id}c`, cutoff - 1),
      await row(`10.0.0.1/two-factor/verify-totp-${id}`, cutoff - 1),
    ];
    const kept = [
      await row(`tz:2fa-session:${randomUUID()}`, cutoff), // exactly at the cutoff: not older than 7 days
      await row(`tz:lock-mail:${randomUUID()}`, cutoff + 1),
      await row(`v1:write:${id}d`, at.getTime() - 60_000),
    ];

    const res = await run(at);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toEqual({ job: "rate-limits-purge", ranAt: at.toISOString(), processed: 6, affected: 6 });
    const text = JSON.stringify(body);
    for (const k of [...old, ...kept]) expect(text).not.toContain(k);
    for (const k of old) expect(await exists(k), k).toBe(false);
    for (const k of kept) expect(await exists(k), k).toBe(true);

    const audits = await purgeAudits(new Date(cutoff));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorId).toBeNull();
    expect(audits[0]!.actorRole).toBe("system");
    expect(audits[0]!.entityType).toBe("RateLimit");
    expect(audits[0]!.metadata).toEqual({ deleted: 6, cutoff: new Date(cutoff).toISOString(), batches: 1 });
    expect(JSON.stringify(audits[0])).not.toMatch(/tz:|v1:write/);
  });

  it("is idempotent: a second run at the same clock deletes nothing and writes no audit row", async () => {
    const at = new Date("2003-01-10T00:00:00Z");
    const cutoff = new Date(at.getTime() - RATE_LIMIT_RETENTION_MS);
    await row(`tz:2fa-session:${randomUUID()}`, cutoff.getTime() - 10);
    expect(await json(await run(at))).toMatchObject({ processed: 1, affected: 1 });
    const again = await json(await run(at));
    expect(again).toEqual({ job: "rate-limits-purge", ranAt: at.toISOString(), processed: 0, affected: 0 });
    expect(await purgeAudits(cutoff)).toHaveLength(1);
  });

  it("writes no audit row when nothing is stale", async () => {
    const at = new Date("2003-05-01T00:00:00Z");
    const cutoff = new Date(at.getTime() - RATE_LIMIT_RETENTION_MS);
    const fresh = await row(`tz:2fa-session:${randomUUID()}`, at.getTime() - 1000);
    expect(await json(await run(at))).toMatchObject({ processed: 0, affected: 0 });
    expect(await exists(fresh)).toBe(true);
    expect(await purgeAudits(cutoff)).toHaveLength(0);
  });

  it(`deletes in batches of ${RATE_LIMIT_PURGE_BATCH} rows`, async () => {
    expect(RATE_LIMIT_PURGE_BATCH).toBe(5000);
    const at = new Date("2004-02-01T00:00:00Z");
    const cutoff = at.getTime() - RATE_LIMIT_RETENTION_MS;
    const tag = randomUUID();
    await db.$executeRaw`
      INSERT INTO rate_limits (id, key, count, last_request)
      SELECT gen_random_uuid(), 'tz:2fa-session:' || ${tag} || '-' || g, 1, ${BigInt(cutoff - 1000)}::bigint - g
      FROM generate_series(1, 5050) g`;
    const body = await json(await run(at));
    expect(body).toMatchObject({ processed: 5050, affected: 5050 });
    expect(await db.rateLimit.count({ where: { key: { startsWith: `tz:2fa-session:${tag}` } } })).toBe(0);
    const [a] = await purgeAudits(new Date(cutoff));
    expect(a!.metadata).toMatchObject({ deleted: 5050, batches: 2 });
  });

  it("stops at the batch cap or the time budget; the next run removes the rest", async () => {
    const at = new Date("2004-06-01T00:00:00Z");
    const cutoff = at.getTime() - RATE_LIMIT_RETENTION_MS;
    for (let i = 0; i < 5; i++) await row(`tz:signin-fail:${randomUUID()}`, cutoff - 1 - i);

    expect(await runRateLimitsPurge(at, { batchSize: 2, maxBatches: 2 })).toMatchObject({ processed: 4 });
    // Wall clock jumps past the budget after the first batch: no second batch starts.
    let t = 0;
    const wallClock = () => (t += 30_000);
    expect(await runRateLimitsPurge(at, { batchSize: 1, budgetMs: 40_000, wallClock })).toMatchObject({ processed: 1 });
    expect(await runRateLimitsPurge(at, { batchSize: 2 })).toMatchObject({ processed: 0 });
    const audits = await purgeAudits(new Date(cutoff));
    expect(audits.map((a) => a.metadata)).toEqual(
      expect.arrayContaining([
        { deleted: 4, cutoff: new Date(cutoff).toISOString(), batches: 2 },
        { deleted: 1, cutoff: new Date(cutoff).toISOString(), batches: 1 },
      ]),
    );
    expect(audits).toHaveLength(2);
  });
});
