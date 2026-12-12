// Party-neutral read models of an order (T4-16): the OrderCore fields, lines, source, OrderShipmentRef, the D8
// timeline, OrderDelivery and the D1 payment row, built from rows the caller has ALREADY been allowed to read by the
// order access module (ADR-010 item 9). Buyer (ORD-*), supplier (SORD-*) and admin (AORD-*) DTO builders compose these
// pieces and add their own party block and `actions`; who may see what stays in order-access (masking, D5 identity).
//
// Parties read `order_events` only (never `audit_logs`): staff-only rows are filtered here, and a staff actor is shown
// as "Tenzen Operations" (ADR-010 item 5). Metadata carries public IDs and shipment statuses only.
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  ORDER_LIFECYCLE,
  RFQ_PAYMENT_PREFERENCES,
  SHIPMENT_STATUSES,
  addOrderDays,
  autoConfirmDueAt,
  effectiveOrderStatus,
  type OrderDocumentKind,
  type OrderStatus,
  type Principal,
} from "@tenzen/shared";
import { loadVisibility, publicProductWhere } from "../catalog/visibility";
import { servedUrls, uploadIdOfPath } from "./catalog/cards";
import { tradeAttachments } from "./inquiry-threads";
import { currentDocumentIds, orderDocumentsWhere, orderPaymentDto, orderPaymentSelect } from "./order-access";
import { partyOrderTimeline } from "./order-access/party-timeline";
import { uploadContentPath } from "./uploads";

type Caller = { principal: Principal };

/** SORD-10 (BR-ORD-17): the supplier may remind the buyer 3 days after delivery. */
export const REMIND_BUYER_AFTER_DAYS = 3;
export const STAFF_ACTOR_NAME = "Tenzen Operations";
export const SYSTEM_ACTOR_NAME = "Tenzen";

/** BR-PAY-10 labels for the RFQ payment-preference codes stored in `orders.payment_terms`. */
export const PAYMENT_TERMS_LABELS: Record<(typeof RFQ_PAYMENT_PREFERENCES)[number], string> = {
  tt: "T/T",
  lc_at_sight: "L/C at sight",
  dp: "D/P",
  tt_30_70: "30/70 T/T",
};

const supplierRefSelect = {
  id: true,
  publicId: true,
  slug: true,
  legalName: true,
  brandName: true,
  logoUrl: true,
  verificationLevel: true,
  country: true,
  status: true,
} as const satisfies Prisma.SupplierCompanySelect;

/** Every column the order views read (one query per order detail). */
export const orderViewSelect = {
  id: true,
  publicId: true,
  buyerCompanyId: true,
  supplierId: true,
  quotationId: true,
  inquiryId: true,
  reorderedFromId: true,
  createdById: true,
  placedByUserId: true,
  status: true,
  subtotalMinor: true,
  shippingCostMinor: true,
  totalMinor: true,
  currency: true,
  fxRateToUsd: true,
  incoterm: true,
  paymentTerms: true,
  shipTo: true,
  buyerPoNumber: true,
  forwarderNote: true,
  hasOpenDispute: true,
  version: true,
  statusChangedAt: true,
  submittedAt: true,
  acceptanceDeadline: true,
  acceptedAt: true,
  processingStartedAt: true,
  readyAt: true,
  shippedAt: true,
  deliveredAt: true,
  autoConfirmDueAt: true,
  deliveryConfirmedAt: true,
  autoConfirmed: true,
  deliveryCondition: true,
  deliveryPhotoFileId: true,
  completedAt: true,
  cancelledAt: true,
  cancelReason: true,
  cancelledById: true,
  rejectedAt: true,
  rejectReason: true,
  onHoldFromStatus: true,
  onHoldAt: true,
  onHoldReason: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  quotation: { select: { publicId: true, rfq: { select: { publicId: true } } } },
  inquiry: { select: { publicId: true } },
  reorderedFrom: { select: { publicId: true } },
  supplier: { select: supplierRefSelect },
  items: {
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: {
      id: true,
      productId: true,
      name: true,
      specs: true,
      quantity: true,
      unit: true,
      unitPriceMinor: true,
      lineTotalMinor: true,
      product: {
        select: {
          publicId: true,
          name: true,
          slug: true,
          moq: true,
          incoterms: true,
          images: { orderBy: { position: "asc" }, take: 1, select: { fileObjectId: true } },
        },
      },
    },
  },
  shipments: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      publicId: true,
      status: true,
      method: true,
      carrier: true,
      trackingNumber: true,
      eta: true,
      newEta: true,
      delayed: true,
      missingTracking: true,
      carrierRef: { select: { name: true, trackingUrlTemplate: true } },
    },
  },
  payments: { where: { createdReason: "order_accepted" }, take: 1, select: orderPaymentSelect },
} as const satisfies Prisma.OrderSelect;

