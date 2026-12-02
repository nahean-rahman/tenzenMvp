// SORD-01…07, SORD-09, SORD-10 (T4-18): the supplier side of orders (WF-049 list, WF-050 detail; 05 §10). Contract:
// docs/api/openapi.yaml (T4-02 / T4-03). Binding decisions: ADR-010 (order state service, order access module), CTO
// D1, D5, D7, D11, D12.
//
// - Who: the routes check the collection key (`supplier.orders.view` / `.decide` / `.update`, or `.update` |
//   `supplier.shipments.write` for SORD-09). Ownership and visibility go through order-access (T4-10): another
//   company's order, a buyer's cart Draft (D6) or a malformed id is 404. Impersonation is refused by the route wrapper
//   and again by the services (403 `impersonation_read_only`).
// - Status changes ONLY through order-state (T4-09): acceptOrder, rejectOrder, startProcessing, markReady, each in one
//   runTradeTransaction with the permission key the route checked. Non-status writes (request changes, progress note,
//   remind buyer) lock the order through order-state's `lockOrderGraph`, re-check the status under the lock, and write
//   the timeline through `writeOrderEvent` (the only writer of `order_events`).
// - Payment amounts are masked without `supplier.finance.view` (order-access `orderPaymentDto`); order totals and line
//   prices are not (B-28). The buyer company and the contact come from order-access `orderBuyerIdentity` (D5, T4-F6).
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  INCOTERMS,
  InvalidTransitionError,
  ORDER_DOCUMENT_KINDS,
  RFQ_PAYMENT_PREFERENCES,
  can,
  effectiveOrderStatus,
  orderIdSchema,
  orderShipToSchema,
  type FlagKey,
  type OrderDocumentKind,
  type OrderStatus,
  type PermissionKey,
  type supplierOrdersQuerySchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, type RequestMeta } from "../audit";
