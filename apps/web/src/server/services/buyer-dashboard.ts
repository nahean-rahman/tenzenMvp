// BDASH-01 (T4-16, WF-024 `/buyer`, 04 §7): the buyer company's KPI tiles, "Needs your attention", active orders,
// recent RFQs and inquiries. Every count reuses the read predicates of its area (order-access buyerOrdersWhere,
// trade-access buyerRfqWhere / buyerQuotationsWhere, inquiries of the company, not deleted), so the tiles agree with
// the lists they link to. Quotation and RFQ counts follow M3 (BR-QT-09: never drafts).
import type { Prisma } from "@tenzen/db";
import { INQUIRY_OPEN, RFQ_LIVE, can, type OrderStatus, type ShipmentStatus } from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { forbidden } from "../http/errors";
import type { SessionContext } from "../session";
import { servedUrls, uploadIdOfPath } from "./catalog/cards";
import { buyerOrdersWhere } from "./order-access";
import { lifecycleStep, supplierRefOf } from "./order-views";
import { buyerQuotationsWhere, buyerRfqWhere, otherPartyMessageSql } from "./trade-access";

/** Active orders: Pending Supplier Acceptance … Delivered, and On Hold (Draft and terminal excluded). */
export const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = [
  "pending_supplier_acceptance",
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "on_hold",
];
/** Shipments in transit: Picked Up … Out for Delivery. */
export const IN_TRANSIT_SHIPMENT_STATUSES: readonly ShipmentStatus[] = [
  "picked_up",
  "at_origin_port",
  "departed",
  "in_transit",
  "arrived",
  "customs_cleared",
  "out_for_delivery",
];
const NEEDS_ATTENTION_MAX = 10;
const RECENT = 5;

const supplierSelect = {
  id: true,
  publicId: true,
  slug: true,
  legalName: true,
  brandName: true,
  logoUrl: true,
  verificationLevel: true,
  country: true,
  status: true,
} as const;

const nameOf = (s: { brandName: string | null; legalName: string }) => s.brandName?.trim() || s.legalName;

/**
 * BR-GEN-15 for a quotation (T4-35b): quotations have no page of their own, so the link opens the RFQ it answers
 * (WF-017) or the inquiry thread it was sent in (WF-019), else the quotations list filtered by its id (`/buyer/quotations`).
 */
export function quotationHref(q: { publicId: string; rfq: { publicId: string } | null; inquiry: { publicId: string } | null }): string {
  if (q.rfq) return `/buyer/rfqs/${q.rfq.publicId}`;
  if (q.inquiry) return `/buyer/inquiries/${q.inquiry.publicId}`;
  return `/buyer/quotations?q=${encodeURIComponent(q.publicId)}`;
}

