// T5-09 PAY-01…09 (WF-071 / WF-099 / WF-101; CTO D2–D4, ADR-011 items 2–4, 9, 10; BR-PAY-03…07, BR-FIN-11,
// BR-NOT-09) and AORD-04 C5-4, against the real route handlers and database. Every response is parsed with the shared
// contract schemas (strict), so a DTO that drifts from docs/api/openapi.yaml fails here.
// Covered: role denials per staff role, the clearance predicate at its boundary with the controllable clock, clear →
// Payment Cleared → Completed in one transaction with its audit rows, double clear (concurrency), Finance hold / release
// incl. the switch to a dispute hold, receipts, refunds from a dispute decision, masking for a custom role without the
// amounts key, impersonation refused writes, AORD-04 refusing into and out of Payment Cleared / Completed.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  adminPaymentDetailSchema,
  adminPaymentPageSchema,
  adminPaymentSchema,
  clearPaymentResultSchema,
  clearanceQueuePageSchema,
  financeDashboardSchema,
} from "@tenzen/shared";
import { GET as dashboardRoute } from "../../apps/web/src/app/api/v1/admin/finance/dashboard/route";
import { GET as listRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/route";
import { GET as detailRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/route";
import { GET as queueRoute } from "../../apps/web/src/app/api/v1/admin/finance/clearance-queue/route";
import { POST as clearRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/clear/route";
import { POST as holdRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/hold/route";
import { POST as releaseRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/release/route";
import { POST as receiptRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/record-received/route";
import { POST as refundRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/record-refund/route";
import { POST as forceRoute } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/force-status/route";
import { POST as confirmRoute } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/confirm-delivery/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { resetClock, setClock } from "../../apps/web/src/server/clock";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { toUsdMinor } from "../../apps/web/src/server/services/finance/payments";
import { Prisma } from "@tenzen/db";
import { db, json, type Jar } from "./_helpers";
import { staffWith2fa } from "./_staff";
import {
  DAY,
  auditOf,
  customRoleUser,
  eligiblePayment,
  get,
  makeOrder,
  makePayment,
  makeWorld,
  resolvedDispute,
  send,
  type World,
} from "./_finance";
import { withFlag } from "./_verification";

let w: World;
beforeAll(async () => {
  w = await makeWorld();
});
afterEach(() => {
  resetClock();
  resetFlagCache();
});
afterAll(async () => db.$disconnect());

const pp = (id: string) => ({ paymentId: id });
const P = (id: string, action = "") => `/api/v1/admin/finance/payments/${id}${action ? `/${action}` : ""}`;
const clear = (jar: Jar, id: string, body: unknown = {}) => send(clearRoute, jar, P(id, "clear"), pp(id), body);
const NON_FINANCE = ["verification", "moderator", "operations", "disputes", "support"] as const;

describe("PAY-02 / PAY-04 / PAY-09 / PAY-01 reads: roles, filters, contract shape", () => {
  it("Finance and Super Admin list payments (strict schema, orderId filter, statusCounts); every other staff role and parties 403", async () => {
    const { order, payment } = await eligiblePayment(w);
    for (const role of ["finance", "super_admin"] as const) {
      const r = await get(listRoute, w.staff[role].jar, `/api/v1/admin/finance/payments?orderId=${order.publicId}`);
      expect(r.status).toBe(200);
      const page = adminPaymentPageSchema.parse(await json(r));
      expect(page.items.map((i) => i.id)).toEqual([payment.id]);
      expect(page.items[0]).toMatchObject({ status: "pending_clearance", masked: false, receiptRecorded: false, clearance: { eligible: true, blockedBy: null } });
      expect(page.statusCounts.pending_clearance).toBe(1);
    }
    for (const role of NON_FINANCE) expect((await get(listRoute, w.staff[role].jar, "/api/v1/admin/finance/payments")).status).toBe(403);
    expect((await get(listRoute, w.aOwner.jar, "/api/v1/admin/finance/payments")).status).toBe(403);
    expect((await get(listRoute, w.sup.finance.jar, "/api/v1/admin/finance/payments")).status).toBe(403);
    expect((await get(listRoute, w.staff.finance.jar, "/api/v1/admin/finance/payments?sort=nope")).status).toBe(422);
  });

  it("PAY-04 clearance queue: eligible / upcoming / blocked by the CTO D2 predicate, counts for the other filters", async () => {
    const s = await (await import("./_finance")).supplierCo();
    const e = await eligiblePayment(w, { supplier: s.id });
    const up = await eligiblePayment(w, { supplier: s.id, eligibleAt: new Date(Date.now() + 2 * DAY) });
    const disputedOrder = await makeOrder(w, "delivered", { supplier: s.id, hasOpenDispute: true });
    const disputed = await makePayment(disputedOrder.id, "pending_clearance");
    const heldOrder = await makeOrder(w, "delivered", { supplier: s.id });
    const held = await makePayment(heldOrder.id, "on_hold", { hold: { source: "finance", from: "pending_clearance" } });
    // Not in the queue: a Received payment held by Finance, an Awaiting payment.
    await makePayment((await makeOrder(w, "processing", { supplier: s.id })).id, "on_hold", { hold: { source: "finance", from: "received" }, receivedAt: new Date() });
    await makePayment((await makeOrder(w, "accepted", { supplier: s.id })).id, "awaiting", { eligibleAt: null });
    const q = async (view: string) => {
      const r = await get(queueRoute, w.staff.finance.jar, `/api/v1/admin/finance/clearance-queue?view=${view}&supplierId=${s.publicId}`);
      expect(r.status).toBe(200);
      return clearanceQueuePageSchema.parse(await json(r));
    };
    const all = await q("all");
    expect(all.counts).toEqual({ eligible: 1, upcoming: 1, blocked: 2 });
    expect(all.items).toHaveLength(4);
    expect((await q("eligible")).items.map((i) => i.id)).toEqual([e.payment.id]);
    expect((await q("upcoming")).items.map((i) => i.id)).toEqual([up.payment.id]);
    const blocked = await q("blocked");
    expect(blocked.items.map((i) => i.id).sort()).toEqual([disputed.id, held.id].sort());
    expect(blocked.items.find((i) => i.id === disputed.id)!.clearance.blockedBy).toBe("dispute");
    expect(blocked.items.find((i) => i.id === held.id)!.clearance.blockedBy).toBe("hold");
    expect(blocked.items.find((i) => i.id === held.id)!.hold).toMatchObject({ source: "finance", fromStatus: "pending_clearance" });
    expect((await get(queueRoute, w.staff.disputes.jar, "/api/v1/admin/finance/clearance-queue")).status).toBe(403);
  });

  it("PAY-09 detail (fees 0, FX used, net, linked disputes, history); unknown or malformed id 404; Support 403", async () => {
    const order = await makeOrder(w, "delivered", { currency: "BDT", total: 12_250_000n, fxRateToUsd: "0.00816327" });
    const p = await makePayment(order.id, "pending_clearance", { amount: 12_250_000n, currency: "BDT" });
    const r = await get(detailRoute, w.staff.finance.jar, P(p.id), pp(p.id));
    expect(r.status).toBe(200);
    const d = adminPaymentDetailSchema.parse(await json(r));
    expect(d).toMatchObject({ currency: "BDT", fxRateToUsd: "0.00816327", fees: { platformFee: { amountMinor: 0, currency: "BDT" }, platformFeePercent: "0" } });
    expect(d.amountUsd).toEqual({ amountMinor: Number(toUsdMinor(12_250_000n, new Prisma.Decimal("0.00816327"))), currency: "USD" });
    expect(d.amountUsd!.amountMinor).toBe(100_000);
    expect(d.netToSupplier).toEqual({ amountMinor: 12_250_000, currency: "BDT" });
    expect(d.receipts).toEqual([]);
    expect((await get(detailRoute, w.staff.finance.jar, P("0190c0de-0000-7000-8000-000000000000"), pp("0190c0de-0000-7000-8000-000000000000"))).status).toBe(404);
    expect((await get(detailRoute, w.staff.finance.jar, P("not-a-uuid"), pp("not-a-uuid"))).status).toBe(404);
    expect((await get(detailRoute, w.staff.support.jar, P(p.id), pp(p.id))).status).toBe(403);
  });

  it("BR-FIN-11 masking: a custom role with admin.finance.view but no amounts key gets null amounts + masked: true (list, detail, dashboard)", async () => {
    const viewer = await customRoleUser(w, ["admin.finance.view"]);
    const { order, payment } = await eligiblePayment(w);
    const page = adminPaymentPageSchema.parse(await json(await get(listRoute, viewer.jar, `/api/v1/admin/finance/payments?orderId=${order.publicId}`)));
    expect(page.items[0]).toMatchObject({ amount: null, receivedAmount: null, refundedAmount: null, masked: true });
    expect(page.items[0]!.order.total).toEqual({ amountMinor: 1_050_000, currency: "USD" }); // B-28: order totals are not masked
    const d = adminPaymentDetailSchema.parse(await json(await get(detailRoute, viewer.jar, P(payment.id), pp(payment.id))));
    expect(d).toMatchObject({ masked: true, amountUsd: null, netToSupplier: null, fees: { platformFee: null } });
    const dash = financeDashboardSchema.parse(await json(await get(dashboardRoute, viewer.jar, "/api/v1/admin/finance/dashboard")));
    expect(dash.masked).toBe(true);
    expect(dash.statusTotals.every((t) => t.amountUsd === null)).toBe(true);
    // A custom role cannot clear (no admin.finance.clear).
    expect((await clear(viewer.jar, payment.id)).status).toBe(403);
  });

  it("PAY-01 dashboard: statuses, months window, needs-attention; months out of range 422; Disputes 403", async () => {
    await eligiblePayment(w);
    const r = await get(dashboardRoute, w.staff.finance.jar, "/api/v1/admin/finance/dashboard?months=3");
    expect(r.status).toBe(200);
    const d = financeDashboardSchema.parse(await json(r));
    expect(d.masked).toBe(false);
    expect(d.byMonth).toHaveLength(3);
    expect(d.statusTotals.map((t) => t.status)).toEqual(["awaiting", "received", "pending_clearance", "cleared", "settled", "exceptions"]);
    expect(d.needsAttention.eligibleToClear).toBeGreaterThanOrEqual(1);
    expect((await get(dashboardRoute, w.staff.finance.jar, "/api/v1/admin/finance/dashboard?months=25")).status).toBe(422);
    expect((await get(dashboardRoute, w.staff.disputes.jar, "/api/v1/admin/finance/dashboard")).status).toBe(403);
  });
});

describe("PAY-05 clear (CTO D2, D4)", () => {
  it("eligible at exactly clearance_eligible_at: payment Cleared, order Payment Cleared (Completed waits for the settlement, B-12 / D-31), audit rows, notices; not before (409 not_yet)", async () => {
    const at = new Date(Date.now() + 60_000); // inside the 30-minute staff idle window
    const early = await eligiblePayment(w, { eligibleAt: new Date(at.getTime() + 1) });
    const { order, payment } = await eligiblePayment(w, { eligibleAt: at });
    setClock(at);
    const no = await clear(w.staff.finance.jar, early.payment.id);
    expect(no.status).toBe(409);
    expect((await json(no)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "payment", attemptedAction: "clear", blockedBy: "not_yet" });
    const r = await clear(w.staff.finance.jar, payment.id, { note: "Bank confirmed (fictional)" });
    expect(r.status).toBe(200);
    const body = clearPaymentResultSchema.parse(await json(r));
    // FF_COMPLETE_ON_SETTLEMENT on (approved default outside production): the order stops at Payment Cleared.
    expect(body).toMatchObject({ order: { id: order.publicId, status: "payment_cleared" }, receiptRecorded: false, payment: { status: "cleared" } });
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "cleared", clearedById: w.staff.finance.id });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("payment_cleared");
    expect(await auditOf(payment.id)).toEqual(["payment.cleared"]);
    expect(await auditOf(order.id)).toEqual(["order.payment_cleared"]);
    const events = await db.orderEvent.findMany({ where: { orderId: order.id, kind: "status_changed" }, orderBy: { occurredAt: "asc" } });
    expect(events.map((e) => e.toStatus)).toEqual(["payment_cleared"]);
    // BR-NOT-09: buyer + supplier members and Finance staff.
    const types = (await db.notification.findMany({ where: { data: { path: ["orderId"], equals: order.publicId } } })).map((n) => n.type);
    expect(types).toEqual(expect.arrayContaining(["payment.cleared_buyer", "payment.cleared_supplier", "payment.cleared_finance"]));
    // Again → 409 not_pending.
    const again = await clear(w.staff.finance.jar, payment.id);
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.blockedBy).toBe("not_pending");
  });

  it("an open dispute or a hold blocks clearance (409 blockedBy dispute / hold); roles other than Finance / Super Admin 403", async () => {
    const dOrder = await makeOrder(w, "delivered", { hasOpenDispute: true });
    const dp = await makePayment(dOrder.id, "pending_clearance");
    expect((await json(await clear(w.staff.finance.jar, dp.id))).error.details.blockedBy).toBe("dispute");
    const hOrder = await makeOrder(w, "delivered");
    const hp = await makePayment(hOrder.id, "on_hold", { hold: { source: "dispute", from: "pending_clearance" } });
    expect((await json(await clear(w.staff.finance.jar, hp.id))).error.details.blockedBy).toBe("dispute");
    const fOrder = await makeOrder(w, "delivered");
    const fp = await makePayment(fOrder.id, "on_hold", { hold: { source: "finance", from: "pending_clearance" } });
    expect((await json(await clear(w.staff.finance.jar, fp.id))).error.details.blockedBy).toBe("hold");
    const { payment } = await eligiblePayment(w);
    for (const role of NON_FINANCE) expect((await clear(w.staff[role].jar, payment.id)).status).toBe(403);
    expect((await clear(w.sup.finance.jar, payment.id)).status).toBe(403);
    expect((await clear(w.staff.super_admin.jar, payment.id)).status).toBe(200);
  });

  it("concurrency: two Finance users clearing the same payment at once → exactly one 200, one 409; one set of audit rows", async () => {
    const { order, payment } = await eligiblePayment(w);
    const [a, b] = await Promise.all([clear(w.staff.finance.jar, payment.id), clear(w.finance2.jar, payment.id)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await auditOf(payment.id)).toEqual(["payment.cleared"]);
    expect(await auditOf(order.id)).toEqual(["order.payment_cleared"]);
  });

  it("FF_COMPLETE_ON_SETTLEMENT off (B-12; production until launch, D-31): the system completes the order right after Payment Cleared", async () => {
    await withFlag("FF_COMPLETE_ON_SETTLEMENT", false, async () => {
      const { order, payment } = await eligiblePayment(w);
      const body = clearPaymentResultSchema.parse(await json(await clear(w.staff.finance.jar, payment.id)));
      expect(body.order).toEqual({ id: order.publicId, status: "completed" });
      expect(await auditOf(order.id)).toEqual(["order.payment_cleared", "order.completed"]);
      const events = await db.orderEvent.findMany({ where: { orderId: order.id, kind: "status_changed" }, orderBy: { occurredAt: "asc" } });
      expect(events.map((e) => e.toStatus)).toEqual(["payment_cleared", "completed"]);
    });
  });
});

describe("PAY-06 / PAY-07 holds (CTO D3)", () => {
  it("Finance hold needs a reason (422); hold → on_hold (finance); hold again 409; release → stored prior status", async () => {
    const { payment } = await eligiblePayment(w);
    expect((await send(holdRoute, w.staff.finance.jar, P(payment.id, "hold"), pp(payment.id), {})).status).toBe(422);
    expect((await send(holdRoute, w.staff.finance.jar, P(payment.id, "hold"), pp(payment.id), { reason: "  " })).status).toBe(422);
    const r = await send(holdRoute, w.staff.finance.jar, P(payment.id, "hold"), pp(payment.id), { reason: "Reference mismatch (fictional)" });
    expect(r.status).toBe(200);
    const held = adminPaymentSchema.parse(await json(r));
    expect(held).toMatchObject({ status: "on_hold", hold: { source: "finance", fromStatus: "pending_clearance", reason: "Reference mismatch (fictional)" }, clearance: { blockedBy: "hold" } });
    expect(held.hold!.heldBy?.id).toBe(w.staff.finance.id);
    const again = await send(holdRoute, w.staff.finance.jar, P(payment.id, "hold"), pp(payment.id), { reason: "again" });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ entity: "payment", attemptedAction: "hold", currentStatus: "on_hold" });
    expect((await send(holdRoute, w.staff.operations.jar, P(payment.id, "hold"), pp(payment.id), { reason: "x" })).status).toBe(403);
    const rel = await send(releaseRoute, w.staff.finance.jar, P(payment.id, "release"), pp(payment.id), {});
    expect(rel.status).toBe(200);
    expect(adminPaymentSchema.parse(await json(rel))).toMatchObject({ status: "pending_clearance", hold: null, clearance: { eligible: true } });
    expect(await auditOf(payment.id)).toEqual(["payment.on_hold", "payment.released"]);
    // Release of a payment that is not held → 409.
    expect((await send(releaseRoute, w.staff.finance.jar, P(payment.id, "release"), pp(payment.id), {})).status).toBe(409);
  });

  it("a dispute hold is never released by Finance (409 holdSource dispute); a Finance release with an open dispute switches the source", async () => {
    const o1 = await makeOrder(w, "delivered", { hasOpenDispute: true });
    const dHold = await makePayment(o1.id, "on_hold", { hold: { source: "dispute", from: "pending_clearance" } });
    const r = await send(releaseRoute, w.staff.finance.jar, P(dHold.id, "release"), pp(dHold.id), {});
    expect(r.status).toBe(409);
    expect((await json(r)).error.details).toMatchObject({ entity: "payment", attemptedAction: "release", holdSource: "dispute" });
    const o2 = await makeOrder(w, "delivered", { hasOpenDispute: true });
    const fHold = await makePayment(o2.id, "on_hold", { hold: { source: "finance", from: "pending_clearance" } });
    const sw = await send(releaseRoute, w.staff.finance.jar, P(fHold.id, "release"), pp(fHold.id), { note: "Reference fixed" });
    expect(sw.status).toBe(200);
    expect(adminPaymentSchema.parse(await json(sw))).toMatchObject({ status: "on_hold", hold: { source: "dispute" } });
    expect(await auditOf(fHold.id)).toEqual(["payment.hold_source_changed"]);
  });

  it("T5-28 R1: a Finance hold from Received survives delivery confirmation, then releases into Pending Clearance (+3 d) → clear → Payment Cleared", async () => {
    const order = await makeOrder(w, "delivered");
    await db.order.update({ where: { id: order.id }, data: { deliveryConfirmedAt: null } });
    const p = await makePayment(order.id, "on_hold", { hold: { source: "finance", from: "received" }, receivedAt: new Date(Date.now() - 6 * DAY), eligibleAt: null });
    // The buyer confirmed 3 days + 1 minute ago (staff calls below run on the real clock, inside their idle window).
    const t0 = new Date(Date.now() - 3 * DAY - 60_000);
    setClock(t0);
    const c = await send(confirmRoute, w.aOwner.jar, `/api/v1/buyer/orders/${order.publicId}/confirm-delivery`, { orderId: order.publicId }, { condition: "good" });
    resetClock();
    expect(c.status).toBe(200);
    const afterConfirm = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
    expect(afterConfirm).toMatchObject({ status: "on_hold", holdSource: "finance", onHoldFromStatus: "pending_clearance" });
    expect(afterConfirm.clearanceEligibleAt!.getTime()).toBe(t0.getTime() + 3 * DAY);
    expect(await auditOf(p.id)).toEqual(["payment.hold_from_status_changed"]);
    // Held: still not clearable.
    expect((await clear(w.staff.finance.jar, p.id)).status).toBe(409);
    const rel = await send(releaseRoute, w.staff.finance.jar, P(p.id, "release"), pp(p.id), {});
    expect(rel.status).toBe(200);
    expect(adminPaymentSchema.parse(await json(rel))).toMatchObject({ status: "pending_clearance", hold: null, clearance: { eligible: true } });
    const r = await clear(w.staff.finance.jar, p.id);
    expect(r.status).toBe(200);
    // FF_COMPLETE_ON_SETTLEMENT on (B-12, D-31): Completed waits for the settlement.
    expect(clearPaymentResultSchema.parse(await json(r))).toMatchObject({ payment: { status: "cleared" }, order: { status: "payment_cleared" } });
    expect(await auditOf(p.id)).toEqual(["payment.hold_from_status_changed", "payment.released", "payment.cleared"]);
  });
});

describe("PAY-03 record receipt (D-24)", () => {
  it("Awaiting → Received with reference; Pending Clearance without receipt records it (non-status); again 409; future date 422", async () => {
    const order = await makeOrder(w, "processing");
    const p = await makePayment(order.id, "awaiting", { eligibleAt: null });
    const path = P(p.id, "record-received");
    const future = new Date(Date.now() + DAY).toISOString();
    expect((await send(receiptRoute, w.staff.finance.jar, path, pp(p.id), { receivedAt: future, reference: "TT-0001" })).status).toBe(422);
    expect((await send(receiptRoute, w.staff.finance.jar, path, pp(p.id), { receivedAt: new Date().toISOString(), reference: "TT-0001", amountMinor: 9_999_999 })).status).toBe(422);
    const r = await send(receiptRoute, w.staff.finance.jar, path, pp(p.id), { receivedAt: new Date(Date.now() - DAY).toISOString(), reference: "TT-0001" });
    expect(r.status).toBe(200);
    expect(adminPaymentSchema.parse(await json(r))).toMatchObject({ status: "received", receiptRecorded: true, receivedReference: "TT-0001", receivedAmount: { amountMinor: 1_050_000 } });
    expect((await send(receiptRoute, w.staff.finance.jar, path, pp(p.id), { receivedAt: new Date().toISOString(), reference: "TT-0002" })).status).toBe(409);
    const { payment } = await eligiblePayment(w);
    const pc = await send(receiptRoute, w.staff.finance.jar, P(payment.id, "record-received"), pp(payment.id), { receivedAt: new Date().toISOString(), reference: "LC-77" });
    expect(adminPaymentSchema.parse(await json(pc))).toMatchObject({ status: "pending_clearance", receiptRecorded: true });
    expect(await auditOf(payment.id)).toEqual(["payment.receipt_recorded"]);
    expect((await send(receiptRoute, w.staff.support.jar, path, pp(p.id), { receivedAt: new Date().toISOString(), reference: "TT-9" })).status).toBe(403);
  });
});

describe("PAY-08 record refund (BR-PAY-07, D-06)", () => {
  it("T5-28 R3: a payment in a Scheduled or Processing settlement → 409 entity settlement; after the batch is Paid the refund is recorded", async () => {
    const order = await makeOrder(w, "completed");
    const p = await makePayment(order.id, "cleared", { receivedAt: new Date(Date.now() - 6 * DAY) });
    const d = await resolvedDispute(w, order.id, { decision: "partial_refund", refund: 200_000n });
    const s = await db.settlement.create({
      data: {
        supplierId: w.s1.id,
        periodStart: new Date(Date.now() - 7 * DAY),
        periodEnd: new Date(),
        grossMinor: 1_050_000n,
        feesMinor: 0n,
        netMinor: 1_050_000n,
        currency: "USD",
        netUsdMinor: 1_050_000n,
        createdById: w.staff.finance.id,
        items: { create: [{ orderId: order.id, paymentId: p.id, grossMinor: 1_050_000n, feeMinor: 0n, netMinor: 1_050_000n }] },
      },
    });
    const body = { disputeId: d.publicId, amountMinor: 150_000, reference: "RF-0901" };
    for (const status of ["scheduled", "processing"] as const) {
      await db.settlement.update({
        where: { id: s.id },
        data: status === "processing" ? { status, firstApprovedById: w.staff.finance.id, firstApprovedAt: new Date() } : { status },
      });
      const r = await send(refundRoute, w.staff.finance.jar, P(p.id, "record-refund"), pp(p.id), body);
      expect(r.status, status).toBe(409);
      expect((await json(r)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "settlement", currentStatus: status, attemptedAction: "record_refund", settlementId: s.publicId });
    }
    expect(await db.payment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ status: "cleared", refundDisputeId: null });
    await db.payment.update({ where: { id: p.id }, data: { status: "settled" } });
    await db.settlement.update({ where: { id: s.id }, data: { status: "paid", paidAt: new Date(), payoutReference: "BANK-0901" } });
    const ok = await send(refundRoute, w.staff.finance.jar, P(p.id, "record-refund"), pp(p.id), body);
    expect(ok.status).toBe(200);
    // FF_REFUND_OUTCOMES on (BR-PAY-12, B-97 approved D-31): the partial refund is recorded and the remainder returns to
    // its normal path (here: settled). The off branch (partially_refunded stays) is covered by the next test.
    expect(adminPaymentSchema.parse(await json(ok))).toMatchObject({ status: "settled", refundDisputeId: d.publicId, refundedAmount: { amountMinor: 150_000 } });
    expect(await auditOf(p.id)).toEqual(["payment.partially_refunded", "payment.refund_remainder_resumed"]);
  });

  it("needs Idempotency-Key; dispute of the same order with a refund decision; amount ≤ decision; partial → remainder resumes (B-97 on) / partially_refunded (off); second 409", async () => {
    const order = await makeOrder(w, "delivered");
    const p = await makePayment(order.id, "pending_clearance", { receivedAt: new Date(Date.now() - 6 * DAY) });
    const d = await resolvedDispute(w, order.id, { decision: "partial_refund", refund: 200_000n });
    const path = P(p.id, "record-refund");
    const body = { disputeId: d.publicId, amountMinor: 150_000, reference: "RF-0001" };
    expect((await send(refundRoute, w.staff.finance.jar, path, pp(p.id), body, { key: null })).status).toBe(422);
    expect((await send(refundRoute, w.staff.finance.jar, path, pp(p.id), { ...body, amountMinor: 250_000 })).status).toBe(422);
    // A dispute of another order, or one without a refund decision → 409 entity dispute.
    const other = await makeOrder(w, "delivered");
    const od = await resolvedDispute(w, other.id);
    const wrong = await send(refundRoute, w.staff.finance.jar, path, pp(p.id), { ...body, disputeId: od.publicId });
    expect(wrong.status).toBe(409);
    expect((await json(wrong)).error.details.entity).toBe("dispute");
    const rejected = await resolvedDispute(w, order.id, { decision: "claim_rejected" });
    expect((await send(refundRoute, w.staff.finance.jar, path, pp(p.id), { ...body, disputeId: rejected.publicId })).status).toBe(409);
    // Finance holds admin.finance.refund_record; Operations does not.
    expect((await send(refundRoute, w.staff.operations.jar, path, pp(p.id), body)).status).toBe(403);
    const r = await send(refundRoute, w.staff.finance.jar, path, pp(p.id), body);
    expect(r.status).toBe(200);
    // FF_REFUND_OUTCOMES on (BR-PAY-12, B-97 approved D-31): partially_refunded, then the remainder (amount − refunded)
    // returns to the normal path: back to Pending Clearance.
    expect(adminPaymentSchema.parse(await json(r))).toMatchObject({ status: "pending_clearance", refundDisputeId: d.publicId, refundedAmount: { amountMinor: 150_000 } });
    expect(await auditOf(p.id)).toEqual(["payment.partially_refunded", "payment.refund_remainder_resumed"]);
    expect(await db.disputeEvent.count({ where: { disputeId: d.id, kind: "refund_recorded" } })).toBe(1);
    expect((await send(refundRoute, w.staff.finance.jar, path, pp(p.id), body)).status).toBe(409);
    // A partial refund does not complete the order.
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("delivered");

    // Off branch (production keeps FF_REFUND_OUTCOMES off): the payment stays partially_refunded and the order keeps its
    // status.
    const order2 = await makeOrder(w, "delivered");
    const p2 = await makePayment(order2.id, "pending_clearance", { receivedAt: new Date(Date.now() - 6 * DAY) });
    const d2 = await resolvedDispute(w, order2.id, { decision: "partial_refund", refund: 200_000n });
    await withFlag("FF_REFUND_OUTCOMES", false, async () => {
      const off = await send(refundRoute, w.staff.finance.jar, P(p2.id, "record-refund"), pp(p2.id), { ...body, disputeId: d2.publicId });
      expect(off.status).toBe(200);
      expect(adminPaymentSchema.parse(await json(off))).toMatchObject({ status: "partially_refunded", refundDisputeId: d2.publicId, refundedAmount: { amountMinor: 150_000 } });
    });
    expect(await auditOf(p2.id)).toEqual(["payment.partially_refunded"]);
    expect((await db.order.findUniqueOrThrow({ where: { id: order2.id } })).status).toBe("delivered");
  });

  it("full refund amount → refunded; a payment without a recorded receipt can't be refunded beyond the received amount (422)", async () => {
    const order = await makeOrder(w, "completed");
    const p = await makePayment(order.id, "cleared", { receivedAt: new Date(Date.now() - 6 * DAY) });
    const d = await resolvedDispute(w, order.id, { decision: "full_refund", refund: 1_050_000n, status: "closed" });
    const r = await send(refundRoute, w.staff.super_admin.jar, P(p.id, "record-refund"), pp(p.id), { disputeId: d.publicId, amountMinor: 1_050_000, reference: "RF-FULL" });
    expect(r.status).toBe(200);
    expect(adminPaymentSchema.parse(await json(r)).status).toBe("refunded");
    const o2 = await makeOrder(w, "delivered");
    const p2 = await makePayment(o2.id, "pending_clearance");
    const d2 = await resolvedDispute(w, o2.id);
    const r2 = await send(refundRoute, w.staff.finance.jar, P(p2.id, "record-refund"), pp(p2.id), { disputeId: d2.publicId, amountMinor: 100_000, reference: "RF-NOREC" });
    expect(r2.status).toBe(422);
    expect((await json(r2)).error.details.issues[0].code).toBe("exceeds_received");
  });
});

describe("impersonation (BR-IMP-02, D13) and AORD-04 (C5-4)", () => {
  it("a view-as session cannot reach the Finance writes: 403 impersonation_read_only + impersonation.write_refused", async () => {
    const { payment } = await eligiblePayment(w);
    const sa = await staffWith2fa(["super_admin"], "fin-imp-sa");
    const started = await send(startImp, sa.jar, "/api/v1/admin/impersonation", {}, { targetUserId: w.sup.finance.id, reason: "Fictional finance check" }, { key: null });
    expect(started.status).toBe(201);
    const r = await clear(sa.jar, payment.id);
    expect(r.status).toBe(403);
    expect((await json(r)).error.details.reason).toBe("impersonation_read_only");
    const imp = await db.impersonationSession.findFirstOrThrow({ where: { staffId: sa.id, endedAt: null } });
    expect(await db.auditLog.count({ where: { entityId: imp.id, action: "impersonation.write_refused" } })).toBeGreaterThanOrEqual(1);
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("pending_clearance");
  });

  it("AORD-04 refuses forcing into and out of Payment Cleared / Completed (409); Finance clearance is the only path", async () => {
    const reason = "Fictional force attempt";
    const into = await makeOrder(w, "delivered");
    for (const toStatus of ["payment_cleared", "completed"]) {
      const r = await send(forceRoute, w.staff.operations.jar, `/api/v1/admin/orders/${into.publicId}/force-status`, { orderId: into.publicId }, { toStatus, reason });
      expect(r.status).toBe(409);
      expect((await json(r)).error.details.reason).toBe("invalid_state_transition");
    }
    for (const from of ["payment_cleared", "completed"] as const) {
      const o = await makeOrder(w, from);
      const r = await send(forceRoute, w.staff.super_admin.jar, `/api/v1/admin/orders/${o.publicId}/force-status`, { orderId: o.publicId }, { toStatus: "delivered", reason });
      expect(r.status).toBe(409);
      expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe(from);
    }
  });
});