export type OrderViewRow = Prisma.OrderGetPayload<{ select: typeof orderViewSelect }>;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const money = (minor: bigint, currency: string) => ({ amountMinor: Number(minor), currency });

export function supplierRefOf(s: OrderViewRow["supplier"], logos: ReadonlyMap<string, string>) {
  const logoId = uploadIdOfPath(s.logoUrl);
  return {
    id: s.publicId,
    slug: s.slug,
    name: s.brandName?.trim() || s.legalName,
    logoUrl: logoId ? (logos.get(logoId) ?? null) : null,
    verificationLevel: s.verificationLevel,
    country: s.country,
  };
}

/** components/schemas/OrderSource */
export function orderSourceOf(o: Pick<OrderViewRow, "quotation" | "inquiry" | "reorderedFrom">) {
  // SINQ-08 (D7): a Draft converted from an inquiry is `inquiry` even when its prices came from a quotation.
  if (o.inquiry) return { kind: "inquiry" as const, inquiryId: o.inquiry.publicId, quotationId: o.quotation?.publicId ?? null };
  if (o.quotation) return { kind: "quotation" as const, quotationId: o.quotation.publicId, rfqId: o.quotation.rfq?.publicId ?? null };
  if (o.reorderedFrom) return { kind: "reorder" as const, reorderedFromId: o.reorderedFrom.publicId };
  return { kind: "direct" as const };
}

/** BR-PAY-10: `paymentTerms` label and `paymentTermsCode` (free text from an M3 quotation keeps its text, no code). */
export function paymentTermsOf(stored: string | null) {
  if (!stored) return { paymentTerms: null, paymentTermsCode: null };
  const code = (RFQ_PAYMENT_PREFERENCES as readonly string[]).includes(stored) ? (stored as keyof typeof PAYMENT_TERMS_LABELS) : null;
  return { paymentTerms: code ? PAYMENT_TERMS_LABELS[code] : stored, paymentTermsCode: code };
}

/** components/schemas/OrderLine (MOQ from the live product: a warning only, FF_DIRECT_ORDER_MOQ_CHECK, B-40). */
export function orderLineOf(l: OrderViewRow["items"][number], currency: string, images: ReadonlyMap<string, string>, publicProductIds: ReadonlySet<string>) {
  const p = l.product;
  const imageId = p?.images[0]?.fileObjectId ?? null;
  const moq = p?.moq ?? null;
  const specs = l.specs && typeof l.specs === "object" && !Array.isArray(l.specs) ? (l.specs as Record<string, unknown>) : null;
  return {
    id: l.id,
    product: p
      ? {
          id: p.publicId,
          name: p.name,
          slug: p.slug,
          imageUrl: imageId ? (images.get(imageId) ?? null) : null,
          public: !!l.productId && publicProductIds.has(l.productId),
        }
      : null,
    name: l.name,
    specs,
    quantity: l.quantity,
    unit: l.unit,
    unitPrice: money(l.unitPriceMinor, currency),
    lineTotal: money(l.lineTotalMinor, currency),
    moq,
    belowMoq: moq !== null && l.quantity < moq,
  };
}

/** The carrier link placeholder: stored (`carriers_ck`) and served (CARR-01 `trackingUrlTemplate`) as is. */
export const TRACKING_PLACEHOLDER = "{tracking}";

/**
 * BR-SHP-04 / D-02: the carrier's template with the URL-encoded tracking number; null without both, without the
 * placeholder, or when the result is not an http(s) URL. The one builder of `trackingUrl` for every order and shipment view.
 */