import { isProductPublic, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError, conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { servedUrls } from "./catalog/cards";
import { tradeAttachments } from "./inquiry-threads";
import { offsetCursor, readOffset } from "./paging";
import {
  ORDER_STATUSES_FROM_ACCEPTED,
  assertSupplierOrderWriteAllowed,
  currentDocumentIds,
  orderAccessSelect,
  orderBuyerIdentity,
  orderDocumentsWhere,
  orderPaymentDto,
  orderPaymentSelect,
  supplierCanReadOrder,
  supplierOrderWriteAllowed,
  supplierOrdersWhere,
  type OrderAccessRow,
} from "./order-access";
import { partyOrderEvent, partyOrderTimeline, type PartyOrderEvent } from "./order-access/party-timeline";
import {
  acceptOrder,
  lockOrderGraph,
  markReady,
  orderParties,
  rejectOrder,
  startProcessing,
  writeOrderEvent,
  type LockedOrder,
  type OrderCaller,
} from "./order-state";
import { runTradeTransaction, type TradeContext } from "./trade-state";

type ListQuery = z.infer<typeof supplierOrdersQuerySchema>;

const DAY_MS = 86_400_000;
/** BR-ORD-17: "Remind buyer" from `delivered_at` + 3 days. */
export const REMIND_BUYER_AFTER_DAYS = 3;
/** BR-NOT-22 (proposed, FF_REMINDER_LIMITS, B-89): once per order per side per 24 h. */
export const REMINDER_INTERVAL_MS = DAY_MS;

// ---- Caller and ownership --------------------------------------------------------------------------------------------

/** A path id → the order the caller reads as its supplier, else 404 (malformed, unknown, other company, cart Draft). */
export async function supplierOrderRow(ctx: SessionContext, publicId: string | undefined) {
  if (!publicId || !orderIdSchema.safeParse(publicId).success) throw notFound("Order");
  const row = await db().order.findUnique({ where: { publicId }, select: orderAccessSelect });
  if (!row || !supplierCanReadOrder(ctx, row)) throw notFound("Order");
  return row;
}

/** The order-company check of a write key (the route checked the key itself; 403 when not held for this company). */
function requireKey(ctx: SessionContext, row: OrderAccessRow, ...keys: PermissionKey[]): PermissionKey {
  const held = keys.find((k) => can(ctx.principal, k, { supplierCompanyId: row.supplierId }));
  if (!held) throw forbidden("missing_permission");
  return held;
}

/** The order-state caller for a supplier member (ADR-010 item 2: `by` = the key the route checked). */
export function supplierOrderCaller(ctx: SessionContext, by: string, supplierId: string, meta?: RequestMeta): OrderCaller {
  return {
    by,
    audit: actorOf(ctx, "supplier"),
    party: { kind: "supplier", userId: ctx.user.id, companyId: supplierId },
    meta,
    impersonation: ctx.impersonation ?? undefined,
  };
}

/** BR-SUP-04 / B-25 / B-90 for a non-status write, with the supplier status read fresh in the transaction. */
async function assertSupplierWriteIn(t: TradeContext, caller: OrderCaller, order: LockedOrder): Promise<void> {
  const s = await t.tx.supplierCompany.findUnique({ where: { id: order.supplierId }, select: { status: true } });
  assertSupplierOrderWriteAllowed(caller, { status: order.status, onHoldFromStatus: order.onHoldFromStatus, supplierStatus: s?.status ?? "suspended" }, t.flags);
}

async function lockForWrite(t: TradeContext, orderId: string, want: { shipments?: boolean } = {}) {
  const g = await lockOrderGraph(t, orderId, want);
  if (!g || g.order.deletedAt) throw notFound("Order");
  return g;
}

// ---- DTO pieces ------------------------------------------------------------------------------------------------------

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const money = (minor: bigint, currency: string) => ({ amountMinor: Number(minor), currency });

/** `fx_rate_to_usd` as the contract's decimal string (no exponent, ≤ 8 decimals); null until submitted (D6/D7). */
function fxString(status: OrderStatus, rate: Prisma.Decimal | null): string | null {
  if (status === "draft" || rate === null) return null;
  const s = rate.toFixed(8);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

const incotermOf = (v: string | null) => ((INCOTERMS as readonly string[]).includes(v ?? "") ? (v as (typeof INCOTERMS)[number]) : null);
const paymentCodeOf = (v: string | null) =>
  (RFQ_PAYMENT_PREFERENCES as readonly string[]).includes(v ?? "") ? (v as (typeof RFQ_PAYMENT_PREFERENCES)[number]) : null;
/** BR-PAY-10 labels of the payment-term codes (`paymentTerms` shows the label; free text from M3 stays as is). */
const PAYMENT_TERM_LABELS: Record<(typeof RFQ_PAYMENT_PREFERENCES)[number], string> = {
  tt: "T/T",
  lc_at_sight: "L/C at sight",
  dp: "D/P",
  tt_30_70: "30/70 T/T",
};
const paymentTermsLabel = (v: string | null) => {
  const code = paymentCodeOf(v);
  return code ? PAYMENT_TERM_LABELS[code] : (v ?? null);
};

function trackingUrl(template: string | null | undefined, tracking: string | null): string | null {
  if (!template || !tracking) return null;
  try {
    return new URL(template.replace("{tracking}", encodeURIComponent(tracking))).toString();
  } catch {
    return null;
  }
}

const shipmentRefSelect = {
  id: true,
  publicId: true,
  status: true,
  method: true,
  carrier: true,
  carrierRef: { select: { name: true, trackingUrlTemplate: true } },
  trackingNumber: true,
  eta: true,
  newEta: true,
  delayed: true,
  missingTracking: true,
  createdAt: true,
} as const satisfies Prisma.ShipmentSelect;
type ShipmentRefRow = Prisma.ShipmentGetPayload<{ select: typeof shipmentRefSelect }>;

function shipmentRef(s: ShipmentRefRow) {
  return {
    id: s.publicId,
    status: s.status,
    method: s.method,
    carrierName: s.carrierRef?.name ?? s.carrier ?? null,
    trackingNumber: s.trackingNumber ?? null,
    trackingUrl: trackingUrl(s.carrierRef?.trackingUrlTemplate, s.trackingNumber),
    eta: isoDay(s.eta),
    newEta: isoDay(s.newEta),
    delayed: s.delayed,
    missingTracking: s.missingTracking,
  };
}

const productRefSelect = {
  publicId: true,
  slug: true,
  name: true,
  moq: true,
  status: true,
  archivedAt: true,
  deletedAt: true,
  categoryId: true,
  supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
  images: { select: { fileObjectId: true }, orderBy: [{ position: "asc" }, { id: "asc" }], take: 1 },
} as const satisfies Prisma.ProductSelect;

function sourceOf(o: {
  inquiryId: string | null;
  quotationId: string | null;
  reorderedFrom: { publicId: string } | null;
  inquiry: { publicId: string } | null;
  quotation: { publicId: string; rfq: { publicId: string } | null; inquiry: { publicId: string } | null } | null;
}) {
  // A converted Draft (D7) is `inquiry` even when it links the inquiry's latest quotation.
  const kind = o.inquiryId ? "inquiry" : o.quotationId ? "quotation" : o.reorderedFrom ? "reorder" : "direct";
  return {
    kind: kind as "inquiry" | "quotation" | "reorder" | "direct",
    quotationId: o.quotation?.publicId ?? null,
    rfqId: o.quotation?.rfq?.publicId ?? null,
    inquiryId: o.inquiry?.publicId ?? o.quotation?.inquiry?.publicId ?? null,
    reorderedFromId: o.reorderedFrom?.publicId ?? null,
  };
}

const sourceSelect = {
  inquiryId: true,
  quotationId: true,
  reorderedFrom: { select: { publicId: true } },
  inquiry: { select: { publicId: true } },
  quotation: { select: { publicId: true, rfq: { select: { publicId: true } }, inquiry: { select: { publicId: true } } } },
} as const;

// ---- SORD-02 detail --------------------------------------------------------------------------------------------------

const detailSelect = {
  ...orderAccessSelect,
  ...sourceSelect,
  createdById: true,
  placedByUserId: true,
  currency: true,
  subtotalMinor: true,
  shippingCostMinor: true,
  totalMinor: true,
  fxRateToUsd: true,
  incoterm: true,
  paymentTerms: true,
  shipTo: true,
  buyerPoNumber: true,
  forwarderNote: true,
  hasOpenDispute: true,
  version: true,
  acceptanceDeadline: true,
  submittedAt: true,
  acceptedAt: true,
  processingStartedAt: true,
  readyAt: true,
  shippedAt: true,
  deliveredAt: true,
  completedAt: true,
  cancelledAt: true,
  cancelReason: true,
  rejectedAt: true,
  rejectReason: true,
  onHoldFromStatus: true,
  onHoldAt: true,
  onHoldReason: true,
  autoConfirmDueAt: true,
  deliveryConfirmedAt: true,
  autoConfirmed: true,
  deliveryCondition: true,
  deliveryPhotoFileId: true,
  createdAt: true,
  updatedAt: true,
  statusChangedAt: true,
  supplier: { select: { status: true } },
  items: {
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true, name: true, specs: true, quantity: true, unit: true, unitPriceMinor: true, lineTotalMinor: true, product: { select: productRefSelect } },
  },
  shipments: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: shipmentRefSelect },
  payments: { where: { createdReason: "order_accepted" }, select: orderPaymentSelect, take: 1 },
} as const satisfies Prisma.OrderSelect;
type DetailRow = Prisma.OrderGetPayload<{ select: typeof detailSelect }>;

