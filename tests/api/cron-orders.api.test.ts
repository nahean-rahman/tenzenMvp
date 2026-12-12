// CRON-04 orders-auto-cancel and CRON-05 orders-auto-confirm (T4-22; ADR-010 items 6 and 7; BR-ORD-05, BR-ORD-16,
// BR-DSP-02, BR-NOT-08/14/15/19, CTO D1 / D12). Real route handlers and the real job service against the real database,
// driven by the controllable clock (`now`, development/test only).
//
// The jobs are global, so every test uses its own window in the 1990s (other files' order rows use 2001+ dates or dates
// relative to now) and the windows DESCEND from test to test: a run at a test's clock can only reach rows at or before
// that clock, and every earlier test's rows are later than that. Assertions name this file's rows, not global counts.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient, Prisma } from "@tenzen/db";
import type { MachineFlags, OrderStatus, PaymentStatus } from "@tenzen/shared";
import { GET as cancelCron } from "../../apps/web/src/app/api/cron/orders-auto-cancel/route";
import { GET as confirmCron } from "../../apps/web/src/app/api/cron/orders-auto-confirm/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { toApiError } from "../../apps/web/src/server/http/errors";
import {
  ORDER_JOB_BATCH,
  ORDERS_AUTO_CANCEL_JOB,
  runOrdersAutoCancel,
  runOrdersAutoConfirm,
} from "../../apps/web/src/server/services/order-jobs";
import {
  AUTO_CANCEL_REASON,
  acceptOrder,
  confirmDelivery,
  extendAcceptanceDeadline,
  holdOrder,
  type OrderCaller,
} from "../../apps/web/src/server/services/order-state";
import { runTradeTransaction } from "../../apps/web/src/server/services/trade-state";
import { call, createUser, db, json, uniqueEmail } from "./_helpers";
import { withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const DAY = 86_400_000;
const MIN = 60_000;
const OFF: MachineFlags = {};
const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };

/** Test k's window: 1 Jan 1999 minus k × 120 days (descending, see the header). */
let windowNo = 0;
const nextWindow = () => new Date(Date.UTC(1999, 0, 1) - (windowNo += 1) * 120 * DAY);

const runCancel = async (at: Date) => {
  const res = await call(cancelCron, `/api/cron/orders-auto-cancel?now=${at.toISOString()}`, {
    origin: null,
    headers: auth,
  });
  expect(res.status).toBe(200);
  return json(res);
};
const runConfirm = async (at: Date) => {
  const res = await call(confirmCron, `/api/cron/orders-auto-confirm?now=${at.toISOString()}`, {
    origin: null,
    headers: auth,
  });
  expect(res.status).toBe(200);
  return json(res);
};

let buyerCompanyId: string;
let buyerOwner: string;
let supplierId: string;
let supplierOwner: string;
let opsId: string;
let superAdminId: string;
let financeId: string;