export function trackingUrlOf(template: string | null | undefined, tracking: string | null | undefined): string | null {
  if (!template || !tracking || !template.includes(TRACKING_PLACEHOLDER)) return null;
  const url = template.split(TRACKING_PLACEHOLDER).join(encodeURIComponent(tracking));
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** components/schemas/OrderShipmentRef */
export function shipmentRefOf(s: OrderViewRow["shipments"][number]) {
  return {
    id: s.publicId,
    status: s.status,
    method: s.method,
    carrierName: s.carrierRef?.name ?? s.carrier ?? null,
    trackingNumber: s.trackingNumber,
    trackingUrl: trackingUrlOf(s.carrierRef?.trackingUrlTemplate, s.trackingNumber),
    eta: isoDay(s.eta),
    newEta: isoDay(s.newEta),
    delayed: s.delayed,
    missingTracking: s.missingTracking,
  };
}

/** The 1–10 lifecycle step of a status (side states: the step they left; On Hold: the held status). */
export function lifecycleStep(status: OrderStatus, onHoldFrom: OrderStatus | null): number {
  const s = status === "on_hold" && onHoldFrom ? onHoldFrom : status;
  const i = (ORDER_LIFECYCLE as readonly string[]).indexOf(s);
  return i < 0 ? 1 : i + 1;
}

// ---- D12 effective status in list filters and counts (UX-5, T4-43) --------------------------------------------------
/** A Pending Supplier Acceptance order past its deadline: effectively Cancelled until CRON-04 stores it (D12). */
export const overdueAcceptanceWhere = (at: Date): Prisma.OrderWhereInput => ({
  status: "pending_supplier_acceptance",
  acceptanceDeadline: { lte: at },
});

/** Orders whose EFFECTIVE status (`effectiveOrderStatus`) is one of `statuses`: the list tab filter (D12). */
export function effectiveStatusWhere(statuses: readonly OrderStatus[], at: Date): Prisma.OrderWhereInput {
  const pending = "pending_supplier_acceptance";
  const or: Prisma.OrderWhereInput[] = [{ status: { in: statuses.filter((s) => s !== pending) } }];
  if (statuses.includes(pending)) {
    or.push({ status: pending, OR: [{ acceptanceDeadline: null }, { acceptanceDeadline: { gt: at } }] });
  }
  if (statuses.includes("cancelled")) or.push(overdueAcceptanceWhere(at));
  return { OR: or };
}

/** Stored-status counts moved to effective status: `overdue` pending orders count as Cancelled (D12). */
export function effectiveStatusCounts(stored: Iterable<readonly [string, number]>, overdue: number): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [s, n] of stored) counts[s] = n;
  if (overdue > 0) {
    const left = (counts.pending_supplier_acceptance ?? 0) - overdue;
    if (left > 0) counts.pending_supplier_acceptance = left;
    else delete counts.pending_supplier_acceptance;
    counts.cancelled = (counts.cancelled ?? 0) + overdue;
  }
  return counts;
}

// ---- Actors and the D8 timeline ------------------------------------------------------------------------------------
export interface ActorFacts {
  users: Map<string, { name: string | null }>;
  buyerCompanies: Map<string, string>;
  suppliers: Map<string, string>;
}

/** Names of users and companies for a set of actor rows (two to three queries). */
export async function actorFacts(db: DbOrTx, rows: readonly { actorId: string | null; actorCompanyId: string | null }[]): Promise<ActorFacts> {
  const userIds = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))];
  const companyIds = [...new Set(rows.map((r) => r.actorCompanyId).filter((x): x is string => !!x))];
  const users = userIds.length ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const buyers = companyIds.length ? await db.buyerCompany.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : [];
  const suppliers = companyIds.length
    ? await db.supplierCompany.findMany({ where: { id: { in: companyIds } }, select: { id: true, legalName: true, brandName: true } })
    : [];
  return {
    users: new Map(users.map((u) => [u.id, { name: u.name }])),
    buyerCompanies: new Map(buyers.map((b) => [b.id, b.name])),
    suppliers: new Map(suppliers.map((s) => [s.id, s.brandName?.trim() || s.legalName])),
  };
}

/** components/schemas/OrderActor; staff are "Tenzen Operations" to parties, by name to staff (ADR-010 item 5). */
export function orderActorOf(
  kind: "buyer" | "supplier" | "staff" | "system",
  actorId: string | null,
  companyId: string | null,
  facts: ActorFacts,
  audience: "party" | "staff",
) {
  if (kind === "system") return { kind, name: SYSTEM_ACTOR_NAME };
  const userName = actorId ? (facts.users.get(actorId)?.name ?? null) : null;
  if (kind === "staff") return { kind, name: audience === "staff" && userName ? userName : STAFF_ACTOR_NAME };
  const companyName = companyId ? ((kind === "buyer" ? facts.buyerCompanies.get(companyId) : facts.suppliers.get(companyId)) ?? null) : null;
  return { kind, name: userName ?? companyName ?? (kind === "buyer" ? "Buyer" : "Supplier"), companyName };
}

const SHIPMENT_STATUS_SET = new Set<string>(SHIPMENT_STATUSES);

