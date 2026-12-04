// T5-08 / ADR-011: the shared M5 server modules against the real database, called the way the package endpoints will
// call them (inside one runTradeTransaction with the caller's permission key):
// - payments (order-state): Finance hold / release to the stored prior status; dispute holds on open and their release on
//   the last resolve / close; a Finance hold survives the dispute; a Finance release with an open dispute switches the
//   source; PAY-05 clear on the CTO D2 predicate (boundary at clearance_eligible_at, blockedBy), Payment Cleared →
//   Completed in one transaction (fault injection rolls back both), FF_COMPLETE_ON_SETTLEMENT on; receipt / refund rows;
// - settlements (settlement-state): the two-person rule at exactly 5,000,000 / 5,000,001 USD minor, the same user twice
//   → 409 second_approver_required, a second user → Processing; mark paid settles the payments;
// - disputes / tickets: party resume behind FF_DISPUTE_PARTY_RESUME, ticket pause pushes the resolution due time, merge;
// - UPL-05 per M5 purpose (dispute_evidence, invoice_document, ticket_attachment) incl. cross-company 404s;
// - masking under impersonation (D13), `impersonation.write_refused` on a refused write, custom-role keys in the session.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MachineFlags, OrderStatus, PaymentStatus, StaffRole } from "@tenzen/shared";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { POST as cancelOrderRoute } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/cancel/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { toApiError, type ApiError } from "../../apps/web/src/server/http/errors";
import { resolveSession, type SessionContext } from "../../apps/web/src/server/session";
import { runTradeTransaction, type TradeContext } from "../../apps/web/src/server/services/trade-state";
import {
  applyDisputeOpened,
  clearPayment,
  holdPayment,
  lockDisputeGraph,
  lockOrderGraph,
  lockSettlementGraph,
  recordReceipt,
  recordRefund,
  releasePayment,
  settlePayments,
  type OrderCaller,
} from "../../apps/web/src/server/services/order-state";
import { closeDispute, createDispute, moveDispute, resolveDispute } from "../../apps/web/src/server/services/dispute-state";
import { approveSettlement, moveSettlement } from "../../apps/web/src/server/services/settlement-state";
import { lockTickets, mergeTicket, moveTicket } from "../../apps/web/src/server/services/ticket-state";
import { clearanceEligibleWhere, hasOpenDispute } from "../../apps/web/src/server/services/finance/eligibility";
import { mayViewFinanceAmounts, mayViewStaffFinanceAmounts, maskAuditAmounts } from "../../apps/web/src/server/services/finance-access";
import { Jar, call, createUser, db, freshIp, signIn, uniqueEmail } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const OFF: MachineFlags = {};
const DAY = 86_400_000;
const token = () => Array.from({ length: 12 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
type Member = { id: string; jar: Jar };

let buyerA: Awaited<ReturnType<typeof makeBuyerCompany>>;
let buyerB: Awaited<ReturnType<typeof makeBuyerCompany>>;
let aOwner: Member & { email: string };
let aViewer: Member & { email: string };
let bOwner: Member & { email: string };
let supplierId: string;
let supplier2Id: string;
const sup = {} as Record<"owner" | "sales" | "finance", Member>;
let s2Owner: Member;
const staff = {} as Record<StaffRole, Member>;
let finance2: Member;

async function supplierCo() {
  const tag = token();
  const c = await db.supplierCompany.create({
    data: { id: randomUUID(), legalName: `M5 ${tag} Ltd (fictional)`, slug: `m5-${tag}`, companyType: "manufacturer", status: "active", verificationLevel: "verified" },
  });
  return c.id;
}
async function supplierMember(companyId: string, role: "owner" | "sales" | "finance"): Promise<Member> {
  const user = await createUser({ email: uniqueEmail(`m5-${role}-${RUN.slice(0, 5)}`), name: `Supplier ${role}` });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, jar };
}

beforeAll(async () => {
  buyerA = await makeBuyerCompany(RUN);
  buyerB = await makeBuyerCompany(token());
  aOwner = await buyerMemberOf(buyerA.id, "owner", `m5-a-own-${RUN.slice(0, 5)}`);
  aViewer = await buyerMemberOf(buyerA.id, "viewer", `m5-a-view-${RUN.slice(0, 5)}`);
  bOwner = await buyerMemberOf(buyerB.id, "owner", `m5-b-own-${RUN.slice(0, 5)}`);
  supplierId = await supplierCo();
  supplier2Id = await supplierCo();
  for (const role of ["owner", "sales", "finance"] as const) sup[role] = await supplierMember(supplierId, role);
  s2Owner = await supplierMember(supplier2Id, "owner");
  for (const role of ["super_admin", "moderator", "operations", "finance", "disputes", "support"] as const)
    staff[role] = await staffWith2fa([role], `m5-${role}-${RUN.slice(0, 5)}`);
  finance2 = await staffWith2fa(["finance"], `m5-fin2-${RUN.slice(0, 5)}`);
});

const ctxOf = async (jar: Jar): Promise<SessionContext> => {
  const r = await resolveSession(new Headers({ cookie: jar.header() }));
  if (!r.ctx) throw new Error("no session");
  return r.ctx;
};

// ---- callers (the permission key the route checked) ---------------------------------------------------------------------
const fin = (userId = staff.finance.id, by = "admin.finance.clear"): OrderCaller => ({
  by,
  audit: { id: userId, role: "staff:finance" },
  party: { kind: "staff", userId, companyId: null },
});
const disputesStaff = (by = "admin.disputes.manage"): OrderCaller => ({
  by,
  audit: { id: staff.disputes.id, role: "staff:disputes" },
  party: { kind: "staff", userId: staff.disputes.id, companyId: null },
});
const buyerCaller = (by = "buyer.disputes.manage"): OrderCaller => ({
  by,
  audit: { id: aOwner.id, role: "buyer:owner" },
  party: { kind: "buyer", userId: aOwner.id, companyId: buyerA.id },
});
const supportCaller = (by = "support.tickets.manage"): OrderCaller => ({
  by,
  audit: { id: staff.support.id, role: "staff:support" },
  party: { kind: "staff", userId: staff.support.id, companyId: null },
});

// ---- fixtures -----------------------------------------------------------------------------------------------------------
async function order(status: OrderStatus, o: { supplier?: string; hasOpenDispute?: boolean; currency?: string } = {}) {
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyerA.id,
      supplierId: o.supplier ?? supplierId,
      createdById: aOwner.id,
      status,
      subtotalMinor: 1_000_000n,
      shippingCostMinor: 50_000n,
      totalMinor: 1_050_000n,
      currency: o.currency ?? "USD",
      submittedAt: new Date(),
      deliveredAt: ["delivered", "payment_cleared", "completed"].includes(status) ? new Date(Date.now() - 5 * DAY) : null,
      deliveryConfirmedAt: ["delivered", "payment_cleared", "completed"].includes(status) ? new Date(Date.now() - 4 * DAY) : null,
      hasOpenDispute: o.hasOpenDispute ?? false,
    },
  });
}
async function payment(orderId: string, status: PaymentStatus, o: { eligibleAt?: Date | null; receivedAt?: Date | null; amount?: bigint } = {}) {
  return db.payment.create({
    data: {
      id: randomUUID(),
      orderId,
      amountMinor: o.amount ?? 1_050_000n,
      currency: "USD",
      status,
      clearanceEligibleAt: o.eligibleAt === undefined ? new Date(Date.now() - DAY) : o.eligibleAt,
      receivedAt: o.receivedAt ?? null,
    },
  });
}
const run = <T>(fn: (t: TradeContext) => Promise<T>, flags: MachineFlags = OFF, at?: Date) => runTradeTransaction(fn, { flags, at });
const failure = async (p: Promise<unknown>): Promise<ApiError> => {
  try {
    await p;
  } catch (e) {
    return toApiError(e);
  }
  throw new Error("expected the transaction to fail");
};
const actions = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);
const paymentRow = (id: string) => db.payment.findUniqueOrThrow({ where: { id } });
const orderRow = (id: string) => db.order.findUniqueOrThrow({ where: { id } });
const graph = (t: TradeContext, orderId: string) => lockOrderGraph(t, orderId, { payments: true }).then((g) => g!);

