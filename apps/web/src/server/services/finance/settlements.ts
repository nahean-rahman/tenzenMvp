// Backend package A (T5-09; CTO D5, ADR-011 item 5; BR-FIN-01…06, BR-NOT-09/14): settlement batches.
// STL-01 list, STL-02 create (one supplier, one currency, Cleared payments in no other settlement, fees 0 (B-17),
// `net_usd_minor` at the FX-03 rate read inside the transaction, two-person bar frozen at creation, `bank_last4`
// snapshot), STL-03 detail, STL-04 approve (settlement-state `approveSettlement`: the two-person rule), STL-05 mark paid
// (payments → Settled through order-state `settlePayments`, BR-NOT-09), STL-06 mark failed (Super Admin alert BR-NOT-14),
// STL-07 retry, STL-08 reconcile (FF_BANK_RECONCILIATION only; the route 404s otherwise). Status changes go only through
// settlement-state (`moveSettlement` / `approveSettlement`) and order-state (payments), inside one runTradeTransaction
// with the lock rank order → payment → settlement; every change writes its audit row in that transaction.
import { getEnv } from "@/env";
import { Prisma } from "@tenzen/db";
import { can, requiresSecondApproval, type Currency, type SettlementStatus } from "@tenzen/shared";
import { audit, actorOf, type RequestMeta } from "../../audit";
import { loadFxTable } from "../../catalog/fx";
import { now } from "../../clock";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { ApiError, conflict, notFound, validationFailed, type ValidationIssue } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import { mayViewStaffFinanceAmounts } from "../finance-access";
import { toUsdMinor } from "./payments";
import { completeOrdersOnSettlement, lockPayments, lockSettlementGraph, lockSettlements, orderCaller, settlePayments } from "../order-state";
import { offsetCursor, readOffset } from "../paging";
import { approveSettlement, moveSettlement, notifySettlementFailed, notifySettlementPaid } from "../settlement-state";
import { platformFeeBps, platformFeeMinor } from "../platform-settings";
import { runTradeTransaction, type TradeContext } from "../trade-state";
import { auditHistory, countsOf, dayRange, iso, shown, staffRef, supplierRef, supplierRefSelect, utcDay, type Ctx } from "./common";
import { containsText } from "../like";

const SETTLEMENT_STATUS_LIST: readonly SettlementStatus[] = ["scheduled", "processing", "paid", "failed"];

export const settlementSummarySelect = {
  id: true,
  publicId: true,
  supplierId: true,
  status: true,
  periodStart: true,
  periodEnd: true,
  currency: true,
  grossMinor: true,
  feesMinor: true,
  netMinor: true,
  netUsdMinor: true,
  requiresSecondApproval: true,
  firstApprovedById: true,
  firstApprovedBy: { select: { id: true, name: true } },
  firstApprovedAt: true,
  secondApprovedBy: { select: { id: true, name: true } },
  secondApprovedAt: true,
  bankLast4: true,
  payoutReference: true,
  paidAt: true,
  failedAt: true,
  failedReason: true,
  retryCount: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
  version: true,
  fxRateToUsd: true,
  fxRateEffectiveAt: true,
  reconciledAt: true,
  reconcileReference: true,
  reconciledAmountMinor: true,
  supplier: { select: supplierRefSelect },
  _count: { select: { items: true } },
} as const satisfies Prisma.SettlementSelect;
type SummaryRow = Prisma.SettlementGetPayload<{ select: typeof settlementSummarySelect }>;

