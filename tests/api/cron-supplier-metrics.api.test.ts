// CRON-11 supplier metrics (BR-ADM-08, B-23 approved D-31; FF_SUPPLIER_METRICS). Real route handler and job against
// the real database, driven by the injected clock (`now`, development/test only). Covers each formula boundary:
// first reply exactly 24 h vs 24 h + 1 s, the 90-day inquiry window, an unanswered inquiry younger than 24 h, a reply
// stamped after the clock, the median for odd and even counts, the 12-month delivery window, delivery at the last
// second of the ETA day vs the next day, the ETA in force at shipment (a later edit does not move it, an earlier one
// does not count), orders without an ETA, NULL when there is nothing to count, idempotency, auth and the flag.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as cron } from "../../apps/web/src/app/api/cron/supplier-metrics/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { call, createBuyer, db, json } from "./_helpers";
import { withFlag } from "./_products";
import { supplier } from "./_catalog";

afterAll(async () => db.$disconnect());

const PATH = "/api/cron/supplier-metrics";
const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };
const H = 3_600_000;
const DAY = 24 * H;
const AT = new Date("2026-06-15T12:00:00.000Z");
const ago = (ms: number) => new Date(AT.getTime() - ms);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let buyer: Awaited<ReturnType<typeof createBuyer>>;
const sup: Record<"resp" | "even" | "ontime" | "empty", { id: string; publicId: string }> = {} as never;

async function inquiry(supplierId: string, createdAt: Date, firstRepliedAt: Date | null, deleted = false) {
  await db.inquiry.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyer.company.id,
      supplierId,
      createdById: buyer.id,
      createdAt,
      firstRepliedAt,
      status: firstRepliedAt ? "replied" : "sent",
      deletedAt: deleted ? createdAt : null,
    },
  });
}

/** A delivered order with one shipment per ETA (null = no ETA); `shippedAt` defaults to 10 days before delivery. */
async function deliveredOrder(supplierId: string, deliveredAt: Date, etas: (string | null)[], shippedAt = new Date(deliveredAt.getTime() - 10 * DAY)) {
  const order = await db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyer.company.id,
      supplierId,
      createdById: buyer.id,
      status: "delivered",
      subtotalMinor: 1000n,
      totalMinor: 1000n,
      shippedAt,
      deliveredAt,
    },
  });
  const shipments = [];
  for (const eta of etas) {
    shipments.push(
      await db.shipment.create({
        data: { id: randomUUID(), orderId: order.id, method: "sea_fcl", status: "delivered", eta: eta ? day(eta) : null, deliveredAt },
      }),
    );
  }
  return { order, shipments };
}

const run = async (at = AT) => {
  const res = await call(cron, `${PATH}?now=${at.toISOString()}`, { origin: null, headers: auth });
  expect(res.status).toBe(200);
  return json(res);
};
const metrics = async (id: string) => {
  const s = await db.supplierCompany.findUniqueOrThrow({ where: { id }, select: { responseRate: true, avgResponseHours: true, onTimeRate: true } });
  const n = (d: { toString(): string } | null) => (d === null ? null : Number(d.toString()));
  return { responseRate: n(s.responseRate), avgResponseHours: n(s.avgResponseHours), onTimeRate: n(s.onTimeRate) };
};