async function openDisputeOn(orderId: string) {
  return run(async (t) => {
    const g = await graph(t, orderId);
    return createDispute(t, g.order, g.payments, buyerCaller(), { openedByKind: "buyer", category: "damaged", description: "Cartons crushed on arrival (fictional).", currency: "USD" });
  });
}
async function toInvestigating(disputeId: string) {
  await run(async (t) => {
    const g = (await lockDisputeGraph(t, disputeId))!;
    await moveDispute(t, g.dispute, { to: "investigating", action: "start_investigation", caller: disputesStaff() });
  });
}
async function resolve(disputeId: string) {
  return run(async (t) => {
    const g = (await lockDisputeGraph(t, disputeId))!;
    return resolveDispute(t, g, disputesStaff(), { decision: "claim_rejected", notes: "No damage beyond normal wear (fictional)." });
  });
}

// ---- Holds (CTO D3, ADR-011 item 3) -------------------------------------------------------------------------------------
describe("payment holds: Finance and dispute sources, release to the stored prior status", () => {
  it("Finance hold from pending_clearance → on_hold (finance, reason); release returns to pending_clearance; one audit row each", async () => {
    const o = await order("delivered");
    const p = await payment(o.id, "pending_clearance");
    await run(async (t) => {
      const g = await graph(t, o.id);
      await holdPayment(t, g.order, g.payments[0]!, fin(), { reason: "Bank reference mismatch (fictional)" });
    });
    expect(await paymentRow(p.id)).toMatchObject({ status: "on_hold", holdSource: "finance", onHoldFromStatus: "pending_clearance", holdReason: "Bank reference mismatch (fictional)", heldById: staff.finance.id });
    // A held payment cannot be held again (409).
    const again = await failure(run(async (t) => { const g = await graph(t, o.id); await holdPayment(t, g.order, g.payments[0]!, fin(), { reason: "x" }); }));
    expect(again.status).toBe(409);
    expect(again.details).toMatchObject({ reason: "invalid_state_transition", entity: "payment", attemptedAction: "hold" });
    const res = await run(async (t) => { const g = await graph(t, o.id); return releasePayment(t, g.order, g.payments[0]!, fin()); });
    expect(res.result).toBe("released");
    expect(await paymentRow(p.id)).toMatchObject({ status: "pending_clearance", holdSource: null, onHoldFromStatus: null, holdReason: null, heldAt: null });
    expect(await actions(p.id)).toEqual(["payment.on_hold", "payment.released"]);
  });

  it("awaiting / cleared payments cannot be held by Finance (409, nothing written)", async () => {
    const o = await order("in_transit");
    const p = await payment(o.id, "awaiting", { eligibleAt: null });
    const err = await failure(run(async (t) => { const g = await graph(t, o.id); await holdPayment(t, g.order, g.payments[0]!, fin(), { reason: "x" }); }));
    expect(err.status).toBe(409);
    expect((await paymentRow(p.id)).status).toBe("awaiting");
    expect(await actions(p.id)).toEqual([]);
  });

  it("dispute open: received / pending_clearance → on_hold (dispute, system); awaiting unchanged; flag set; resolve releases", async () => {
    const o = await order("delivered");
    const pending = await payment(o.id, "pending_clearance");
    const { dispute, heldPayments } = await openDisputeOn(o.id);
    expect(heldPayments.map((p) => p.id)).toEqual([pending.id]);
    expect(await orderRow(o.id)).toMatchObject({ hasOpenDispute: true });
    expect(await paymentRow(pending.id)).toMatchObject({ status: "on_hold", holdSource: "dispute", onHoldFromStatus: "pending_clearance", heldById: null });
    expect(await actions(dispute.id)).toEqual(["dispute.opened"]);
    const holdRow = await db.auditLog.findFirstOrThrow({ where: { entityId: pending.id, action: "payment.on_hold" } });
    expect(holdRow.actorRole).toBe("system");
    // Finance cannot release a dispute hold (409, holdSource dispute).
    const err = await failure(run(async (t) => { const g = await graph(t, o.id); await releasePayment(t, g.order, g.payments[0]!, fin()); }));
    expect(err.status).toBe(409);
    expect(err.details).toMatchObject({ entity: "payment", attemptedAction: "release", holdSource: "dispute" });

    await toInvestigating(dispute.id);
    const released = await resolve(dispute.id);
    expect(released.map((p) => p.id)).toEqual([pending.id]);
    expect(await orderRow(o.id)).toMatchObject({ hasOpenDispute: false });
    expect(await paymentRow(pending.id)).toMatchObject({ status: "pending_clearance", holdSource: null });
    expect(await actions(dispute.id)).toEqual(["dispute.opened", "dispute.investigation_started", "dispute.resolved"]);
    const ev = await db.disputeEvent.findMany({ where: { disputeId: dispute.id }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
    expect(ev.map((e) => [e.kind, e.fromStatus, e.toStatus])).toEqual([
      ["status_changed", null, "open"],
      ["status_changed", "open", "investigating"],
      ["status_changed", "investigating", "resolved"],
    ]);

    const awaitingOrder = await order("in_transit");
    const awaiting = await payment(awaitingOrder.id, "awaiting", { eligibleAt: null });
    const r2 = await openDisputeOn(awaitingOrder.id);
    expect(r2.heldPayments).toEqual([]);
    expect((await paymentRow(awaiting.id)).status).toBe("awaiting");
  });

  it("two open disputes: resolving one keeps the hold; closing the last releases it (BR-DSP-11)", async () => {
    const o = await order("delivered");
    const p = await payment(o.id, "received", { receivedAt: new Date() });
    const d1 = await openDisputeOn(o.id);
    const d2 = await openDisputeOn(o.id);
    expect(d2.heldPayments).toEqual([]); // already held by the first dispute
    await toInvestigating(d1.dispute.id);
    expect(await resolve(d1.dispute.id)).toEqual([]);
    expect(await paymentRow(p.id)).toMatchObject({ status: "on_hold", holdSource: "dispute", onHoldFromStatus: "received" });
    expect(await hasOpenDispute(db, o.id)).toBe(true);
    await toInvestigating(d2.dispute.id);
    await resolve(d2.dispute.id);
    expect(await paymentRow(p.id)).toMatchObject({ status: "received", holdSource: null });
    // Closing a resolved dispute later is a no-op for the payment (already released).
    await run(async (t) => { const g = (await lockDisputeGraph(t, d1.dispute.id))!; await closeDispute(t, g, disputesStaff()); });
    expect((await db.dispute.findUniqueOrThrow({ where: { id: d1.dispute.id } })).status).toBe("closed");
    expect((await paymentRow(p.id)).status).toBe("received");
  });

  it("a Finance hold survives the dispute; a Finance release while a dispute is open switches the source to dispute", async () => {
    const o = await order("delivered");
    const p = await payment(o.id, "pending_clearance");
    await run(async (t) => { const g = await graph(t, o.id); await holdPayment(t, g.order, g.payments[0]!, fin(), { reason: "Compliance check (fictional)" }); });
    const d = await openDisputeOn(o.id);
    expect(d.heldPayments).toEqual([]);
    expect(await paymentRow(p.id)).toMatchObject({ holdSource: "finance" });
    const res = await run(async (t) => { const g = await graph(t, o.id); return releasePayment(t, g.order, g.payments[0]!, fin()); });
    expect(res.result).toBe("switched_to_dispute");
    expect(await paymentRow(p.id)).toMatchObject({ status: "on_hold", holdSource: "dispute", onHoldFromStatus: "pending_clearance", holdReason: null });
    expect(await actions(p.id)).toEqual(["payment.on_hold", "payment.hold_source_changed"]);
    await toInvestigating(d.dispute.id);
    await resolve(d.dispute.id);
    expect(await paymentRow(p.id)).toMatchObject({ status: "pending_clearance", holdSource: null });

    // The other way round: a Finance hold on a payment with no open dispute is untouched by a dispute close.
    const o2 = await order("delivered");
    const p2 = await payment(o2.id, "pending_clearance");
    const dd = await openDisputeOn(o2.id); // dispute hold first
    await toInvestigating(dd.dispute.id);
    await resolve(dd.dispute.id); // released
    await run(async (t) => { const g = await graph(t, o2.id); await holdPayment(t, g.order, g.payments[0]!, fin(), { reason: "Finance check (fictional)" }); });
    await run(async (t) => { const g = (await lockDisputeGraph(t, dd.dispute.id))!; await closeDispute(t, g, disputesStaff()); });
    expect(await paymentRow(p2.id)).toMatchObject({ status: "on_hold", holdSource: "finance" });
  });
});

// ---- Clear (CTO D2, D4; ADR-011 items 2 and 4) --------------------------------------------------------------------------
describe("PAY-05 clear: predicate under the lock, Payment Cleared → Completed in one transaction", () => {
  it("boundary: 1 ms before clearance_eligible_at → 409 not_yet; exactly at → cleared, order Completed, notices, timeline", async () => {
    const at = new Date(Date.now() + 60_000);
    const o = await order("delivered");
    const p = await payment(o.id, "pending_clearance", { eligibleAt: at });
    const early = await failure(run(async (t) => { const g = await graph(t, o.id); await clearPayment(t, g.order, g.payments[0]!, fin()); }, OFF, new Date(at.getTime() - 1)));
    expect(early.status).toBe(409);
    expect(early.details).toMatchObject({ reason: "invalid_state_transition", entity: "payment", attemptedAction: "clear", blockedBy: "not_yet" });
    expect(await db.payment.count({ where: { id: p.id, ...clearanceEligibleWhere(new Date(at.getTime() - 1)) } })).toBe(0);
    expect(await db.payment.count({ where: { id: p.id, ...clearanceEligibleWhere(at) } })).toBe(1);

    const r = await run(async (t) => { const g = await graph(t, o.id); return clearPayment(t, g.order, g.payments[0]!, fin()); }, OFF, at);
    expect(r).toMatchObject({ receiptRecorded: false, orderSteps: ["payment_cleared", "completed"] });
    expect(await paymentRow(p.id)).toMatchObject({ status: "cleared", clearedById: staff.finance.id });
    expect(await orderRow(o.id)).toMatchObject({ status: "completed" });
    expect(await actions(p.id)).toEqual(["payment.cleared"]);
    expect(await actions(o.id)).toEqual(["order.payment_cleared", "order.completed"]);
    const completed = await db.auditLog.findFirstOrThrow({ where: { entityId: o.id, action: "order.completed" } });
    expect(completed.actorRole).toBe("system");
    expect(completed.metadata).toMatchObject({ triggeredBy: staff.finance.id });
    const timeline = await db.orderEvent.findMany({ where: { orderId: o.id }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
    expect(timeline.map((e) => [e.kind, e.toStatus])).toEqual([
      ["payment_status", null],
      ["status_changed", "payment_cleared"],
      ["status_changed", "completed"],
    ]);
    const notices = await db.notification.findMany({ where: { type: { startsWith: "payment.cleared_" }, data: { path: ["orderId"], equals: o.publicId } } });
    expect(new Set(notices.map((n) => n.type))).toEqual(new Set(["payment.cleared_buyer", "payment.cleared_supplier", "payment.cleared_finance"]));
    // A second clear is 409 (not_pending) and writes nothing.
    const twice = await failure(run(async (t) => { const g = await graph(t, o.id); await clearPayment(t, g.order, g.payments[0]!, fin()); }));
    expect(twice.details).toMatchObject({ blockedBy: "not_pending" });
    expect(await actions(p.id)).toEqual(["payment.cleared"]);
  });

  it("an open dispute or a hold blocks (409 dispute / hold); a non-Finance actor is 403", async () => {
    const o = await order("delivered", { hasOpenDispute: true });
    await payment(o.id, "pending_clearance");
    const e1 = await failure(run(async (t) => { const g = await graph(t, o.id); await clearPayment(t, g.order, g.payments[0]!, fin()); }));
    expect(e1.details).toMatchObject({ blockedBy: "dispute" });
    const o2 = await order("delivered");
    await payment(o2.id, "pending_clearance");
    await run(async (t) => { const g = await graph(t, o2.id); await holdPayment(t, g.order, g.payments[0]!, fin(), { reason: "Hold (fictional)" }); });
    const e2 = await failure(run(async (t) => { const g = await graph(t, o2.id); await clearPayment(t, g.order, g.payments[0]!, fin()); }));
    expect(e2.details).toMatchObject({ blockedBy: "hold" });
    const o3 = await order("delivered");
    const p3 = await payment(o3.id, "pending_clearance");
    const e3 = await failure(run(async (t) => { const g = await graph(t, o3.id); await clearPayment(t, g.order, g.payments[0]!, fin(staff.operations.id, "admin.orders.intervene")); }));
    expect(e3.status).toBe(403);
    expect((await paymentRow(p3.id)).status).toBe("pending_clearance");
  });

  it("one transaction: a failure after the clear rolls back the payment, the order and every audit row", async () => {
    const o = await order("delivered");
    const p = await payment(o.id, "pending_clearance");
    await expect(
      run(async (t) => {
        const g = await graph(t, o.id);
        await clearPayment(t, g.order, g.payments[0]!, fin());
        throw new Error("fault injection");
      }),
    ).rejects.toThrow("fault injection");
    expect((await paymentRow(p.id)).status).toBe("pending_clearance");
    expect((await orderRow(o.id)).status).toBe("delivered");
    expect(await actions(p.id)).toEqual([]);
    expect(await actions(o.id)).toEqual([]);
  });

  it("FF_COMPLETE_ON_SETTLEMENT on (B-12): the order stops at Payment Cleared", async () => {
    const o = await order("delivered");
    await payment(o.id, "pending_clearance");
    const r = await run(async (t) => { const g = await graph(t, o.id); return clearPayment(t, g.order, g.payments[0]!, fin()); }, { FF_COMPLETE_ON_SETTLEMENT: true });
    expect(r.orderSteps).toEqual(["payment_cleared"]);
    expect((await orderRow(o.id)).status).toBe("payment_cleared");
  });

  it("receipt: awaiting → received; pending_clearance without receipt → non-status receipt_recorded; then 409; refund rows", async () => {
    const o = await order("in_transit");
    const p = await payment(o.id, "awaiting", { eligibleAt: null });
    const at = new Date(Date.now() - DAY);
    const r1 = await run(async (t) => { const g = await graph(t, o.id); return recordReceipt(t, g.order, g.payments[0]!, fin(), { receivedAt: at, reference: "TT-778812" }); });
    expect(r1.result).toBe("received");
    expect(await paymentRow(p.id)).toMatchObject({ status: "received", receivedReference: "TT-778812", receivedAmountMinor: 1_050_000n, recordedById: staff.finance.id });
    const again = await failure(run(async (t) => { const g = await graph(t, o.id); await recordReceipt(t, g.order, g.payments[0]!, fin(), { receivedAt: at, reference: "TT-1" }); }));
    expect(again.details).toMatchObject({ entity: "payment", attemptedAction: "record_receipt" });

    const o2 = await order("delivered");
    const p2 = await payment(o2.id, "pending_clearance");
    const r2 = await run(async (t) => { const g = await graph(t, o2.id); return recordReceipt(t, g.order, g.payments[0]!, fin(), { receivedAt: at, reference: "LC-4410" }); });
    expect(r2.result).toBe("receipt_recorded");
    expect(await paymentRow(p2.id)).toMatchObject({ status: "pending_clearance", receivedReference: "LC-4410" });
    expect(await actions(p2.id)).toEqual(["payment.receipt_recorded"]);

    // Refund from a resolved dispute (PAY-08 payment part): partial, then a second refund is 409.
    const d = await openDisputeOn(o2.id);
    await toInvestigating(d.dispute.id);
    await resolve(d.dispute.id);
    const refund = await run(async (t) => {
      const g = await graph(t, o2.id);
      return recordRefund(t, g.order, g.payments[0]!, fin(staff.finance.id, "admin.finance.refund_record"), { dispute: d.dispute, amountMinor: 50_000n, reference: "RF-1001" });
    });
    expect(refund.result).toBe("partially_refunded");
    expect(await paymentRow(p2.id)).toMatchObject({ status: "partially_refunded", refundedAmountMinor: 50_000n, refundDisputeId: d.dispute.id });
    expect((await db.disputeEvent.findMany({ where: { disputeId: d.dispute.id, kind: "refund_recorded" } })).length).toBe(1);
    const second = await failure(run(async (t) => {
      const g = await graph(t, o2.id);
      await recordRefund(t, g.order, g.payments[0]!, fin(staff.finance.id, "admin.finance.refund_record"), { dispute: d.dispute, amountMinor: 1n, reference: "RF-1002" });
    }));
    expect(second.status).toBe(409);
  });
});

// ---- Settlements (ADR-011 item 5, BR-FIN-04, B-15) ----------------------------------------------------------------------
describe("settlement approval: two-person rule above 5,000,000 USD minor", () => {
  async function settlement(netUsdMinor: bigint, paymentIds: { orderId: string; paymentId: string }[] = []) {
    return db.settlement.create({
      data: {
        supplierId,
        periodStart: new Date("2026-11-01"),
        periodEnd: new Date("2026-11-30"),
        grossMinor: netUsdMinor,
        netMinor: netUsdMinor,
        netUsdMinor,
        currency: "USD",
        requiresSecondApproval: netUsdMinor > 5_000_000n,
        createdById: staff.finance.id,
        items: { create: paymentIds.map((x) => ({ orderId: x.orderId, paymentId: x.paymentId, grossMinor: 1_050_000n, netMinor: 1_050_000n })) },
      },
    });
  }
  const approve = (id: string, userId: string) =>
    run(async (t) => { const g = (await lockSettlementGraph(t, id))!; return approveSettlement(t, g.settlement, fin(userId, "admin.finance.settle")); });

  it("exactly 5,000,000 → one approval moves to Processing", async () => {
    const s = await settlement(5_000_000n);
    expect(await approve(s.id, staff.finance.id)).toBe("approved");
    expect(await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "processing", firstApprovedById: staff.finance.id });
    expect(await actions(s.id)).toEqual(["settlement.approved"]);
  });

  it("5,000,001 → first approval stays Scheduled; same user again → 409 second_approver_required; another Finance user → Processing", async () => {
    const s = await settlement(5_000_001n);
    expect(await approve(s.id, staff.finance.id)).toBe("first_approved");
    expect(await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "scheduled", firstApprovedById: staff.finance.id });
    const same = await failure(approve(s.id, staff.finance.id));
    expect(same.status).toBe(409);
    expect(same.details).toMatchObject({ reason: "second_approver_required", entity: "settlement" });
    expect(await approve(s.id, finance2.id)).toBe("approved");
    expect(await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({ status: "processing", secondApprovedById: finance2.id });
    expect(await actions(s.id)).toEqual(["settlement.first_approved", "settlement.approved"]);
    const third = await failure(approve(s.id, staff.super_admin.id));
    expect(third.details).toMatchObject({ reason: "invalid_state_transition", entity: "settlement" });
  });

  it("the stored flag decides, not a recomputation; a non-settle actor is 403", async () => {
    const s = await settlement(4_000_000n);
    await db.settlement.update({ where: { id: s.id }, data: { requiresSecondApproval: true } });
    expect(await approve(s.id, staff.finance.id)).toBe("first_approved");
    const s2 = await settlement(100n);
    const wrong = await failure(run(async (t) => { const g = (await lockSettlementGraph(t, s2.id))!; await approveSettlement(t, g.settlement, fin(staff.finance.id, "admin.finance.clear")); }));
    expect(wrong.status).toBe(403);
  });

  it("mark paid settles every included cleared payment (system actor); a non-cleared payment fails the whole call", async () => {
    const o = await order("completed");
    const p = await payment(o.id, "cleared");
    const s = await settlement(1_050_000n, [{ orderId: o.id, paymentId: p.id }]);
    await approve(s.id, staff.finance.id);
    await run(async (t) => {
      const g = (await lockSettlementGraph(t, s.id))!;
      await moveSettlement(t, g.settlement, { to: "paid", action: "mark_paid", caller: fin(staff.finance.id, "admin.finance.settle"), data: { payoutReference: "BEFTN-99812", paidAt: t.at } });
      await settlePayments(t, g.payments, fin(staff.finance.id, "admin.finance.settle"), g.settlement);
    });
    expect((await paymentRow(p.id)).status).toBe("settled");
    expect((await db.auditLog.findFirstOrThrow({ where: { entityId: p.id, action: "payment.settled" } })).actorRole).toBe("system");

    const o2 = await order("completed");
    const p2 = await payment(o2.id, "settled");
    const s2 = await settlement(1_050_000n, [{ orderId: o2.id, paymentId: p2.id }]);
    await approve(s2.id, staff.finance.id);
    const err = await failure(run(async (t) => {
      const g = (await lockSettlementGraph(t, s2.id))!;
      await moveSettlement(t, g.settlement, { to: "paid", action: "mark_paid", caller: fin(staff.finance.id, "admin.finance.settle"), data: { payoutReference: "BEFTN-1", paidAt: t.at } });
      await settlePayments(t, g.payments, fin(staff.finance.id, "admin.finance.settle"), g.settlement);
    }));
    expect(err.details).toMatchObject({ entity: "payment" });
    expect((await db.settlement.findUniqueOrThrow({ where: { id: s2.id } })).status).toBe("processing");
  });
});

// ---- Dispute and ticket machines (scope §5 M1, M8, M9) -------------------------------------------------------------------
describe("dispute and ticket state services", () => {
  it("M1: a party resume is 409 with FF_DISPUTE_PARTY_RESUME off and moves with it on; staff resume always", async () => {
    const o = await order("delivered");
    const { dispute } = await openDisputeOn(o.id);
    await toInvestigating(dispute.id);
    const toWaiting = () =>
      run(async (t) => { const g = (await lockDisputeGraph(t, dispute.id))!; await moveDispute(t, g.dispute, { to: "waiting_info", action: "request_info", caller: disputesStaff(), data: { infoRequestedFrom: "buyer", infoRequestedAt: t.at } }); });
    await toWaiting();
    const party = (flags: MachineFlags) =>
      run(async (t) => { const g = (await lockDisputeGraph(t, dispute.id))!; await moveDispute(t, g.dispute, { to: "investigating", action: "party_resume", caller: buyerCaller() }); }, flags);
    expect((await failure(party(OFF))).status).toBe(409);
    await party({ FF_DISPUTE_PARTY_RESUME: true });
    expect(await db.dispute.findUniqueOrThrow({ where: { id: dispute.id } })).toMatchObject({ status: "investigating", infoRequestedFrom: null });
    await toWaiting();
    await run(async (t) => { const g = (await lockDisputeGraph(t, dispute.id))!; await moveDispute(t, g.dispute, { to: "investigating", action: "resume", caller: disputesStaff() }); });
    expect((await db.dispute.findUniqueOrThrow({ where: { id: dispute.id } })).status).toBe("investigating");
  });

  async function ticket(o: { priority?: "low" | "medium" | "high" | "urgent"; status?: "open" | "assigned"; resolutionDue?: Date } = {}) {
    return db.ticket.create({
      data: {
        requesterId: aOwner.id,
        companyKind: "buyer",
        buyerCompanyId: buyerA.id,
        category: "order",
        subject: `Ticket ${RUN}`,
        priority: o.priority ?? "high",
        status: o.status ?? "assigned",
        assigneeId: (o.status ?? "assigned") === "assigned" ? staff.support.id : null,
        firstResponseDue: new Date(Date.now() + 3_600_000),
        resolutionDue: o.resolutionDue ?? new Date(Date.now() + DAY),
      },
    });
  }

  it("BR-TKT-03: Pending pauses; resume pushes the resolution due time by the paused time (hour target); audit + timeline", async () => {
    const due = new Date("2030-01-07T12:00:00.000Z");
    const tk = await ticket({ priority: "high", resolutionDue: due });
    const t0 = new Date("2030-01-06T10:00:00.000Z");
    await run(async (t) => { const [x] = await lockTickets(t, [tk.id]); await moveTicket(t, x!, { to: "pending", action: "set_pending", caller: supportCaller("support.tickets.work") }); }, OFF, t0);
    expect(await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).toMatchObject({ status: "pending", slaPausedAt: t0 });
    const t1 = new Date(t0.getTime() + 2 * 3_600_000);
    await run(async (t) => { const [x] = await lockTickets(t, [tk.id]); await moveTicket(t, x!, { to: "assigned", action: "resume", caller: supportCaller("support.tickets.work") }); }, OFF, t1);
    const after = await db.ticket.findUniqueOrThrow({ where: { id: tk.id } });
    expect(after).toMatchObject({ status: "assigned", slaPausedAt: null, slaPausedMs: 7_200_000n });
    expect(after.resolutionDue!.getTime()).toBe(due.getTime() + 2 * 3_600_000);
    expect(await actions(tk.id)).toEqual(["ticket.pending", "ticket.resumed"]);
    expect((await db.ticketEvent.findMany({ where: { ticketId: tk.id } })).map((e) => e.toStatus).sort()).toEqual(["assigned", "pending"]);
    // Resolve needs a type and summary (CHECK); the work key resolves, the manage key closes.
    await run(async (t) => { const [x] = await lockTickets(t, [tk.id]); await moveTicket(t, x!, { to: "resolved", action: "resolve", caller: supportCaller("support.tickets.work"), data: { resolutionType: "answered", resolutionSummary: "Answered (fictional)." } }); });
    expect((await db.ticket.findUniqueOrThrow({ where: { id: tk.id } })).status).toBe("resolved");
  });

  it("M9: merge closes the source as duplicate into the target (both locked); an illegal target is 409", async () => {
    const a1 = await ticket();
    const b1 = await ticket();
    await run(async (t) => {
      const locked = await lockTickets(t, [a1.id, b1.id]);
      await mergeTicket(t, locked.find((x) => x.id === a1.id)!, locked.find((x) => x.id === b1.id)!, supportCaller());
    });
    expect(await db.ticket.findUniqueOrThrow({ where: { id: a1.id } })).toMatchObject({ status: "closed", mergedIntoId: b1.id, resolutionType: "duplicate" });
    expect(await actions(a1.id)).toEqual(["ticket.merged"]);
    const err = await failure(run(async (t) => {
      const locked = await lockTickets(t, [a1.id, b1.id]);
      await mergeTicket(t, locked.find((x) => x.id === b1.id)!, locked.find((x) => x.id === a1.id)!, supportCaller());
    }));
    expect(err.status).toBe(409);
  });
});

// ---- UPL-05 per M5 purpose (ADR-009 item 3 as amended by T5-06; D15) -----------------------------------------------------
const read = (jar: Jar, id: string) => call(content, `/api/v1/uploads/${id}/content`, { jar, params: { uploadId: id } });
async function privateFile(purpose: string, ownerId: string, company: { kind: "buyer" | "supplier"; id: string } | null, attached?: { type: string; id: string }) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${purpose}/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: `file-${RUN}.pdf`,
      purpose,
      status: attached ? "attached" : "ready",
      ownerId,
      companyKind: company?.kind ?? null,
      companyId: company?.id ?? null,
      attachedType: attached?.type ?? null,
      attachedId: attached?.id ?? null,
    },
  });
}
async function expectRead(m: Member, id: string, ok: boolean, label: string) {
  const before = await db.auditLog.count({ where: { entityId: id, action: "upload.accessed" } });
  const res = await read(m.jar, id);
  expect(res.status, label).toBe(ok ? 302 : 404);
  expect(await db.auditLog.count({ where: { entityId: id, action: "upload.accessed" } }), `${label} audit`).toBe(before + (ok ? 1 : 0));
}