/** SORD-08 kind → key rule (scope §3): which kinds this caller may upload. */
function uploadableKinds(ctx: SessionContext, supplierId: string): OrderDocumentKind[] {
  const update = can(ctx.principal, "supplier.orders.update", { supplierCompanyId: supplierId });
  const ship = can(ctx.principal, "supplier.shipments.write", { supplierCompanyId: supplierId });
  return ORDER_DOCUMENT_KINDS.filter((k) =>
    k === "pi" || k === "ci" || k === "inspection" ? update : k === "other" ? update || ship : ship,
  );
}

/** components/schemas/SupplierOrderActions (BR-GEN-10): what the caller may do now. */
function supplierActions(ctx: SessionContext, o: DetailRow, flags: Partial<Record<FlagKey, boolean>>, at: Date) {
  const scope = { supplierCompanyId: o.supplierId };
  const decide = can(ctx.principal, "supplier.orders.decide", scope);
  const update = can(ctx.principal, "supplier.orders.update", scope);
  const ship = can(ctx.principal, "supplier.shipments.write", scope);
  const facts = { status: o.status, onHoldFromStatus: o.onHoldFromStatus, supplierStatus: o.supplier.status };
  const writable = !ctx.impersonation && supplierOrderWriteAllowed(ctx, facts, flags);
  const acceptable = !ctx.impersonation && supplierOrderWriteAllowed(ctx, facts, flags, "accept");
  const effective = effectiveOrderStatus(o.status, o.acceptanceDeadline, at);
  const pending = o.status === "pending_supplier_acceptance" && effective === o.status;
  const kinds = uploadableKinds(ctx, o.supplierId);
  const remindFrom = o.deliveredAt ? o.deliveredAt.getTime() + REMIND_BUYER_AFTER_DAYS * DAY_MS : null;
  return {
    accept: decide && pending && acceptable,
    reject: decide && pending && writable,
    requestChanges: update && pending && writable,
    startProcessing: update && o.status === "accepted" && writable,
    addProgressNote: update && o.status === "processing" && writable,
    uploadDocument: writable && kinds.length > 0 && ORDER_STATUSES_FROM_ACCEPTED.includes(o.status),
    uploadableKinds: kinds,
    markReady: (update || ship) && o.status === "processing" && writable,
    createShipment: ship && o.status === "ready_for_shipment" && writable && (o.shipments.length === 0 || flags.FF_MULTI_SHIPMENT === true),
    remindBuyer:
      update && writable && o.status === "delivered" && !o.deliveryConfirmedAt && remindFrom !== null && at.getTime() >= remindFrom,
    message: update && writable,
  };
}