beforeAll(async () => {
  buyer = await createBuyer("metrics");
  for (const k of ["resp", "even", "ontime", "empty"] as const) sup[k] = await supplier({ level: "verified" });

  // Response rate and median (odd count).
  const r = sup.resp.id;
  await inquiry(r, ago(10 * DAY), ago(10 * DAY - 24 * H)); // exactly 24 h → in time
  await inquiry(r, ago(20 * DAY), ago(20 * DAY - 24 * H - 1000)); // 24 h + 1 s → late
  await inquiry(r, ago(30 * DAY), null); // unanswered, older than 24 h → counts against
  await inquiry(r, ago(2 * H), null); // unanswered but younger than 24 h → not counted yet
  await inquiry(r, ago(89 * DAY), ago(89 * DAY - 2 * H)); // inside 90 days, 2 h → in time
  await inquiry(r, ago(91 * DAY), ago(91 * DAY - 1 * H)); // outside the 90-day window
  await inquiry(r, ago(5 * DAY), new Date(AT.getTime() + H)); // reply after the clock → still unanswered
  await inquiry(r, ago(3 * DAY), ago(3 * DAY - H), true); // deleted → ignored
  // due = 10d, 20d, 30d, 89d, 5d = 5; in time = 10d, 89d = 2 → 40 %. Replied ≤ AT: 2 h, 24 h, 24 h + 1 s → median 24.0.

  // Median with an even count: 1 h and 4 h → 2.5; both in time → 100 %.
  await inquiry(sup.even.id, ago(4 * DAY), ago(4 * DAY - 1 * H));
  await inquiry(sup.even.id, ago(6 * DAY), ago(6 * DAY - 4 * H));

  // On-time.
  const o = sup.ontime.id;
  await deliveredOrder(o, new Date("2026-05-16T23:59:59.999Z"), ["2026-05-16"]); // last instant of the ETA day → on time
  await deliveredOrder(o, new Date("2026-05-17T00:00:00.000Z"), ["2026-05-16"]); // next day → late
  await deliveredOrder(o, new Date("2025-07-20T08:00:00.000Z"), ["2025-07-25"]); // 11 months ago, early → on time
  await deliveredOrder(o, new Date("2025-06-10T08:00:00.000Z"), ["2025-06-20"]); // 12 months + 5 days ago → outside
  await deliveredOrder(o, new Date("2026-06-01T08:00:00.000Z"), [null]); // no ETA → not counted
  await deliveredOrder(o, new Date("2026-06-05T08:00:00.000Z"), ["2026-06-06"]); // a day early → on time
  // ETA set at shipment 1 Jun; the supplier moved it to 10 Jun after the order shipped; delivered 4 Jun → late.
  const moved = await deliveredOrder(o, new Date("2026-06-04T08:00:00.000Z"), ["2026-06-10"], new Date("2026-05-25T08:00:00.000Z"));
  await db.auditLog.create({
    data: {
      action: "shipment.updated",
      entityType: "Shipment",
      entityId: moved.shipments[0]!.id,
      before: { eta: "2026-06-01" },
      after: { eta: "2026-06-10" },
      createdAt: new Date("2026-05-28T08:00:00.000Z"),
    },
  });
  // An ETA edit before shipment does not matter: the shipped-time ETA (stored, 12 Jun) applies; delivered 11 Jun → on time.
  const early = await deliveredOrder(o, new Date("2026-06-11T08:00:00.000Z"), ["2026-06-12"], new Date("2026-06-01T08:00:00.000Z"));
  await db.auditLog.create({
    data: {
      action: "shipment.updated",
      entityType: "Shipment",
      entityId: early.shipments[0]!.id,
      before: { eta: "2026-06-03" },
      after: { eta: "2026-06-12" },
      createdAt: new Date("2026-05-30T08:00:00.000Z"),
    },
  });
  // Counted: 16 May on time, 17 May late, Jul 2025 on time, 5 Jun on time, moved late, early-edit on time → 4/6.

  // Nothing to count: stored values are cleared to NULL ("—").
  await db.supplierCompany.update({ where: { id: sup.empty.id }, data: { responseRate: 95, avgResponseHours: 3, onTimeRate: 90 } });
});

describe("CRON-11 authorization and flag", () => {
  it("404 while FF_SUPPLIER_METRICS is off (even with the secret); on: 401 without or with a wrong secret, 422 for a malformed now", async () => {
    await withFlag("FF_SUPPLIER_METRICS", false, async () => {
      expect((await call(cron, PATH, { origin: null, headers: auth })).status).toBe(404);
    });
    await withFlag("FF_SUPPLIER_METRICS", true, async () => {
      expect((await call(cron, PATH, { origin: null })).status).toBe(401);
      expect((await call(cron, PATH, { origin: null, headers: { authorization: "Bearer wrong" } })).status).toBe(401);
      expect((await call(cron, `${PATH}?now=soon`, { origin: null, headers: auth })).status).toBe(422);
    });
  });
});

describe("CRON-11 formulas (B-23)", () => {
  it("computes response rate, median response time and on-time rate per supplier; idempotent; audited", async () => {
    await withFlag("FF_SUPPLIER_METRICS", true, async () => {
      const body = await run();
      expect(body).toMatchObject({ job: "supplier-metrics", ranAt: AT.toISOString() });
      expect(body.processed).toBeGreaterThanOrEqual(4);
      for (const k of ["resp", "even", "ontime", "empty"] as const) expect(body.affectedIds).toContain(sup[k].publicId);

      expect(await metrics(sup.resp.id)).toEqual({ responseRate: 40, avgResponseHours: 24, onTimeRate: null });
      expect(await metrics(sup.even.id)).toEqual({ responseRate: 100, avgResponseHours: 2.5, onTimeRate: null });
      expect(await metrics(sup.ontime.id)).toEqual({ responseRate: null, avgResponseHours: null, onTimeRate: 66.67 });
      expect(await metrics(sup.empty.id)).toEqual({ responseRate: null, avgResponseHours: null, onTimeRate: null });

      const audits = await db.auditLog.findMany({
        where: { action: "supplier_metrics.computed", metadata: { path: ["at"], equals: AT.toISOString() } },
      });
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ actorId: null, actorRole: "system", entityType: "SupplierCompany" });

      // Same clock again: nothing of this file changes.
      const again = await run();
      for (const k of ["resp", "even", "ontime", "empty"] as const) expect(again.affectedIds).not.toContain(sup[k].publicId);
    });
  });

  it("windows move with the clock: 2 days later the 89-day inquiry leaves, the young unanswered one now counts", async () => {
    await withFlag("FF_SUPPLIER_METRICS", true, async () => {
      await run(new Date(AT.getTime() + 2 * DAY));
      // due = 10d, 20d, 30d, 5d (reply now before the clock, late), 2h (now 2 d old, unanswered) = 5; in time = 10d → 20 %.
      // Replied: 24 h, 24 h + 1 s, 5d's reply (5 d + 1 h) → median 24.0.
      expect(await metrics(sup.resp.id)).toMatchObject({ responseRate: 20, avgResponseHours: 24 });
      await run(); // restore the AT values for any later assertion
    });
  });
});
