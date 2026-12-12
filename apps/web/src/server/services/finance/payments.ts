// Backend package A (T5-09): Finance payments and clearance — PAY-02 list, PAY-04 clearance queue, PAY-09 order-level
// financial detail, and the writes PAY-03 record receipt, PAY-05 clear, PAY-06 hold, PAY-07 release, PAY-08 record
// refund (CTO D2–D4, ADR-011 items 2–4). Every write: write gate first (BR-IMP-02), then one runTradeTransaction that
// locks order → payment (→ dispute) and calls the order-state payment service, the ONLY writer of `payments.status`
// (moves, audit and timeline rows in the same transaction). Endpoints are staff-only (`admin.finance.*`, the route
// checks the key; cross-tenant console), so an unknown payment or one of a soft-deleted order is 404.
import { type Prisma, type DbOrTx } from "@tenzen/db";
import type { PaymentStatus } from "@tenzen/shared";
import type { RequestMeta } from "../../audit";
import { now } from "../../clock";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { conflict, notFound, validationFailed } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import { mayViewStaffFinanceAmounts, moneyDto } from "../finance-access";
import { clearanceBlockedWhere, clearanceEligibleWhere, clearanceUpcomingWhere } from "../finance/eligibility";
import { platformFeeBps, platformFeeMinor, platformFeePercentText } from "../platform-settings";
import { uploadContentPath } from "../uploads";
import {
  addInstalment,
  advanceInstalmentsToClearance,
  clearPayment,
  closePayment,
  holdPayment,
  lockDisputes,
  lockOrderGraph,
  lockSettlements,
  orderCaller,
  recordReceipt,
  recordRefund,
  releasePayment,
} from "../order-state";
import { offsetCursor, readOffset } from "../paging";
import { runTradeTransaction, type TradeContext } from "../trade-state";
import {
  adminPaymentDto,
  adminPaymentSelect,
  adminPaymentsByIds,
  auditHistory,
  countsOf,
  openDisputeIds,
  PAYMENT_STATUS_LIST,
  shown,
  type Ctx,
} from "./common";
import { invoiceSummaries } from "./invoices";
import { containsText } from "../like";


// ---- PAY-02 ----------------------------------------------------------------------------------------------------------
export interface AdminPaymentsQuery {
  status?: PaymentStatus[];
  supplierId?: string;
  buyerId?: string;
  orderId?: string;
  currency?: string;
  eligible?: boolean;
  held?: boolean;
  holdSource?: "finance" | "dispute";
  sort: "eligible_at_asc" | "created_desc" | "amount_desc";
  q?: string;
  cursor?: string;
  limit: number;
}

/** `q`: order id, buyer or supplier name (case-insensitive substring). */
function searchWhere(q: string | undefined): Prisma.PaymentWhereInput {
  if (!q) return {};
  const s = containsText(q.trim());
  return {
    OR: [
      { order: { publicId: s } },
      { order: { buyerCompany: { name: s } } },
      { order: { supplier: { legalName: s } } },
      { order: { supplier: { brandName: s } } },
    ],
  };
}

function paymentFilters(q: Omit<AdminPaymentsQuery, "status" | "sort" | "cursor" | "limit">, at: Date): Prisma.PaymentWhereInput[] {
  const and: Prisma.PaymentWhereInput[] = [{ order: { deletedAt: null } }];
  if (q.supplierId) and.push({ order: { supplier: { publicId: q.supplierId } } });
  if (q.buyerId) and.push({ order: { buyerCompany: { publicId: q.buyerId } } });
  if (q.orderId) and.push({ order: { publicId: q.orderId } });
  if (q.currency) and.push({ currency: q.currency });
  if (q.eligible === true) and.push(clearanceEligibleWhere(at));
  if (q.eligible === false) and.push({ NOT: clearanceEligibleWhere(at) });
  if (q.held === true) and.push({ status: "on_hold" });
  if (q.held === false) and.push({ status: { not: "on_hold" } });
  if (q.holdSource) and.push({ status: "on_hold", holdSource: q.holdSource });
  and.push(searchWhere(q.q));
  return and;
}

