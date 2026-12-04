// ADASH-01 (T5-12; WF-058 `/admin`, 06 §2; BR-ADM-02, CTO D11): admin KPIs, charts, clearance overview, recent
// activity and system alerts, all from live queries per request (no snapshot table, no cache).
// - Metric definitions: BR-ADM-17 (proposed, B-100; display definitions implemented as proposed, no flag):
//   GMV = USD order totals (`orders.fx_rate_to_usd`) of orders accepted in the range, excluding Cancelled / Rejected;
//   Active orders = Accepted … Delivered + On Hold; clearance exceptions = held, refunded, partially refunded payments;
//   unusual activity = open D-09 flag hits.
// - Counts are point in time; flows (GMV, new companies, cleared, top categories by RFQs published) use the range.
// - Amounts are masked as a block (null + `masked: true`) without the staff user's own `admin.finance.amounts.view`
//   (BR-FIN-11; `finance-access` rule, also during view-as, CTO D13). Masked amounts are never queried.
// - "Past the 3-business-day target" is not returned (no rule). Support is refused at the route (B-46).
import { Prisma } from "@tenzen/db";
import { DISPUTE_OPEN_STATUSES, ORDER_STATUSES } from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { actorNames, actorRefOf, auditScope, auditWhere, maskBlob } from "./audit-search";
import { mayViewStaffFinanceAmounts } from "./finance-access";
import { slaBucketSql } from "./support/sla-sql";
import { CASE_OPEN } from "./verification";

const DAY_MS = 86_400_000;
export const DASHBOARD_MAX_DAYS = 366;
const PRESET_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;

/** BR-ADM-17: Accepted … Delivered + On Hold. */
export const ACTIVE_ORDER_STATUSES = [
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "on_hold",
] as const;
/** RFQs open for quoting (contract: Published, Quotes Received, Shortlisted). */
export const OPEN_RFQ_STATUSES = ["published", "quotes_received", "shortlisted"] as const;
/** Shipments on the way: picked up and not yet delivered. */
export const IN_TRANSIT_SHIPMENT_STATUSES = [
  "picked_up",
  "at_origin_port",
  "departed",
  "in_transit",
  "arrived",
  "customs_cleared",
  "out_for_delivery",
] as const;
export const OPEN_TICKET_STATUSES = ["open", "assigned", "pending"] as const;
/** BR-ADM-17: clearance exceptions. */
export const CLEARANCE_EXCEPTION_STATUSES = ["on_hold", "refunded", "partially_refunded"] as const;
const VERIFIED_LEVELS = ["verified", "verified_exporter", "audited"] as const;

export interface DashboardQuery {
  range?: "7d" | "30d" | "90d" | "custom";
  from?: string;
  to?: string;
}

/** The UTC range of the request: presets end now; custom covers whole UTC dates (≤ 366 days). */
export function dashboardRange(q: DashboardQuery, at: Date = now()): { from: Date; to: Date } {
  const range = q.range ?? (q.from || q.to ? "custom" : "30d");
  if (range !== "custom") {
    if (q.from || q.to) {
      throw validationFailed([{ path: "range", code: "custom_required", message: "Use range=custom with from and to." }]);
    }
    return { from: new Date(at.getTime() - PRESET_DAYS[range] * DAY_MS), to: at };
  }
  const issues = [
    ...(q.from ? [] : [{ path: "from", code: "required", message: "A custom range needs a start date." }]),
    ...(q.to ? [] : [{ path: "to", code: "required", message: "A custom range needs an end date." }]),
  ];
  if (issues.length) throw validationFailed(issues);
  const from = new Date(`${q.from}T00:00:00.000Z`);
  const to = new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + DAY_MS - 1);
  if (to.getTime() < from.getTime()) {
    throw validationFailed([{ path: "to", code: "invalid_range", message: "The end date must not be before the start date." }]);
  }
  if ((to.getTime() + 1 - from.getTime()) / DAY_MS > DASHBOARD_MAX_DAYS) {
    throw validationFailed([{ path: "to", code: "range_too_long", message: `Choose at most ${DASHBOARD_MAX_DAYS} days.` }]);
  }
  return { from, to };
}