describe("UPL-05 M5 purposes", () => {
  it("dispute_evidence: both parties with their dispute key and admin.disputes.view staff read; buyer viewer, other companies, finance 404", async () => {
    const o = await order("delivered");
    const { dispute } = await openDisputeOn(o.id);
    const f = await privateFile("dispute_evidence", sup.owner.id, { kind: "supplier", id: supplierId });
    const ev = await db.evidence.create({ data: { disputeId: dispute.id, uploadedById: sup.owner.id, fileObjectId: f.id } });
    await db.fileObject.update({ where: { id: f.id }, data: { status: "attached", attachedType: "Evidence", attachedId: ev.id } });
    await expectRead(aOwner, f.id, true, "buyer owner (party)");
    await expectRead(sup.sales, f.id, true, "supplier sales (supplier.disputes.view)");
    await expectRead(staff.disputes, f.id, true, "disputes staff");
    await expectRead(staff.support, f.id, true, "support (admin.disputes.view)");
    await expectRead(aViewer, f.id, false, "buyer viewer");
    await expectRead(bOwner, f.id, false, "buyer B");
    await expectRead(s2Owner, f.id, false, "supplier S2");
    await expectRead(staff.moderator, f.id, false, "moderator");
    // A file attached as `Dispute` must be listed on an evidence row of that dispute.
    const loose = await privateFile("dispute_evidence", aOwner.id, { kind: "buyer", id: buyerA.id }, { type: "Dispute", id: dispute.id });
    await expectRead(sup.owner, loose.id, false, "unlisted dispute file");
    // Internal-note attachments are staff-only.
    const nf = await privateFile("dispute_evidence", staff.disputes.id, null);
    const m = await db.message.create({ data: { threadType: "dispute", threadId: dispute.id, senderId: staff.disputes.id, body: "Internal (fictional)", isInternal: true, attachmentFileIds: [nf.id] } });
    await db.fileObject.update({ where: { id: nf.id }, data: { status: "attached", attachedType: "Message", attachedId: m.id } });
    await expectRead(staff.super_admin, nf.id, true, "staff internal file");
    await expectRead(aOwner, nf.id, false, "party internal file");
  });

  it("invoice_document: buyer and supplier finance viewers of the order and admin.finance.view read; others 404", async () => {
    const o = await order("delivered");
    const f = await privateFile("invoice_document", staff.finance.id, null);
    const inv = await db.invoice.create({ data: { orderId: o.id, type: "commercial", number: `CI-${RUN}`, amountMinor: 1_050_000n, currency: "USD", fileObjectId: f.id, issuedAt: new Date(), issuedById: staff.finance.id } });
    await db.fileObject.update({ where: { id: f.id }, data: { status: "attached", attachedType: "Invoice", attachedId: inv.id } });
    await expectRead(aOwner, f.id, true, "buyer owner");
    await expectRead(aViewer, f.id, true, "buyer viewer (buyer.finance.view)");
    await expectRead(sup.finance, f.id, true, "supplier finance");
    await expectRead(staff.finance, f.id, true, "finance staff (uploader)");
    await expectRead(staff.super_admin, f.id, true, "super admin");
    await expectRead(sup.sales, f.id, false, "supplier sales (no supplier.finance.view)");
    await expectRead(bOwner, f.id, false, "buyer B");
    await expectRead(s2Owner, f.id, false, "supplier S2");
    await expectRead(staff.disputes, f.id, false, "disputes staff (no admin.finance.view)");
    await expectRead(staff.support, f.id, false, "support");
  });

  it("ticket_attachment: the requester and in-scope staff read; another user and an out-of-scope moderator 404; internal-note files staff-only", async () => {
    const tk = await db.ticket.create({ data: { requesterId: aOwner.id, companyKind: "buyer", buyerCompanyId: buyerA.id, category: "order", subject: `Upload ${RUN}` } });
    const f = await privateFile("ticket_attachment", aOwner.id, null, { type: "Ticket", id: tk.id });
    await db.ticketMessage.create({ data: { ticketId: tk.id, senderId: aOwner.id, body: "Packing list attached (fictional).", attachmentFileIds: [f.id] } });
    await expectRead(aOwner, f.id, true, "requester");
    await expectRead(staff.support, f.id, true, "support");
    await expectRead(staff.operations, f.id, true, "operations (support.tickets.view)");
    await expectRead(staff.moderator, f.id, false, "moderator outside Product listing");
    await expectRead(aViewer, f.id, false, "requester's teammate");
    await expectRead(bOwner, f.id, false, "another company");
    const nf = await privateFile("ticket_attachment", staff.support.id, null, { type: "Ticket", id: tk.id });
    await db.ticketMessage.create({ data: { ticketId: tk.id, senderId: staff.support.id, body: "Internal note (fictional).", isInternal: true, attachmentFileIds: [nf.id] } });
    await expectRead(staff.operations, nf.id, true, "staff internal file");
    await expectRead(aOwner, nf.id, false, "requester internal file");
    // Moderators read product-listing tickets (scoped key).
    const pl = await db.ticket.create({ data: { requesterId: aOwner.id, companyKind: "buyer", buyerCompanyId: buyerA.id, category: "product_listing", subject: `Listing ${RUN}` } });
    const pf = await privateFile("ticket_attachment", aOwner.id, null, { type: "Ticket", id: pl.id });
    await db.ticketMessage.create({ data: { ticketId: pl.id, senderId: aOwner.id, body: "Listing issue (fictional).", attachmentFileIds: [pf.id] } });
    await expectRead(staff.moderator, pf.id, true, "moderator in scope");
  });

  it("ticket_attachment: staff of a team the ticket is escalated to read it (TKT-15, T5-13); other teams' escalations don't count", async () => {
    const ver = await staffWith2fa(["verification"], `m5-ver-${token().slice(0, 5)}`);
    const tk = await db.ticket.create({ data: { requesterId: aOwner.id, companyKind: "buyer", buyerCompanyId: buyerA.id, category: "order", subject: `Escalated ${RUN}` } });
    const f = await privateFile("ticket_attachment", aOwner.id, null, { type: "Ticket", id: tk.id });
    await db.ticketMessage.create({ data: { ticketId: tk.id, senderId: aOwner.id, body: "Trade licence copy (fictional).", attachmentFileIds: [f.id] } });
    await expectRead(ver, f.id, false, "verification outside its category, no escalation");
    await db.ticketEscalation.create({ data: { ticketId: tk.id, targetTeam: "finance", reason: "Payout question (fictional)." } });
    await expectRead(ver, f.id, false, "verification, escalation to another team");
    await db.ticketEscalation.create({ data: { ticketId: tk.id, targetTeam: "verification", reason: "Licence check (fictional)." } });
    await expectRead(ver, f.id, true, "verification, ticket escalated to its team");
    await expectRead(staff.moderator, f.id, false, "moderator still out of scope");
  });
});