const PAYMENT_ORDER_BY: Record<AdminPaymentsQuery["sort"], Prisma.PaymentOrderByWithRelationInput[]> = {
  eligible_at_asc: [{ clearanceEligibleAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
  created_desc: [{ createdAt: "desc" }, { id: "desc" }],
  amount_desc: [{ amountMinor: "desc" }, { id: "asc" }],
};

export async function listAdminPayments(ctx: Ctx, q: AdminPaymentsQuery) {
  const at = now();
  const client = db();
  const offset = readOffset(q.cursor);
  const base = paymentFilters(q, at);
  const where: Prisma.PaymentWhereInput = { AND: [...base, ...(q.status?.length ? [{ status: { in: q.status } }] : [])] };
  const [rows, counts] = await Promise.all([
    client.payment.findMany({ where, orderBy: PAYMENT_ORDER_BY[q.sort], skip: offset, take: q.limit + 1, select: adminPaymentSelect }),
    client.payment.groupBy({ by: ["status"], where: { AND: base }, _count: { _all: true } }),
  ]);
  const page = rows.slice(0, q.limit);
  const disputes = await openDisputeIds(client, page.filter((r) => r.holdSource === "dispute").map((r) => r.order.id));
  return {
    items: page.map((r) => adminPaymentDto(ctx, r, at, disputes)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    statusCounts: countsOf(PAYMENT_STATUS_LIST, counts.map((c) => ({ key: c.status, n: c._count._all }))),
  };
}

// ---- PAY-04 ----------------------------------------------------------------------------------------------------------
export interface ClearanceQueueQuery {
  view: "all" | "eligible" | "upcoming" | "blocked";
  supplierId?: string;
  currency?: string;
  q?: string;
  cursor?: string;
  limit: number;
}

/** The queue population: Pending Clearance, plus On Hold payments held from Pending Clearance. */
const QUEUE_BASE: Prisma.PaymentWhereInput = {
  OR: [{ status: "pending_clearance" }, { status: "on_hold", onHoldFromStatus: "pending_clearance" }],
};

export async function listClearanceQueue(ctx: Ctx, q: ClearanceQueueQuery) {
  const at = now();
  const client = db();
  const offset = readOffset(q.cursor);
  const filters = paymentFilters({ supplierId: q.supplierId, currency: q.currency, q: q.q }, at);
  const views = {
    eligible: clearanceEligibleWhere(at),
    upcoming: clearanceUpcomingWhere(at),
    blocked: clearanceBlockedWhere(),
  };
  const scoped = (extra?: Prisma.PaymentWhereInput): Prisma.PaymentWhereInput => ({ AND: [QUEUE_BASE, ...filters, ...(extra ? [extra] : [])] });
  const where = scoped(q.view === "all" ? undefined : views[q.view]);
  const [rows, eligible, upcoming, blocked] = await Promise.all([
    client.payment.findMany({
      where,
      orderBy: [{ clearanceEligibleAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      skip: offset,
      take: q.limit + 1,
      select: adminPaymentSelect,
    }),
    client.payment.count({ where: scoped(views.eligible) }),
    client.payment.count({ where: scoped(views.upcoming) }),
    client.payment.count({ where: scoped(views.blocked) }),
  ]);
  const page = rows.slice(0, q.limit);
  const disputes = await openDisputeIds(client, page.filter((r) => r.holdSource === "dispute").map((r) => r.order.id));
  return {
    items: page.map((r) => adminPaymentDto(ctx, r, at, disputes)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    counts: { eligible, upcoming, blocked },
  };
}

// ---- PAY-09 ----------------------------------------------------------------------------------------------------------
/** USD minor units of `minor` at the order's stored rate (half away from zero; amounts are non-negative). */
function toUsdMinor(minor: bigint, rate: Prisma.Decimal): bigint {
  const [whole, frac = ""] = rate.toFixed(8).split(".");
  const num = BigInt(whole! + frac.padEnd(8, "0"));
  const den = 10n ** 8n;
  return (2n * minor * num + den) / (2n * den);
}

export async function getAdminPayment(ctx: Ctx, paymentId: string) {
  const client = db();
  const at = now();
  const row = await client.payment.findFirst({ where: { id: paymentId, order: { deletedAt: null } }, select: adminPaymentSelect });
  if (!row) throw notFound("Payment");
  const flags = await getFlags();
  const visible = mayViewStaffFinanceAmounts(ctx);
  const disputes = await openDisputeIds(client, row.holdSource === "dispute" ? [row.order.id] : []);
  const base = adminPaymentDto(ctx, row, at, disputes);
  // BR-FIN-07 (approved D-31, B-17): the fee is the SET-02 platform fee percentage of what remains after a refund (0 %
  // in V1; 0 while FF_PLATFORM_FEE is off), as STL-02 computes it per payment.
  const bps = await platformFeeBps(flags);
  const feeMinor = platformFeeMinor(row.amountMinor - row.refundedAmountMinor, bps);
  const net = row.amountMinor - feeMinor - row.refundedAmountMinor;
  const [receipts, invoices, orderDisputes, history] = await Promise.all([
    flags.FF_PAYMENT_RECEIPTS
      ? client.paymentReceipt.findMany({
          where: { paymentId: row.id },
          orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
          take: 50,
          include: { fileObject: { select: { originalName: true, sizeBytes: true, deletedAt: true } } },
        })
      : Promise.resolve([]),
    invoiceSummaries(client, ctx, { orderId: row.order.id }, { take: 50 }),
    client.dispute.findMany({ where: { orderId: row.order.id }, select: { publicId: true, status: true }, orderBy: { createdAt: "asc" } }),
    auditHistory(client, ctx, { entityType: "Payment", entityId: row.id }),
  ]);
  return {
    ...base,
    currency: row.currency,
    fxRateToUsd: row.order.fxRateToUsd.toFixed(8),
    amountUsd: shown(visible, row.currency === "USD" ? row.amountMinor : toUsdMinor(row.amountMinor, row.order.fxRateToUsd), "USD"),
    fees: { platformFee: shown(visible, feeMinor, row.currency), platformFeePercent: platformFeePercentText(bps) },
    netToSupplier: shown(visible, net < 0n ? 0n : net, row.currency),
    receipts: receipts.map((r) => ({
      id: r.id,
      number: r.number,
      amount: visible ? moneyDto(r.amountMinor, r.currency) : null,
      issuedAt: r.issuedAt.toISOString(),
      // B-19 (approved D-31): the buyer's `payment_receipt` upload, read by Finance through the receipt (UPL-05).
      file:
        r.fileObjectId && r.fileObject && !r.fileObject.deletedAt
          ? { uploadId: r.fileObjectId, fileName: r.fileObject.originalName ?? r.number, sizeBytes: r.fileObject.sizeBytes ?? null, contentUrl: uploadContentPath(r.fileObjectId) }
          : null,
      createdAt: r.createdAt.toISOString(),
    })),
    invoices,
    disputes: orderDisputes.map((d) => ({ id: d.publicId, status: d.status })),
    history,
  };
}

const POST_RECEIPT: readonly PaymentStatus[] = ["received", "pending_clearance", "cleared", "settled", "on_hold"];

// ---- Writes ----------------------------------------------------------------------------------------------------------
/** The payment's immutable parent (`payments.order_id`), read without a lock; 404 when unknown or order deleted. */
async function paymentParent(paymentId: string, client: DbOrTx = db()): Promise<{ orderId: string }> {
  const p = await client.payment.findFirst({ where: { id: paymentId, order: { deletedAt: null } }, select: { orderId: true } });
  if (!p) throw notFound("Payment");
  return p;
}

/** Locks order → payments, returns the order and the requested payment (404 if it vanished). */
async function lockPaymentGraph(t: TradeContext, orderId: string, paymentId: string) {
  const g = await lockOrderGraph(t, orderId, { payments: true });
  const payment = g?.payments.find((p) => p.id === paymentId);
  if (!g || !payment || g.order.deletedAt) throw notFound("Payment");
  return { order: g.order, payment, payments: g.payments };
}

async function financeWrite<T>(
  ctx: Ctx,
  paymentId: string,
  fn: (t: TradeContext, g: Awaited<ReturnType<typeof lockPaymentGraph>>) => Promise<T>,
): Promise<T> {
  assertWriteAllowed(ctx);
  const { orderId } = await paymentParent(paymentId);
  const flags = await getFlags();
  return runTradeTransaction(async (t) => fn(t, await lockPaymentGraph(t, orderId, paymentId)), { flags });
}

async function paymentView(ctx: Ctx, paymentId: string) {
  const [dto] = await adminPaymentsByIds(db(), ctx, [paymentId], now());
  if (!dto) throw notFound("Payment");
  return dto;
}

/** PAY-03 (D-24): record what Finance saw. */
export async function recordPaymentReceived(
  ctx: Ctx,
  paymentId: string,
  input: { amountMinor?: number; receivedAt: string; reference: string; note?: string },
  meta: RequestMeta,
) {
  const receivedAt = new Date(input.receivedAt);
  if (receivedAt.getTime() > now().getTime())
    throw validationFailed([{ path: "receivedAt", code: "in_future", message: "The receipt date can't be in the future." }]);
  await financeWrite(ctx, paymentId, async (t, g) => {
    if (input.amountMinor !== undefined && g.payment.amountMinor !== undefined && BigInt(input.amountMinor) > g.payment.amountMinor)
      throw validationFailed([{ path: "amountMinor", code: "too_large", message: "The received amount can't exceed the payment amount." }]);
    // B-13 (approved D-31): with instalments, Pending Clearance needs the full amount, so a row records its full amount
    // and a part payment is a separate instalment row (PAY-10).
    if (t.flags.FF_PAYMENT_INSTALMENTS && input.amountMinor !== undefined && g.payment.amountMinor !== undefined && BigInt(input.amountMinor) < g.payment.amountMinor)
      throw validationFailed([
        { path: "amountMinor", code: "partial_receipt", message: "Record the full amount of this payment row. Split the payment into instalments for part payments." },
      ]);
    const caller = orderCaller(ctx, "staff", "admin.finance.clear", null, meta);
    const r = await recordReceipt(t, g.order, g.payment, caller, {
      amountMinor: input.amountMinor === undefined ? null : BigInt(input.amountMinor),
      receivedAt,
      reference: input.reference,
      note: input.note ?? null,
    });
    if (r.result === "received") {
      g.payment.receivedAmountMinor = input.amountMinor === undefined ? g.payment.amountMinor : BigInt(input.amountMinor);
      await advanceInstalmentsToClearance(t, g.order, g.payments, caller);
    }
    return r;
  });
  return paymentView(ctx, paymentId);
}

/** PAY-05 (CTO D2, D4): clear → Payment Cleared (→ Completed while FF_COMPLETE_ON_SETTLEMENT is off). */
export async function clearAdminPayment(ctx: Ctx, paymentId: string, input: { note?: string }, meta: RequestMeta) {
  const r = await financeWrite(ctx, paymentId, (t, g) =>
    clearPayment(t, g.order, g.payment, orderCaller(ctx, "staff", "admin.finance.clear", null, meta), { note: input.note ?? null, siblings: g.payments }),
  );
  return {
    payment: await paymentView(ctx, paymentId),
    order: { id: r.order.publicId, status: r.order.status },
    receiptRecorded: r.receiptRecorded,
  };
}

/** PAY-06 (BR-PAY-05): Finance hold with a reason. */
export async function holdAdminPayment(ctx: Ctx, paymentId: string, input: { reason: string }, meta: RequestMeta) {
  await financeWrite(ctx, paymentId, (t, g) =>
    holdPayment(t, g.order, g.payment, orderCaller(ctx, "staff", "admin.finance.clear", null, meta), { reason: input.reason }),
  );
  return paymentView(ctx, paymentId);
}

/** PAY-07 (CTO D3): release of a Finance hold to the stored prior status (switches to a dispute hold if one is open). */
export async function releaseAdminPayment(ctx: Ctx, paymentId: string, input: { note?: string }, meta: RequestMeta) {
  await financeWrite(ctx, paymentId, (t, g) =>
    releasePayment(t, g.order, g.payment, orderCaller(ctx, "staff", "admin.finance.clear", null, meta), { note: input.note ?? null }),
  );
  return paymentView(ctx, paymentId);
}

// T5-28 (review R3) Scheduled / Processing; B-107 (approved D-31): also Failed, since STL-07 retries the same batch.
const UNPAID_SETTLEMENT: readonly string[] = ["scheduled", "processing", "failed"];

/** PAY-08 (BR-PAY-07, D-06): the refund record of a resolved dispute's refund decision. */
export async function recordAdminRefund(
  ctx: Ctx,
  paymentId: string,
  input: { disputeId: string; amountMinor: number; reference: string; note?: string },
  meta: RequestMeta,
) {
  const parent = await paymentParent(paymentId);
  const dispute = await db().dispute.findFirst({ where: { publicId: input.disputeId }, select: { id: true, orderId: true } });
  const disputeOfOrder = dispute && dispute.orderId === parent.orderId ? dispute : null;
  await financeWrite(ctx, paymentId, async (t, g) => {
    const refusal = (current: string) =>
      conflict("invalid_state_transition", "This dispute has no refund decision to record.", {
        entity: "dispute",
        currentStatus: current,
        attemptedAction: "record_refund",
      });
    if (!disputeOfOrder) throw refusal("unknown");
    // Lock rank: order → payment → dispute.
    const [locked] = await lockDisputes(t, [disputeOfOrder.id]);
    if (!locked) throw refusal("unknown");
    const d = await t.tx.dispute.findUniqueOrThrow({
      where: { id: locked.id },
      select: { status: true, decision: true, refundAmountMinor: true },
    });
    if (!["resolved", "closed"].includes(d.status) || !d.decision || !["full_refund", "partial_refund"].includes(d.decision))
      throw refusal(d.status);
    // T5-28 (review R3): a payment inside a Scheduled / Processing settlement batch cannot be refunded: STL-05 would then
    // refuse the whole batch and it could never be paid. Lock rank: order → payment → dispute → settlement; the status is
    // re-read under the lock.
    const item = await t.tx.settlementItem.findFirst({ where: { paymentId: g.payment.id }, select: { settlementId: true } });
    if (item) {
      const [s] = await lockSettlements(t, [item.settlementId]);
      if (s && UNPAID_SETTLEMENT.includes(s.status))
        throw conflict(
          "invalid_state_transition",
          s.status === "failed"
            ? `This payment is in settlement ${s.publicId}, which failed and can be retried. Resolve that batch first.`
            : `This payment is in settlement ${s.publicId}, which is not paid yet. Mark that batch paid or failed first.`,
          {
          entity: "settlement",
          currentStatus: s.status,
          attemptedAction: "record_refund",
          settlementId: s.publicId,
        });
    }
    const amount = BigInt(input.amountMinor);
    const issues = [];
    // B-13: with instalment rows, the refunds recorded for this dispute on the order's other rows count too.
    const earlier = g.payments
      .filter((p) => p.id !== g.payment.id && p.refundDisputeId === locked.id)
      .reduce((sum, p) => sum + (p.refundedAmountMinor ?? 0n), 0n);
    if (d.refundAmountMinor !== null && amount + earlier > d.refundAmountMinor)
      issues.push({ path: "amountMinor", code: "exceeds_decision", message: "The refund can't exceed the dispute's refund amount." });
    if (g.payment.amountMinor !== undefined && amount > g.payment.amountMinor)
      issues.push({ path: "amountMinor", code: "exceeds_payment", message: "The refund can't exceed the payment amount." });
    else if (
      POST_RECEIPT.includes(g.payment.status) &&
      (g.payment.refundDisputeId ?? null) === null &&
      g.payment.receivedAmountMinor !== undefined &&
      amount > g.payment.receivedAmountMinor
    )
      issues.push({ path: "amountMinor", code: "exceeds_received", message: "Record the payment receipt first: the refund can't exceed the amount received." });
    if (issues.length) throw validationFailed(issues);
    return recordRefund(t, g.order, g.payment, orderCaller(ctx, "staff", "admin.finance.refund_record", null, meta), {
      dispute: { id: locked.id, publicId: locked.publicId },
      amountMinor: amount,
      reference: input.reference,
      note: input.note ?? null,
      siblings: g.payments,
    });
  });
  return paymentView(ctx, paymentId);
}

/** PAY-10 (B-13, FF_PAYMENT_INSTALMENTS; the route serves it only with the flag on): split off an instalment row. */
export async function addAdminInstalment(
  ctx: Ctx,
  paymentId: string,
  input: { amountMinor: number; label: string; sourceLabel?: string; note?: string },
  meta: RequestMeta,
) {
  const created = await financeWrite(ctx, paymentId, (t, g) =>
    addInstalment(t, g.order, g.payments, g.payment, orderCaller(ctx, "staff", "admin.finance.clear", null, meta), {
      amountMinor: BigInt(input.amountMinor),
      label: input.label,
      sourceLabel: input.sourceLabel ?? null,
      note: input.note ?? null,
    }),
  );
  return paymentView(ctx, created.id);
}

/** PAY-11 (B-97, FF_REFUND_OUTCOMES; the route serves it only with the flag on): close a cancelled / rejected order's row. */
export async function closeAdminPayment(ctx: Ctx, paymentId: string, input: { reason: string; refundReference?: string }, meta: RequestMeta) {
  await financeWrite(ctx, paymentId, (t, g) =>
    closePayment(t, g.order, g.payment, orderCaller(ctx, "staff", "admin.finance.refund_record", null, meta), {
      reason: input.reason,
      refundReference: input.refundReference ?? null,
      refundCaller: orderCaller(ctx, "staff", "admin.finance.refund_record", null, meta),
    }),
  );
  return paymentView(ctx, paymentId);
}

export { toUsdMinor };