/** components/schemas/SupplierOrder for this caller; null when the order is not readable by it (404). */
export async function supplierOrderDto(ctx: SessionContext, orderId: string, client: DbOrTx = db()) {
  const o = await client.order.findUnique({ where: { id: orderId }, select: detailSelect });
  if (!o || !supplierCanReadOrder(ctx, o)) return null;
  const at = now();
  const [flags, visibility, timeline, buyer, docs] = await Promise.all([
    getFlags(),
    loadVisibility(),
    partyOrderTimeline(client, o.id),
    orderBuyerIdentity(client, "supplier", o),
    client.document.count({ where: orderDocumentsWhere(o.id, o.shipments.map((s) => s.id)) }),
  ]);
  const images = await servedUrls(client, o.items.map((i) => i.product?.images[0]?.fileObjectId ?? null));
  const photo = o.deliveryPhotoFileId ? ((await tradeAttachments(client, [o.deliveryPhotoFileId])).get(o.deliveryPhotoFileId) ?? null) : null;
  const lastTo = (s: OrderStatus) => [...timeline].reverse().find((e) => e.kind === "status_changed" && e.toStatus === s) ?? null;
  const confirmedEvent = [...timeline].reverse().find((e) => e.kind === "delivery_confirmed" || e.kind === "auto_confirmed") ?? null;
  if (!buyer) throw new Error("supplier-orders: an order always has its buyer company");
  const payment = o.payments[0] ? orderPaymentDto(ctx, o, o.payments[0]) : null;
  const shipTo = o.shipTo ? orderShipToSchema.safeParse(o.shipTo) : null;
  const remindFrom = o.deliveredAt && !o.deliveryConfirmedAt ? new Date(o.deliveredAt.getTime() + REMIND_BUYER_AFTER_DAYS * DAY_MS) : null;
  const actorOfEvent = (e: PartyOrderEvent | null) => (e ? e.actor : null);
  return {
    id: o.publicId,
    status: o.status,
    effectiveStatus: effectiveOrderStatus(o.status, o.acceptanceDeadline, at),
    hasOpenDispute: o.hasOpenDispute,
    source: sourceOf(o),
    currency: o.currency,
    subtotal: money(o.subtotalMinor, o.currency),
    shippingCost: money(o.shippingCostMinor, o.currency),
    total: money(o.totalMinor, o.currency),
    fxRateToUsd: fxString(o.status, o.fxRateToUsd),
    incoterm: incotermOf(o.incoterm),
    paymentTerms: paymentTermsLabel(o.paymentTerms),
    paymentTermsCode: paymentCodeOf(o.paymentTerms),
    shipTo: shipTo?.success ? shipTo.data : null,
    buyerPoNumber: o.buyerPoNumber ?? null,
    forwarderNote: o.forwarderNote ?? null,
    lines: o.items.map((i) => {
      const imageId = i.product?.images[0]?.fileObjectId ?? null;
      const moq = i.product?.moq ?? null;
      return {
        id: i.id,
        product: i.product
          ? {
              id: i.product.publicId,
              name: i.product.name,
              slug: i.product.slug,
              imageUrl: imageId ? (images.get(imageId) ?? null) : null,
              public: isProductPublic(i.product, i.product.supplier, visibility),
            }
          : null,
        name: i.name,
        specs: i.specs && typeof i.specs === "object" && !Array.isArray(i.specs) ? (i.specs as Record<string, unknown>) : null,
        quantity: i.quantity,
        unit: i.unit,
        unitPrice: money(i.unitPriceMinor, o.currency),
        lineTotal: money(i.lineTotalMinor, o.currency),
        moq,
        belowMoq: moq !== null && i.quantity < moq,
      };
    }),
    version: o.version,
    acceptanceDeadline: iso(o.acceptanceDeadline),
    submittedAt: iso(o.submittedAt),
    acceptedAt: iso(o.acceptedAt),
    processingStartedAt: iso(o.processingStartedAt),
    readyAt: iso(o.readyAt),
    shippedAt: iso(o.shippedAt),
    deliveredAt: iso(o.deliveredAt),
    completedAt: iso(o.completedAt),
    cancelledAt: iso(o.cancelledAt),
    cancelReason: o.cancelReason ?? null,
    cancelledBy: o.status === "cancelled" ? actorOfEvent(lastTo("cancelled")) : null,
    rejectedAt: iso(o.rejectedAt),
    rejectReason: o.rejectReason ?? null,
    onHold:
      o.status === "on_hold" && o.onHoldFromStatus && o.onHoldAt
        ? { fromStatus: o.onHoldFromStatus, since: o.onHoldAt.toISOString(), reason: null }
        : null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    statusChangedAt: o.statusChangedAt.toISOString(),
    buyer,
    payment,
    delivery: {
      deliveredAt: iso(o.deliveredAt),
      autoConfirmAt: o.deliveryConfirmedAt ? null : iso(o.autoConfirmDueAt),
      confirmedAt: iso(o.deliveryConfirmedAt),
      autoConfirmed: o.autoConfirmed,
      condition: o.deliveryCondition ?? null,
      photo,
      note: null,
      confirmedBy: actorOfEvent(confirmedEvent),
      remindBuyerFrom: iso(remindFrom),
    },
    shipments: o.shipments.map(shipmentRef),
    timeline,
    documentCount: docs,
    actions: supplierActions(ctx, o, flags, at),
  };
}

async function detailOrThrow(ctx: SessionContext, orderId: string) {
  const dto = await supplierOrderDto(ctx, orderId);
  if (!dto) throw notFound("Order");
  return dto;
}

/** SORD-02. */
export async function getSupplierOrder(ctx: SessionContext, publicId: string | undefined) {
  const row = await supplierOrderRow(ctx, publicId);
  return detailOrThrow(ctx, row.id);
}

// ---- SORD-01 list ----------------------------------------------------------------------------------------------------

