// Backend package A (T5-09): PAY-01 Finance dashboard (WF-099, 06 §11) and STL-09 Finance Exceptions (03 §E; C5-1).
// Live aggregate queries per request (BR-ADM-02; no snapshot, no cache). BR-ADM-17 definitions (B-100, implemented as
// proposed): amounts in USD minor units via `orders.fx_rate_to_usd` (rounded half away from zero); "exceptions" =
// payments On Hold, Refunded, Partially Refunded and Awaiting payments of orders cancelled or rejected after acceptance
// (C5-1); "awaiting" excludes those C5-1 rows. Amounts are masked as a block (ADR-011 item 9). D-31 B-97: rows Finance
// closed (PAY-11, FF_REFUND_OUTCOMES) are in no bucket and leave the Exceptions list.
import { Prisma } from "@tenzen/db";
import { now } from "../../clock";
import { db } from "../../db";
import { clearanceEligibleSql } from "../finance/eligibility";
import { mayViewStaffFinanceAmounts, moneyDto } from "../finance-access";
import { offsetCursor, readOffset } from "../paging";
import { adminPaymentsByIds, type Ctx } from "./common";
import { settlementSummaryDto, settlementSummarySelect } from "./settlements";

const usdSql = (amount: Prisma.Sql) =>
  Prisma.sql`CASE WHEN p.currency = 'USD' THEN ${amount} ELSE ROUND(${amount}::numeric * o.fx_rate_to_usd)::bigint END`;

/** C5-1: an Awaiting payment of an order cancelled or rejected after acceptance. */
const CANCELLED_AWAITING = Prisma.sql`(p.status = 'awaiting' AND o.status IN ('cancelled', 'rejected'))`;
const EXCEPTION_SQL = Prisma.sql`(p.status IN ('on_hold', 'refunded', 'partially_refunded') OR ${CANCELLED_AWAITING})`;

