// D-31 finance rules (approved defaults of docs/BLOCKERS.md B-13, B-17, B-18, B-19, B-97, B-106, B-107) against the real
// route handlers and database; every response is parsed with the strict shared contract schemas.
// - B-106 (no flag): the second approver of a settlement above $50,000 must hold the Finance system role (STL-04).
// - B-107 (no flag): PAY-08 refuses a refund while the payment's settlement is Failed.
// - B-17 FF_PLATFORM_FEE: SET-02 fees.platform_fee_percent (Super Admin / Finance, audited); STL-02 / PAY-09 fee from it;
//   0 % keeps every total unchanged.
// - B-13 FF_PAYMENT_INSTALMENTS: PAY-10 split, full receipts, Pending Clearance only when every row is received and the
//   delivery confirmed, PAY-05 clears the rows together, STL-02 settles them together, ORD-06 `instalments`.
// - B-97 FF_REFUND_OUTCOMES: partial-refund remainder resumes and settles, full refund completes the order, PAY-11 close.
// - B-19 FF_PAYMENT_RECEIPTS: `payment_receipt` uploads, INV-10, reads by the buyer's finance viewers and Finance staff.
// - B-18 FF_BANK_RECONCILIATION: STL-11/12 adjustments, STL-13…16 import and manual matching, STL-08 columns, SFIN-06.
// Flags are switched with withFlag (restores the earlier row).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  adminPaymentDetailSchema,
  adminPaymentSchema,
  adminSettlementSchema,
  bankLinePageSchema,
  bankLineSchema,
  bankStatementImportSchema,
  buyerOrderSchema,
  financeExceptionPageSchema,
  ledgerAdjustmentPageSchema,
  ledgerAdjustmentSchema,
  paymentReceiptSchema,
  settingsSectionViewSchema,
  supplierLedgerPageSchema,
} from "@tenzen/shared";
import { GET as detailRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/route";
import { POST as clearRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/clear/route";
import { POST as receiptRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/record-received/route";
import { POST as refundRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/record-refund/route";
import { POST as instalmentRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/instalments/route";
import { POST as closeRoute } from "../../apps/web/src/app/api/v1/admin/finance/payments/[paymentId]/close/route";
import { POST as createSettlementRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/route";
import { GET as settlementRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/route";
import { POST as approveRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/approve/route";
import { POST as paidRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/mark-paid/route";
import { POST as failedRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/mark-failed/route";
import { POST as reconcileRoute } from "../../apps/web/src/app/api/v1/admin/finance/settlements/[settlementId]/reconcile/route";
import { GET as exceptionsRoute } from "../../apps/web/src/app/api/v1/admin/finance/exceptions/route";
import { GET as adjListRoute, POST as adjPostRoute } from "../../apps/web/src/app/api/v1/admin/finance/adjustments/route";
import { POST as importRoute } from "../../apps/web/src/app/api/v1/admin/finance/bank-statements/route";
import { GET as linesRoute } from "../../apps/web/src/app/api/v1/admin/finance/bank-lines/route";
import { POST as matchRoute } from "../../apps/web/src/app/api/v1/admin/finance/bank-lines/[lineId]/match/route";
import { POST as unmatchRoute } from "../../apps/web/src/app/api/v1/admin/finance/bank-lines/[lineId]/unmatch/route";
import { GET as ledgerRoute } from "../../apps/web/src/app/api/v1/supplier/finance/ledger/route";
import { GET as sectionGet, PUT as sectionPut } from "../../apps/web/src/app/api/v1/admin/settings/[section]/route";
import { GET as buyerOrderRoute } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/route";
import { POST as confirmRoute } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/confirm-delivery/route";
import { POST as receiptsCreate } from "../../apps/web/src/app/api/v1/buyer/payment-receipts/route";
import { POST as createIntent } from "../../apps/web/src/app/api/v1/uploads/route";
import { PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { platformFeeMinor } from "../../apps/web/src/server/services/platform-settings";
import { parseBankStatement, parseStatementAmount } from "../../apps/web/src/server/services/finance/reconciliation";
import { call, db, json, type Jar } from "./_helpers";
import { staffWith2fa } from "./_staff";
import {
  DAY,
  auditOf,
  bankAccount,
  clearedPayment,
  get,
  makeOrder,
  makePayment,
  makeWorld,
  resolvedDispute,
  send,
  supplierCo,
  supplierMember,
  type World,
} from "./_finance";
import { withFlag } from "./_verification";

let w: World;
let superAdmin2: Awaited<ReturnType<typeof staffWith2fa>>;
beforeAll(async () => {
  w = await makeWorld();
  await bankAccount(w.s1.id, "4417");
  superAdmin2 = await staffWith2fa(["super_admin"], `d31-sa2-${randomUUID().slice(0, 6)}`);
});
afterEach(() => resetFlagCache());
afterAll(async () => {
  await db.systemSetting.deleteMany({ where: { key: "fees.platform_fee_percent" } });
  await db.$disconnect();
});

const P = (id: string, action = "") => `/api/v1/admin/finance/payments/${id}${action ? `/${action}` : ""}`;
const pp = (id: string) => ({ paymentId: id });
const S = (id: string, action = "") => `/api/v1/admin/finance/settlements/${id}${action ? `/${action}` : ""}`;
const sp = (id: string) => ({ settlementId: id });
const createSettlement = (jar: Jar, supplierId: string, paymentIds: string[]) =>
  send(createSettlementRoute, jar, "/api/v1/admin/finance/settlements", {}, { supplierId, paymentIds });
const settlementOf = async (r: Response) => {
  const body = await json(r);
  expect(r.status < 300, JSON.stringify(body)).toBe(true);
  return adminSettlementSchema.parse(body);
};
const detail = async (id: string, jar = w.staff.finance.jar) => adminPaymentDetailSchema.parse(await json(await get(detailRoute, jar, P(id), pp(id))));
const receive = (id: string, body: Record<string, unknown> = {}) =>
  send(receiptRoute, w.staff.finance.jar, P(id, "record-received"), pp(id), { receivedAt: new Date(Date.now() - DAY).toISOString(), reference: "SWIFT-D31-1", ...body });

/** A fresh supplier with a payout account (FF_SETTLEMENT_GUARDS needs one; batches stay per supplier). */
async function freshSupplier() {
  const s = await supplierCo();
  await bankAccount(s.id, "7781");
  return s;
}

// ---- B-106 ---------------------------------------------------------------------------------------------------------
describe("B-106: the second settlement approver must hold the Finance role (STL-04)", () => {
  it("Super Admin approves first; a second Super Admin → 409 finance_approver_required; a Finance user → Processing", async () => {
    const sup = await freshSupplier();
    const { payment } = await clearedPayment(w, { supplier: sup.id, amount: 5_000_001n });
    const s = await settlementOf(await createSettlement(w.staff.super_admin.jar, sup.publicId, [payment.id]));
    expect(s.requiresSecondApproval).toBe(true);
    const first = await settlementOf(await send(approveRoute, w.staff.super_admin.jar, S(s.id, "approve"), sp(s.id), {}));
    expect(first).toMatchObject({ status: "scheduled", firstApprovedBy: { id: w.staff.super_admin.id } });
    // The detail offers Approve only to a Finance user who did not approve first.
    expect((await settlementOf(await get(settlementRoute, superAdmin2.jar, S(s.id), sp(s.id)))).actions.approve).toBe(false);
    expect((await settlementOf(await get(settlementRoute, w.staff.finance.jar, S(s.id), sp(s.id)))).actions.approve).toBe(true);
    const sa2 = await send(approveRoute, superAdmin2.jar, S(s.id, "approve"), sp(s.id), {});
    expect(sa2.status).toBe(409);
    expect((await json(sa2)).error.details).toMatchObject({ reason: "finance_approver_required", entity: "settlement" });
    const ok = await settlementOf(await send(approveRoute, w.staff.finance.jar, S(s.id, "approve"), sp(s.id), {}));
    expect(ok).toMatchObject({ status: "processing", secondApprovedBy: { id: w.staff.finance.id } });
  });

  it("at or below $50,000 one approval by any admin.finance.settle holder still moves to Processing", async () => {
    const sup = await freshSupplier();
    const { payment } = await clearedPayment(w, { supplier: sup.id, amount: 5_000_000n });
    const s = await settlementOf(await createSettlement(w.staff.finance.jar, sup.publicId, [payment.id]));
    expect((await settlementOf(await send(approveRoute, w.staff.super_admin.jar, S(s.id, "approve"), sp(s.id), {}))).status).toBe("processing");
  });
});

// ---- B-107 ---------------------------------------------------------------------------------------------------------
describe("B-107: no refund while the payment's settlement is Failed (PAY-08)", () => {
  it("Failed batch → 409 invalid_state_transition entity settlement; nothing written", async () => {
    const sup = await freshSupplier();
    const { order, payment } = await clearedPayment(w, { supplier: sup.id });
    const s = await settlementOf(await createSettlement(w.staff.finance.jar, sup.publicId, [payment.id]));
    await send(approveRoute, w.staff.finance.jar, S(s.id, "approve"), sp(s.id), {});
    expect((await send(failedRoute, w.staff.finance.jar, S(s.id, "mark-failed"), sp(s.id), { reason: "Returned by bank (fictional)" })).status).toBe(200);
    const d = await resolvedDispute(w, order.id);
    const r = await send(refundRoute, w.staff.finance.jar, P(payment.id, "record-refund"), pp(payment.id), { disputeId: d.publicId, amountMinor: 100_000, reference: "RF-D31-1" });
    expect(r.status).toBe(409);
    expect((await json(r)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "settlement", currentStatus: "failed", settlementId: s.id });
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("cleared");
  });
});

// ---- B-17 ----------------------------------------------------------------------------------------------------------
describe("B-17 FF_PLATFORM_FEE: the fee setting and the fee lines", () => {
  const sec = { path: "/api/v1/admin/settings/fees", params: { section: "fees" } };
  const write = (jar: Jar, value: unknown) => call(sectionPut, sec.path, { method: "PUT", jar, params: sec.params, body: { values: [{ key: "fees.platform_fee_percent", value }] } });
  const feeValue = async (jar: Jar) =>
    settingsSectionViewSchema.parse(await json(await call(sectionGet, sec.path, { jar, params: sec.params }))).values.find((v) => v.key === "fees.platform_fee_percent")!;

  it("off: fixed 0 %, SET-02 refuses (422 read_only), fees stay 0", async () => {
    await withFlag("FF_PLATFORM_FEE", false, async () => {
      expect(await feeValue(w.staff.finance.jar)).toMatchObject({ value: 0, editable: false, flag: "FF_PLATFORM_FEE" });
      const r = await write(w.staff.finance.jar, 2);
      expect(r.status).toBe(422);
      expect((await json(r)).error.details.reason).toBe("read_only");
    });
  });

  it("on: 0 % by default (totals unchanged), Finance and Super Admin edit it (audited), Operations may not; STL-02 / PAY-09 apply it", async () => {
    await withFlag("FF_PLATFORM_FEE", true, async () => {
      expect(await feeValue(w.staff.finance.jar)).toMatchObject({ value: 0, editable: true });
      const sup = await freshSupplier();
      const zero = await clearedPayment(w, { supplier: sup.id, amount: 1_000_000n });
      const s0 = await settlementOf(await createSettlement(w.staff.finance.jar, sup.publicId, [zero.payment.id]));
      expect(s0).toMatchObject({ gross: { amountMinor: 1_000_000 }, fees: { amountMinor: 0 }, net: { amountMinor: 1_000_000 } });
      expect((await detail(zero.payment.id)).fees).toEqual({ platformFee: { amountMinor: 0, currency: "USD" }, platformFeePercent: "0" });

      expect((await write(w.staff.operations.jar, 1)).status).toBe(403);
      expect((await write(w.staff.finance.jar, 2.555)).status).toBe(422);
      expect((await write(w.staff.finance.jar, 101)).status).toBe(422);
      const ok = await write(w.staff.finance.jar, 2.5);
      expect(ok.status).toBe(200);
      const row = await db.systemSetting.findUniqueOrThrow({ where: { key: "fees.platform_fee_percent" } });
      expect(await db.auditLog.count({ where: { entityId: row.id, action: "system_setting.updated" } })).toBe(1);
      expect((await write(w.staff.super_admin.jar, 2.5)).status).toBe(200);

      const fee = await clearedPayment(w, { supplier: sup.id, amount: 1_000_001n });
      const s1 = await settlementOf(await createSettlement(w.staff.finance.jar, sup.publicId, [fee.payment.id]));
      // 2.5 % of 1,000,001 = 25,000.025 → 25,000 (half up).
      expect(s1).toMatchObject({ gross: { amountMinor: 1_000_001 }, fees: { amountMinor: 25_000 }, net: { amountMinor: 975_001 } });
      expect(s1.items[0]).toMatchObject({ fee: { amountMinor: 25_000 }, net: { amountMinor: 975_001 } });
      expect((await detail(fee.payment.id)).fees).toEqual({ platformFee: { amountMinor: 25_000, currency: "USD" }, platformFeePercent: "2.5" });
      expect((await write(w.staff.finance.jar, 0)).status).toBe(200);
    });
  });

  it("fee arithmetic: half up, 0 bps or 0 gross → 0", () => {
    expect(platformFeeMinor(1_000_001n, 250n)).toBe(25_000n);
    expect(platformFeeMinor(200n, 250n)).toBe(5n);
    expect(platformFeeMinor(20n, 250n)).toBe(1n); // 0.5 → 1
    expect(platformFeeMinor(1_000_000n, 0n)).toBe(0n);
    expect(platformFeeMinor(0n, 250n)).toBe(0n);
  });
});

// ---- B-13 ----------------------------------------------------------------------------------------------------------
describe("B-13 FF_PAYMENT_INSTALMENTS: instalment rows (PAY-10) through clearance and settlement", () => {
  it("off: PAY-10 is 404", async () => {
    await withFlag("FF_PAYMENT_INSTALMENTS", false, async () => {
      const o = await makeOrder(w, "processing");
      const p = await makePayment(o.id, "awaiting", { eligibleAt: null });
      expect((await send(instalmentRoute, w.staff.finance.jar, P(p.id, "instalments"), pp(p.id), { amountMinor: 1, label: "Balance" })).status).toBe(404);
    });
  });

  it("on: split 30 / 70, full receipts, Pending Clearance after both receipts and the confirmation, clear together, settle together", async () => {
    await withFlag("FF_PAYMENT_INSTALMENTS", true, async () => {
      const sup = await freshSupplier();
      const order = await makeOrder(w, "in_transit", { supplier: sup.id, total: 1_560_000n });
      const advance = await makePayment(order.id, "awaiting", { amount: 1_560_000n, eligibleAt: null });

      // Validation and state rules.
      expect((await send(instalmentRoute, w.staff.finance.jar, P(advance.id, "instalments"), pp(advance.id), { amountMinor: 1_560_000, label: "Balance (70%)" })).status).toBe(422);
      expect((await send(instalmentRoute, w.staff.operations.jar, P(advance.id, "instalments"), pp(advance.id), { amountMinor: 1, label: "x" })).status).toBe(403);
      const split = await send(instalmentRoute, w.staff.finance.jar, P(advance.id, "instalments"), pp(advance.id), {
        amountMinor: 1_092_000,
        label: "Balance (70%)",
        sourceLabel: "Advance (30%)",
      });
      expect(split.status).toBe(201);
      const balance = adminPaymentSchema.parse(await json(split));
      expect(balance).toMatchObject({ status: "awaiting", createdReason: "instalment", label: "Balance (70%)", amount: { amountMinor: 1_092_000 } });
      expect(await db.payment.findUniqueOrThrow({ where: { id: advance.id } })).toMatchObject({ amountMinor: 468_000n, label: "Advance (30%)" });
      expect(await auditOf(balance.id)).toEqual(["payment.instalment_added"]);
      expect(await auditOf(advance.id)).toEqual(["payment.instalment_added"]);

      // ORD-06 shows both rows to the buyer (WF-026).
      const view = buyerOrderSchema.parse(await json(await get(buyerOrderRoute, w.aOwner.jar, `/api/v1/buyer/orders/${order.publicId}`, { orderId: order.publicId })));
      expect(view.instalments?.map((i) => [i.label, i.amount?.amountMinor, i.status])).toEqual([
        ["Advance (30%)", 468_000, "awaiting"],
        ["Balance (70%)", 1_092_000, "awaiting"],
      ]);

      // A part receipt is refused with instalments on; the advance is received in full.
      const part = await receive(advance.id, { amountMinor: 100_000 });
      expect(part.status).toBe(422);
      expect((await json(part)).error.details.issues[0].code).toBe("partial_receipt");
      expect((await receive(advance.id)).status).toBe(200);

      // Delivery confirmed with the balance still awaiting: nothing moves to Pending Clearance.
      const c = await send(confirmRoute, w.aOwner.jar, `/api/v1/buyer/orders/${order.publicId}/confirm-delivery`, { orderId: order.publicId }, { condition: "good" });
      expect(c.status).toBe(200);
      expect((await db.payment.findUniqueOrThrow({ where: { id: advance.id } })).status).toBe("received");
      const confirmedAt = (await db.order.findUniqueOrThrow({ where: { id: order.id } })).deliveryConfirmedAt!;

      // The last full receipt moves both rows, eligible 3 days after the confirmation.
      expect((await receive(balance.id)).status).toBe(200);
      for (const id of [advance.id, balance.id]) {
        const row = await db.payment.findUniqueOrThrow({ where: { id } });
        expect(row.status).toBe("pending_clearance");
        expect(row.clearanceEligibleAt?.getTime()).toBe(confirmedAt.getTime() + 3 * DAY);
      }
      expect(await auditOf(balance.id)).toEqual(["payment.instalment_added", "payment.received", "payment.pending_clearance"]);

      // Clearance: both rows clear together once eligible.
      await db.payment.updateMany({ where: { id: { in: [advance.id, balance.id] } }, data: { clearanceEligibleAt: new Date(Date.now() - DAY) } });
      expect((await send(clearRoute, w.staff.finance.jar, P(advance.id, "clear"), pp(advance.id), {})).status).toBe(200);
      expect((await db.payment.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "asc" } })).map((r) => r.status)).toEqual(["cleared", "cleared"]);

      // Settlement: one row alone → 422 instalments_incomplete; both rows → one batch with the order total.
      const lone = await createSettlement(w.staff.finance.jar, sup.publicId, [advance.id]);
      expect(lone.status).toBe(422);
      expect((await json(lone)).error.details.issues.map((i: { code: string }) => i.code)).toContain("instalments_incomplete");
      const both = await settlementOf(await createSettlement(w.staff.finance.jar, sup.publicId, [advance.id, balance.id]));
      expect(both).toMatchObject({ gross: { amountMinor: 1_560_000 }, paymentCount: 2 });
    });
  });

  it("on: an Awaiting order_accepted row with delivery already confirmed moves on its full receipt (single row)", async () => {
    await withFlag("FF_PAYMENT_INSTALMENTS", true, async () => {
      const order = await makeOrder(w, "delivered");
      const p = await makePayment(order.id, "awaiting", { eligibleAt: null });
      expect((await receive(p.id)).status).toBe(200);
      expect((await db.payment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("pending_clearance");
    });
  });
});

// ---- B-97 ----------------------------------------------------------------------------------------------------------
describe("B-97 FF_REFUND_OUTCOMES: refund and cancellation outcomes", () => {
  it("on: a partial refund returns the remainder to Pending Clearance; it clears and settles amount − refunded", async () => {
    await withFlag("FF_REFUND_OUTCOMES", true, async () => {
      const sup = await freshSupplier();
      const order = await makeOrder(w, "delivered", { supplier: sup.id });
      const p = await makePayment(order.id, "pending_clearance", { receivedAt: new Date(Date.now() - 6 * DAY) });
      const d = await resolvedDispute(w, order.id, { refund: 200_000n });
      const r = await send(refundRoute, w.staff.finance.jar, P(p.id, "record-refund"), pp(p.id), { disputeId: d.publicId, amountMinor: 200_000, reference: "RF-D31-2" });
      expect(r.status).toBe(200);
      expect(adminPaymentSchema.parse(await json(r))).toMatchObject({ status: "pending_clearance", refundedAmount: { amountMinor: 200_000 } });
      expect(await auditOf(p.id)).toEqual(["payment.partially_refunded", "payment.refund_remainder_resumed"]);
      expect((await send(clearRoute, w.staff.finance.jar, P(p.id, "clear"), pp(p.id), {})).status).toBe(200);
      const s = await settlementOf(await createSettlement(w.staff.finance.jar, sup.publicId, [p.id]));
      expect(s).toMatchObject({ gross: { amountMinor: 850_000 }, net: { amountMinor: 850_000 } });
    });
  });

  it("on: a full refund moves a Delivered order to Completed without clearance; off: the order keeps its status", async () => {
    for (const on of [true, false]) {
      await withFlag("FF_REFUND_OUTCOMES", on, async () => {
        const order = await makeOrder(w, "delivered");
        const p = await makePayment(order.id, "pending_clearance", { receivedAt: new Date(Date.now() - 6 * DAY) });
        const d = await resolvedDispute(w, order.id, { decision: "full_refund", refund: 1_050_000n });
        const r = await send(refundRoute, w.staff.finance.jar, P(p.id, "record-refund"), pp(p.id), { disputeId: d.publicId, amountMinor: 1_050_000, reference: "RF-D31-3" });
        expect(r.status).toBe(200);
        expect((await db.payment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("refunded");
        expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(on ? "completed" : "delivered");
      });
    }
  });

  it("PAY-11: 404 while off; on: closes an Awaiting cancelled-order row, refunds and closes a received one; others 409; Exceptions drop them", async () => {
    const sup = await freshSupplier();
    const order = await makeOrder(w, "cancelled", { supplier: sup.id });
    const awaiting = await makePayment(order.id, "awaiting", { eligibleAt: null });
    const EXC = `/api/v1/admin/finance/exceptions?kind=cancelled_order_payment&supplierId=${sup.publicId}&limit=100`;
    await withFlag("FF_REFUND_OUTCOMES", false, async () => {
      expect((await send(closeRoute, w.staff.finance.jar, P(awaiting.id, "close"), pp(awaiting.id), { reason: "Order cancelled" })).status).toBe(404);
    });
    await withFlag("FF_REFUND_OUTCOMES", true, async () => {
      const before = financeExceptionPageSchema.parse(await json(await get(exceptionsRoute, w.staff.finance.jar, EXC)));
      expect(before.items.map((i) => i.payment?.id)).toContain(awaiting.id);
      expect((await send(closeRoute, w.staff.finance.jar, P(awaiting.id, "close"), pp(awaiting.id), { reason: "x" })).status).toBe(422);
      expect((await send(closeRoute, w.staff.finance.jar, P(awaiting.id, "close"), pp(awaiting.id), { reason: "Order cancelled" }, { key: null })).status).toBe(422);
      const closed = adminPaymentSchema.parse(await json(await send(closeRoute, w.staff.finance.jar, P(awaiting.id, "close"), pp(awaiting.id), { reason: "Order cancelled before payment" })));
      expect(closed).toMatchObject({ status: "awaiting", closeReason: "Order cancelled before payment" });
      expect(closed.closedAt).not.toBeNull();
      expect(await auditOf(awaiting.id)).toEqual(["payment.closed"]);
      expect((await send(closeRoute, w.staff.finance.jar, P(awaiting.id, "close"), pp(awaiting.id), { reason: "Again" })).status).toBe(409);
      const after = financeExceptionPageSchema.parse(await json(await get(exceptionsRoute, w.staff.finance.jar, EXC)));
      expect(after.items.map((i) => i.payment?.id)).not.toContain(awaiting.id);

      const rejected = await makeOrder(w, "cancelled");
      const received = await makePayment(rejected.id, "received", { receivedAt: new Date(Date.now() - 2 * DAY) });
      const need = await send(closeRoute, w.staff.finance.jar, P(received.id, "close"), pp(received.id), { reason: "Order rejected after payment" });
      expect(need.status).toBe(422);
      const refunded = adminPaymentSchema.parse(
        await json(await send(closeRoute, w.staff.finance.jar, P(received.id, "close"), pp(received.id), { reason: "Order rejected after payment", refundReference: "RF-D31-4" })),
      );
      expect(refunded).toMatchObject({ status: "refunded", refundedAmount: { amountMinor: 1_050_000 } });
      expect(await auditOf(received.id)).toEqual(["payment.refunded", "payment.closed"]);

      const live = await makeOrder(w, "processing");
      const lp = await makePayment(live.id, "awaiting", { eligibleAt: null });
      const refused = await send(closeRoute, w.staff.finance.jar, P(lp.id, "close"), pp(lp.id), { reason: "Not cancelled" });
      expect(refused.status).toBe(409);
      expect((await json(refused)).error.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "close" });
      expect((await send(closeRoute, w.staff.operations.jar, P(lp.id, "close"), pp(lp.id), { reason: "Not cancelled" })).status).toBe(403);
    });
  });
});

// ---- B-19 ----------------------------------------------------------------------------------------------------------
describe("B-19 FF_PAYMENT_RECEIPTS: payment_receipt uploads (INV-10)", () => {
  const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
  async function upload(jar: Jar, purpose = "payment_receipt") {
    const res = await call(createIntent, "/api/v1/uploads", { jar, body: { purpose, fileName: "swift-copy.pdf", contentType: "application/pdf", sizeBytes: PDF.byteLength } });
    if (res.status !== 201) return { status: res.status, id: null as string | null };
    const i = await json(res);
    const put = await call(localPut, i.uploadUrl, {
      method: "PUT",
      params: { uploadId: i.uploadId },
      rawBody: Uint8Array.from(PDF).buffer,
      origin: null,
      headers: { authorization: `Bearer ${i.clientToken}`, "content-type": "application/pdf" },
    });
    expect(put.status).toBe(200);
    expect((await call(complete, "/x", { jar, body: {}, params: { uploadId: i.uploadId } })).status).toBe(200);
    return { status: 201, id: i.uploadId as string };
  }

  it("off: the purpose is refused; on: the buyer uploads, attaches it, teammates and Finance read it, the supplier does not", async () => {
    await withFlag("FF_PAYMENT_RECEIPTS", false, async () => {
      expect((await upload(w.aOwner.jar)).status).not.toBe(201);
    });
    await withFlag("FF_PAYMENT_RECEIPTS", true, async () => {
      expect((await upload(w.sup.owner.jar)).status).toBe(403);
      const order = await makeOrder(w, "processing");
      const p = await makePayment(order.id, "awaiting", { eligibleAt: null });
      const up = await upload(w.aOwner.jar);
      expect(up.status).toBe(201);
      // Another purpose cannot be attached as a receipt.
      const other = await db.fileObject.create({
        data: { id: randomUUID(), storageKey: `private/order_document/${randomUUID()}.pdf`, driver: "local", visibility: "private", mime: "application/pdf", sizeBytes: 10, sha256: "0".repeat(64), originalName: "x.pdf", purpose: "order_document", status: "ready", ownerId: w.aOwner.id },
      });
      const body = { orderId: order.publicId, number: `RCPT-${randomUUID().slice(0, 8)}`, amountMinor: 468_000, issuedAt: new Date().toISOString() };
      expect((await send(receiptsCreate, w.aOwner.jar, "/api/v1/buyer/payment-receipts", {}, { ...body, uploadId: other.id })).status).toBe(422);
      const created = await send(receiptsCreate, w.aOwner.jar, "/api/v1/buyer/payment-receipts", {}, { ...body, paymentId: p.id, uploadId: up.id });
      expect(created.status).toBe(201);
      const receipt = paymentReceiptSchema.parse(await json(created));
      expect(receipt.file).toMatchObject({ uploadId: up.id, fileName: "swift-copy.pdf" });
      const uploadId = up.id!;
      const read = (jar: Jar) => call(content, `/api/v1/uploads/${uploadId}/content`, { jar, params: { uploadId } });
      // UPL-05 answers 302 to the short-lived file URL when the read is allowed.
      for (const jar of [w.aOwner.jar, w.aViewer.jar, w.staff.finance.jar]) expect((await read(jar)).status).toBe(302);
      for (const jar of [w.sup.owner.jar, w.bOwner.jar]) expect((await read(jar)).status).toBe(404);
      const d = await detail(p.id);
      expect(d.receipts.map((r) => r.file?.uploadId)).toEqual([up.id]);
    });
  });
});

// ---- B-18 ----------------------------------------------------------------------------------------------------------
describe("B-18 FF_BANK_RECONCILIATION: adjustments, statement import, manual matching, ledger", () => {
  // A Finance user of its own: the write rate limit is per user.
  let fin3: Awaited<ReturnType<typeof staffWith2fa>>;
  beforeAll(async () => {
    fin3 = await staffWith2fa(["finance"], `d31-fin3-${randomUUID().slice(0, 6)}`);
  });
  it("off: every new route is 404", async () => {
    await withFlag("FF_BANK_RECONCILIATION", false, async () => {
      expect((await get(adjListRoute, fin3.jar, "/api/v1/admin/finance/adjustments")).status).toBe(404);
      expect((await send(adjPostRoute, fin3.jar, "/api/v1/admin/finance/adjustments", {}, {})).status).toBe(404);
      expect((await send(importRoute, fin3.jar, "/api/v1/admin/finance/bank-statements", {}, {})).status).toBe(404);
      expect((await get(linesRoute, fin3.jar, "/api/v1/admin/finance/bank-lines")).status).toBe(404);
      const id = randomUUID();
      expect((await send(matchRoute, fin3.jar, `/api/v1/admin/finance/bank-lines/${id}/match`, { lineId: id }, {})).status).toBe(404);
      expect((await send(unmatchRoute, fin3.jar, `/api/v1/admin/finance/bank-lines/${id}/unmatch`, { lineId: id }, {})).status).toBe(404);
      expect((await get(ledgerRoute, w.sup.finance.jar, "/api/v1/supplier/finance/ledger")).status).toBe(404);
    });
  });

  it("STL-12 adjustments: reason required, ADJ- id, audited, other-supplier order refused; STL-11 lists them; roles", async () => {
    await withFlag("FF_BANK_RECONCILIATION", true, async () => {
      const sup = await freshSupplier();
      const base = { supplierId: sup.publicId, direction: "credit", amountMinor: 45_000, currency: "USD" };
      expect((await send(adjPostRoute, fin3.jar, "/api/v1/admin/finance/adjustments", {}, base)).status).toBe(422);
      expect((await send(adjPostRoute, fin3.jar, "/api/v1/admin/finance/adjustments", {}, { ...base, reason: "  " })).status).toBe(422);
      const otherOrder = await makeOrder(w, "completed");
      const wrong = await send(adjPostRoute, fin3.jar, "/api/v1/admin/finance/adjustments", {}, { ...base, reason: "Freight", orderId: otherOrder.publicId });
      expect(wrong.status).toBe(422);
      expect((await json(wrong)).error.details.issues[0].code).toBe("other_supplier");
      for (const role of ["operations", "support"] as const)
        expect((await send(adjPostRoute, w.staff[role].jar, "/api/v1/admin/finance/adjustments", {}, { ...base, reason: "Freight" })).status).toBe(403);
      const r = await send(adjPostRoute, fin3.jar, "/api/v1/admin/finance/adjustments", {}, { ...base, reason: "Freight reimbursement (fictional)" });
      expect(r.status).toBe(201);
      const a = ledgerAdjustmentSchema.parse(await json(r));
      expect(a).toMatchObject({ direction: "credit", amount: { amountMinor: 45_000 }, reason: "Freight reimbursement (fictional)", postedBy: { id: fin3.id } });
      expect(a.id).toMatch(/^ADJ-\d{4,}$/);
      const row = await db.ledgerAdjustment.findUniqueOrThrow({ where: { publicId: a.id } });
      expect(await db.auditLog.count({ where: { entityId: row.id, action: "ledger_adjustment.posted" } })).toBe(1);
      const page = ledgerAdjustmentPageSchema.parse(await json(await get(adjListRoute, w.staff.super_admin.jar, `/api/v1/admin/finance/adjustments?supplierId=${sup.publicId}`)));
      expect(page.items.map((i) => i.id)).toEqual([a.id]);
      expect((await get(adjListRoute, w.staff.operations.jar, "/api/v1/admin/finance/adjustments")).status).toBe(403);
    });
  });

  it("STL-13 import: bad rows → 422 (nothing stored); a good file stores Unmatched lines; STL-14 lists them", async () => {
    await withFlag("FF_BANK_RECONCILIATION", true, async () => {
      const bad = await send(importRoute, fin3.jar, "/api/v1/admin/finance/bank-statements", {}, {
        fileName: "bad.csv",
        csv: "date,amount,currency,reference\n2026-11-31,10.00,USD,REF-1\n2026-11-05,abc,EUR,\n",
      });
      expect(bad.status).toBe(422);
      expect((await json(bad)).error.details.issues.map((i: { path: string }) => i.path)).toEqual(["csv.2", "csv.3"]);
      const okCsv = "Date,Amount,Currency,Reference,Description\n2026-11-05,\"4,680.00\",USD,SWIFT HH-118,Hamburg Home (fictional)\n2026-11-23,-120000,BDT,BEFTN 2231,\n";
      const imp = bankStatementImportSchema.parse(
        await json(await send(importRoute, fin3.jar, "/api/v1/admin/finance/bank-statements", {}, { fileName: "nov.csv", csv: okCsv })),
      );
      expect(imp).toMatchObject({ fileName: "nov.csv", lineCount: 2 });
      const page = bankLinePageSchema.parse(await json(await get(linesRoute, fin3.jar, `/api/v1/admin/finance/bank-lines?importId=${imp.id}`)));
      expect(page.counts).toEqual({ unmatched: 2, matched: 0 });
      expect(page.items.map((l) => [l.direction, l.amount?.amountMinor, l.amount?.currency, l.reference, l.status, l.match])).toEqual([
        ["credit", 468_000, "USD", "SWIFT HH-118", "unmatched", null],
        ["debit", 12_000_000, "BDT", "BEFTN 2231", "unmatched", null],
      ]);
      expect(await db.auditLog.count({ where: { entityId: imp.id, action: "bank_statement.imported" } })).toBe(1);
    });
  });

  it("STL-15 / STL-16: match by hand (payment exact, fee difference, settlement payout → STL-08 reconciliation), already matched 409, unmatch", async () => {
    await withFlag("FF_BANK_RECONCILIATION", true, async () => {
      const sup = await freshSupplier();
      const order = await makeOrder(w, "processing", { supplier: sup.id, total: 620_000n });
      const pay = await makePayment(order.id, "awaiting", { amount: 620_000n, eligibleAt: null });
      const order2 = await makeOrder(w, "processing", { supplier: sup.id, total: 468_000n });
      const pay2 = await makePayment(order2.id, "awaiting", { amount: 468_000n, eligibleAt: null });
      const { payment: cp } = await clearedPayment(w, { supplier: sup.id, amount: 1_860_000n });
      const s = await settlementOf(await createSettlement(fin3.jar, sup.publicId, [cp.id]));
      await send(approveRoute, fin3.jar, S(s.id, "approve"), sp(s.id), {});
      await send(paidRoute, fin3.jar, S(s.id, "mark-paid"), sp(s.id), { reference: "BEFTN-D31-9" });
      const csv = "date,amount,currency,reference\n2026-11-22,6180.00,USD,SWIFT 7712\n2026-11-05,4680.00,USD,SWIFT HH-119\n2026-11-24,-18600.00,USD,PAYOUT 0091\n";
      const imp = bankStatementImportSchema.parse(await json(await send(importRoute, fin3.jar, "/api/v1/admin/finance/bank-statements", {}, { fileName: "match.csv", csv })));
      const lines = bankLinePageSchema.parse(await json(await get(linesRoute, fin3.jar, `/api/v1/admin/finance/bank-lines?importId=${imp.id}`))).items;
      const byRef = Object.fromEntries(lines.map((l) => [l.reference, l]));
      const M = (lineId: string, body: unknown, jar = fin3.jar) => send(matchRoute, jar, `/api/v1/admin/finance/bank-lines/${lineId}/match`, { lineId }, body);

      // $6,180 against a $6,200 payment: refused without, accepted with "Mark as Fee Difference" (−$20).
      const fee = byRef["SWIFT 7712"]!;
      const noFlag = await M(fee.id, { paymentId: pay.id });
      expect(noFlag.status).toBe(422);
      expect((await json(noFlag)).error.details.issues[0].code).toBe("amount_mismatch");
      expect((await M(fee.id, { paymentId: pay.id, settlementId: s.id })).status).toBe(422);
      expect((await M(fee.id, { settlementId: s.id })).status).toBe(422); // money in ≠ payout
      expect((await M(fee.id, { paymentId: pay.id, feeDifference: true }, w.staff.operations.jar)).status).toBe(403);
      const matched = bankLineSchema.parse(await json(await M(fee.id, { paymentId: pay.id, feeDifference: true, note: "Intermediary bank fee" })));
      expect(matched).toMatchObject({ status: "matched", match: { kind: "payment", paymentId: pay.id, orderId: order.publicId, expected: { amountMinor: 620_000 }, feeDifference: { amountMinor: -2_000 } } });
      expect((await M(fee.id, { paymentId: pay2.id })).status).toBe(409);

      // The same payment again from another line → 409 already_matched; an exact match needs no flag.
      const exact = byRef["SWIFT HH-119"]!;
      const dup = await M(exact.id, { paymentId: pay.id, feeDifference: true });
      expect(dup.status).toBe(409);
      expect((await json(dup)).error.details.reason).toBe("already_matched");
      expect((await M(exact.id, { paymentId: pay2.id })).status).toBe(200);

      // A payout line → the Paid settlement, which records its reconciliation (STL-08 columns).
      const payout = byRef["PAYOUT 0091"]!;
      expect(bankLineSchema.parse(await json(await M(payout.id, { settlementId: s.id }))).match).toMatchObject({ kind: "settlement", settlementId: s.id, feeDifference: { amountMinor: 0 } });
      const rec = await settlementOf(await get(settlementRoute, fin3.jar, S(s.id), sp(s.id)));
      expect(rec).toMatchObject({ reconcileReference: "PAYOUT 0091", reconciledAmount: { amountMinor: 1_860_000 }, actions: { reconcile: false } });
      expect(rec.reconciledAt).not.toBeNull();

      // Unmatch returns the line to Unmatched; the payout record stays.
      const un = bankLineSchema.parse(await json(await send(unmatchRoute, fin3.jar, `/api/v1/admin/finance/bank-lines/${fee.id}/unmatch`, { lineId: fee.id }, {})));
      expect(un).toMatchObject({ status: "unmatched", match: null });
      expect((await send(unmatchRoute, fin3.jar, `/api/v1/admin/finance/bank-lines/${fee.id}/unmatch`, { lineId: fee.id }, {})).status).toBe(409);
      expect(await auditOf(fee.id)).toEqual(["bank_line.matched", "bank_line.unmatched"]);
    });
  });

  it("STL-08 stores the reconciliation: same values again change nothing, other values 409 already_reconciled", async () => {
    await withFlag("FF_BANK_RECONCILIATION", true, async () => {
      const sup = await freshSupplier();
      const { payment } = await clearedPayment(w, { supplier: sup.id });
      const s = await settlementOf(await createSettlement(fin3.jar, sup.publicId, [payment.id]));
      await send(approveRoute, fin3.jar, S(s.id, "approve"), sp(s.id), {});
      await send(paidRoute, fin3.jar, S(s.id, "mark-paid"), sp(s.id), { reference: "BEFTN-D31-10" });
      expect((await settlementOf(await get(settlementRoute, fin3.jar, S(s.id), sp(s.id)))).actions.reconcile).toBe(true);
      const body = { statementReference: "STMT-NOV-1", matchedAmountMinor: 1_050_000 };
      const r = await settlementOf(await send(reconcileRoute, fin3.jar, S(s.id, "reconcile"), sp(s.id), body));
      expect(r).toMatchObject({ reconcileReference: "STMT-NOV-1", reconciledAmount: { amountMinor: 1_050_000 } });
      expect((await send(reconcileRoute, fin3.jar, S(s.id, "reconcile"), sp(s.id), body)).status).toBe(200);
      const other = await send(reconcileRoute, fin3.jar, S(s.id, "reconcile"), sp(s.id), { ...body, statementReference: "STMT-NOV-2" });
      expect(other.status).toBe(409);
      expect((await json(other)).error.details.reason).toBe("already_reconciled");
      const row = await db.settlement.findUniqueOrThrow({ where: { publicId: s.id } });
      expect((await auditOf(row.id)).filter((a) => a === "settlement.reconciled")).toHaveLength(1);
    });
  });

  it("SFIN-06 ledger: Paid settlements (credit), fee lines with FF_PLATFORM_FEE (0 %), adjustments; running balance; roles; own company only", async () => {
    await withFlag("FF_BANK_RECONCILIATION", true, async () => {
      await withFlag("FF_PLATFORM_FEE", true, async () => {
        const sup = await freshSupplier();
        const fin = await supplierMember(sup.id, "finance");
        const sales = await supplierMember(sup.id, "sales");
        const { payment } = await clearedPayment(w, { supplier: sup.id, amount: 1_860_000n });
        const s = await settlementOf(await createSettlement(fin3.jar, sup.publicId, [payment.id]));
        await send(approveRoute, fin3.jar, S(s.id, "approve"), sp(s.id), {});
        await send(paidRoute, fin3.jar, S(s.id, "mark-paid"), sp(s.id), { reference: "BEFTN-D31-11" });
        const posted = await send(adjPostRoute, fin3.jar, "/api/v1/admin/finance/adjustments", {}, {
          supplierId: sup.publicId,
          direction: "debit",
          amountMinor: 50_000,
          currency: "USD",
          reason: "Sample cost recharge (fictional)",
        });
        const adjBody = await json(posted);
        expect(posted.status, JSON.stringify(adjBody)).toBe(201);
        const adj = ledgerAdjustmentSchema.parse(adjBody);
        const page = supplierLedgerPageSchema.parse(await json(await get(ledgerRoute, fin.jar, "/api/v1/supplier/finance/ledger")));
        expect(page.items.map((e) => [e.kind, e.reference, e.debit?.amountMinor ?? null, e.credit?.amountMinor ?? null, e.balance?.amountMinor])).toEqual([
          ["adjustment", adj.id, 50_000, null, 1_810_000],
          ["fee", s.id, 0, null, 1_860_000],
          ["settlement", s.id, null, 1_860_000, 1_860_000],
        ]);
        expect(page.items[1]!.description).toBe("Platform commission 0%");
        expect((await get(ledgerRoute, sales.jar, "/api/v1/supplier/finance/ledger")).status).toBe(403);
        // Another supplier's ledger has none of these rows.
        const otherPage = supplierLedgerPageSchema.parse(await json(await get(ledgerRoute, w.s2Finance.jar, "/api/v1/supplier/finance/ledger?limit=100")));
        expect(otherPage.items.map((e) => e.reference)).not.toContain(s.id);
      });
    });
  });

  it("CSV parsing helpers", () => {
    expect(parseStatementAmount("4,680.00")).toBe(468_000n);
    expect(parseStatementAmount("-20")).toBe(-2_000n);
    expect(parseStatementAmount("1.234")).toBeNull();
    expect(parseBankStatement("reference,amount\nX,1").issues[0]!.code).toBe("missing_columns");
    expect(parseBankStatement("date,amount,currency,reference\n").issues[0]!.code).toBe("empty");
  });
});