const summarySelect = {
  ...orderAccessSelect,
  ...sourceSelect,
  hasOpenDispute: true,
  totalMinor: true,
  currency: true,
  acceptanceDeadline: true,
  deliveryConfirmedAt: true,
  autoConfirmDueAt: true,
  createdAt: true,
  submittedAt: true,
  updatedAt: true,
  buyerCompany: { select: { publicId: true, name: true, country: true } },
  items: {
    orderBy: [{ position: "asc" }, { id: "asc" }],
    take: 1,
    select: { name: true, product: { select: { images: { select: { fileObjectId: true }, orderBy: [{ position: "asc" }, { id: "asc" }], take: 1 } } } },
  },
  _count: { select: { items: true } },
  shipments: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1, select: shipmentRefSelect },
  payments: { where: { createdReason: "order_accepted" }, take: 1, select: { status: true } },
} as const satisfies Prisma.OrderSelect;

function listWhere(supplierId: string, q: ListQuery, withStatus: boolean): Prisma.OrderWhereInput {
  const and: Prisma.OrderWhereInput[] = [supplierOrdersWhere(supplierId)];
  if (withStatus && q.status?.length) and.push({ status: { in: q.status } });
  if (q.buyerId) and.push({ buyerCompany: { publicId: q.buyerId } });
  if (q.country) and.push({ buyerCompany: { country: q.country } });
  if (q.paymentStatus) and.push({ payments: { some: { status: q.paymentStatus, createdReason: "order_accepted" } } });
  if (q.createdFrom) and.push({ createdAt: { gte: new Date(`${q.createdFrom}T00:00:00.000Z`) } });
  if (q.createdTo) and.push({ createdAt: { lt: new Date(new Date(`${q.createdTo}T00:00:00.000Z`).getTime() + DAY_MS) } });
  if (q.q) {
    const text = q.q.trim();
    and.push({
      OR: [
        { publicId: { contains: text, mode: "insensitive" } },
        { buyerCompany: { name: { contains: text, mode: "insensitive" } } },
        { items: { some: { name: { contains: text, mode: "insensitive" } } } },
      ],
    });
  }
  return { AND: and };
}