beforeAll(async () => {
  const tag = randomUUID().slice(0, 8);
  buyerCompanyId = randomUUID();
  await db.buyerCompany.create({
    data: {
      id: buyerCompanyId,
      name: `Cron Orders Buyer ${tag} GmbH (fictional)`,
      businessType: "importer",
      country: "DE",
      city: "Kiel",
    },
  });
  buyerOwner = (await createUser({ email: uniqueEmail(`co-buyer-${tag}`) })).id;
  await db.membership.create({
    data: {
      id: randomUUID(),
      userId: buyerOwner,
      companyKind: "buyer",
      buyerCompanyId,
      role: "owner",
    },
  });
  supplierId = randomUUID();
  await db.supplierCompany.create({
    data: {
      id: supplierId,
      legalName: `Cron Orders Supplier ${tag} Ltd (fictional)`,
      slug: `cron-orders-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
  supplierOwner = (await createUser({ email: uniqueEmail(`co-sup-${tag}`) })).id;
  await db.membership.create({
    data: {
      id: randomUUID(),
      userId: supplierOwner,
      companyKind: "supplier",
      supplierCompanyId: supplierId,
      role: "owner",
    },
  });
  opsId = (await createUser({ email: uniqueEmail(`co-ops-${tag}`), staffRoles: ["operations"] }))
    .id;
  superAdminId = (
    await createUser({ email: uniqueEmail(`co-sa-${tag}`), staffRoles: ["super_admin"] })
  ).id;
  financeId = (await createUser({ email: uniqueEmail(`co-fin-${tag}`), staffRoles: ["finance"] }))
    .id;
});

const ops = (by: string): OrderCaller => ({
  by,
  audit: { id: opsId, role: "staff:operations" },
  party: { kind: "staff", userId: opsId, companyId: null },
});
const supplier = (by: string): OrderCaller => ({
  by,
  audit: { id: supplierOwner, role: "supplier:owner" },
  party: { kind: "supplier", userId: supplierOwner, companyId: supplierId },
});
const buyer = (by: string): OrderCaller => ({
  by,
  audit: { id: buyerOwner, role: "buyer:owner" },
  party: { kind: "buyer", userId: buyerOwner, companyId: buyerCompanyId },
});

/** A Pending Supplier Acceptance order submitted at `submittedAt` (deadline = submittedAt + 5 days unless given). */
async function pending(
  submittedAt: Date,
  over: { deadline?: Date; status?: OrderStatus; onHoldFromStatus?: OrderStatus } = {},
) {
  const status = over.status ?? "pending_supplier_acceptance";
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId,
      supplierId,
      createdById: buyerOwner,
      status,
      subtotalMinor: 100_000n,
      totalMinor: 100_000n,
      currency: "USD",
      submittedAt,
      acceptanceDeadline: over.deadline ?? new Date(submittedAt.getTime() + 5 * DAY),
      onHoldFromStatus:
        status === "on_hold" ? (over.onHoldFromStatus ?? "pending_supplier_acceptance") : null,
      onHoldAt: status === "on_hold" ? submittedAt : null,
      statusChangedAt: submittedAt,
      items: {
        create: {
          position: 0,
          name: "Canvas tote bags (fictional)",
          quantity: 1000,
          unit: "pcs",
          unitPriceMinor: 100n,
          lineTotalMinor: 100_000n,
        },
      },
    },
  });
}

/**
 * A Delivered, unconfirmed order delivered at `deliveredAt` (due = + 7 days) with an `awaiting` payment record (or the
 * given status; `received` = received in full).
 */
async function delivered(
  deliveredAt: Date,
  over: { status?: OrderStatus; dispute?: boolean; payment?: PaymentStatus | null } = {},
) {
  const status = over.status ?? "delivered";
  const o = await db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId,
      supplierId,
      createdById: buyerOwner,
      status,
      subtotalMinor: 250_000n,
      totalMinor: 250_000n,
      currency: "USD",
      submittedAt: new Date(deliveredAt.getTime() - 30 * DAY),
      acceptedAt: new Date(deliveredAt.getTime() - 29 * DAY),
      deliveredAt,
      autoConfirmDueAt: new Date(deliveredAt.getTime() + 7 * DAY),
      hasOpenDispute: over.dispute ?? false,
      onHoldFromStatus: status === "on_hold" ? "delivered" : null,
      onHoldAt: status === "on_hold" ? deliveredAt : null,
      statusChangedAt: deliveredAt,
      items: {
        create: {
          position: 0,
          name: "Jute rugs (fictional)",
          quantity: 500,
          unit: "pcs",
          unitPriceMinor: 500n,
          lineTotalMinor: 250_000n,
        },
      },
    },
  });
  const p =
    over.payment === null
      ? null
      : await db.payment.create({
          data: {
            id: randomUUID(),
            orderId: o.id,
            amountMinor: 250_000n,
            currency: "USD",
            status: over.payment ?? "awaiting",
            // A `received` row records its received amount (PAY-03 always does): B-13 (approved D-31,
            // FF_PAYMENT_INSTALMENTS) needs the full amount received before Pending Clearance.
            ...(over.payment === "received"
              ? { receivedAmountMinor: 250_000n, receivedAt: new Date(deliveredAt.getTime() - DAY) }
              : {}),
          },
        });
  return { order: o, payment: p };
}

const orderRow = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const auditActions = async (entityId: string) =>
  (
    await db.auditLog.findMany({
      where: { entityId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  ).map((a) => a.action);
const noticesOf = (type: string, orderPublicId: string) =>
  db.notification.findMany({ where: { type, data: { path: ["orderId"], equals: orderPublicId } } });
const eventsOf = (orderId: string) =>
  db.orderEvent.findMany({ where: { orderId }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });

// ---- Auth ---------------------------------------------------------------------------------------------------------
describe("cron secret", () => {
  it("missing or wrong secret → 401 on both jobs; a bad `now` → 422", async () => {
    const at = nextWindow().toISOString();
    for (const [handler, path] of [
      [cancelCron, "/api/cron/orders-auto-cancel"],
      [confirmCron, "/api/cron/orders-auto-confirm"],
    ] as const) {
      expect((await call(handler, `${path}?now=${at}`, { origin: null })).status).toBe(401);
      expect(
        (
          await call(handler, `${path}?now=${at}`, {
            origin: null,
            headers: { authorization: "Bearer wrong" },
          })
        ).status,
      ).toBe(401);
      expect(
        (await call(handler, `${path}?now=not-a-date`, { origin: null, headers: auth })).status,
      ).toBe(422);
    }
  });
});

// ---- CRON-04 ------------------------------------------------------------------------------------------------------
describe("CRON-04 orders-auto-cancel (BR-ORD-05)", () => {
  it("boundary: 1 minute before 5 days nothing; at exactly 5 days → cancelled (system actor, reason auto, notices)", async () => {
    const submitted = nextWindow();
    const o = await pending(submitted);
    const deadline = new Date(submitted.getTime() + 5 * DAY);

    const early = await runCancel(new Date(deadline.getTime() - MIN));
    expect(early.affectedIds).not.toContain(o.publicId);
    expect((await orderRow(o.id)).status).toBe("pending_supplier_acceptance");

    const r = await runCancel(deadline);
    expect(r).toMatchObject({ job: ORDERS_AUTO_CANCEL_JOB, ranAt: deadline.toISOString() });
    expect(r.affectedIds).toEqual([o.publicId]);
    const row = await orderRow(o.id);
    expect(row).toMatchObject({
      status: "cancelled",
      cancelReason: AUTO_CANCEL_REASON,
      cancelledById: null,
    });
    expect(row.cancelledAt?.toISOString()).toBe(deadline.toISOString());
    const a = await db.auditLog.findFirstOrThrow({
      where: { entityId: o.id, action: "order.cancelled" },
    });
    expect(a.actorRole).toBe("system");
    expect(a.actorId).toBeNull();
    // FF_NOTIFY_EXTRA is on by default (B-36 approved, D-31): the run 1 minute before the deadline also wrote the
    // BR-NOT-19 24-hour warning event.
    expect(
      (await eventsOf(o.id)).map((e) => [e.kind, e.fromStatus, e.toStatus, e.actorKind]),
    ).toEqual([
      ["deadline_warning", null, null, "system"],
      ["status_changed", "pending_supplier_acceptance", "cancelled", "system"],
    ]);
    expect(
      (await noticesOf("order.auto_cancelled_buyer", o.publicId)).map((n) => n.userId),
    ).toEqual([buyerOwner]);
    expect(
      (await noticesOf("order.auto_cancelled_supplier", o.publicId)).map((n) => n.userId),
    ).toEqual([supplierOwner]);

    // Idempotent: a re-run at the same or a later clock changes nothing.
    expect((await runCancel(deadline)).affectedIds).not.toContain(o.publicId);
    expect((await runCancel(new Date(deadline.getTime() + DAY))).affectedIds).not.toContain(
      o.publicId,
    );
    expect(await auditActions(o.id)).toEqual(["order.cancelled"]);
    expect(await noticesOf("order.auto_cancelled_buyer", o.publicId)).toHaveLength(1);
  });

  it("extended deadline (AORD-05) is honoured: not cancelled at the original deadline, cancelled at the new one", async () => {
    const submitted = nextWindow();
    const o = await pending(submitted);
    const original = new Date(submitted.getTime() + 5 * DAY);
    const extended = new Date(original.getTime() + 2 * DAY);
    await runTradeTransaction(
      (t) =>
        extendAcceptanceDeadline(t, o.id, ops("admin.orders.intervene"), {
          newDeadline: extended,
          reason: "Supplier asked for two more days",
        }),
      { flags: OFF, at: new Date(original.getTime() - DAY) },
    );
    expect((await runCancel(original)).affectedIds).not.toContain(o.publicId);
    expect((await runCancel(new Date(extended.getTime() - MIN))).affectedIds).not.toContain(
      o.publicId,
    );
    expect((await orderRow(o.id)).status).toBe("pending_supplier_acceptance");
    expect((await runCancel(extended)).affectedIds).toEqual([o.publicId]);
    expect((await orderRow(o.id)).status).toBe("cancelled");
  });

  it("held order (On Hold from Pending Supplier Acceptance) is skipped, also long after its deadline (B-88 off)", async () => {
    const submitted = nextWindow();
    const o = await pending(submitted);
    const deadline = new Date(submitted.getTime() + 5 * DAY);
    await runTradeTransaction(
      (t) =>
        holdOrder(t, o.id, ops("admin.orders.hold"), { reason: "Checking the supplier's licence" }),
      {
        flags: OFF,
        at: new Date(deadline.getTime() - DAY),
      },
    );
    const r = await runCancel(new Date(deadline.getTime() + 30 * DAY));
    expect(r.affectedIds).not.toContain(o.publicId);
    expect((await orderRow(o.id)).status).toBe("on_hold");
    expect(await auditActions(o.id)).toEqual(["order.on_hold"]);
  });

  it("parallel supplier accept vs the job route: exactly one winner, one audit row", async () => {
    for (let i = 0; i < 4; i += 1) {
      const submitted = nextWindow();
      const o = await pending(submitted);
      const deadline = new Date(submitted.getTime() + 5 * DAY);
      const [acc, job] = await Promise.allSettled([
        runTradeTransaction((t) => acceptOrder(t, o.id, supplier("supplier.orders.decide")), {
          flags: OFF,
          at: new Date(deadline.getTime() - 1000),
        }),
        call(cancelCron, `/api/cron/orders-auto-cancel?now=${deadline.toISOString()}`, {
          origin: null,
          headers: auth,
        }),
      ]);
      expect(job.status).toBe("fulfilled");
      expect((job as PromiseFulfilledResult<Response>).value.status).toBe(200);
      const status = (await orderRow(o.id)).status;
      const decisive = (await auditActions(o.id)).filter(
        (a) => a === "order.accepted" || a === "order.cancelled",
      );
      expect(decisive).toHaveLength(1);
      if (status === "accepted") expect(acc.status).toBe("fulfilled");
      else {
        expect(status).toBe("cancelled");
        expect(toApiError((acc as PromiseRejectedResult).reason).status).toBe(409);
      }
      // Whatever happened, the order is settled: a re-run finds nothing for it.
      expect((await runCancel(deadline)).affectedIds).not.toContain(o.publicId);
    }
  });

  it("batching: the route takes more than one batch of 50; caps on batches and on the time budget leave the rest for the next run", async () => {
    const submitted = nextWindow();
    const deadline = new Date(submitted.getTime() + 5 * DAY);
    const many = [];
    for (let i = 0; i < ORDER_JOB_BATCH + 5; i += 1) many.push(await pending(submitted));
    const r = await runCancel(deadline);
    expect(r.affected).toBe(ORDER_JOB_BATCH + 5);
    expect([...r.affectedIds].sort()).toEqual(many.map((o) => o.publicId).sort());

    // Batch cap: 7 due, 2 per batch, at most 3 batches → 6 now, 1 next run.
    const s2 = nextWindow();
    const d2 = new Date(s2.getTime() + 5 * DAY);
    const seven = [];
    for (let i = 0; i < 7; i += 1) seven.push(await pending(s2));
    const capped = await runOrdersAutoCancel(d2, { batchSize: 2, maxBatches: 3 });
    expect(capped).toMatchObject({ processed: 6, affected: 6 });
    expect((await runOrdersAutoCancel(d2, { batchSize: 2, maxBatches: 3 })).affected).toBe(1);
    expect((await runOrdersAutoCancel(d2, { batchSize: 2, maxBatches: 3 })).affected).toBe(0);

    // Time budget: once it is spent no new batch starts.
    const s3 = nextWindow();
    const d3 = new Date(s3.getTime() + 5 * DAY);
    for (let i = 0; i < 5; i += 1) await pending(s3);
    let tick = 0;
    const budgeted = await runOrdersAutoCancel(d3, {
      batchSize: 2,
      budgetMs: 40_000,
      wallClock: () => (tick += 50_000),
    });
    expect(budgeted.affected).toBe(2);
    expect((await runOrdersAutoCancel(d3)).affected).toBe(3);
  });

  it("bounded statement count: constant per batch plus a fixed number per order", async () => {
    const measure = async (n: number) => {
      const s = nextWindow();
      for (let i = 0; i < n; i += 1) await pending(s);
      const c = countingClient();
      const r = await runOrdersAutoCancel(new Date(s.getTime() + 5 * DAY), { client: c.client });
      expect(r.affected).toBe(n);
      return c.count();
    };
    const one = await measure(1);
    const ten = await measure(10);
    const perOrder = (ten - one) / 9;
    expect(Number.isInteger(perOrder)).toBe(true);
    expect(perOrder).toBeLessThanOrEqual(8);
    expect(one).toBeLessThanOrEqual(20);
  });

  it("job failure: the batch rolls back, Super Admins get one system.alert, the run rejects (route → 500)", async () => {
    const submitted = nextWindow();
    const o = await pending(submitted);
    const deadline = new Date(submitted.getTime() + 5 * DAY);
    const before = await db.notification.count({
      where: { userId: superAdminId, type: "system.job_failed" },
    });
    await expect(
      runOrdersAutoCancel(deadline, {
        beforeRow: async () => {
          throw new Error("simulated job failure");
        },
      }),
    ).rejects.toThrow("simulated job failure");
    expect((await orderRow(o.id)).status).toBe("pending_supplier_acceptance");
    expect(await auditActions(o.id)).toEqual([]);
    expect(await noticesOf("order.auto_cancelled_buyer", o.publicId)).toHaveLength(0);
    const alerts = await db.notification.findMany({
      where: { userId: superAdminId, type: "system.job_failed" },
      orderBy: { createdAt: "desc" },
    });
    expect(alerts).toHaveLength(before + 1);
    expect(alerts[0]!.title).toBe(`Scheduled job ${ORDERS_AUTO_CANCEL_JOB} failed`);
    // Nobody else is alerted (Operations is not a recipient of BR-NOT-14).
    expect(
      await db.notification.count({ where: { userId: opsId, type: "system.job_failed" } }),
    ).toBe(0);
    // The next clean run picks the order up.
    expect((await runCancel(deadline)).affectedIds).toEqual([o.publicId]);
  });

  it("BR-NOT-19 24-hour warning with FF_NOTIFY_EXTRA on (B-36 approved, D-31), once per deadline value; none with it off", async () => {
    const submitted = nextWindow();
    const o = await pending(submitted);
    const deadline = new Date(submitted.getTime() + 5 * DAY);
    const inWindow = new Date(deadline.getTime() - 23 * 3_600_000);
    // Off branch (production keeps FF_NOTIFY_EXTRA off): no warning inside the window.
    await withFlag("FF_NOTIFY_EXTRA", false, async () => {
      await runCancel(inWindow);
    });
    expect(await noticesOf("order.acceptance_warning", o.publicId)).toHaveLength(0);
    // Approved default (flag on).
    await runCancel(new Date(deadline.getTime() - 25 * 3_600_000)); // outside (at, at + 24 h]
    expect(await noticesOf("order.acceptance_warning", o.publicId)).toHaveLength(0);
    await runCancel(inWindow);
    await runCancel(new Date(inWindow.getTime() + 3_600_000));
    expect(
      (await noticesOf("order.acceptance_warning", o.publicId)).map((n) => n.userId),
    ).toEqual([supplierOwner]);
    expect((await eventsOf(o.id)).filter((e) => e.kind === "deadline_warning")).toHaveLength(1);
    expect((await runCancel(deadline)).affectedIds).toEqual([o.publicId]);
  });
});

// ---- CRON-05 ------------------------------------------------------------------------------------------------------
describe("CRON-05 orders-auto-confirm (BR-ORD-16, D1)", () => {
  it("boundary: 1 minute before 7 days nothing; at exactly 7 days → confirmed, payment pending_clearance, notices", async () => {
    const deliveredAt = nextWindow();
    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS on): Pending Clearance needs the full amount received.
    const { order: o, payment: p } = await delivered(deliveredAt, { payment: "received" });
    const due = new Date(deliveredAt.getTime() + 7 * DAY);

    expect((await runConfirm(new Date(due.getTime() - MIN))).affectedIds).not.toContain(o.publicId);
    expect((await orderRow(o.id)).deliveryConfirmedAt).toBeNull();

    const r = await runConfirm(due);
    expect(r.affectedIds).toEqual([o.publicId]);
    const row = await orderRow(o.id);
    expect(row.status).toBe("delivered");
    expect(row.autoConfirmed).toBe(true);
    expect(row.deliveryConfirmedAt?.toISOString()).toBe(due.toISOString());
    expect(row.clearanceEligibleAt?.toISOString()).toBe(
      new Date(due.getTime() + 3 * DAY).toISOString(),
    );
    const pay = await db.payment.findUniqueOrThrow({ where: { id: p!.id } });
    expect(pay.status).toBe("pending_clearance");
    expect(pay.clearanceEligibleAt?.toISOString()).toBe(
      new Date(due.getTime() + 3 * DAY).toISOString(),
    );
    expect(await auditActions(o.id)).toEqual(["order.auto_confirmed"]);
    expect(await auditActions(p!.id)).toEqual(["payment.pending_clearance"]);
    for (const id of [o.id, p!.id]) {
      for (const a of await db.auditLog.findMany({ where: { entityId: id } }))
        expect(a.actorRole).toBe("system");
    }
    expect((await eventsOf(o.id)).map((e) => [e.kind, e.actorKind])).toEqual([
      ["auto_confirmed", "system"],
      ["payment_status", "system"],
    ]);
    expect(
      (await noticesOf("order.auto_confirmed_buyer", o.publicId)).map((n) => n.userId),
    ).toEqual([buyerOwner]);
    expect(
      (await noticesOf("order.auto_confirmed_supplier", o.publicId)).map((n) => n.userId),
    ).toEqual([supplierOwner]);
    expect(
      (await noticesOf("order.delivery_confirmed_finance", o.publicId)).map((n) => n.userId),
    ).toContain(financeId);

    // Idempotent re-run.
    expect((await runConfirm(new Date(due.getTime() + DAY))).affectedIds).not.toContain(o.publicId);
    expect(await auditActions(o.id)).toEqual(["order.auto_confirmed"]);
    expect(await auditActions(p!.id)).toEqual(["payment.pending_clearance"]);
  });

  it("open dispute and held orders are skipped; an already confirmed order is untouched", async () => {
    const deliveredAt = nextWindow();
    const due = new Date(deliveredAt.getTime() + 7 * DAY);
    const disputed = await delivered(deliveredAt, { dispute: true });
    const held = await delivered(deliveredAt, { status: "on_hold" });
    const confirmed = await delivered(deliveredAt);
    await runTradeTransaction(
      (t) => confirmDelivery(t, confirmed.order.id, buyer("buyer.orders.confirm_delivery")),
      {
        flags: OFF,
        at: new Date(due.getTime() - DAY),
      },
    );
    const r = await runConfirm(new Date(due.getTime() + 30 * DAY));
    for (const x of [disputed, held, confirmed])
      expect(r.affectedIds).not.toContain(x.order.publicId);
    expect((await orderRow(disputed.order.id)).deliveryConfirmedAt).toBeNull();
    expect((await orderRow(held.order.id)).deliveryConfirmedAt).toBeNull();
    expect((await orderRow(confirmed.order.id)).autoConfirmed).toBe(false);
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: disputed.payment!.id } })).status,
    ).toBe("awaiting");
    expect((await db.payment.findUniqueOrThrow({ where: { id: held.payment!.id } })).status).toBe(
      "awaiting",
    );
  });

  it("a payment record already `received` (in full) moves; B-13 on: an `awaiting` or newly created record stays Awaiting; B-13 off (production): both move (D1)", async () => {
    const deliveredAt = nextWindow();
    const due = new Date(deliveredAt.getTime() + 7 * DAY);
    const received = await delivered(deliveredAt, { payment: "received" });
    const awaiting = await delivered(deliveredAt);
    const none = await delivered(deliveredAt, { payment: null });
    // Approved default (B-13, FF_PAYMENT_INSTALMENTS on): Pending Clearance requires the full amount Payment Received
    // and the delivery confirmed. Every order is confirmed; only the fully received payment moves.
    const r = await runConfirm(due);
    expect([...r.affectedIds].sort()).toEqual(
      [received.order.publicId, awaiting.order.publicId, none.order.publicId].sort(),
    );
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: received.payment!.id } })).status,
    ).toBe("pending_clearance");
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: awaiting.payment!.id } })).status,
    ).toBe("awaiting");
    expect(await auditActions(awaiting.payment!.id)).toEqual([]);
    const created = await db.payment.findMany({ where: { orderId: none.order.id } });
    expect(created.map((p) => [p.status, p.createdReason])).toEqual([
      ["awaiting", "order_accepted"],
    ]);

    // Off branch (production keeps FF_PAYMENT_INSTALMENTS off): confirmation moves an `awaiting` record, and a
    // missing one is created then moved (D1).
    await withFlag("FF_PAYMENT_INSTALMENTS", false, async () => {
      const at2 = new Date(deliveredAt.getTime() - 10 * DAY);
      const due2 = new Date(at2.getTime() + 7 * DAY);
      const awaiting2 = await delivered(at2);
      const none2 = await delivered(at2, { payment: null });
      const r2 = await runConfirm(due2);
      expect([...r2.affectedIds].sort()).toEqual(
        [awaiting2.order.publicId, none2.order.publicId].sort(),
      );
      expect(
        (await db.payment.findUniqueOrThrow({ where: { id: awaiting2.payment!.id } })).status,
      ).toBe("pending_clearance");
      const created2 = await db.payment.findMany({ where: { orderId: none2.order.id } });
      expect(created2.map((p) => [p.status, p.createdReason])).toEqual([
        ["pending_clearance", "order_accepted"],
      ]);
    });
  });

  it("parallel buyer confirm vs the job route: exactly one confirmation and one payment move", async () => {
    for (let i = 0; i < 3; i += 1) {
      const deliveredAt = nextWindow();
      const due = new Date(deliveredAt.getTime() + 7 * DAY);
      // Received in full, so both confirmation paths move it under B-13 (FF_PAYMENT_INSTALMENTS on in the job route).
      const { order: o, payment: p } = await delivered(deliveredAt, { payment: "received" });
      await Promise.allSettled([
        runTradeTransaction(
          (t) => confirmDelivery(t, o.id, buyer("buyer.orders.confirm_delivery")),
          { flags: OFF, at: due },
        ),
        call(confirmCron, `/api/cron/orders-auto-confirm?now=${due.toISOString()}`, {
          origin: null,
          headers: auth,
        }),
      ]);
      const decisive = (await auditActions(o.id)).filter(
        (a) => a === "order.delivery_confirmed" || a === "order.auto_confirmed",
      );
      expect(decisive).toHaveLength(1);
      expect(await auditActions(p!.id)).toEqual(["payment.pending_clearance"]);
      expect((await orderRow(o.id)).autoConfirmed).toBe(decisive[0] === "order.auto_confirmed");
    }
  });

  it("batching caps apply to CRON-05 as well", async () => {
    const deliveredAt = nextWindow();
    const due = new Date(deliveredAt.getTime() + 7 * DAY);
    for (let i = 0; i < 5; i += 1) await delivered(deliveredAt);
    expect(await runOrdersAutoConfirm(due, { batchSize: 2, maxBatches: 2 })).toMatchObject({
      processed: 4,
      affected: 4,
    });
    expect((await runOrdersAutoConfirm(due, { batchSize: 2, maxBatches: 2 })).affected).toBe(1);
    expect((await runOrdersAutoConfirm(due)).affected).toBe(0);
  });

  it("job failure alerts Super Admins and rolls the batch back", async () => {
    const deliveredAt = nextWindow();
    const due = new Date(deliveredAt.getTime() + 7 * DAY);
    const { order: o, payment: p } = await delivered(deliveredAt);
    await expect(
      runOrdersAutoConfirm(due, {
        beforeRow: () => Promise.reject(new Error("simulated job failure")),
      }),
    ).rejects.toThrow();
    expect((await orderRow(o.id)).deliveryConfirmedAt).toBeNull();
    expect((await db.payment.findUniqueOrThrow({ where: { id: p!.id } })).status).toBe("awaiting");
    const alert = await db.notification.findFirstOrThrow({
      where: { userId: superAdminId, type: "system.job_failed" },
      orderBy: { createdAt: "desc" },
    });
    expect(alert.title).toBe("Scheduled job orders-auto-confirm failed");
  });
});

/** A PrismaClient stand-in whose $transaction hands the job a client that counts every model call and raw query. */
function countingClient() {
  let n = 0;
  const wrapFn =
    (target: object, f: (...a: unknown[]) => unknown) =>
    (...a: unknown[]) => {
      n += 1;
      return f.apply(target, a);
    };
  const wrap = (tx: Prisma.TransactionClient) =>
    new Proxy(tx, {
      get(target, prop) {
        const v = Reflect.get(target, prop) as unknown;
        if (typeof v === "function") return wrapFn(target, v as (...a: unknown[]) => unknown);
        if (v && typeof v === "object") {
          return new Proxy(v as object, {
            get(t2, p2) {
              const f = Reflect.get(t2, p2) as unknown;
              return typeof f === "function" ? wrapFn(t2, f as (...a: unknown[]) => unknown) : f;
            },
          });
        }
        return v;
      },
    }) as Prisma.TransactionClient;
  const client = {
    $transaction: (
      fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      o?: Parameters<typeof db.$transaction>[1],
    ) => db.$transaction((tx) => fn(wrap(tx)), o),
  } as unknown as PrismaClient;
  return { client, count: () => n };
}