export async function buyerDashboard(ctx: SessionContext) {
  const m = ctx.memberships.find((x) => x.companyKind === "buyer");
  if (!m || !can(ctx.principal, "buyer.orders.view", { buyerCompanyId: m.companyId })) throw forbidden("missing_permission");
  const buyerCompanyId = m.companyId;
  const at = now();
  const client = db();
  const orders = buyerOrdersWhere(buyerCompanyId);
  const inquiries: Prisma.InquiryWhereInput = { buyerCompanyId, deletedAt: null };
  const awaitingDecision: Prisma.QuotationWhereInput = {
    AND: [buyerQuotationsWhere(buyerCompanyId), { status: { in: ["submitted", "revised"] } }, { OR: [{ validUntil: null }, { validUntil: { gt: at } }] }],
  };

  const [activeInquiries, openRfqs, quotationsReceived, activeOrders, shipmentsInTransit, anyInquiry, anyRfq, anyOrder] = await Promise.all([
    client.inquiry.count({ where: { ...inquiries, status: { in: [...INQUIRY_OPEN] } } }),
    client.rfq.count({ where: { AND: [buyerRfqWhere(buyerCompanyId), { status: { in: [...RFQ_LIVE] } }] } }),
    client.quotation.count({ where: awaitingDecision }),
    client.order.count({ where: { AND: [orders, { status: { in: [...ACTIVE_ORDER_STATUSES] } }] } }),
    client.shipment.count({ where: { order: orders, status: { in: [...IN_TRANSIT_SHIPMENT_STATUSES] } } }),
    client.inquiry.findFirst({ where: inquiries, select: { id: true } }),
    client.rfq.findFirst({ where: buyerRfqWhere(buyerCompanyId), select: { id: true } }),
    client.order.findFirst({ where: orders, select: { id: true } }),
  ]);

  // ---- Needs attention -------------------------------------------------------------------------------------------
  const [quotes, deliveries] = await Promise.all([
    client.quotation.findMany({
      where: awaitingDecision,
      orderBy: [{ validUntil: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      take: NEEDS_ATTENTION_MAX,
      select: { publicId: true, status: true, validUntil: true, rfq: { select: { publicId: true, title: true } }, inquiry: { select: { publicId: true } }, product: { select: { name: true } }, supplier: { select: supplierSelect } },
    }),
    client.order.findMany({
      where: { AND: [orders, { status: "delivered", deliveryConfirmedAt: null }] },
      orderBy: [{ autoConfirmDueAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      take: NEEDS_ATTENTION_MAX,
      select: { publicId: true, autoConfirmDueAt: true, supplier: { select: supplierSelect } },
    }),
  ]);
  const attention = [
    ...quotes.map((q) => ({
      kind: q.status === "revised" ? ("revision_response" as const) : ("quotation_decision" as const),
      entityId: q.publicId,
      title: q.rfq?.title ?? q.product?.name ?? q.publicId,
      supplierName: nameOf(q.supplier),
      dueAt: q.validUntil?.toISOString() ?? null,
      href: quotationHref(q),
    })),
    ...deliveries.map((o) => ({
      kind: "delivery_to_confirm" as const,
      entityId: o.publicId,
      title: `Confirm delivery of ${o.publicId}`,
      supplierName: nameOf(o.supplier),
      dueAt: o.autoConfirmDueAt?.toISOString() ?? null,
      href: `/buyer/orders/${o.publicId}`,
    })),
  ]
    .sort((a, b) => (a.dueAt === b.dueAt ? a.entityId.localeCompare(b.entityId) : a.dueAt === null ? 1 : b.dueAt === null ? -1 : a.dueAt.localeCompare(b.dueAt)))
    .slice(0, NEEDS_ATTENTION_MAX);

  // ---- Recent lists ----------------------------------------------------------------------------------------------
  const [recentOrders, recentRfqs, recentInquiries] = await Promise.all([
    client.order.findMany({
      where: { AND: [orders, { status: { in: [...ACTIVE_ORDER_STATUSES] } }] },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: RECENT,
      select: {
        publicId: true,
        status: true,
        onHoldFromStatus: true,
        hasOpenDispute: true,
        totalMinor: true,
        currency: true,
        supplier: { select: supplierSelect },
        shipments: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1, select: { eta: true, newEta: true } },
      },
    }),
    client.rfq.findMany({
      where: { AND: [buyerRfqWhere(buyerCompanyId), { status: { not: "draft" } }] },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: RECENT,
      select: { publicId: true, title: true, status: true, quoteCount: true },
    }),
    client.inquiry.findMany({
      where: inquiries,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: RECENT,
      select: { id: true, publicId: true, status: true, product: { select: { name: true } }, supplier: { select: { legalName: true, brandName: true } } },
    }),
  ]);
  const unread = new Set<string>();
  if (recentInquiries.length) {
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT i.id::text AS id FROM inquiries i
       WHERE i.id = ANY(${recentInquiries.map((i) => i.id)}::uuid[])
         AND EXISTS (SELECT 1 FROM messages m WHERE ${otherPartyMessageSql("buyer", "m", "i")} AND m.read_at IS NULL)`;
    for (const r of rows) unread.add(r.id);
  }
  const logos = await servedUrls(client, recentOrders.map((o) => uploadIdOfPath(o.supplier.logoUrl)));

  return {
    kpis: { activeInquiries, openRfqs, quotationsReceived, activeOrders, shipmentsInTransit },
    needsAttention: attention,
    activeOrders: recentOrders.map((o) => {
      const eta = o.shipments[0]?.newEta ?? o.shipments[0]?.eta ?? null;
      return {
        id: o.publicId,
        status: o.status,
        hasOpenDispute: o.hasOpenDispute,
        supplier: supplierRefOf(o.supplier, logos),
        total: { amountMinor: Number(o.totalMinor), currency: o.currency },
        step: lifecycleStep(o.status, o.onHoldFromStatus),
        shipmentEta: eta ? eta.toISOString().slice(0, 10) : null,
      };
    }),
    recentRfqs: recentRfqs.map((r) => ({ id: r.publicId, title: r.title, status: r.status, quoteCount: r.quoteCount })),
    recentInquiries: recentInquiries.map((i) => ({
      id: i.publicId,
      status: i.status,
      productName: i.product?.name ?? null,
      supplierName: nameOf(i.supplier),
      unread: unread.has(i.id),
    })),
    isNewBuyer: !anyInquiry && !anyRfq && !anyOrder,
  };
}