const ORDER_BY: Record<ListQuery["sort"], Prisma.OrderOrderByWithRelationInput[]> = {
  created_desc: [{ createdAt: "desc" }, { id: "desc" }],
  updated_desc: [{ updatedAt: "desc" }, { id: "desc" }],
  deadline_asc: [{ acceptanceDeadline: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
};

/** SORD-01: the caller's supplier company's orders (D6 cart Drafts excluded, D7 converted Drafts included). */
export async function listSupplierOrders(ctx: SessionContext, q: ListQuery) {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m || !can(ctx.principal, "supplier.orders.view", { supplierCompanyId: m.companyId })) throw forbidden("missing_permission");
  const offset = readOffset(q.cursor);
  const client = db();
  const [rows, counts] = await Promise.all([
    client.order.findMany({ where: listWhere(m.companyId, q, true), orderBy: ORDER_BY[q.sort], skip: offset, take: q.limit + 1, select: summarySelect }),
    client.order.groupBy({ by: ["status"], where: listWhere(m.companyId, q, false), _count: { _all: true } }),
  ]);
  const page = rows.slice(0, q.limit);
  const images = await servedUrls(client, page.map((r) => r.items[0]?.product?.images[0]?.fileObjectId ?? null));
  const at = now();
  const statusCounts: Record<string, number> = {};
  for (const c of counts) statusCounts[c.status] = c._count._all;
  return {
    items: page.map((r) => {
      const imageId = r.items[0]?.product?.images[0]?.fileObjectId ?? null;
      return {
        id: r.publicId,
        status: r.status,
        effectiveStatus: effectiveOrderStatus(r.status, r.acceptanceDeadline, at),
        hasOpenDispute: r.hasOpenDispute,
        source: sourceOf(r),
        total: money(r.totalMinor, r.currency),
        itemCount: r._count.items,
        firstItemName: r.items[0]?.name ?? null,
        firstItemImageUrl: imageId ? (images.get(imageId) ?? null) : null,
        paymentStatus: r.payments[0]?.status ?? null,
        shipment: r.shipments[0] ? shipmentRef(r.shipments[0]) : null,
        acceptanceDeadline: iso(r.acceptanceDeadline),
        autoConfirmAt: r.deliveryConfirmedAt ? null : iso(r.autoConfirmDueAt),
        lines: null,
        createdAt: r.createdAt.toISOString(),
        submittedAt: iso(r.submittedAt),
        updatedAt: r.updatedAt.toISOString(),
        buyer: { id: r.buyerCompany.publicId, companyName: r.buyerCompany.name, country: r.buyerCompany.country ?? null },
      };
    }),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    statusCounts,
  };
}

// ---- SORD-03 accept, SORD-04 reject, SORD-06 start processing, SORD-09 mark ready (order-state) ---------------------

/** SORD-03 (D1, D11, D12): the order, the `awaiting` payment record and the RFQ closed by FF_RFQ_CLOSE_RULES (or null). */
export async function acceptSupplierOrder(ctx: SessionContext, publicId: string | undefined, meta: RequestMeta) {
  const row = await supplierOrderRow(ctx, publicId);
  const by = requireKey(ctx, row, "supplier.orders.decide");
  const flags = await getFlags();
  const r = await runTradeTransaction((t) => acceptOrder(t, row.id, supplierOrderCaller(ctx, by, row.supplierId, meta)), { flags });
  const [order, payment, rfq] = await Promise.all([
    detailOrThrow(ctx, row.id),
    db().payment.findUniqueOrThrow({ where: { id: r.payment.id }, select: orderPaymentSelect }),
    r.rfq === "closed" && r.order.quotationId
      ? db().quotation.findUnique({ where: { id: r.order.quotationId }, select: { rfq: { select: { publicId: true, status: true } } } })
      : Promise.resolve(null),
  ]);
  return {
    order,
    payment: orderPaymentDto(ctx, row, payment),
    rfq: rfq?.rfq ? { id: rfq.rfq.publicId, status: rfq.rfq.status } : null,
  };
}

/** SORD-04 (BR-ORD-06): reason required; notices to both parties and Operations. */
export async function rejectSupplierOrder(ctx: SessionContext, publicId: string | undefined, input: { reason: string }, meta: RequestMeta) {
  const row = await supplierOrderRow(ctx, publicId);
  const by = requireKey(ctx, row, "supplier.orders.decide");
  const flags = await getFlags();
  await runTradeTransaction((t) => rejectOrder(t, row.id, supplierOrderCaller(ctx, by, row.supplierId, meta), { reason: input.reason }), { flags });
  return detailOrThrow(ctx, row.id);
}

/** SORD-06 (BR-ORD-12): Accepted → Processing; an optional PI is attached in the same transaction (rules as SORD-08). */
export async function startSupplierOrderProcessing(
  ctx: SessionContext,
  publicId: string | undefined,
  input: { piUploadId?: string | null },
  meta: RequestMeta,
) {
  const row = await supplierOrderRow(ctx, publicId);
  const by = requireKey(ctx, row, "supplier.orders.update");
  const flags = await getFlags();
  await runTradeTransaction(async (t) => {
    const caller = supplierOrderCaller(ctx, by, row.supplierId, meta);
    const order = await startProcessing(t, row.id, caller);
    if (input.piUploadId) await attachOrderDocument(t, order, caller, { uploadId: input.piUploadId, kind: "pi", path: "piUploadId" });
  }, { flags });
  return detailOrThrow(ctx, row.id);
}

/** SORD-09 (BR-ORD-12, D4): Processing → Ready for Shipment; no shipment is created. */
export async function markSupplierOrderReady(ctx: SessionContext, publicId: string | undefined, meta: RequestMeta) {
  const row = await supplierOrderRow(ctx, publicId);
  const by = requireKey(ctx, row, "supplier.orders.update", "supplier.shipments.write");
  const flags = await getFlags();
  await runTradeTransaction((t) => markReady(t, row.id, supplierOrderCaller(ctx, by, row.supplierId, meta)), { flags });
  return detailOrThrow(ctx, row.id);
}

// ---- Uploads (order documents, order message attachments) ------------------------------------------------------------

const invalidUpload = (path: string) =>
  validationFailed([{ path, code: "invalid_upload", message: "Attach your own completed file for this order." }]);
const uploadInUse = () => conflict("upload_in_use", "A file is already attached elsewhere.");

/** ADR-009 item 4: the caller's own upload of `purpose`, not deleted, `ready` and not attached elsewhere. */
async function assertOwnUploads(tx: DbOrTx, ownerId: string, ids: readonly string[], purpose: string, path: (i: number) => string) {
  if (!ids.length) return;
  const files = await tx.fileObject.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, ownerId: true, purpose: true, status: true, deletedAt: true, attachedId: true },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  ids.forEach((id, i) => {
    const f = byId.get(id);
    if (!f || f.deletedAt || f.ownerId !== ownerId || f.purpose !== purpose) throw invalidUpload(path(i));
  });
  ids.forEach((id) => {
    const f = byId.get(id)!;
    if (f.status === "attached" || f.attachedId) throw uploadInUse();
  });
  ids.forEach((id, i) => {
    if (byId.get(id)!.status !== "ready") throw invalidUpload(path(i));
  });
}

async function attachUploads(tx: DbOrTx, ownerId: string, ids: readonly string[], purpose: string, attachedType: string, attachedId: string) {
  if (!ids.length) return;
  const r = await tx.fileObject.updateMany({
    where: { id: { in: [...ids] }, ownerId, purpose, status: "ready", attachedId: null, deletedAt: null },
    data: { attachedType, attachedId, status: "attached" },
  });
  if (r.count !== ids.length) throw uploadInUse();
}

/**
 * An order document (SORD-06 PI; the SORD-08 rules): the caller's own `order_document` upload, a new version of the
 * kind's current document (B-85 off: nothing is replaced or locked), audit `order.document_added`, timeline
 * `document_uploaded`. The order must be from Accepted onward (it is: called after the Processing move).
 */
