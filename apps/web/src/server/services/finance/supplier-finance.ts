// Backend package A (T5-09): supplier Finance (WF-053 / WF-054; 05 §12, D-03 tracking-only). SFIN-01 summary tiles,
// SFIN-02 payment rows with the clearance predicate (ADR-011 item 2), SFIN-03 / SFIN-04 settlement history and detail
// (no approver identities, no USD conversion, fees hidden while FF_PLATFORM_FEE is off), SFIN-05 CSV export
// (FF_EXTRA_EXPORTS only; the route 404s otherwise). Scope = the caller's active supplier company (finance-access list
// scopes; another company's settlement → 404). Roles without `supplier.finance.view` are refused by the route (403,
// BR-FIN-20). Hold reasons and staff names are never returned.
//
// CTO D13 (masking under impersonation): a "view as" session whose staff user lacks `admin.finance.amounts.view` (e.g.
// Support viewing as a supplier Finance user) reads SFIN-01…04 with every amount `null` and `masked: true`
// (`mayViewSettlementAmounts`, finance-access/mask.ts; T5-13). Counts, statuses and dates stay visible. SFIN-05 needs
// `supplier.finance.manage`, which a view-as principal never holds.
import { type Prisma } from "@tenzen/db";
import { ORDER_CLEARANCE_DAYS, clearanceState, type PaymentStatus, type SettlementStatus } from "@tenzen/shared";
import { audit, actorOf, type RequestMeta } from "../../audit";
import { now } from "../../clock";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { forbidden, notFound, validationFailed } from "../../http/errors";
import type { MembershipInfo } from "../../session";
import {
  maskedMoney,
  mayViewSettlementAmounts,
  moneyDto,
  settlementReadVia,
  supplierPaymentsWhere,
  supplierSettlementsWhere,
  type MoneyDto,
} from "../finance-access";
import { offsetCursor, readOffset } from "../paging";
import { toCsv } from "../verification-review";
import { dayRange, iso, utcDay, type Ctx } from "./common";
import { containsText } from "../like";

const DAY = 86_400_000;

/** The caller's supplier company and whether its amounts are visible (D13: false only under a masking view-as). */
function supplierScope(ctx: Ctx): { m: MembershipInfo; visible: boolean } {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m) throw forbidden("missing_permission");
  return { m, visible: mayViewSettlementAmounts(ctx, { supplierId: m.companyId }) };
}

/** A masked amount (`null`) or its money DTO. */
const amountOrNull = (visible: boolean, minor: bigint | number, currency: string): MoneyDto | null =>
  visible ? moneyDto(minor, currency) : null;

/** One total per currency (no conversion). */
function totals(rows: { currency: string; sum: bigint | null }[]): MoneyDto[] {
  return rows
    .filter((r) => r.sum !== null)
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map((r) => moneyDto(r.sum ?? 0n, r.currency));
}

async function paymentTile(where: Prisma.PaymentWhereInput, visible: boolean) {
  const g = await db().payment.groupBy({ by: ["currency"], where, _count: { _all: true }, _sum: { amountMinor: true } });
  return {
    count: g.reduce((n, r) => n + r._count._all, 0),
    totals: visible ? totals(g.map((r) => ({ currency: r.currency, sum: r._sum.amountMinor }))) : null,
    masked: !visible,
  };
}

/** SFIN-01. */
export async function getSupplierFinanceSummary(ctx: Ctx) {
  const { m, visible } = supplierScope(ctx);
  const at = now();
  const scope = supplierPaymentsWhere(m.companyId);
  const yearStart = new Date(Date.UTC(at.getUTCFullYear(), 0, 1));
  const [pending, cleared, settled, exceptions, bank] = await Promise.all([
    paymentTile({
      AND: [scope, { OR: [{ status: "pending_clearance" }, { status: "on_hold", onHoldFromStatus: "pending_clearance" }] }],
    }, visible),
    paymentTile({ AND: [scope, { clearedAt: { gte: new Date(at.getTime() - 30 * DAY) } }] }, visible),
    db()
      .settlement.groupBy({
        by: ["currency"],
        where: { AND: [supplierSettlementsWhere(m.companyId), { status: "paid", paidAt: { gte: yearStart } }] },
        _count: { _all: true },
        _sum: { netMinor: true },
      })
      .then((g) => ({
        count: g.reduce((n, r) => n + r._count._all, 0),
        totals: visible ? totals(g.map((r) => ({ currency: r.currency, sum: r._sum.netMinor }))) : null,
        masked: !visible,
      })),
    paymentTile({ AND: [scope, { status: { in: ["on_hold", "refunded", "partially_refunded"] } }] }, visible),
    db().supplierBankAccount.findFirst({
      where: { supplierId: m.companyId, isPrimary: true, deletedAt: null },
      orderBy: { createdAt: "desc" },
      select: { last4: true },
    }),
  ]);
  return {
    pendingClearance: pending,
    cleared30d: cleared,
    settledYtd: settled,
    exceptions,
    clearanceDays: ORDER_CLEARANCE_DAYS,
    bankLast4: bank?.last4?.trim() || null,
  };
}