export interface TimelineEntry {
  id: string;
  kind: string;
  note: string | null;
  actor: { kind: "buyer" | "supplier" | "staff" | "system"; name: string; companyName?: string | null; role?: string | null };
}

/**
 * components/schemas/OrderEvent list, oldest first. Parties read through order-access `partyOrderTimeline` (the one
 * implementation of what a buyer or supplier sees: staff-only rows, staff notes and staff names never reach them);
 * staff read every row with real names.
 */
export async function orderTimeline(db: DbOrTx, orderId: string, audience: "party" | "staff"): Promise<TimelineEntry[]> {
  if (audience === "party") return partyOrderTimeline(db, orderId);
  const rows = await db.orderEvent.findMany({
    where: { orderId },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      kind: true,
      fromStatus: true,
      toStatus: true,
      actorKind: true,
      actorId: true,
      actorCompanyId: true,
      visibility: true,
      note: true,
      metadata: true,
      occurredAt: true,
      shipment: { select: { publicId: true } },
    },
  });
  const facts = await actorFacts(db, rows);
  return rows.map((r) => {
    const meta = r.metadata && typeof r.metadata === "object" && !Array.isArray(r.metadata) ? (r.metadata as Record<string, unknown>) : {};
    const shipmentStatus = typeof meta.shipmentStatus === "string" && SHIPMENT_STATUS_SET.has(meta.shipmentStatus) ? meta.shipmentStatus : null;
    return {
      id: r.id,
      kind: r.kind,
      fromStatus: r.fromStatus,
      toStatus: r.toStatus,
      shipmentId: r.shipment?.publicId ?? null,
      shipmentStatus: shipmentStatus as never,
      actor: orderActorOf(r.actorKind, r.actorId, r.actorCompanyId, facts, audience),
      note: r.note,
      metadata: meta,
      visibility: r.visibility,
      occurredAt: r.occurredAt.toISOString(),
    };
  });
}


/** The order columns OrderDelivery reads. */
export type OrderDeliveryFacts = Pick<
  OrderViewRow,
  "status" | "deliveredAt" | "autoConfirmDueAt" | "deliveryConfirmedAt" | "autoConfirmed" | "deliveryCondition" | "deliveryPhotoFileId"
>;

/**
 * components/schemas/OrderDelivery (BR-ORD-14; note and confirmer from the `delivery_confirmed` timeline row). The one
 * builder for order and shipment views; `remindBuyerFrom: false` leaves that supplier / staff field out (buyer views).
 */
export async function orderDeliveryOf(db: DbOrTx, o: OrderDeliveryFacts, timeline: readonly TimelineEntry[], opts: { remindBuyerFrom?: boolean } = {}) {
  const confirmed = [...timeline].reverse().find((e) => e.kind === "delivery_confirmed" || e.kind === "auto_confirmed") ?? null;
  const photo = o.deliveryPhotoFileId ? ((await tradeAttachments(db, [o.deliveryPhotoFileId])).get(o.deliveryPhotoFileId) ?? null) : null;
  const waiting = o.status === "delivered" && !o.deliveryConfirmedAt;
  return {
    deliveredAt: iso(o.deliveredAt),
    autoConfirmAt: iso(autoConfirmDueAt({ status: o.status, deliveryConfirmedAt: o.deliveryConfirmedAt, autoConfirmDueAt: o.autoConfirmDueAt })),
    confirmedAt: iso(o.deliveryConfirmedAt),
    autoConfirmed: o.autoConfirmed,
    condition: o.deliveryCondition,
    photo,
    note: confirmed?.kind === "delivery_confirmed" ? (confirmed.note ?? null) : null,
    confirmedBy: o.deliveryConfirmedAt && confirmed ? confirmed.actor : null,
    ...(opts.remindBuyerFrom === false
      ? {}
      : { remindBuyerFrom: waiting && o.deliveredAt ? addOrderDays(o.deliveredAt, REMIND_BUYER_AFTER_DAYS).toISOString() : null }),
  };
}