async function attachOrderDocument(
  t: TradeContext,
  order: LockedOrder,
  caller: OrderCaller,
  input: { uploadId: string; kind: OrderDocumentKind; path: string },
): Promise<string> {
  const userId = caller.party.userId!;
  await assertOwnUploads(t.tx, userId, [input.uploadId], "order_document", () => input.path);
  const file = await t.tx.fileObject.findUniqueOrThrow({ where: { id: input.uploadId }, select: { originalName: true, sizeBytes: true } });
  const live = await t.tx.document.findMany({ where: { ownerType: "order", ownerId: order.id, kind: input.kind, deletedAt: null }, select: { id: true, supersedesId: true, version: true } });
  const current = currentDocumentIds(live);
  const previous = live.filter((d) => current.has(d.id)).sort((a, b) => b.version - a.version)[0] ?? null;
  const doc = await t.tx.document.create({
    data: {
      ownerType: "order",
      ownerId: order.id,
      kind: input.kind,
      fileObjectId: input.uploadId,
      fileName: file.originalName ?? `${input.kind}.pdf`,
      sizeBytes: file.sizeBytes ?? null,
      visibility: "private",
      uploadedById: userId,
      version: previous ? previous.version + 1 : 1,
      supersedesId: previous?.id ?? null,
    },
    select: { id: true },
  });
  await attachUploads(t.tx, userId, [input.uploadId], "order_document", "Document", doc.id);
  await audit(t.tx, {
    actor: caller.audit,
    action: "order.document_added",
    entityType: "Order",
    entityId: order.id,
    entityPublicId: order.publicId,
    after: { documentId: doc.id, kind: input.kind, version: previous ? previous.version + 1 : 1 },
    meta: caller.meta,
  });
  await writeOrderEvent(t, { orderId: order.id, kind: "document_uploaded", party: caller.party, metadata: { documentId: doc.id, kind: input.kind } });
  return doc.id;
}

// ---- SORD-05 request changes -----------------------------------------------------------------------------------------

/** D12 + status guard of a write allowed only on a live Pending Supplier Acceptance order. */
function assertPendingLive(t: TradeContext, order: LockedOrder, attemptedAction: string): void {
  if (order.status !== "pending_supplier_acceptance") throw new InvalidTransitionError("order", order.status, order.status, attemptedAction);
  const effective = effectiveOrderStatus(order.status, order.acceptanceDeadline, t.at);
  if (effective !== order.status) throw new InvalidTransitionError("order", order.status, order.status, attemptedAction, effective);
}

/**
 * SORD-05 (08 §B; BR-ORD-24 proposed, B-10 off-behaviour): a `change_request` message on the order thread; status and
 * deadline unchanged; no notice beyond the thread. Audit `order.changes_requested` and `order.message_sent`
 * (`metadata.messageId`, `metadata.kind = change_request`: the thread reader derives the message kind from it).
 */
export async function requestSupplierOrderChanges(
  ctx: SessionContext,
  publicId: string | undefined,
  input: { message: string; attachmentUploadIds?: string[] },
  meta: RequestMeta,
) {
  const row = await supplierOrderRow(ctx, publicId);
  const by = requireKey(ctx, row, "supplier.orders.update");
  const flags = await getFlags();
  const caller = supplierOrderCaller(ctx, by, row.supplierId, meta);
  const uploads = input.attachmentUploadIds ?? [];
  const message = await runTradeTransaction(async (t) => {
    const { order } = await lockForWrite(t, row.id);
    await assertSupplierWriteIn(t, caller, order);
    assertPendingLive(t, order, "request_changes");
    await assertOwnUploads(t.tx, ctx.user.id, uploads, "order_message_attachment", (i) => `attachmentUploadIds.${i}`);
    const m = await t.tx.message.create({
      data: { threadType: "order", threadId: order.id, senderId: ctx.user.id, body: input.message, attachmentFileIds: uploads, createdAt: t.at },
      select: { id: true, body: true, attachmentFileIds: true, createdAt: true },
    });
    await attachUploads(t.tx, ctx.user.id, uploads, "order_message_attachment", "Message", m.id);
    for (const action of ["order.changes_requested", "order.message_sent"] as const) {
      await audit(t.tx, {
        actor: caller.audit,
        action,
        entityType: "Order",
        entityId: order.id,
        entityPublicId: order.publicId,
        after: { status: order.status },
        metadata: { messageId: m.id, kind: "change_request", attachments: uploads.length },
        meta,
      });
    }
    return m;
  }, { flags });
  const files = await tradeAttachments(db(), message.attachmentFileIds);
  const companyName = ctx.memberships.find((x) => x.companyKind === "supplier")?.companyName ?? null;
  return {
    message: {
      id: message.id,
      body: message.body,
      side: "supplier" as const,
      kind: "change_request" as const,
      sender: { id: ctx.user.id, name: ctx.user.name ?? "Supplier", companyName },
      isMine: true,
      attachments: message.attachmentFileIds.map((id) => files.get(id)).filter((a): a is NonNullable<typeof a> => !!a),
      createdAt: message.createdAt.toISOString(),
    },
  };
}

// ---- SORD-07 progress note -------------------------------------------------------------------------------------------