export function settlementSummaryDto(ctx: Ctx, s: SummaryRow) {
  const visible = mayViewStaffFinanceAmounts(ctx);
  return {
    id: s.publicId,
    supplier: supplierRef(s.supplier),
    status: s.status,
    periodStart: utcDay(s.periodStart),
    periodEnd: utcDay(s.periodEnd),
    currency: s.currency,
    gross: shown(visible, s.grossMinor, s.currency),
    fees: shown(visible, s.feesMinor, s.currency),
    net: shown(visible, s.netMinor, s.currency),
    netUsd: shown(visible, s.netUsdMinor, "USD"),
    masked: !visible,
    paymentCount: Math.max(1, s._count.items),
    requiresSecondApproval: s.requiresSecondApproval,
    firstApprovedBy: staffRef(s.firstApprovedBy),
    firstApprovedAt: iso(s.firstApprovedAt),
    secondApprovedBy: staffRef(s.secondApprovedBy),
    secondApprovedAt: iso(s.secondApprovedAt),
    bankLast4: s.bankLast4?.trim() || null,
    payoutReference: s.payoutReference ?? null,
    paidAt: iso(s.paidAt),
    failedAt: iso(s.failedAt),
    failedReason: s.failedReason ?? null,
    retryCount: s.retryCount,
    reconciledAt: iso(s.reconciledAt),
    reconcileReference: s.reconcileReference ?? null,
    reconciledAmount: s.reconciledAmountMinor === null ? null : shown(visible, s.reconciledAmountMinor, s.currency),
    createdAt: s.createdAt.toISOString(),
    createdBy: staffRef(s.createdBy),
    version: s.version,
  };
}

// ---- STL-01 ------------------------------------------------------------------------------------------------------------
export interface SettlementListQuery {
  status?: SettlementStatus[];
  supplierId?: string;
  currency?: string;
  awaitingSecondApproval?: boolean;
  createdFrom?: string;
  createdTo?: string;
  q?: string;
  cursor?: string;
  limit: number;
}

/** B-106 (approved D-31): the caller holds the Finance system role (a custom role does not count). */
export const holdsFinanceRole = (ctx: Ctx): boolean => !ctx.principal.impersonation && ctx.principal.staffRoles.includes("finance");

const AWAITING_SECOND: Prisma.SettlementWhereInput = { status: "scheduled", requiresSecondApproval: true, firstApprovedById: { not: null } };

export async function listAdminSettlements(ctx: Ctx, q: SettlementListQuery) {
  const offset = readOffset(q.cursor);
  const and: Prisma.SettlementWhereInput[] = [];
  if (q.supplierId) and.push({ supplier: { publicId: q.supplierId } });
  if (q.currency) and.push({ currency: q.currency });
  if (q.awaitingSecondApproval === true) and.push(AWAITING_SECOND);
  if (q.awaitingSecondApproval === false) and.push({ NOT: AWAITING_SECOND });
  const created = dayRange(q.createdFrom, q.createdTo, ["createdFrom", "createdTo"]);
  if (created) and.push({ createdAt: created });
  if (q.q) {
    const s = containsText(q.q.trim());
    and.push({ OR: [{ publicId: s }, { payoutReference: s }, { supplier: { legalName: s } }, { supplier: { brandName: s } }] });
  }
  const where = { AND: [...and, ...(q.status?.length ? [{ status: { in: q.status } }] : [])] };
  const [rows, counts] = await Promise.all([
    db().settlement.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: q.limit + 1, select: settlementSummarySelect }),
    db().settlement.groupBy({ by: ["status"], where: { AND: and }, _count: { _all: true } }),
  ]);
  return {
    items: rows.slice(0, q.limit).map((r) => settlementSummaryDto(ctx, r)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    statusCounts: countsOf(SETTLEMENT_STATUS_LIST, counts.map((c) => ({ key: c.status, n: c._count._all }))),
  };
}