/** Who cancelled (OrderCore `cancelledBy`): the system for CRON-04, else the user's side. */
async function cancelledByOf(db: DbOrTx, o: OrderViewRow, audience: "party" | "staff") {
  if (o.status !== "cancelled" && !o.cancelledAt) return null;
  if (!o.cancelledById) return { kind: "system" as const, name: SYSTEM_ACTOR_NAME };
  const m = await db.membership.findFirst({
    where: {
      userId: o.cancelledById,
      OR: [
        { companyKind: "buyer", buyerCompanyId: o.buyerCompanyId },
        { companyKind: "supplier", supplierCompanyId: o.supplierId },
      ],
    },
    select: { companyKind: true },
  });
  const kind = m?.companyKind === "buyer" ? "buyer" : m?.companyKind === "supplier" ? "supplier" : "staff";
  const facts = await actorFacts(db, [{ actorId: o.cancelledById, actorCompanyId: kind === "buyer" ? o.buyerCompanyId : kind === "supplier" ? o.supplierId : null }]);
  return orderActorOf(kind, o.cancelledById, kind === "buyer" ? o.buyerCompanyId : kind === "supplier" ? o.supplierId : null, facts, audience);
}

// ---- Documents (components/schemas/OrderDocument) ------------------------------------------------------------------
/** The `documents` columns the OrderDocument builder reads. */
export const orderDocumentSelect = {
  id: true,
  ownerType: true,
  ownerId: true,
  kind: true,
  label: true,
  fileName: true,
  sizeBytes: true,
  fileObjectId: true,
  supersedesId: true,
  locked: true,
  uploadedById: true,
  createdAt: true,
  fileObject: { select: { mime: true, originalName: true, sizeBytes: true } },
} as const satisfies Prisma.DocumentSelect;
export type OrderDocumentRow = Prisma.DocumentGetPayload<{ select: typeof orderDocumentSelect }>;

/**
 * components/schemas/OrderDocument list for a party reader, in the order given. `current` is computed over `docs` (pass
 * every live document of the owners); uploaders are named per side (D5) and staff as "Tenzen Operations" (ADR-010
 * item 5). `locked` only while FF_ORDER_DOCUMENT_LOCKS is on. Sequential queries: `client` may be a transaction.
 */