/** SORD-07 (05 §10 Processing): one party-visible `progress_note` timeline row; status unchanged; no notice. */
export async function addSupplierOrderProgressNote(ctx: SessionContext, publicId: string | undefined, input: { note: string }, meta: RequestMeta) {
  const row = await supplierOrderRow(ctx, publicId);
  const by = requireKey(ctx, row, "supplier.orders.update");
  const flags = await getFlags();
  const caller = supplierOrderCaller(ctx, by, row.supplierId, meta);
  const eventId = await runTradeTransaction(async (t) => {
    const { order } = await lockForWrite(t, row.id);
    await assertSupplierWriteIn(t, caller, order);
    if (order.status !== "processing") throw new InvalidTransitionError("order", order.status, order.status, "progress_note");
    const id = await writeOrderEvent(t, { orderId: order.id, kind: "progress_note", party: caller.party, note: input.note });
    await audit(t.tx, {
      actor: caller.audit,
      action: "order.progress_note_added",
      entityType: "Order",
      entityId: order.id,
      entityPublicId: order.publicId,
      after: { orderEventId: id },
      meta,
    });
    return id;
  }, { flags });
  const event = await partyOrderEvent(db(), eventId);
  if (!event) throw new Error("supplier-orders: the progress note must be party-visible");
  return event;
}

// ---- SORD-10 remind buyer --------------------------------------------------------------------------------------------

/**
 * SORD-10 (BR-ORD-17): Delivered, unconfirmed, from `delivered_at` + 3 d. Notice `order.reminder_buyer` to the buyer
 * members holding `buyer.orders.confirm_delivery`; `shipments.last_supplier_reminder_at`; timeline `reminder_sent`;
 * audit `order.reminded`. With FF_REMINDER_LIMITS on (BR-NOT-22 proposed, B-89): once per order per supplier side per
 * 24 h (from the last supplier `reminder_sent` row), else 429 `reminder_too_soon`.
 */
export async function remindBuyerToConfirm(ctx: SessionContext, publicId: string | undefined, meta: RequestMeta) {
  const row = await supplierOrderRow(ctx, publicId);
  const by = requireKey(ctx, row, "supplier.orders.update");
  const flags = await getFlags();
  const caller = supplierOrderCaller(ctx, by, row.supplierId, meta);
  return runTradeTransaction(async (t) => {
    const { order } = await lockForWrite(t, row.id, { shipments: true });
    await assertSupplierWriteIn(t, caller, order);
    if (order.status !== "delivered" || order.deliveryConfirmedAt) throw new InvalidTransitionError("order", order.status, order.status, "remind_buyer");
    const from = new Date((order.deliveredAt ?? t.at).getTime() + REMIND_BUYER_AFTER_DAYS * DAY_MS);
    if (t.at.getTime() < from.getTime()) {
      throw conflict("requirements_not_met", "You can remind the buyer 3 days after delivery.", { remindBuyerFrom: from.toISOString() });
    }
    const limited = t.flags.FF_REMINDER_LIMITS === true;
    if (limited) {
      const last = await t.tx.orderEvent.findFirst({
        where: { orderId: order.id, kind: "reminder_sent", actorKind: "supplier" },
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        select: { occurredAt: true },
      });
      const next = last ? last.occurredAt.getTime() + REMINDER_INTERVAL_MS : 0;
      if (next > t.at.getTime()) {
        const wait = Math.ceil((next - t.at.getTime()) / 1000);
        throw new ApiError(
          "RATE_LIMITED",
          "You already reminded the buyer in the last 24 hours.",
          { reason: "reminder_too_soon", retryAfterSeconds: wait, nextAllowedAt: new Date(next).toISOString() },
          { "Retry-After": String(wait) },
        );
      }
    }
    const names = await orderParties(t, order.buyerCompanyId, order.supplierId);
    t.notices.add(
      "order.reminder_buyer",
      { kind: "buyer", companyId: order.buyerCompanyId, permission: "buyer.orders.confirm_delivery" },
      { orderPublicId: order.publicId, companyName: names.supplierName },
      { data: { orderId: order.publicId } },
    );
    // Flushed here (not at the end of the transaction) to report the recipient count; the e-mails still go after commit.
    const flushed = await t.notices.flushCounted(t.tx, t.flags);
    t.queueEmails(flushed.emails);
    await t.tx.shipment.updateMany({ where: { orderId: order.id }, data: { lastSupplierReminderAt: t.at } });
    await writeOrderEvent(t, { orderId: order.id, kind: "reminder_sent", party: caller.party, metadata: { to: "buyer" } });
    await audit(t.tx, {
      actor: caller.audit,
      action: "order.reminded",
      entityType: "Order",
      entityId: order.id,
      entityPublicId: order.publicId,
      after: { recipients: flushed.recipients },
      metadata: { side: "supplier" },
      meta,
    });
    return {
      sentAt: t.at.toISOString(),
      recipientCount: flushed.recipients,
      nextAllowedAt: limited ? new Date(t.at.getTime() + REMINDER_INTERVAL_MS).toISOString() : null,
    };
  }, { flags });
}