function monthKeys(at: Date, months: number): string[] {
  const out: string[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export async function getFinanceDashboard(ctx: Ctx, q: { months: number }) {
  const at = now();
  const client = db();
  const visible = mayViewStaffFinanceAmounts(ctx);
  const keys = monthKeys(at, q.months);
  const windowStart = new Date(`${keys[0]}-01T00:00:00.000Z`);

  const [totals, invoiced, cleared, eligible, settlementCounts, exceptionTotal] = await Promise.all([
    client.$queryRaw<{ bucket: string; n: bigint; usd: bigint | null }[]>`
      SELECT bucket, COUNT(*)::bigint AS n, SUM(usd)::bigint AS usd FROM (
        SELECT CASE WHEN p.closed_at IS NOT NULL THEN 'closed' WHEN ${EXCEPTION_SQL} THEN 'exceptions' ELSE p.status::text END AS bucket,
               ${usdSql(Prisma.sql`p.amount_minor`)} AS usd
          FROM payments p JOIN orders o ON o.id = p.order_id
         WHERE o.deleted_at IS NULL) x
      GROUP BY bucket`,
    client.$queryRaw<{ month: string; usd: bigint | null }[]>`
      SELECT to_char(date_trunc('month', i.issued_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
             SUM(CASE WHEN i.currency = 'USD' THEN i.amount_minor ELSE ROUND(i.amount_minor::numeric * o.fx_rate_to_usd)::bigint END)::bigint AS usd
        FROM invoices i JOIN orders o ON o.id = i.order_id
       WHERE o.deleted_at IS NULL AND i.issued_at >= ${windowStart}
       GROUP BY 1`,
    client.$queryRaw<{ month: string; usd: bigint | null }[]>`
      SELECT to_char(date_trunc('month', p.cleared_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
             SUM(${usdSql(Prisma.sql`p.amount_minor`)})::bigint AS usd
        FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE o.deleted_at IS NULL AND p.cleared_at IS NOT NULL AND p.cleared_at >= ${windowStart}
       GROUP BY 1`,
    client.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*)::bigint AS n FROM payments p JOIN orders o ON o.id = p.order_id WHERE ${clearanceEligibleSql(at)}`,
    client.settlement.groupBy({
      by: ["status"],
      where: { OR: [{ status: "failed" }, { status: "scheduled", requiresSecondApproval: true, firstApprovedById: { not: null } }] },
      _count: { _all: true },
    }),
    client.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*)::bigint AS n FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.deleted_at IS NULL AND p.closed_at IS NULL AND ${EXCEPTION_SQL}`,
  ]);
  const usd = (v: bigint | null | undefined) => (visible ? moneyDto(v ?? 0n, "USD") : null);
  const totalOf = new Map(totals.map((t) => [t.bucket, t]));
  const failed = settlementCounts.find((c) => c.status === "failed")?._count._all ?? 0;
  const awaitingSecond = settlementCounts.find((c) => c.status === "scheduled")?._count._all ?? 0;
  const inv = new Map(invoiced.map((r) => [r.month, r.usd]));
  const clr = new Map(cleared.map((r) => [r.month, r.usd]));
  const paymentExceptions = Number(exceptionTotal[0]?.n ?? 0n);
  return {
    asOf: at.toISOString(),
    masked: !visible,
    statusTotals: (["awaiting", "received", "pending_clearance", "cleared", "settled", "exceptions"] as const).map((status) => ({
      status,
      count: Number(totalOf.get(status)?.n ?? 0n),
      amountUsd: usd(totalOf.get(status)?.usd),
    })),
    byMonth: keys.map((month) => ({ month, invoicedUsd: usd(inv.get(month)), clearedUsd: usd(clr.get(month)) })),
    needsAttention: {
      eligibleToClear: Number(eligible[0]?.n ?? 0n),
      awaitingSecondApproval: awaitingSecond,
      failedSettlements: failed,
      exceptions: paymentExceptions + failed + awaitingSecond,
    },
  };
}

// ---- STL-09 ------------------------------------------------------------------------------------------------------------
export const EXCEPTION_KINDS = [
  "payment_on_hold",
  "payment_refunded",
  "payment_partially_refunded",
  "cancelled_order_payment",
  "settlement_failed",
  "settlement_awaiting_second_approval",
] as const;
type Kind = (typeof EXCEPTION_KINDS)[number];

interface Candidate {
  kind: Kind;
  since: Date;
  id: string;
  entity: "payment" | "settlement";
}

export async function listFinanceExceptions(ctx: Ctx, q: { kind?: Kind[]; supplierId?: string; cursor?: string; limit: number }) {
  const client = db();
  const at = now();
  const offset = readOffset(q.cursor);
  const want = offset + q.limit + 1;
  const kinds = new Set<Kind>(q.kind?.length ? q.kind : EXCEPTION_KINDS);
  // B-97 (PAY-11): a row Finance closed is resolved and leaves the list.
  const supplierPay: Prisma.PaymentWhereInput = {
    closedAt: null,
    order: { deletedAt: null, ...(q.supplierId ? { supplier: { publicId: q.supplierId } } : {}) },
  };
  const supplierStl: Prisma.SettlementWhereInput = q.supplierId ? { supplier: { publicId: q.supplierId } } : {};

  const payWhere: Record<Exclude<Kind, `settlement_${string}`>, Prisma.PaymentWhereInput> = {
    payment_on_hold: { status: "on_hold" },
    payment_refunded: { status: "refunded" },
    payment_partially_refunded: { status: "partially_refunded" },
    cancelled_order_payment: { status: "awaiting", order: { status: { in: ["cancelled", "rejected"] } } },
  };
  const stlWhere: Record<Extract<Kind, `settlement_${string}`>, Prisma.SettlementWhereInput> = {
    settlement_failed: { status: "failed" },
    settlement_awaiting_second_approval: { status: "scheduled", requiresSecondApproval: true, firstApprovedById: { not: null } },
  };

  const lists: Promise<Candidate[]>[] = [];
  const counts: Promise<[Kind, number]>[] = [];
  for (const [kind, w] of Object.entries(payWhere) as [keyof typeof payWhere, Prisma.PaymentWhereInput][]) {
    const where = { AND: [supplierPay, w] };
    counts.push(client.payment.count({ where }).then((n) => [kind, n]));
    if (!kinds.has(kind)) continue;
    lists.push(
      client.payment
        .findMany({
          where,
          select: { id: true, heldAt: true, updatedAt: true, order: { select: { cancelledAt: true, rejectedAt: true } } },
          orderBy: kind === "payment_on_hold" ? [{ heldAt: "asc" }, { id: "asc" }] : [{ updatedAt: "asc" }, { id: "asc" }],
          take: want,
        })
        .then((rows) =>
          rows.map((r) => ({
            kind,
            id: r.id,
            entity: "payment" as const,
            since:
              kind === "payment_on_hold"
                ? (r.heldAt ?? r.updatedAt)
                : kind === "cancelled_order_payment"
                  ? (r.order.cancelledAt ?? r.order.rejectedAt ?? r.updatedAt)
                  : r.updatedAt,
          })),
        ),
    );
  }
  for (const [kind, w] of Object.entries(stlWhere) as [keyof typeof stlWhere, Prisma.SettlementWhereInput][]) {
    const where = { AND: [supplierStl, w] };
    counts.push(client.settlement.count({ where }).then((n) => [kind, n]));
    if (!kinds.has(kind)) continue;
    lists.push(
      client.settlement
        .findMany({
          where,
          select: { id: true, failedAt: true, firstApprovedAt: true, updatedAt: true },
          orderBy: kind === "settlement_failed" ? [{ failedAt: "asc" }, { id: "asc" }] : [{ firstApprovedAt: "asc" }, { id: "asc" }],
          take: want,
        })
        .then((rows) =>
          rows.map((r) => ({
            kind,
            id: r.id,
            entity: "settlement" as const,
            since: (kind === "settlement_failed" ? r.failedAt : r.firstApprovedAt) ?? r.updatedAt,
          })),
        ),
    );
  }
  const [all, countRows] = await Promise.all([Promise.all(lists), Promise.all(counts)]);
  const merged = all.flat().sort((a, b) => a.since.getTime() - b.since.getTime() || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  const page = merged.slice(offset, offset + q.limit);

  const paymentIds = page.filter((c) => c.entity === "payment").map((c) => c.id);
  const settlementIds = page.filter((c) => c.entity === "settlement").map((c) => c.id);
  const [payments, settlements] = await Promise.all([
    adminPaymentsByIds(client, ctx, paymentIds, at),
    settlementIds.length ? settlementSummaries(ctx, settlementIds) : Promise.resolve(new Map()),
  ]);
  const payById = new Map(payments.map((p) => [p.id, p]));
  return {
    items: page.map((c) => ({
      kind: c.kind,
      since: c.since.toISOString(),
      payment: c.entity === "payment" ? (payById.get(c.id) ?? null) : null,
      settlement: c.entity === "settlement" ? (settlements.get(c.id) ?? null) : null,
    })),
    nextCursor: merged.length > offset + q.limit ? offsetCursor(offset + q.limit) : null,
    counts: Object.fromEntries(countRows),
  };
}

async function settlementSummaries(ctx: Ctx, ids: string[]) {
  const rows = await db().settlement.findMany({
    where: { id: { in: ids } },
    select: settlementSummarySelect,
  });
  return new Map(rows.map((r) => [r.id, settlementSummaryDto(ctx, r)]));
}