// ---- Masking, impersonation, custom roles (D13, ADR-011 items 9–11) ------------------------------------------------------
describe("masking under impersonation, refused writes, custom roles", () => {
  it("D13: Support viewing as a supplier Finance user stays masked; Super Admin viewing as the same user sees amounts", async () => {
    const o = { buyerCompanyId: buyerA.id, supplierId };
    const direct = await ctxOf(sup.finance.jar);
    expect(mayViewFinanceAmounts(direct, o)).toBe(true);
    for (const [who, expected] of [["support", false], ["super_admin", true]] as const) {
      const viewer = await staffWith2fa([who], `m5-imp-${who}-${token().slice(0, 5)}`);
      const started = await call(startImp, "/api/v1/admin/impersonation", { jar: viewer.jar, body: { targetUserId: sup.finance.id, reason: `Fictional case ${RUN}` } });
      expect(started.status).toBe(201);
      const ctx = await ctxOf(viewer.jar);
      expect(ctx.impersonation).toBeTruthy();
      expect(mayViewFinanceAmounts(ctx, o), who).toBe(expected);
      expect(mayViewStaffFinanceAmounts(ctx), who).toBe(false); // the overlay holds no staff key
    }
    const fin = await ctxOf(staff.finance.jar);
    expect(maskAuditAmounts(fin, { amountMinor: 5 }).masked).toBe(false);
    const ops = await ctxOf(staff.operations.jar);
    expect(maskAuditAmounts(ops, { status: "cleared", amountMinor: 5, nested: { refundAmountMinor: 1 } })).toEqual({
      value: { status: "cleared", amountMinor: null, nested: { refundAmountMinor: null } },
      masked: true,
    });
  });

  it("a refused write during impersonation is 403 and writes impersonation.write_refused (staff actor, no body)", async () => {
    const o = await order("pending_supplier_acceptance");
    const viewer = await staffWith2fa(["support"], `m5-imp-w-${token().slice(0, 5)}`);
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: viewer.jar, body: { targetUserId: aOwner.id, reason: `Fictional case ${RUN}` } });
    expect(started.status).toBe(201);
    const impId = (await db.impersonationSession.findFirstOrThrow({ where: { staffId: viewer.id, endedAt: null } })).id;
    const res = await call(cancelOrderRoute, `/api/v1/buyer/orders/${o.publicId}/cancel`, { jar: viewer.jar, method: "POST", params: { orderId: o.publicId }, body: { reason: "Should be refused (fictional)" } });
    expect(res.status).toBe(403);
    const row = await db.auditLog.findFirstOrThrow({ where: { entityId: impId, action: "impersonation.write_refused" } });
    expect(row.actorId).toBe(viewer.id);
    expect(row.metadata).toMatchObject({ impersonationId: impId, viewingAsUserId: aOwner.id, method: "POST", path: `/api/v1/buyer/orders/${o.publicId}/cancel` });
    expect(JSON.stringify(row.metadata)).not.toContain("Should be refused");
    expect((await orderRow(o.id)).status).toBe("pending_supplier_acceptance");
  });

  it("BR-ADM-04: a custom role adds its staff keys to the session principal; refused keys never grant", async () => {
    const role = await db.customRole.create({
      data: { name: `Finance readers ${RUN}`, permissions: { create: [{ permissionKey: "admin.finance.view" }, { permissionKey: "admin.finance.export" }] } },
    });
    const ops = await staffWith2fa(["operations"], `m5-custom-${token().slice(0, 5)}`);
    expect((await ctxOf(ops.jar)).principal.customPermissions ?? []).toEqual([]);
    await db.customRoleAssignment.create({ data: { userId: ops.id, customRoleId: role.id, grantedById: staff.super_admin.id } });
    const ctx = await ctxOf(ops.jar);
    expect([...(ctx.principal.customPermissions ?? [])].sort()).toEqual(["admin.finance.export", "admin.finance.view"]);
    const { can } = await import("@tenzen/shared");
    expect(can(ctx.principal, "admin.finance.view")).toBe(true);
    expect(can(ctx.principal, "admin.finance.clear")).toBe(false);
    // A non-staff user never gets custom keys.
    await db.customRoleAssignment.create({ data: { userId: aOwner.id, customRoleId: role.id } });
    expect((await ctxOf(aOwner.jar)).principal.customPermissions).toEqual([]);
  });

  it("applyDisputeOpened refuses a view-as caller before writing", async () => {
    const o = await order("delivered");
    const p = await payment(o.id, "pending_clearance");
    const err = await failure(run(async (t) => {
      const g = await graph(t, o.id);
      await applyDisputeOpened(t, g.order, g.payments, { ...buyerCaller(), impersonation: { id: randomUUID() } }, { publicId: "DSP-1" });
    }));
    expect(err.status).toBe(403);
    expect((await paymentRow(p.id)).status).toBe("pending_clearance");
    expect((await orderRow(o.id)).hasOpenDispute).toBe(false);
  });
});