// ---- STL-03 ------------------------------------------------------------------------------------------------------------
export async function getAdminSettlement(ctx: Ctx, publicId: string) {
  const client = db();
  const s = await client.settlement.findUnique({ where: { publicId }, select: settlementSummarySelect });
  if (!s) throw notFound("Settlement");
  const visible = mayViewStaffFinanceAmounts(ctx);
  const [items, history] = await Promise.all([
    client.settlementItem.findMany({
      where: { settlementId: s.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        paymentId: true,
        grossMinor: true,
        feeMinor: true,
        netMinor: true,
        payment: { select: { status: true } },
        order: { select: { publicId: true, status: true, buyerCompany: { select: { name: true } } } },
      },
    }),
    auditHistory(client, ctx, { entityType: "Settlement", entityId: s.id }),
  ]);
  const settle = can(ctx.principal, "admin.finance.settle");
  const me = ctx.user.id;
  const flags = await getFlags();
  // B-106 (approved D-31): the second approval of a two-person settlement needs the Finance system role.
  const awaitingSecond = s.requiresSecondApproval && s.firstApprovedById !== null;
  const mayApprove = !awaitingSecond || (s.firstApprovedById !== me && holdsFinanceRole(ctx));
  return {
    ...settlementSummaryDto(ctx, s),
    fxRateToUsd: s.fxRateToUsd.toFixed(8),
    fxRateEffectiveAt: iso(s.fxRateEffectiveAt),
    items: items.map((i) => ({
      order: { id: i.order.publicId, status: i.order.status },
      paymentId: i.paymentId,
      paymentStatus: i.payment?.status ?? null,
      buyerName: i.order.buyerCompany.name,
      gross: shown(visible, i.grossMinor, s.currency),
      fee: shown(visible, i.feeMinor, s.currency),
      net: shown(visible, i.netMinor, s.currency),
    })),
    actions: {
      approve: settle && s.status === "scheduled" && mayApprove,
      markPaid: settle && s.status === "processing",
      markFailed: settle && s.status === "processing",
      retry: settle && s.status === "failed",
      reconcile: settle && flags.FF_BANK_RECONCILIATION === true && s.status === "paid" && s.reconciledAt === null,
    },
    history,
  };
}

// ---- STL-02 ------------------------------------------------------------------------------------------------------------
export interface SettlementCreateInput {
  supplierId: string;
  paymentIds: string[];
  periodStart?: string;
  periodEnd?: string;
  note?: string;
}

/** FF_SETTLEMENT_GUARDS (BR-FIN-24 proposed, B-99): 422 `bank_account_missing`. */
const bankMissing = () =>
  new ApiError("VALIDATION_FAILED", "This supplier has no payout bank account on file.", {
    reason: "bank_account_missing",
    issues: [{ path: "supplierId", code: "bank_account_missing", message: "This supplier has no payout bank account on file." }],
  });