// ---- SFIN-02 -----------------------------------------------------------------------------------------------------------
const paymentRowSelect = {
  id: true,
  status: true,
  amountMinor: true,
  currency: true,
  clearanceEligibleAt: true,
  clearedAt: true,
  holdSource: true,
  createdAt: true,
  order: { select: { publicId: true, status: true, hasOpenDispute: true, buyerCompany: { select: { name: true, country: true } } } },
  settlementItems: { select: { settlement: { select: { publicId: true, status: true } } }, take: 1 },
} as const satisfies Prisma.PaymentSelect;

export async function listSupplierPayments(ctx: Ctx, q: { status?: PaymentStatus[]; q?: string; cursor?: string; limit: number }) {
  const { m, visible } = supplierScope(ctx);
  const at = now();
  const offset = readOffset(q.cursor);
  const and: Prisma.PaymentWhereInput[] = [supplierPaymentsWhere(m.companyId)];
  if (q.status?.length) and.push({ status: { in: q.status } });
  if (q.q) {
    const s = containsText(q.q.trim());
    and.push({ OR: [{ order: { publicId: s } }, { order: { buyerCompany: { name: s } } }] });
  }
  const rows = await db().payment.findMany({
    where: { AND: and },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
    select: paymentRowSelect,
  });
  return {
    items: rows.slice(0, q.limit).map((r) => {
      const s = r.settlementItems[0]?.settlement ?? null;
      return {
        id: r.id,
        order: { id: r.order.publicId, status: r.order.status, hasOpenDispute: r.order.hasOpenDispute },
        buyer: { name: r.order.buyerCompany.name, country: r.order.buyerCompany.country?.trim() || null },
        ...maskedMoney(visible, r.amountMinor, r.currency),
        status: r.status,
        clearance: clearanceState(
          { status: r.status, clearanceEligibleAt: r.clearanceEligibleAt, holdSource: r.holdSource ?? null },
          { hasOpenDispute: r.order.hasOpenDispute },
          at,
        ),
        clearedAt: iso(r.clearedAt),
        settlement: s ? { id: s.publicId, status: s.status } : null,
      };
    }),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

// ---- SFIN-03 / SFIN-04 -------------------------------------------------------------------------------------------------
const settlementSelect = {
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
  paidAt: true,
  failedAt: true,
  bankLast4: true,
  payoutReference: true,
  _count: { select: { items: true } },
} as const satisfies Prisma.SettlementSelect;
type SettlementRow = Prisma.SettlementGetPayload<{ select: typeof settlementSelect }>;

function supplierSettlementSummary(s: SettlementRow, showFees: boolean, visible: boolean) {
  return {
    id: s.publicId,
    status: s.status,
    periodStart: utcDay(s.periodStart),
    periodEnd: utcDay(s.periodEnd),
    paymentCount: Math.max(1, s._count.items),
    gross: amountOrNull(visible, s.grossMinor, s.currency),
    fees: showFees ? amountOrNull(visible, s.feesMinor, s.currency) : null,
    net: amountOrNull(visible, s.netMinor, s.currency),
    masked: !visible,
    paidAt: iso(s.paidAt),
  };
}

export async function listSupplierSettlements(ctx: Ctx, q: { status?: SettlementStatus[]; cursor?: string; limit: number }) {
  const { m, visible } = supplierScope(ctx);
  const flags = await getFlags();
  const offset = readOffset(q.cursor);
  const rows = await db().settlement.findMany({
    where: { AND: [supplierSettlementsWhere(m.companyId), ...(q.status?.length ? [{ status: { in: q.status } }] : [])] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
    select: settlementSelect,
  });
  return {
    items: rows.slice(0, q.limit).map((s) => supplierSettlementSummary(s, flags.FF_PLATFORM_FEE, visible)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

export async function getSupplierSettlement(ctx: Ctx, publicId: string) {
  const { m, visible } = supplierScope(ctx);
  const s = await db().settlement.findUnique({ where: { publicId }, select: settlementSelect });
  // OWN_SUPPLIER: another company's settlement answers exactly like an unknown one.
  if (!s || s.supplierId !== m.companyId || settlementReadVia(ctx, s) !== "supplier") throw notFound("Settlement");
  const flags = await getFlags();
  const items = await db().settlementItem.findMany({
    where: { settlementId: s.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { grossMinor: true, feeMinor: true, netMinor: true, order: { select: { publicId: true, buyerCompany: { select: { name: true } } } } },
  });
  return {
    ...supplierSettlementSummary(s, flags.FF_PLATFORM_FEE, visible),
    items: items.map((i) => ({
      orderId: i.order.publicId,
      buyerName: i.order.buyerCompany.name,
      gross: amountOrNull(visible, i.grossMinor, s.currency),
      fee: flags.FF_PLATFORM_FEE ? amountOrNull(visible, i.feeMinor, s.currency) : null,
      net: amountOrNull(visible, i.netMinor, s.currency),
    })),
    bankLast4: s.bankLast4?.trim() || null,
    payoutReference: s.payoutReference ?? null,
    failedAt: iso(s.failedAt),
  };
}

// ---- SFIN-05 (FF_EXTRA_EXPORTS) ----------------------------------------------------------------------------------------
export const EXPORT_MAX_ROWS = 50_000;
export const EXPORT_MAX_DAYS = 366;

/** `from` / `to` inclusive UTC dates, at most 366 days apart (422). */
export function exportRange(from: string, to: string): { gte: Date; lt: Date } {
  const r = dayRange(from, to, ["from", "to"])!;
  if ((r.lt!.getTime() - r.gte!.getTime()) / DAY > EXPORT_MAX_DAYS)
    throw validationFailed([{ path: "to", code: "range_too_long", message: `Export at most ${EXPORT_MAX_DAYS} days at a time.` }]);
  return { gte: r.gte!, lt: r.lt! };
}

export const limitReached = () =>
  validationFailed([{ path: "", code: "limit_reached", message: `The export is limited to ${EXPORT_MAX_ROWS.toLocaleString("en-GB")} rows. Narrow the date range.` }]);

export async function exportSupplierFinance(ctx: Ctx, q: { report: "payments" | "settlements"; from: string; to: string }, meta: RequestMeta) {
  const { m, visible } = supplierScope(ctx);
  // A CSV has no masked form: refuse it outright (unreachable today, the route needs supplier.finance.manage).
  if (!visible) throw forbidden("amounts_masked", "Finance amounts are restricted for your staff role while viewing as this user.");
  const range = exportRange(q.from, q.to);
  let rows: unknown[][];
  if (q.report === "payments") {
    const data = await db().payment.findMany({
      where: { AND: [supplierPaymentsWhere(m.companyId), { createdAt: range }] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: paymentRowSelect,
    });
    if (data.length > EXPORT_MAX_ROWS) throw limitReached();
    rows = [
      ["payment_id", "order_id", "buyer", "status", "amount_minor", "currency", "clearance_eligible_at", "cleared_at", "settlement_id", "created_at"],
      ...data.map((r) => [
        r.id,
        r.order.publicId,
        r.order.buyerCompany.name,
        r.status,
        r.amountMinor.toString(),
        r.currency,
        iso(r.clearanceEligibleAt) ?? "",
        iso(r.clearedAt) ?? "",
        r.settlementItems[0]?.settlement.publicId ?? "",
        r.createdAt.toISOString(),
      ]),
    ];
  } else {
    const data = await db().settlement.findMany({
      where: { AND: [supplierSettlementsWhere(m.companyId), { createdAt: range }] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: settlementSelect,
    });
    if (data.length > EXPORT_MAX_ROWS) throw limitReached();
    rows = [
      ["settlement_id", "status", "period_start", "period_end", "payments", "gross_minor", "net_minor", "currency", "paid_at", "payout_reference"],
      ...data.map((s) => [
        s.publicId,
        s.status,
        utcDay(s.periodStart),
        utcDay(s.periodEnd),
        s._count.items,
        s.grossMinor.toString(),
        s.netMinor.toString(),
        s.currency,
        iso(s.paidAt) ?? "",
        s.payoutReference ?? "",
      ]),
    ];
  }
  await audit(db(), {
    actor: actorOf(ctx, "supplier"),
    action: "supplier_finance.exported",
    entityType: "SupplierCompany",
    entityId: m.companyId,
    entityPublicId: m.companyPublicId,
    metadata: { report: q.report, from: q.from, to: q.to, rowCount: rows.length - 1 },
    meta,
  });
  return { csv: toCsv(rows), fileName: `tenzen-${q.report}-${q.from}-${q.to}.csv` };
}

// ---- SFIN-06 ledger (D-31 B-18, BR-FIN-19; FF_BANK_RECONCILIATION, the route 404s otherwise) --------------------------
export const LEDGER_MAX_ENTRIES = 5000;

/** "0", "2.5" … the fee percentage of a settlement (fees / gross), for the ledger description. */
const percentOf = (fees: bigint, gross: bigint): string => (gross > 0n ? String(Number((fees * 10_000n) / gross) / 100) : "0");

/**
 * WF-053 ledger: Paid settlements (credit = gross; reference STL-), their platform fee (debit; only with FF_PLATFORM_FEE
 * on, "Platform commission 0%" in V1) and ADJ- adjustments (credit / debit with the reason). The running balance is
 * summed per currency from the oldest entry (no conversion); the page is newest first. No payouts (D-03).
 */
export async function listSupplierLedger(ctx: Ctx, q: { cursor?: string; limit: number }) {
  const { m, visible } = supplierScope(ctx);
  const flags = await getFlags();
  const [settlements, adjustments] = await Promise.all([
    db().settlement.findMany({
      where: { ...supplierSettlementsWhere(m.companyId), status: "paid", paidAt: { not: null } },
      orderBy: [{ paidAt: "asc" }, { id: "asc" }],
      take: LEDGER_MAX_ENTRIES,
      select: {
        publicId: true,
        paidAt: true,
        grossMinor: true,
        feesMinor: true,
        currency: true,
        items: { select: { order: { select: { publicId: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 4 },
      },
    }),
    db().ledgerAdjustment.findMany({
      where: { supplierId: m.companyId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: LEDGER_MAX_ENTRIES,
      select: { publicId: true, createdAt: true, direction: true, amountMinor: true, currency: true, reason: true },
    }),
  ]);
  type Entry = {
    at: Date;
    seq: number;
    kind: "settlement" | "fee" | "adjustment";
    reference: string;
    description: string;
    currency: string;
    delta: bigint;
  };
  const entries: Entry[] = [];
  for (const s of settlements) {
    const orders = [...new Set(s.items.map((i) => i.order.publicId))];
    const shownOrders = orders.slice(0, 3).join(", ") + (orders.length > 3 ? ", …" : "");
    entries.push({
      at: s.paidAt!,
      seq: 0,
      kind: "settlement",
      reference: s.publicId,
      description: `Settlement — ${shownOrders} payment cleared`,
      currency: s.currency,
      delta: s.grossMinor,
    });
    if (flags.FF_PLATFORM_FEE)
      entries.push({
        at: s.paidAt!,
        seq: 1,
        kind: "fee",
        reference: s.publicId,
        description: `Platform commission ${percentOf(s.feesMinor, s.grossMinor)}%`,
        currency: s.currency,
        delta: -s.feesMinor,
      });
  }
  for (const a of adjustments)
    entries.push({
      at: a.createdAt,
      seq: 2,
      kind: "adjustment",
      reference: a.publicId,
      description: `Manual adjustment — ${a.reason}`,
      currency: a.currency,
      delta: a.direction === "credit" ? a.amountMinor : -a.amountMinor,
    });
  entries.sort((x, y) => x.at.getTime() - y.at.getTime() || x.seq - y.seq || x.reference.localeCompare(y.reference));
  const balance = new Map<string, bigint>();
  const rows = entries.map((e) => {
    const b = (balance.get(e.currency) ?? 0n) + e.delta;
    balance.set(e.currency, b);
    const debit = e.kind === "fee" || e.delta < 0n;
    return {
      date: e.at.toISOString(),
      kind: e.kind,
      reference: e.reference,
      description: e.description,
      debit: debit ? amountOrNull(visible, -e.delta, e.currency) : null,
      credit: debit ? null : amountOrNull(visible, e.delta, e.currency),
      balance: amountOrNull(visible, b, e.currency),
    };
  });
  rows.reverse();
  const offset = readOffset(q.cursor);
  return {
    items: rows.slice(offset, offset + q.limit),
    nextCursor: rows.length > offset + q.limit ? offsetCursor(offset + q.limit) : null,
    masked: !visible,
  };
}