export async function orderDocumentDtos(
  client: DbOrTx,
  order: { buyerCompanyId: string; supplierId: string },
  docs: readonly OrderDocumentRow[],
  shipments: readonly { id: string; publicId: string }[],
  locksOn: boolean,
) {
  const current = currentDocumentIds(docs);
  const userIds = [...new Set(docs.map((d) => d.uploadedById).filter((x): x is string => !!x))];
  const users = userIds.length ? await client.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const memberships = userIds.length
    ? await client.membership.findMany({
        where: {
          userId: { in: userIds },
          OR: [
            { companyKind: "supplier", supplierCompanyId: order.supplierId },
            { companyKind: "buyer", buyerCompanyId: order.buyerCompanyId },
          ],
        },
        select: { userId: true, companyKind: true },
      })
    : [];
  const supplier = await client.supplierCompany.findUnique({ where: { id: order.supplierId }, select: { legalName: true, brandName: true } });
  const buyer = await client.buyerCompany.findUnique({ where: { id: order.buyerCompanyId }, select: { name: true } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  const sides = new Map(memberships.map((m) => [m.userId, m.companyKind]));
  const shipmentIds = new Map(shipments.map((s) => [s.id, s.publicId]));
  const supplierName = supplier ? supplier.brandName?.trim() || supplier.legalName : null;
  return docs.map((d) => {
    const side = d.uploadedById ? sides.get(d.uploadedById) : undefined;
    const uploadedBy = !d.uploadedById
      ? { kind: "system" as const, name: SYSTEM_ACTOR_NAME }
      : side === "supplier"
        ? { kind: "supplier" as const, name: names.get(d.uploadedById) ?? supplierName ?? "Supplier", companyName: supplierName }
        : side === "buyer"
          ? { kind: "buyer" as const, name: names.get(d.uploadedById) ?? buyer?.name ?? "Buyer", companyName: buyer?.name ?? null }
          : { kind: "staff" as const, name: STAFF_ACTOR_NAME };
    return {
      id: d.id,
      kind: d.kind as OrderDocumentKind,
      label: d.label,
      fileName: d.fileName ?? d.fileObject?.originalName ?? "document",
      contentType: d.fileObject?.mime ?? null,
      sizeBytes: d.sizeBytes ?? d.fileObject?.sizeBytes ?? null,
      contentUrl: d.fileObjectId ? uploadContentPath(d.fileObjectId) : "",
      attachedTo: d.ownerType === "shipment" ? ("shipment" as const) : ("order" as const),
      shipmentId: d.ownerType === "shipment" ? (shipmentIds.get(d.ownerId) ?? null) : null,
      uploadedBy,
      uploadedAt: d.createdAt.toISOString(),
      current: current.has(d.id),
      ...(locksOn ? { locked: d.locked } : {}),
    };
  });
}

/**
 * Every live document of the order and its shipments as components/schemas/OrderDocument, newest first: the list ORD-11
 * (buyer) and SORD-02 `documents` (supplier, T4-35b) return. Sequential queries: `client` may be a transaction.
 */
export async function partyOrderDocuments(
  client: DbOrTx,
  order: { id: string; buyerCompanyId: string; supplierId: string },
  shipments: readonly { id: string; publicId: string }[],
  locksOn: boolean,
) {
  const docs = await client.document.findMany({
    where: orderDocumentsWhere(order.id, shipments.map((s) => s.id)),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: orderDocumentSelect,
  });
  return orderDocumentDtos(client, order, docs, shipments, locksOn);
}

/** Live (non-deleted) documents of the order and its shipments (ORD-11 `documentCount`). */
export async function orderDocumentCount(db: DbOrTx, o: Pick<OrderViewRow, "id" | "shipments">): Promise<number> {
  return db.document.count({ where: orderDocumentsWhere(o.id, o.shipments.map((s) => s.id)) });
}

/** Images and public flags for the lines of several orders (one batch). */
export async function lineFacts(db: DbOrTx, orders: readonly Pick<OrderViewRow, "items" | "supplier">[]) {
  const imageIds = orders.flatMap((o) => o.items.map((l) => l.product?.images[0]?.fileObjectId ?? null));
  const logoIds = orders.map((o) => uploadIdOfPath(o.supplier.logoUrl));
  const urls = await servedUrls(db, [...imageIds, ...logoIds]);
  const productIds = [...new Set(orders.flatMap((o) => o.items.map((l) => l.productId).filter((x): x is string => !!x)))];
  const vis = await loadVisibility(db);
  const pub = productIds.length
    ? await db.product.findMany({ where: { id: { in: productIds }, ...publicProductWhere(vis) }, select: { id: true } })
    : [];
  return { urls, publicProductIds: new Set(pub.map((p) => p.id)) };
}

/** The OrderCore fields plus the party blocks every order detail shares (`payment`, `delivery`, `shipments`, `timeline`, `documentCount`). */
export async function orderDetailCore(db: DbOrTx, ctx: Caller, o: OrderViewRow, at: Date, audience: "party" | "staff") {
  const { urls, publicProductIds } = await lineFacts(db, [o]);
  const timeline = await orderTimeline(db, o.id, audience);
  const delivery = await orderDeliveryOf(db, o, timeline);
  const terms = paymentTermsOf(o.paymentTerms);
  const payment = o.payments[0] ? orderPaymentDto(ctx, o, o.payments[0]) : null;
  const core = {
    id: o.publicId,
    status: o.status,
    effectiveStatus: effectiveOrderStatus(o.status, o.acceptanceDeadline, at),
    hasOpenDispute: o.hasOpenDispute,
    source: orderSourceOf(o),
    currency: o.currency,
    subtotal: money(o.subtotalMinor, o.currency),
    shippingCost: money(o.shippingCostMinor, o.currency),
    total: money(o.totalMinor, o.currency),
    // Fixed notation (Decimal#toString may switch to exponent form, which the contract pattern rejects).
    fxRateToUsd: o.status === "draft" ? null : o.fxRateToUsd.toFixed(),
    incoterm: o.incoterm as never,
    ...terms,
    shipTo: (o.shipTo ?? null) as never,
    buyerPoNumber: o.buyerPoNumber,
    forwarderNote: o.forwarderNote,
    lines: o.items.map((l) => orderLineOf(l, o.currency, urls, publicProductIds)),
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
    cancelReason: o.cancelReason,
    cancelledBy: await cancelledByOf(db, o, audience),
    rejectedAt: iso(o.rejectedAt),
    rejectReason: o.rejectReason,
    onHold:
      o.status === "on_hold" && o.onHoldFromStatus && o.onHoldAt
        ? // The hold reason is a staff note (ADR-010 item 5): parties see that the order is held, not why.
          { fromStatus: o.onHoldFromStatus, since: o.onHoldAt.toISOString(), reason: audience === "staff" ? o.onHoldReason : null }
        : null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    statusChangedAt: o.statusChangedAt.toISOString(),
  };
  return {
    core,
    supplierRef: supplierRefOf(o.supplier, urls),
    parts: {
      payment,
      delivery,
      shipments: o.shipments.map(shipmentRefOf),
      timeline,
      documentCount: await orderDocumentCount(db, o),
    },
  };
}