export async function createAdminSettlement(ctx: Ctx, input: SettlementCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  // D-34 payment Model A: the buyer has already paid the supplier, so a payout batch would pay twice.
  if (!getEnv().SETTLEMENTS_ENABLED)
    throw conflict("payment_model_a", "Settlements are off: buyers pay suppliers directly under payment Model A.");
  const supplier = await db().supplierCompany.findUnique({ where: { publicId: input.supplierId }, select: { id: true, publicId: true } });
  if (!supplier) throw validationFailed([{ path: "supplierId", code: "not_found", message: "Supplier not found." }]);
  const flags = await getFlags();
  const caller = orderCaller(ctx, "staff", "admin.finance.settle", null, meta);
  const created = await runTradeTransaction(
    async (t) => {
      // Lock rank: payments (ascending) → settlement insert.
      const locked = await lockPayments(t, input.paymentIds);
      const byId = new Map(locked.map((p) => [p.id, p]));
      const facts = await t.tx.payment.findMany({
        where: { id: { in: input.paymentIds } },
        select: {
          id: true,
          clearedAt: true,
          createdReason: true,
          settlementItems: { select: { id: true }, take: 1 },
          order: { select: { id: true, supplierId: true, deletedAt: true, hasOpenDispute: true, fxRateToUsd: true } },
        },
      });
      const factOf = new Map(facts.map((f) => [f.id, f]));
      const instalmentOrders = new Set(facts.filter((f) => f.createdReason === "instalment").map((f) => f.order.id));
      const issues: ValidationIssue[] = [];
      const currency = byId.get(input.paymentIds[0]!)?.currency ?? null;
      const seenOrders = new Set<string>();
      input.paymentIds.forEach((id, i) => {
        const p = byId.get(id);
        const f = factOf.get(id);
        const path = `paymentIds.${i}`;
        if (!p || !f || f.order.deletedAt) return void issues.push({ path, code: "not_found", message: "Payment not found." });
        if (f.order.supplierId !== supplier.id) return void issues.push({ path, code: "other_supplier", message: "The payment belongs to another supplier." });
        if (p.status !== "cleared") return void issues.push({ path, code: "not_cleared", message: "Only Cleared payments can be settled." });
        if (f.settlementItems.length) return void issues.push({ path, code: "already_settled", message: "The payment is already in a settlement." });
        if (p.currency !== currency) return void issues.push({ path, code: "currency_mismatch", message: "A settlement has one currency." });
        // B-13 (FF_PAYMENT_INSTALMENTS): the instalment rows of one order settle together; any other second payment of an
        // order stays refused.
        if (seenOrders.has(f.order.id) && !(t.flags.FF_PAYMENT_INSTALMENTS && instalmentOrders.has(f.order.id)))
          return void issues.push({ path, code: "duplicate_order", message: "Another selected payment belongs to the same order." });
        if (t.flags.FF_SETTLEMENT_GUARDS && f.order.hasOpenDispute)
          return void issues.push({ path, code: "open_dispute", message: "The order has an open dispute." });
        seenOrders.add(f.order.id);
      });
      if (!issues.length && t.flags.FF_PAYMENT_INSTALMENTS && seenOrders.size) {
        // B-13: a Cleared instalment row of an included order that is left out (and in no other batch) → 422.
        const left = await t.tx.payment.findMany({
          where: { orderId: { in: [...seenOrders] }, status: "cleared", id: { notIn: input.paymentIds }, settlementItems: { none: {} } },
          select: { id: true, order: { select: { publicId: true } } },
        });
        for (const l of left)
          issues.push({ path: "paymentIds", code: "instalments_incomplete", message: `Add every cleared instalment of ${l.order.publicId} to this settlement.` });
      }
      if (issues.length) throw validationFailed(issues);

      const bank = await t.tx.supplierBankAccount.findFirst({
        where: { supplierId: supplier.id, isPrimary: true, deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: { last4: true },
      });
      if (!bank && t.flags.FF_SETTLEMENT_GUARDS) throw bankMissing();

      // B-97: a payment's gross is what remains after a recorded refund (amount − refunded; equal to the amount without one).
      // BR-FIN-07 (approved D-31, B-17): the fee per payment is the SET-02 platform fee percentage (0 % in V1; 0 while
      // FF_PLATFORM_FEE is off), so the totals are unchanged at 0 %.
      const bps = await platformFeeBps(t.flags, t.tx);
      const lines = locked.map((p) => {
        const g = (p.amountMinor ?? 0n) - (p.refundedAmountMinor ?? 0n);
        const fee = platformFeeMinor(g, bps);
        return { p, gross: g, fee, net: g - fee };
      });
      const lineOf = new Map(lines.map((l) => [l.p.id, l]));
      const gross = lines.reduce((sum, l) => sum + l.gross, 0n);
      const fees = lines.reduce((sum, l) => sum + l.fee, 0n);
      const net = gross - fees;
      let netUsd = net;
      let fxRateToUsd = "1";
      let fxRateEffectiveAt: Date | null = null;
      if (currency !== "USD") {
        const fx = await loadFxTable(t.tx);
        const row = fx.rate(currency as Currency, "USD");
        if (!row) throw conflict("fx_rate_unavailable", "No USD exchange rate is recorded for this currency. Set one in Settings → Currency first.");
        netUsd = fx.convert(net, currency as Currency, "USD");
        fxRateToUsd = row.rate;
        fxRateEffectiveAt = new Date(row.effectiveAt);
      }

      // T5-28 (security S1): the BR-FIN-04 bar is measured on each included order's USD rate frozen at order submission
      // (`orders.fx_rate_to_usd`), so an FX-03 change made just before the batch cannot lift it below $50,000. The live-rate
      // `net_usd_minor` above still counts too (the DB CHECK ties it to the flag), so a rate change can only add approvals.
      const thresholdUsd = locked.reduce((sum, p) => {
        const amount = lineOf.get(p.id)!.net;
        const rate = factOf.get(p.id)!.order.fxRateToUsd;
        return sum + (p.currency === "USD" ? amount : toUsdMinor(amount, rate));
      }, 0n);
      let needsSecond = requiresSecondApproval(thresholdUsd) || requiresSecondApproval(netUsd);
      let openSupplierUsd: bigint | null = null;
      if (t.flags.FF_SETTLEMENT_AGGREGATE_THRESHOLD === true && !needsSecond) {
        // B-103 (proposed BR-FIN-26): the supplier's other Scheduled / Processing batches count towards the bar, so a payout
        // split into batches under $50,000 each still needs the second approval. Serialised per supplier.
        await t.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`settlement-threshold:${supplier.id}`}))`;
        const open = await t.tx.settlement.aggregate({
          where: { supplierId: supplier.id, status: { in: ["scheduled", "processing"] } },
          _sum: { netUsdMinor: true },
        });
        openSupplierUsd = open._sum.netUsdMinor ?? 0n;
        needsSecond = requiresSecondApproval(thresholdUsd + openSupplierUsd);
      }

      const cleared = facts.map((f) => f.clearedAt ?? t.at).sort((a, b) => a.getTime() - b.getTime());
      const periodStart = input.periodStart ? new Date(`${input.periodStart}T00:00:00Z`) : new Date(`${utcDay(cleared[0] ?? t.at)}T00:00:00Z`);
      const periodEnd = input.periodEnd ? new Date(`${input.periodEnd}T00:00:00Z`) : new Date(`${utcDay(cleared[cleared.length - 1] ?? t.at)}T00:00:00Z`);
      if (periodEnd.getTime() < periodStart.getTime())
        throw validationFailed([{ path: "periodEnd", code: "invalid_range", message: "The period end must not be before its start." }]);

      const s = await t.tx.settlement.create({
        data: {
          supplierId: supplier.id,
          periodStart,
          periodEnd,
          grossMinor: gross,
          feesMinor: fees,
          netMinor: net,
          currency: currency!,
          netUsdMinor: netUsd,
          fxRateToUsd: new Prisma.Decimal(fxRateToUsd),
          fxRateEffectiveAt,
          requiresSecondApproval: needsSecond,
          bankLast4: bank?.last4 ?? null,
          createdById: ctx.user.id,
        },
        select: { id: true, publicId: true },
      });
      await t.tx.settlementItem.createMany({
        data: input.paymentIds.map((id) => {
          const l = lineOf.get(id)!;
          return { settlementId: s.id, orderId: l.p.orderId, paymentId: id, grossMinor: l.gross, feeMinor: l.fee, netMinor: l.net };
        }),
      });
      await audit(t.tx, {
        actor: caller.audit,
        action: "settlement.created",
        entityType: "Settlement",
        entityId: s.id,
        entityPublicId: s.publicId,
        after: {
          status: "scheduled",
          supplierId: supplier.publicId,
          currency,
          grossMinor: Number(gross),
          feesMinor: Number(fees),
          netMinor: Number(net),
          netUsdMinor: Number(netUsd),
          requiresSecondApproval: needsSecond,
          bankLast4: bank?.last4 ?? null,
        },
        metadata: {
          paymentIds: input.paymentIds,
          fxRateToUsd,
          thresholdUsdMinor: Number(thresholdUsd),
          platformFeeBps: Number(bps),
          ...(openSupplierUsd !== null ? { openSupplierUsdMinor: Number(openSupplierUsd) } : {}),
          ...(input.note ? { note: input.note } : {}),
        },
        meta,
      });
      return s;
    },
    { flags },
  ).catch((e: unknown) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw conflict("concurrent_update", "Someone else is changing this. Try again.");
    throw e;
  });
  return getAdminSettlement(ctx, created.publicId);
}

// ---- STL-04…08 ---------------------------------------------------------------------------------------------------------
async function settlementIdOf(publicId: string): Promise<{ id: string; supplierId: string }> {
  const s = await db().settlement.findUnique({ where: { publicId }, select: { id: true, supplierId: true } });
  if (!s) throw notFound("Settlement");
  return s;
}

const settleCaller = (ctx: Ctx, meta: RequestMeta) => orderCaller(ctx, "staff", "admin.finance.settle", null, meta);

/**
 * FF_SETTLEMENT_GUARDS (B-97, approved D-31), extended 18 Dec 2026 (security/finance review T5): the open-dispute check at
 * batch creation also runs at approval and at mark-paid, because an order can be disputed after its batch was created.
 * Restrict-only (B-55). Runs inside the transaction, after the settlement row is locked.
 */
async function refuseOpenDisputes(t: TradeContext, settlementId: string) {
  if (!t.flags.FF_SETTLEMENT_GUARDS) return;
  const disputed = await t.tx.settlementItem.findMany({
    where: { settlementId, order: { hasOpenDispute: true } },
    select: { order: { select: { publicId: true } } },
  });
  if (disputed.length)
    throw conflict("open_dispute", `Resolve the open dispute on ${disputed.map((d) => d.order.publicId).join(", ")} before paying this settlement.`);
}

/** STL-04: the two-person rule lives in settlement-state `approveSettlement`. */
export async function approveAdminSettlement(ctx: Ctx, publicId: string, input: { note?: string }, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const s = await settlementIdOf(publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const [locked] = await lockSettlements(t, [s.id]);
      if (!locked) throw notFound("Settlement");
      if (t.flags.FF_SETTLEMENT_GUARDS && locked.status === "scheduled") {
        const bank = await t.tx.supplierBankAccount.count({ where: { supplierId: s.supplierId, isPrimary: true, deletedAt: null } });
        if (!bank) throw bankMissing();
      }
      await refuseOpenDisputes(t, s.id);
      await approveSettlement(t, locked, settleCaller(ctx, meta), { note: input.note ?? null });
    },
    { flags },
  );
  return getAdminSettlement(ctx, publicId);
}

/** STL-05 (BR-FIN-03/06): Processing → Paid with the payout reference; payments → Settled; BR-NOT-09 notices. */
export async function markAdminSettlementPaid(ctx: Ctx, publicId: string, input: { reference: string; paidAt?: string }, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const paidAt = input.paidAt ? new Date(input.paidAt) : null;
  if (paidAt && paidAt.getTime() > now().getTime())
    throw validationFailed([{ path: "paidAt", code: "in_future", message: "The payout date can't be in the future." }]);
  const s = await settlementIdOf(publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const g = await lockSettlementGraph(t, s.id, { orders: t.flags.FF_COMPLETE_ON_SETTLEMENT === true });
      if (!g) throw notFound("Settlement");
      await refuseOpenDisputes(t, s.id);
      const caller = settleCaller(ctx, meta);
      await moveSettlement(t, g.settlement, {
        to: "paid",
        action: "mark_paid",
        caller,
        data: { payoutReference: input.reference, paidAt: paidAt ?? t.at },
        after: { payoutReference: input.reference },
        metadata: { paymentCount: g.payments.length },
      });
      await settlePayments(t, g.payments, caller, g.settlement);
      await completeOrdersOnSettlement(t, g.orders, caller);
      const orders = await t.tx.settlementItem.findMany({
        where: { settlementId: s.id },
        select: { order: { select: { publicId: true, buyerCompanyId: true } } },
      });
      notifySettlementPaid(t, { publicId: g.settlement.publicId, supplierId: g.settlement.supplierId, payoutReference: input.reference }, orders.map((o) => o.order));
    },
    { flags },
  );
  return getAdminSettlement(ctx, publicId);
}

/** STL-06 (BR-FIN-03, BR-NOT-14): Processing → Failed with a reason; Super Admins alerted. */
export async function markAdminSettlementFailed(ctx: Ctx, publicId: string, input: { reason: string }, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const s = await settlementIdOf(publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const [locked] = await lockSettlements(t, [s.id]);
      if (!locked) throw notFound("Settlement");
      await moveSettlement(t, locked, {
        to: "failed",
        action: "mark_failed",
        caller: settleCaller(ctx, meta),
        data: { failedAt: t.at, failedReason: input.reason },
        after: { failedReason: input.reason },
        metadata: { reason: input.reason },
      });
      notifySettlementFailed(t, locked, input.reason);
    },
    { flags },
  );
  return getAdminSettlement(ctx, publicId);
}

/** STL-07: Failed → Processing (`retry_count` + 1); approvals stand. */
export async function retryAdminSettlement(ctx: Ctx, publicId: string, input: { note?: string }, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const s = await settlementIdOf(publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const [locked] = await lockSettlements(t, [s.id]);
      if (!locked) throw notFound("Settlement");
      await moveSettlement(t, locked, {
        to: "processing",
        action: "retry",
        caller: settleCaller(ctx, meta),
        data: { retryCount: { increment: 1 } },
        after: { retryCount: locked.retryCount + 1 },
        metadata: input.note ? { note: input.note } : {},
      });
    },
    { flags },
  );
  return getAdminSettlement(ctx, publicId);
}

/**
 * STL-08 (BR-FIN-19 approved D-31, B-18; FF_BANK_RECONCILIATION, served only with the flag on): records a bank-statement
 * match for a Paid settlement as a non-status update (`reconciled_*` columns, audit `settlement.reconciled`). The same
 * values again change nothing; other values on a reconciled batch → 409 `already_reconciled`. Other statuses → 409.
 */
export async function reconcileAdminSettlement(
  ctx: Ctx,
  publicId: string,
  input: { statementReference: string; matchedAmountMinor: number; note?: string },
  meta: RequestMeta,
) {
  assertWriteAllowed(ctx);
  const s = await settlementIdOf(publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const [locked] = await lockSettlements(t, [s.id]);
      if (!locked) throw notFound("Settlement");
      if (locked.status !== "paid")
        throw conflict("invalid_state_transition", "Only a paid settlement can be reconciled.", {
          entity: "settlement",
          currentStatus: locked.status,
          attemptedAction: "reconcile",
        });
      await recordSettlementReconciliation(t.tx, ctx, locked, { reference: input.statementReference, amountMinor: BigInt(input.matchedAmountMinor), note: input.note ?? null }, meta);
    },
    { flags },
  );
  return getAdminSettlement(ctx, publicId);
}

/**
 * STL-08 / STL-15: writes the reconciliation of a locked Paid settlement (guarded non-status update + audit). Returns
 * false when the same values are already recorded; other values on a reconciled batch → 409 `already_reconciled`.
 */
export async function recordSettlementReconciliation(
  tx: Prisma.TransactionClient,
  ctx: Ctx,
  locked: { id: string; publicId: string },
  input: { reference: string; amountMinor: bigint; note?: string | null; bankLineId?: string },
  meta: RequestMeta,
): Promise<boolean> {
  const cur = await tx.settlement.findUniqueOrThrow({
    where: { id: locked.id },
    select: { reconciledAt: true, reconcileReference: true, reconciledAmountMinor: true },
  });
  if (cur.reconciledAt) {
    if (cur.reconcileReference === input.reference && cur.reconciledAmountMinor === input.amountMinor) return false;
    throw conflict("already_reconciled", `Settlement ${locked.publicId} is already reconciled with ${cur.reconcileReference}.`, {
      entity: "settlement",
      currentStatus: "paid",
      attemptedAction: "reconcile",
    });
  }
  const { count } = await tx.settlement.updateMany({
    where: { id: locked.id, status: "paid", reconciledAt: null },
    data: { reconciledAt: new Date(), reconciledById: ctx.user.id, reconcileReference: input.reference, reconciledAmountMinor: input.amountMinor, version: { increment: 1 } },
  });
  if (count !== 1) throw conflict("concurrent_update", "Someone else is changing this. Try again.");
  await audit(tx, {
    actor: actorOf(ctx),
    action: "settlement.reconciled",
    entityType: "Settlement",
    entityId: locked.id,
    entityPublicId: locked.publicId,
    after: { statementReference: input.reference, matchedAmountMinor: Number(input.amountMinor) },
    metadata: { ...(input.note ? { note: input.note } : {}), ...(input.bankLineId ? { bankLineId: input.bankLineId } : {}) },
    meta,
  });
  return true;
}