/** Every UTC month (`YYYY-MM`) the range touches, oldest first. */
export function monthsOf(from: Date, to: Date): string[] {
  const out: string[] = [];
  let y = from.getUTCFullYear();
  let m = from.getUTCMonth();
  const endY = to.getUTCFullYear();
  const endM = to.getUTCMonth();
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m + 1).padStart(2, "0")}`);
    m += 1;
    if (m === 12) {
      m = 0;
      y += 1;
    }
  }
  return out;
}

const usd = (minor: bigint | number | null | undefined) => ({ amountMinor: Number(minor ?? 0), currency: "USD" as const });
const sqlList = (values: readonly string[]) => Prisma.join(values.map((v) => Prisma.sql`${v}`));

async function amounts(from: Date, to: Date) {
  const client = db();
  const [gmv, clearance] = await Promise.all([
    client.$queryRaw<{ month: string; usd: bigint }[]>(Prisma.sql`
      SELECT to_char(date_trunc('month', o.accepted_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
             COALESCE(SUM(ROUND(o.total_minor * o.fx_rate_to_usd)), 0)::bigint AS usd
      FROM orders o
      WHERE o.accepted_at >= ${from} AND o.accepted_at <= ${to} AND o.deleted_at IS NULL
        AND o.status::text NOT IN ('cancelled', 'rejected')
      GROUP BY 1`),
    client.$queryRaw<{ pending: bigint; cleared: bigint; exceptions: bigint }[]>(Prisma.sql`
      SELECT
        COALESCE(SUM(ROUND(p.amount_minor * o.fx_rate_to_usd)) FILTER (WHERE p.status::text = 'pending_clearance'), 0)::bigint AS pending,
        COALESCE(SUM(ROUND(p.amount_minor * o.fx_rate_to_usd)) FILTER (WHERE p.cleared_at >= ${from} AND p.cleared_at <= ${to}), 0)::bigint AS cleared,
        COALESCE(SUM(ROUND(p.amount_minor * o.fx_rate_to_usd)) FILTER (WHERE p.status::text IN (${sqlList(CLEARANCE_EXCEPTION_STATUSES)})), 0)::bigint AS exceptions
      FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE o.deleted_at IS NULL`),
  ]);
  return { gmv: new Map(gmv.map((r) => [r.month, r.usd])), clearance: clearance[0] };
}

async function monthlyCompanies(from: Date, to: Date) {
  const client = db();
  const q = (table: "buyer_companies" | "supplier_companies") =>
    client.$queryRaw<{ month: string; n: number }[]>(Prisma.sql`
      SELECT to_char(date_trunc('month', created_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month, count(*)::int AS n
      FROM ${Prisma.raw(`"${table}"`)}
      WHERE deleted_at IS NULL AND created_at >= ${from} AND created_at <= ${to}
      GROUP BY 1`);
  const [buyers, suppliers] = await Promise.all([q("buyer_companies"), q("supplier_companies")]);
  return {
    buyers: new Map(buyers.map((r) => [r.month, r.n])),
    suppliers: new Map(suppliers.map((r) => [r.month, r.n])),
  };
}

/** Job failures in the range: one per (job, minute) of the `system.job_failed` alerts (one row per Super Admin). */
async function jobFailures(from: Date, to: Date): Promise<{ count: number; latestAt: Date | null }> {
  const [r] = await db().$queryRaw<{ n: number; latest: Date | null }[]>(Prisma.sql`
    SELECT count(DISTINCT (data->>'job', date_trunc('minute', created_at)))::int AS n, max(created_at) AS latest
    FROM notifications
    WHERE type = 'system.job_failed' AND channel = 'in_app' AND created_at >= ${from} AND created_at <= ${to}`);
  return { count: r?.n ?? 0, latestAt: r?.latest ?? null };
}

/** ADASH-01 runs at most this many statements at once (performance review M5 P2-7: it fired 24 in parallel). */
export const DASHBOARD_MAX_CONCURRENT = 4;

/** A queue that starts at most `n` of the submitted tasks at a time, in submission order. */
function concurrencyLimit(n: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  const next = () => {
    active -= 1;
    waiting.shift()?.();
  };
  return <T>(task: () => PromiseLike<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const start = () => {
        active += 1;
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(next);
      };
      if (active < n) start();
      else waiting.push(start);
    });
}

/**
 * Open tickets (Open + Assigned + Pending) and those at risk now, counted in SQL (was every open ticket loaded and
 * judged in JS). At risk is the `ticketSlaDto` indicator: a running clock (Open / Assigned) not yet breached and within
 * the last 25 % of its window (`sla-sql.ts`); Pending tickets are paused, never at risk.
 */
async function ticketCounts(at: Date): Promise<{ open: number; atRisk: number }> {
  const [r] = await db().$queryRaw<{ open: number; at_risk: number }[]>(Prisma.sql`
    SELECT count(*)::int AS open, (count(*) FILTER (WHERE ${slaBucketSql("at_risk", at)}))::int AS at_risk
    FROM tickets WHERE status = ANY(${[...OPEN_TICKET_STATUSES]}::ticket_status[])`);
  return { open: r?.open ?? 0, atRisk: r?.at_risk ?? 0 };
}

export async function adminDashboard(ctx: SessionContext, q: DashboardQuery) {
  const at = now();
  const { from, to } = dashboardRange(q, at);
  const showAmounts = mayViewStaffFinanceAmounts(ctx);
  const client = db();
  const scope = auditScope(ctx);
  const run = concurrencyLimit(DASHBOARD_MAX_CONCURRENT);

  const [
    totalBuyers,
    totalSuppliers,
    verifiedSuppliers,
    approvedProducts,
    openRfqs,
    activeOrders,
    pendingVerification,
    productsPending,
    productEdits,
    shipmentsInTransit,
    shipmentsDelayed,
    tickets,
    openDisputes,
    paymentsPendingClearance,
    ordersByStatus,
    topCategories,
    buyerCountries,
    recent,
    failedSettlements,
    expiringDocs,
    openFlagHits,
    jobs,
    companies,
    money,
  ] = await Promise.all([
    run(() => client.buyerCompany.count({ where: { deletedAt: null } })),
    run(() => client.supplierCompany.count({ where: { deletedAt: null } })),
    run(() => client.supplierCompany.count({ where: { deletedAt: null, status: "active", verificationLevel: { in: [...VERIFIED_LEVELS] } } })),
    run(() => client.product.count({ where: { deletedAt: null, status: "approved" } })),
    run(() => client.rfq.count({ where: { deletedAt: null, status: { in: [...OPEN_RFQ_STATUSES] } } })),
    run(() => client.order.count({ where: { deletedAt: null, status: { in: [...ACTIVE_ORDER_STATUSES] } } })),
    run(() => client.verificationCase.count({ where: { status: { in: [...CASE_OPEN] } } })),
    run(() => client.product.count({ where: { deletedAt: null, status: "pending_review" } })),
    // An edit of an approved product waiting for review is in the moderation queue too (MOD queue `kind=edit`).
    run(() => client.product.count({ where: { deletedAt: null, status: "approved", revisions: { some: { status: "pending_review" } } } })),
    run(() => client.shipment.count({ where: { status: { in: [...IN_TRANSIT_SHIPMENT_STATUSES] } } })),
    run(() => client.shipment.count({ where: { delayed: true, status: { not: "delivered" } } })),
    run(() => ticketCounts(at)),
    run(() => client.dispute.count({ where: { status: { in: [...DISPUTE_OPEN_STATUSES] } } })),
    run(() => client.payment.count({ where: { status: "pending_clearance", order: { deletedAt: null } } })),
    run(() => client.order.groupBy({ by: ["status"], where: { deletedAt: null, status: { not: "draft" } }, _count: { _all: true } })),
    run(() => client.rfq.groupBy({
      by: ["categoryId"],
      where: { deletedAt: null, categoryId: { not: null }, publishedAt: { gte: from, lte: to } },
      _count: { _all: true },
      orderBy: { _count: { categoryId: "desc" } },
      take: 10,
    })),
    run(() => client.buyerCompany.groupBy({
      by: ["country"],
      where: { deletedAt: null },
      _count: { _all: true },
      orderBy: { _count: { country: "desc" } },
      take: 20,
    })),
    run(() => client.auditLog.findMany({
      where: { AND: [auditWhere(scope, {}), { entityId: { not: null } }] },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10,
    })),
    run(() => client.settlement.aggregate({ where: { status: "failed" }, _count: { _all: true }, _max: { failedAt: true } })),
    run(() => client.document.aggregate({
      where: { ownerType: "supplier_company", deletedAt: null, status: "expiring" },
      _count: { _all: true },
      _max: { updatedAt: true },
    })),
    run(() => client.flagHit.aggregate({ where: { status: "open" }, _count: { _all: true }, _max: { createdAt: true } })),
    run(() => jobFailures(from, to)),
    run(() => monthlyCompanies(from, to)),
    run(() => (showAmounts ? amounts(from, to) : Promise.resolve(null))),
  ]);

  const months = monthsOf(from, to);
  const categoryNames = new Map(
    (
      await client.category.findMany({
        where: { id: { in: topCategories.map((c) => c.categoryId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      })
    ).map((c) => [c.id, c.name]),
  );
  const statusCounts: Record<string, number> = Object.fromEntries(ORDER_STATUSES.filter((s) => s !== "draft").map((s) => [s, 0]));
  for (const g of ordersByStatus) statusCounts[g.status] = g._count._all;

  const names = await actorNames(recent);
  const alerts: { kind: "settlement_failed" | "document_expiring" | "unusual_activity" | "job_failed"; count: number; latestAt: string | null; link: string }[] = [];
  const pushAlert = (kind: (typeof alerts)[number]["kind"], count: number, latest: Date | null | undefined, link: string) => {
    if (count > 0) alerts.push({ kind, count, latestAt: latest ? latest.toISOString() : null, link });
  };
  pushAlert("settlement_failed", failedSettlements._count._all, failedSettlements._max.failedAt, "/admin/finance/settlements?status=failed");
  pushAlert("document_expiring", expiringDocs._count._all, expiringDocs._max.updatedAt, "/admin/verification");
  pushAlert("unusual_activity", openFlagHits._count._all, openFlagHits._max.createdAt, "/admin/moderation");
  pushAlert("job_failed", jobs.count, jobs.latestAt, "/admin/audit");

  return {
    range: { from: from.toISOString(), to: to.toISOString() },
    masked: !showAmounts,
    marketplace: { totalBuyers, totalSuppliers, verifiedSuppliers, approvedProducts, openRfqs, activeOrders },
    attention: {
      pendingVerification,
      productsAwaitingModeration: productsPending + productEdits,
      shipmentsInTransit,
      shipmentsDelayed,
      openTickets: tickets.open,
      ticketsSlaAtRisk: tickets.atRisk,
      openDisputes,
      paymentsPendingClearance,
    },
    charts: {
      grossTradeValue: months.map((month) => ({ month, amountUsd: money ? usd(money.gmv.get(month) ?? 0n) : null })),
      ordersByStatus: statusCounts,
      newCompanies: months.map((month) => ({
        month,
        buyers: companies.buyers.get(month) ?? 0,
        suppliers: companies.suppliers.get(month) ?? 0,
      })),
      topCategoriesByRfqs: topCategories
        .filter((c) => c.categoryId && categoryNames.has(c.categoryId))
        .map((c) => ({ categoryId: c.categoryId!, name: categoryNames.get(c.categoryId!)!, rfqs: c._count._all })),
      buyerCountries: buyerCountries.map((c) => ({ country: c.country.trim(), buyers: c._count._all })),
    },
    clearance: {
      pendingUsd: money ? usd(money.clearance?.pending) : null,
      clearedUsd: money ? usd(money.clearance?.cleared) : null,
      exceptionsUsd: money ? usd(money.clearance?.exceptions) : null,
    },
    recentActivity: recent.map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      actor: actorRefOf(r, names),
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId!,
      before: maskBlob(ctx, "before", r.before).value,
      after: maskBlob(ctx, "after", r.after).value,
    })),
    alerts,
  };
}
