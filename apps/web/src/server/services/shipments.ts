// T4-20: shipments for buyers and suppliers (BSHP-01..03, SSHP-01..06) and the carrier list (CARR-01).
// Contract: docs/api/openapi.yaml (x-milestone M4). Binding decisions: ADR-010 (order state service, order access),
// CTO D2 (supplier owner / manager / logistics record every event up to Delivered), D4 (a shipment is created in
// `ready` on a Ready for Shipment order; a second one is 409 `shipment_exists` while FF_MULTI_SHIPMENT is off),
// D9 (`/buyer/shipments` list), D-02 (manual tracking; carrier links come from the CARR-01 templates).
//
// - Reads: order-access decides who sees a shipment (`shipmentReadVia`: the order rule plus the side's shipment view
//   key); anything else is 404, the same body as an unknown id.
// - Status changes (SSHP-02 create, SSHP-05 events, the order following its shipment) go ONLY through the order state
//   service (`createShipment`, `recordShipmentEvent`). This file writes the non-status shipment columns (SSHP-04
//   fields and tracking, SSHP-06 delay, BSHP-02 reminder time) under the same row locks (`lockShipmentGraph`), with an
//   audit row and an `order_events` row in the same transaction.
// - Notices go into the transaction's NoticeBatch; e-mails go out after commit.
import type { Prisma } from "@tenzen/db";
import {
  SHIPMENT_DELAY_REASONS,
  SHIPMENT_STATUSES,
  can,
  nextStatuses,
  orderIdSchema,
  orderStatusForShipment,
  shipmentIdSchema,
  shipmentMachine,
  InvalidTransitionError,
  type FlagKey,
  type ShipmentCreateInput,
  type ShipmentDelayReason,
  type ShipmentStatus,
  type ShipmentUpdateInput,
} from "@tenzen/shared";
import type { shipmentDelayCreateSchema, shipmentEventCreateSchema } from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, type RequestMeta } from "../audit";
import { now } from "../clock";
import { staleVersion } from "../concurrency";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError, conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { servedUrls, uploadIdOfPath } from "./catalog/cards";
import {
  assertOrderWriteAllowed,
  assertSupplierOrderWriteAllowed,
  buyerShipmentsWhere,
  currentDocumentIds,
  orderAccessSelect,
  orderBuyerIdentity,
  shipmentReadVia,
  supplierCanReadOrder,
  supplierOrderWriteAllowed,
  supplierOrdersWhere,
  supplierShipmentsWhere,
  type OrderReadVia,
} from "./order-access";
import {
  createShipment,
  lockShipmentGraph,
  notifyShipment,
  recordShipmentEvent,
  writeOrderEvent,
  type OrderCaller,
} from "./order-state";
import { offsetCursor, readOffset } from "./paging";
import { runTradeTransaction, type TradeContext } from "./trade-state";
import { uploadContentPath } from "./uploads";

type Flags = Record<FlagKey, boolean>;
type View = "buyer" | "supplier";

/** Party views show staff actors as Tenzen Operations (ADR-010 item 5). */
const TENZEN_OPERATIONS = "Tenzen Operations";
const SYSTEM_NAME = "Tenzen.shop";
const DAY_MS = 86_400_000;
/** BR-NOT-22 (proposed, FF_REMINDER_LIMITS, B-89): one reminder per order per side per 24 h. */
export const REMINDER_INTERVAL_MS = DAY_MS;
/** SSHP-05: `occurredAt` may be at most this far in the future (clock skew). */
export const EVENT_FUTURE_SKEW_MS = 5 * 60_000;
/** BR-ORD-17: Remind buyer from delivered_at + 3 days (shown in supplier views). */
const REMIND_BUYER_AFTER_DAYS = 3;

// ---- Shipment groups (BR-ORD-13 mapping, BR-SHP-05) ----------------------------------------------------------------
const statusesFor = (order: "shipped" | "in_transit") =>
  SHIPMENT_STATUSES.filter((s) => orderStatusForShipment(s) === order) as ShipmentStatus[];
/** Picked Up / At Origin Port / Departed (the order is Shipped). */
export const SHIPPED_GROUP = statusesFor("shipped");
/** In Transit … Out for Delivery (the order is In Transit). */
export const IN_TRANSIT_GROUP = statusesFor("in_transit");
/** BR-SHP-05: a shipment in these statuses without a tracking number is Missing Tracking. */
export const TRACKED_STATUSES: readonly ShipmentStatus[] = [...SHIPPED_GROUP, ...IN_TRANSIT_GROUP];

export const isMissingTracking = (status: ShipmentStatus, trackingNumber: string | null): boolean =>
  TRACKED_STATUSES.includes(status) && !trackingNumber;

const missingTrackingWhere: Prisma.ShipmentWhereInput = { status: { in: [...TRACKED_STATUSES] }, trackingNumber: null };

// ---- Params ---------------------------------------------------------------------------------------------------------
/** A malformed id can't name an existing shipment: 404 like any unknown id. */
export function shipmentParam(value: string | undefined): string {
  if (!value || !shipmentIdSchema.safeParse(value).success) throw notFound("Shipment");
  return value;
}

export function orderParam(value: string | undefined): string {
  if (!value || !orderIdSchema.safeParse(value).success) throw notFound("Order");
  return value;
}

// ---- Small helpers --------------------------------------------------------------------------------------------------
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const dayOf = (s: string) => new Date(`${s}T00:00:00.000Z`);
const insensitive = (q: string) => ({ contains: q, mode: "insensitive" as const });

/**
 * Carrier templates are stored with the `{tracking}` placeholder (`carriers_ck`, DATABASE_SCHEMA S6) and exposed with
 * the contract's `{trackingNumber}` (components/schemas/Carrier); both are accepted when building a link.
 */
const STORED_PLACEHOLDER = "{tracking}";
const CONTRACT_PLACEHOLDER = "{trackingNumber}";
export const contractTemplate = (stored: string | null): string | null =>
  stored ? stored.split(STORED_PLACEHOLDER).join(CONTRACT_PLACEHOLDER) : null;

/** BR-SHP-04 / D-02: the carrier's template with the tracking number; null without both or for an invalid result. */
export function trackingUrl(template: string | null | undefined, tracking: string | null): string | null {
  const t = contractTemplate(template ?? null);
  if (!t || !tracking || !t.includes(CONTRACT_PLACEHOLDER)) return null;
  const url = t.split(CONTRACT_PLACEHOLDER).join(encodeURIComponent(tracking));
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

const destinationOf = (shipTo: unknown): string | null => {
  if (!shipTo || typeof shipTo !== "object") return null;
  const s = shipTo as { city?: unknown; country?: unknown };
  const parts = [s.city, s.country].filter((x): x is string => typeof x === "string" && x.trim() !== "");
  return parts.length ? parts.join(", ") : null;
};

const delayReasonOf = (v: string | null): ShipmentDelayReason | null =>
  v && (SHIPMENT_DELAY_REASONS as readonly string[]).includes(v) ? (v as ShipmentDelayReason) : null;

function partyCaller(ctx: SessionContext, kind: View, by: string, companyId: string, meta: RequestMeta): OrderCaller {
  return {
    by,
    audit: actorOf(ctx, kind),
    party: { kind, userId: ctx.user.id, companyId },
    meta,
    impersonation: ctx.impersonation ?? undefined,
  };
}

function companyOf(ctx: SessionContext, kind: View): string {
  const m = ctx.memberships.find((x) => x.companyKind === kind);
  if (!m) throw forbidden("missing_permission");
  return m.companyId;
}

// ---- Selects and DTOs -----------------------------------------------------------------------------------------------
const summarySelect = {
  id: true,
  publicId: true,
  version: true,
  status: true,
  method: true,
  carrierId: true,
  carrier: true,
  trackingNumber: true,
  containerNo: true,
  vessel: true,
  origin: true,
  destination: true,
  pickupDate: true,
  etd: true,
  eta: true,
  delayed: true,
  delayReason: true,
  newEta: true,
  exceptionType: true,
  deliveredAt: true,
  createdAt: true,
  updatedAt: true,
  carrierRef: { select: { name: true, trackingUrlTemplate: true } },
  order: {
    select: {
      ...orderAccessSelect,
      deliveryConfirmedAt: true,
      hasOpenDispute: true,
      shipTo: true,
      buyerCompany: { select: { publicId: true, name: true, country: true } },
      supplier: {
        select: { publicId: true, slug: true, legalName: true, brandName: true, logoUrl: true, verificationLevel: true, country: true },
      },
      payments: { select: { status: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
    },
  },
  // `shippedAt` (dispatch date): the first Picked Up / At Origin Port / Departed event.
  events: { where: { status: { in: SHIPPED_GROUP } }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }], take: 1, select: { occurredAt: true } },
  // `delayNote`: the note of the latest delay report (SSHP-06 records it on its `shipment_delayed` timeline row).
  orderEvents: { where: { kind: "shipment_delayed" }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: 1, select: { note: true } },
} as const satisfies Prisma.ShipmentSelect;
type SummaryRow = Prisma.ShipmentGetPayload<{ select: typeof summarySelect }>;

const buyerRef = (b: SummaryRow["order"]["buyerCompany"]) => ({ id: b.publicId, companyName: b.name, country: b.country ?? null });

function supplierRefOf(s: SummaryRow["order"]["supplier"], logos: ReadonlyMap<string, string>) {
  const logoId = uploadIdOfPath(s.logoUrl);
  return {
    id: s.publicId,
    slug: s.slug,
    name: s.brandName?.trim() || s.legalName,
    logoUrl: logoId ? (logos.get(logoId) ?? null) : null,
    verificationLevel: s.verificationLevel,
    country: s.country ?? null,
  };
}

const logosOf = (rows: readonly SummaryRow[]) => servedUrls(db(), rows.map((r) => uploadIdOfPath(r.order.supplier.logoUrl)));

/** components/schemas/ShipmentSummary for a party view (`buyer` null in buyer views, `supplier` null in supplier views). */
function summaryDto(r: SummaryRow, view: View, flags: Flags, logos: ReadonlyMap<string, string>) {
  const exceptionOn = flags.FF_ORDER_EXCEPTION_RULES || flags.FF_SHIPMENT_INCIDENTS;
  return {
    id: r.publicId,
    version: r.version,
    orderId: r.order.publicId,
    orderStatus: r.order.status,
    status: r.status,
    method: r.method,
    carrierId: r.carrierId,
    carrierName: r.carrierRef?.name ?? r.carrier ?? null,
    trackingNumber: r.trackingNumber,
    trackingUrl: trackingUrl(r.carrierRef?.trackingUrlTemplate, r.trackingNumber),
    containerNo: r.containerNo,
    vessel: r.vessel,
    origin: r.origin,
    destination: r.destination,
    pickupDate: isoDay(r.pickupDate),
    etd: isoDay(r.etd),
    eta: isoDay(r.eta),
    shippedAt: iso(r.events[0]?.occurredAt),
    deliveredAt: iso(r.deliveredAt),
    delayed: r.delayed,
    delayReason: r.delayed ? delayReasonOf(r.delayReason) : null,
    delayNote: r.delayed ? (r.orderEvents[0]?.note ?? null) : null,
    newEta: r.delayed ? isoDay(r.newEta) : null,
    missingTracking: isMissingTracking(r.status, r.trackingNumber),
    exception: exceptionOn ? (r.exceptionType ?? null) : null,
    deliveryConfirmed: r.order.deliveryConfirmedAt !== null,
    paymentStatus: r.order.payments[0]?.status ?? null,
    buyer: view === "supplier" ? buyerRef(r.order.buyerCompany) : null,
    supplier: view === "buyer" ? supplierRefOf(r.order.supplier, logos) : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

// ---- Access ---------------------------------------------------------------------------------------------------------
const accessSelect = {
  id: true,
  publicId: true,
  status: true,
  order: { select: orderAccessSelect },
} as const satisfies Prisma.ShipmentSelect;

/** The shipment as `view` reads it (order-access), else 404. */
async function readable(ctx: SessionContext, publicId: string, view: View) {
  const row = await db().shipment.findFirst({ where: { publicId }, select: accessSelect });
  if (!row || shipmentReadVia(ctx, row.order) !== view) throw notFound("Shipment");
  return row;
}

/** A supplier write (SSHP-04/05/06): readable by the caller's supplier AND writable by its key there, else 404. */
async function supplierWritable(ctx: SessionContext, publicId: string) {
  const row = await readable(ctx, publicId, "supplier");
  if (!can(ctx.principal, "supplier.shipments.write", { supplierCompanyId: row.order.supplierId })) throw forbidden("missing_permission");
  assertOrderWriteAllowed(ctx);
  return row;
}

/** BR-SUP-04 / B-25: the supplier write gate on the locked order, with the supplier's status read fresh. */
async function assertSupplierWriteOn(t: TradeContext, caller: OrderCaller, order: { status: string; onHoldFromStatus: string | null; supplierId: string }) {
  const s = await t.tx.supplierCompany.findUnique({ where: { id: order.supplierId }, select: { status: true } });
  assertSupplierOrderWriteAllowed(caller, { status: order.status, onHoldFromStatus: order.onHoldFromStatus, supplierStatus: s?.status ?? "suspended" }, t.flags);
}

/** CARR-01 carrier id: must name an active carrier (422). */
async function assertActiveCarrier(carrierId: string | null | undefined): Promise<void> {
  if (!carrierId) return;
  const c = await db().carrier.findFirst({ where: { id: carrierId, active: true }, select: { id: true } });
  if (!c) throw validationFailed([{ path: "carrierId", code: "unknown_carrier", message: "Choose a carrier from the list." }]);
}

// ---- Detail (BSHP-01, SSHP-03; the Shipment component) --------------------------------------------------------------
function orderActor(
  view: View,
  u: { kind: "buyer" | "supplier" | "staff" | "system"; name: string | null },
  names: { buyer: string; supplier: string },
) {
  if (u.kind === "staff") return { kind: "staff" as const, name: TENZEN_OPERATIONS, companyName: null };
  if (u.kind === "system") return { kind: "system" as const, name: SYSTEM_NAME, companyName: null };
  void view;
  return { kind: u.kind, name: u.name ?? "Former member", companyName: u.kind === "buyer" ? names.buyer : names.supplier };
}

async function shipmentDetail(ctx: SessionContext, shipmentId: string, view: View, flags: Flags) {
  const client = db();
  const r = await client.shipment.findUniqueOrThrow({ where: { id: shipmentId }, select: summarySelect });
  const via: OrderReadVia | null = shipmentReadVia(ctx, r.order);
  if (via !== view) throw notFound("Shipment");
  const order = await client.order.findUniqueOrThrow({
    where: { id: r.order.id },
    select: {
      status: true,
      deliveredAt: true,
      autoConfirmDueAt: true,
      deliveryConfirmedAt: true,
      autoConfirmed: true,
      deliveryCondition: true,
      deliveryPhotoFile: { select: { id: true, originalName: true, mime: true, sizeBytes: true } },
      placedByUserId: true,
      createdById: true,
      inquiryId: true,
      buyerCompanyId: true,
      onHoldFromStatus: true,
      supplier: { select: { status: true } },
    },
  });
  const events = await client.shipmentEvent.findMany({
    where: { shipmentId },
    orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, status: true, location: true, occurredAt: true, note: true, source: true, createdAt: true, createdBy: { select: { name: true } } },
  });
  const docs = await client.document.findMany({
    where: { ownerType: "shipment", ownerId: shipmentId, deletedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      kind: true,
      label: true,
      fileName: true,
      sizeBytes: true,
      supersedesId: true,
      locked: true,
      createdAt: true,
      fileObject: { select: { id: true, originalName: true, mime: true, sizeBytes: true } },
      uploadedBy: {
        select: {
          name: true,
          staffRoles: { select: { role: true }, take: 1 },
          memberships: { select: { companyKind: true, buyerCompanyId: true, supplierCompanyId: true } },
        },
      },
    },
  });
  const confirmation = await client.orderEvent.findFirst({
    where: { orderId: r.order.id, kind: { in: ["delivery_confirmed", "auto_confirmed"] } },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    select: { actorKind: true, note: true, actor: { select: { name: true } } },
  });
  const logos = view === "buyer" ? await logosOf([r]) : new Map<string, string>();
  const names = { buyer: r.order.buyerCompany.name, supplier: r.order.supplier.brandName?.trim() || r.order.supplier.legalName };
  const current = currentDocumentIds(docs);
  const summary = summaryDto(r, view, flags, logos);

  const documents = docs
    .filter((d) => d.fileObject)
    .map((d) => {
      const u = d.uploadedBy;
      const kind: "buyer" | "supplier" | "staff" = u?.staffRoles.length
        ? "staff"
        : u?.memberships.some((m) => m.companyKind === "buyer" && m.buyerCompanyId === r.order.buyerCompanyId)
          ? "buyer"
          : "supplier";
      return {
        id: d.id,
        kind: d.kind,
        label: d.label,
        fileName: d.fileName ?? d.fileObject!.originalName ?? "file",
        contentType: d.fileObject!.mime,
        sizeBytes: d.sizeBytes ?? d.fileObject!.sizeBytes,
        contentUrl: uploadContentPath(d.fileObject!.id),
        attachedTo: "shipment" as const,
        shipmentId: r.publicId,
        uploadedBy: orderActor(view, { kind, name: u?.name ?? null }, names),
        uploadedAt: d.createdAt.toISOString(),
        current: current.has(d.id),
        locked: flags.FF_ORDER_DOCUMENT_LOCKS ? d.locked : false,
      };
    });

  const photo = order.deliveryPhotoFile
    ? {
        uploadId: order.deliveryPhotoFile.id,
        fileName: order.deliveryPhotoFile.originalName ?? "photo",
        contentType: order.deliveryPhotoFile.mime,
        sizeBytes: order.deliveryPhotoFile.sizeBytes,
        contentUrl: uploadContentPath(order.deliveryPhotoFile.id),
      }
    : null;
  const delivery = {
    deliveredAt: iso(order.deliveredAt),
    autoConfirmAt: order.deliveryConfirmedAt ? null : iso(order.autoConfirmDueAt),
    confirmedAt: iso(order.deliveryConfirmedAt),
    autoConfirmed: order.autoConfirmed,
    condition: order.deliveryCondition,
    photo,
    note: order.deliveryConfirmedAt ? (confirmation?.note ?? null) : null,
    confirmedBy:
      order.deliveryConfirmedAt && confirmation
        ? orderActor(view, { kind: confirmation.actorKind, name: confirmation.actor?.name ?? null }, names)
        : null,
    ...(view === "supplier"
      ? { remindBuyerFrom: order.deliveredAt ? new Date(order.deliveredAt.getTime() + REMIND_BUYER_AFTER_DAYS * DAY_MS).toISOString() : null }
      : {}),
  };

  const delivered = r.status === "delivered";
  let actions;
  if (view === "buyer") {
    const confirmable = order.status === "in_transit" || (order.status === "delivered" && order.deliveryConfirmedAt === null);
    actions = {
      update: false,
      addEvent: false,
      nextStatuses: [],
      reportDelay: false,
      uploadDocument: false,
      remindSupplier: summary.missingTracking && can(ctx.principal, "buyer.orders.place", { buyerCompanyId: r.order.buyerCompanyId }),
      confirmDelivery: confirmable && can(ctx.principal, "buyer.orders.confirm_delivery", { buyerCompanyId: r.order.buyerCompanyId }),
      nudge: false,
      addNote: false,
      markDelivered: false,
    };
  } else {
    const write =
      can(ctx.principal, "supplier.shipments.write", { supplierCompanyId: r.order.supplierId }) &&
      supplierOrderWriteAllowed(ctx, { status: order.status, onHoldFromStatus: order.onHoldFromStatus, supplierStatus: order.supplier.status }, flags);
    const followable = !["on_hold", "cancelled", "rejected"].includes(order.status);
    const next =
      write && followable
        ? nextStatuses(shipmentMachine, r.status, flags).filter((to) =>
            shipmentMachine.transitions.some((tr) => tr.from === r.status && tr.to === to && tr.actors.includes("supplier.shipments.write")),
          )
        : [];
    actions = {
      update: write && !delivered,
      addEvent: next.length > 0,
      nextStatuses: next,
      reportDelay: write && !delivered,
      uploadDocument: write,
      remindSupplier: false,
      confirmDelivery: false,
      nudge: false,
      addNote: false,
      markDelivered: false,
    };
  }

  return {
    ...summary,
    events: events.map((e) => ({
      id: e.id,
      status: e.status,
      location: e.location,
      occurredAt: e.occurredAt.toISOString(),
      note: e.note,
      source: e.source,
      author: e.source === "admin" ? TENZEN_OPERATIONS : e.source === "supplier" ? (e.createdBy?.name ?? null) : null,
      recordedAt: e.createdAt.toISOString(),
    })),
    documents,
    delivery,
    buyerInfo:
      view === "supplier"
        ? await orderBuyerIdentity(client, "supplier", {
            buyerCompanyId: order.buyerCompanyId,
            placedByUserId: order.placedByUserId,
            createdById: order.createdById,
            inquiryId: order.inquiryId,
          })
        : null,
    notes: null,
    incidents: null,
    actions,
  };
}

/** BSHP-01 GET /api/v1/buyer/shipments/{shipmentId} */
export async function getBuyerShipment(ctx: SessionContext, publicId: string) {
  const row = await readable(ctx, publicId, "buyer");
  return shipmentDetail(ctx, row.id, "buyer", await getFlags());
}

/** SSHP-03 GET /api/v1/supplier/shipments/{shipmentId} */
export async function getSupplierShipment(ctx: SessionContext, publicId: string) {
  const row = await readable(ctx, publicId, "supplier");
  return shipmentDetail(ctx, row.id, "supplier", await getFlags());
}

// ---- Lists (BSHP-03, SSHP-01) ---------------------------------------------------------------------------------------
const NEWEST_FIRST = [{ updatedAt: "desc" as const }, { id: "desc" as const }];

export type BuyerShipmentTab = "all" | "active" | "delayed" | "missing_tracking" | "delivered";
const BUYER_TAB_WHERE: Record<BuyerShipmentTab, Prisma.ShipmentWhereInput> = {
  all: {},
  active: { status: { not: "delivered" } },
  delayed: { delayed: true, status: { not: "delivered" } },
  missing_tracking: missingTrackingWhere,
  delivered: { status: "delivered" },
};

/** BSHP-03 GET /api/v1/buyer/shipments (D9). */
export async function listBuyerShipments(ctx: SessionContext, query: { tab: BuyerShipmentTab; q?: string; cursor?: string; limit: number }) {
  const flags = await getFlags();
  const companyId = companyOf(ctx, "buyer");
  if (!can(ctx.principal, "buyer.shipments.view", { buyerCompanyId: companyId })) throw forbidden("missing_permission");
  const base: Prisma.ShipmentWhereInput = {
    AND: [
      buyerShipmentsWhere(companyId),
      query.q
        ? {
            OR: [
              { publicId: insensitive(query.q) },
              { trackingNumber: insensitive(query.q) },
              { order: { publicId: insensitive(query.q) } },
              { order: { supplier: { OR: [{ legalName: insensitive(query.q) }, { brandName: insensitive(query.q) }] } } },
            ],
          }
        : {},
    ],
  };
  const offset = readOffset(query.cursor);
  const client = db();
  const rows = await client.shipment.findMany({
    where: { AND: [base, BUYER_TAB_WHERE[query.tab]] },
    orderBy: NEWEST_FIRST,
    skip: offset,
    take: query.limit + 1,
    select: summarySelect,
  });
  const counts: Record<string, number> = {};
  for (const tab of Object.keys(BUYER_TAB_WHERE) as BuyerShipmentTab[]) {
    counts[tab] = await client.shipment.count({ where: { AND: [base, BUYER_TAB_WHERE[tab]] } });
  }
  const page = rows.slice(0, query.limit);
  const logos = await logosOf(page);
  return {
    items: page.map((r) => summaryDto(r, "buyer", flags, logos)),
    nextCursor: rows.length > query.limit ? offsetCursor(offset + query.limit) : null,
    counts,
  };
}

export type SupplierShipmentTab = "to_prepare" | "ready" | "shipped" | "in_transit" | "delayed" | "delivered";
const ORDER_TABS = ["to_prepare", "ready"] as const;
const SUPPLIER_SHIPMENT_TAB_WHERE: Record<Exclude<SupplierShipmentTab, (typeof ORDER_TABS)[number]>, Prisma.ShipmentWhereInput> = {
  shipped: { status: { in: SHIPPED_GROUP } },
  in_transit: { status: { in: IN_TRANSIT_GROUP } },
  delayed: { delayed: true, status: { not: "delivered" } },
  delivered: { status: "delivered" },
};
const SUPPLIER_ORDER_TAB_WHERE: Record<(typeof ORDER_TABS)[number], Prisma.OrderWhereInput> = {
  // D4: Accepted / Processing orders have no shipment yet.
  to_prepare: { status: { in: ["accepted", "processing"] }, shipments: { none: {} } },
  ready: { status: "ready_for_shipment" },
};

const supplierOrderRowSelect = {
  id: true,
  publicId: true,
  status: true,
  hasOpenDispute: true,
  shipTo: true,
  buyerCompany: { select: { publicId: true, name: true, country: true } },
  shipments: { orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }], take: 1, select: { id: true } },
} as const satisfies Prisma.OrderSelect;

/** SSHP-01 GET /api/v1/supplier/shipments (WF-051 tabs). */
export async function listSupplierShipments(
  ctx: SessionContext,
  query: { tab: SupplierShipmentTab; q?: string; cursor?: string; limit: number },
) {
  const flags = await getFlags();
  const supplierId = companyOf(ctx, "supplier");
  if (!can(ctx.principal, "supplier.shipments.view", { supplierCompanyId: supplierId })) throw forbidden("missing_permission");
  const q = query.q;
  const orderBase: Prisma.OrderWhereInput = {
    AND: [
      supplierOrdersWhere(supplierId),
      q
        ? {
            OR: [
              { publicId: insensitive(q) },
              { buyerCompany: { name: insensitive(q) } },
              { shipments: { some: { OR: [{ publicId: insensitive(q) }, { trackingNumber: insensitive(q) }] } } },
            ],
          }
        : {},
    ],
  };
  const shipmentBase: Prisma.ShipmentWhereInput = {
    AND: [
      supplierShipmentsWhere(supplierId),
      q
        ? {
            OR: [
              { publicId: insensitive(q) },
              { trackingNumber: insensitive(q) },
              { order: { publicId: insensitive(q) } },
              { order: { buyerCompany: { name: insensitive(q) } } },
            ],
          }
        : {},
    ],
  };
  const client = db();
  const counts: Record<string, number> = {};
  for (const tab of ORDER_TABS) counts[tab] = await client.order.count({ where: { AND: [orderBase, SUPPLIER_ORDER_TAB_WHERE[tab]] } });
  for (const tab of Object.keys(SUPPLIER_SHIPMENT_TAB_WHERE) as (keyof typeof SUPPLIER_SHIPMENT_TAB_WHERE)[]) {
    counts[tab] = await client.shipment.count({ where: { AND: [shipmentBase, SUPPLIER_SHIPMENT_TAB_WHERE[tab]] } });
  }

  const offset = readOffset(query.cursor);
  const tab = query.tab;
  let items: unknown[];
  let more: boolean;
  if (tab === "to_prepare" || tab === "ready") {
    const orders = await client.order.findMany({
      where: { AND: [orderBase, SUPPLIER_ORDER_TAB_WHERE[tab]] },
      orderBy: NEWEST_FIRST,
      skip: offset,
      take: query.limit + 1,
      select: supplierOrderRowSelect,
    });
    more = orders.length > query.limit;
    const page = orders.slice(0, query.limit);
    const shipmentIds = page.map((o) => o.shipments[0]?.id).filter((x): x is string => !!x);
    const shipments = shipmentIds.length ? await client.shipment.findMany({ where: { id: { in: shipmentIds } }, select: summarySelect }) : [];
    const byOrder = new Map(shipments.map((s) => [s.order.id, s]));
    items = page.map((o) => {
      const s = byOrder.get(o.id);
      return {
        order: {
          id: o.publicId,
          status: o.status,
          hasOpenDispute: o.hasOpenDispute,
          buyer: { id: o.buyerCompany.publicId, companyName: o.buyerCompany.name, country: o.buyerCompany.country ?? null },
          destination: s?.destination ?? destinationOf(o.shipTo),
        },
        shipment: s ? summaryDto(s, "supplier", flags, new Map()) : null,
      };
    });
  } else {
    const rows = await client.shipment.findMany({
      where: { AND: [shipmentBase, SUPPLIER_SHIPMENT_TAB_WHERE[tab]] },
      orderBy: NEWEST_FIRST,
      skip: offset,
      take: query.limit + 1,
      select: summarySelect,
    });
    more = rows.length > query.limit;
    items = rows.slice(0, query.limit).map((s) => ({
      order: {
        id: s.order.publicId,
        status: s.order.status,
        hasOpenDispute: s.order.hasOpenDispute,
        buyer: buyerRef(s.order.buyerCompany),
        destination: s.destination ?? destinationOf(s.order.shipTo),
      },
      shipment: summaryDto(s, "supplier", flags, new Map()),
    }));
  }
  return { items, nextCursor: more ? offsetCursor(offset + query.limit) : null, counts };
}

// ---- CARR-01 --------------------------------------------------------------------------------------------------------
/** CARR-01 GET /api/v1/carriers: active carriers by name, optionally serving one method. */
export async function listCarriers(query: { mode?: ShipmentCreateInput["method"] }) {
  const rows = await db().carrier.findMany({
    where: { active: true, ...(query.mode ? { modes: { has: query.mode } } : {}) },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, code: true, name: true, modes: true, trackingUrlTemplate: true },
  });
  return { items: rows.map((r) => ({ ...r, trackingUrlTemplate: contractTemplate(r.trackingUrlTemplate) })) };
}

// ---- SSHP-02 create (D4) --------------------------------------------------------------------------------------------
/** SSHP-02 POST /api/v1/supplier/orders/{orderId}/shipments: the shipment in `ready` through the order state service. */
export async function createSupplierShipment(ctx: SessionContext, orderPublicId: string, input: ShipmentCreateInput, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  const flags = await getFlags();
  const order = await db().order.findFirst({ where: { publicId: orderPublicId }, select: orderAccessSelect });
  if (!order || !supplierCanReadOrder(ctx, order)) throw notFound("Order");
  if (!can(ctx.principal, "supplier.shipments.write", { supplierCompanyId: order.supplierId })) throw forbidden("missing_permission");
  const carrierText = input.carrier?.trim() || null;
  if (!input.carrierId && !carrierText) {
    throw validationFailed([{ path: "carrierId", code: "carrier_required", message: "Choose a carrier or type its name." }]);
  }
  await assertActiveCarrier(input.carrierId);
  const caller = partyCaller(ctx, "supplier", "supplier.shipments.write", order.supplierId, meta);
  const tracking = input.trackingNumber?.trim() || null;

  const created = await runTradeTransaction(
    async (t) => {
      const res = await createShipment(t, order.id, caller, {
        method: input.method,
        carrierId: input.carrierId ?? null,
        carrier: carrierText,
        trackingNumber: tracking,
        containerNo: input.containerNo?.trim() || null,
        vessel: input.vessel?.trim() || null,
        origin: input.origin?.trim() || null,
        destination: input.destination?.trim() || null,
        pickupDate: dayOf(input.pickupDate),
        etd: input.etd ? dayOf(input.etd) : null,
        eta: input.eta ? dayOf(input.eta) : null,
      });
      if (tracking) {
        // SSHP-02 x-audit-event: a tracking number given at creation also records `shipment.tracking_added`.
        await audit(t.tx, {
          actor: caller.audit,
          action: "shipment.tracking_added",
          entityType: "Shipment",
          entityId: res.shipment.id,
          entityPublicId: res.shipment.publicId,
          after: { trackingNumber: tracking, carrierId: input.carrierId ?? null },
          meta,
        });
      }
      // BR-NOT-07 "shipment created" (the service adds "tracking added" itself when a number was given).
      notifyShipment(t, res.order, { publicId: res.shipment.publicId, status: "ready" }, "shipment.status");
      return res.shipment;
    },
    { flags },
  );
  return shipmentDetail(ctx, created.id, "supplier", flags);
}

// ---- SSHP-04 fields and tracking (ADR-005 version) ------------------------------------------------------------------
const EDITABLE = ["carrierId", "carrier", "trackingNumber", "containerNo", "vessel", "origin", "destination", "pickupDate", "etd", "eta"] as const;
type Editable = (typeof EDITABLE)[number];
const DATE_FIELDS: readonly Editable[] = ["pickupDate", "etd", "eta"];

/** SSHP-04 PATCH /api/v1/supplier/shipments/{shipmentId} */
export async function updateSupplierShipment(ctx: SessionContext, publicId: string, input: ShipmentUpdateInput, meta: RequestMeta) {
  const flags = await getFlags();
  const row = await supplierWritable(ctx, publicId);
  if (input.carrierId) await assertActiveCarrier(input.carrierId);
  const caller = partyCaller(ctx, "supplier", "supplier.shipments.write", row.order.supplierId, meta);

  await runTradeTransaction(
    async (t) => {
      const g = await lockShipmentGraph(t, row.id);
      if (!g) throw notFound("Shipment");
      await assertSupplierWriteOn(t, caller, g.order);
      if (g.shipment.status === "delivered") throw new InvalidTransitionError("shipment", "delivered", "delivered", "update");
      if (g.shipment.version !== input.version) throw staleVersion(g.shipment.version, "shipment");
      const cur = await t.tx.shipment.findUniqueOrThrow({
        where: { id: row.id },
        select: { carrierId: true, carrier: true, trackingNumber: true, containerNo: true, vessel: true, origin: true, destination: true, pickupDate: true, etd: true, eta: true, trackingAddedAt: true },
      });
      const data: Record<string, unknown> = {};
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const k of EDITABLE) {
        const v = input[k];
        if (v === undefined) continue;
        const next = v === null ? null : DATE_FIELDS.includes(k) ? dayOf(v as string) : typeof v === "string" ? v.trim() || null : v;
        const prev = cur[k];
        const same = prev instanceof Date && next instanceof Date ? prev.getTime() === next.getTime() : prev === next;
        if (same) continue;
        data[k] = next;
        before[k] = prev instanceof Date ? isoDay(prev) : prev;
        after[k] = next instanceof Date ? isoDay(next) : next;
      }
      const tracking = (Object.prototype.hasOwnProperty.call(data, "trackingNumber") ? data.trackingNumber : cur.trackingNumber) as string | null;
      // The first tracking number entered (a number stored without `tracking_added_at`, e.g. imported, is not re-announced).
      const firstTracking = Object.prototype.hasOwnProperty.call(data, "trackingNumber") && !!tracking && cur.trackingAddedAt === null;
      if (firstTracking) data.trackingAddedAt = t.at;
      // BR-SHP-05 recomputed in the same write.
      data.missingTracking = isMissingTracking(g.shipment.status, tracking);
      const { count } = await t.tx.shipment.updateMany({
        where: { id: row.id, version: input.version, status: { not: "delivered" } },
        data: { ...data, version: { increment: 1 } } as never,
      });
      if (count !== 1) throw staleVersion(g.shipment.version + 1, "shipment");
      await audit(t.tx, {
        actor: caller.audit,
        action: firstTracking ? "shipment.tracking_added" : "shipment.updated",
        entityType: "Shipment",
        entityId: row.id,
        entityPublicId: row.publicId,
        before,
        after,
        meta,
      });
      if (firstTracking) {
        await writeOrderEvent(t, {
          orderId: g.order.id,
          shipmentId: row.id,
          kind: "tracking_added",
          party: caller.party,
          metadata: { shipmentId: row.publicId, shipmentStatus: g.shipment.status },
        });
        notifyShipment(t, g.order, { publicId: row.publicId, status: g.shipment.status }, "shipment.tracking_added");
      }
    },
    { flags },
  );
  return shipmentDetail(ctx, row.id, "supplier", flags);
}

// ---- SSHP-05 events (D2, D4, BR-ORD-13 stepping) --------------------------------------------------------------------
type EventInput = z.infer<typeof shipmentEventCreateSchema>;

/** SSHP-05 POST /api/v1/supplier/shipments/{shipmentId}/events: the event and the order following, in the state service. */
export async function addSupplierShipmentEvent(ctx: SessionContext, publicId: string, input: EventInput, meta: RequestMeta) {
  const flags = await getFlags();
  const row = await supplierWritable(ctx, publicId);
  const occurredAt = new Date(input.occurredAt);
  if (occurredAt.getTime() > now().getTime() + EVENT_FUTURE_SKEW_MS) {
    throw validationFailed([{ path: "occurredAt", code: "in_future", message: "The event time can't be in the future." }]);
  }
  const caller = partyCaller(ctx, "supplier", "supplier.shipments.write", row.order.supplierId, meta);
  const res = await runTradeTransaction(
    async (t) => {
      const latest = await t.tx.shipmentEvent.findFirst({
        where: { shipmentId: row.id },
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        select: { occurredAt: true },
      });
      if (latest && occurredAt.getTime() < latest.occurredAt.getTime()) {
        throw validationFailed([{ path: "occurredAt", code: "before_latest_event", message: "The event time can't be before the latest event." }]);
      }
      const r = await recordShipmentEvent(t, row.id, caller, {
        status: input.status,
        occurredAt,
        location: input.location?.trim() || null,
        note: input.note?.trim() || null,
      });
      return { orderPublicId: r.order.publicId, orderStatus: r.order.status, steps: r.orderSteps };
    },
    { flags },
  );
  return {
    shipment: await shipmentDetail(ctx, row.id, "supplier", flags),
    order: { id: res.orderPublicId, status: res.orderStatus, steps: res.steps },
  };
}

// ---- SSHP-06 delay (BR-SHP-02/03) -----------------------------------------------------------------------------------
type DelayInput = z.infer<typeof shipmentDelayCreateSchema>;

/** SSHP-06 POST /api/v1/supplier/shipments/{shipmentId}/delay: a flag, not a status change. */
export async function reportShipmentDelay(ctx: SessionContext, publicId: string, input: DelayInput, meta: RequestMeta) {
  const flags = await getFlags();
  const row = await supplierWritable(ctx, publicId);
  const note = input.note?.trim() || null;
  if (input.reason === "other" && !note) {
    throw validationFailed([{ path: "note", code: "required", message: "Describe the reason for the delay." }]);
  }
  if (input.newEta < now().toISOString().slice(0, 10)) {
    throw validationFailed([{ path: "newEta", code: "in_past", message: "The new ETA can't be before today." }]);
  }
  const caller = partyCaller(ctx, "supplier", "supplier.shipments.write", row.order.supplierId, meta);
  await runTradeTransaction(
    async (t) => {
      const g = await lockShipmentGraph(t, row.id);
      if (!g) throw notFound("Shipment");
      await assertSupplierWriteOn(t, caller, g.order);
      if (g.shipment.status === "delivered") throw new InvalidTransitionError("shipment", "delivered", "delivered", "report_delay");
      const cur = await t.tx.shipment.findUniqueOrThrow({ where: { id: row.id }, select: { delayed: true, delayReason: true, newEta: true } });
      const { count } = await t.tx.shipment.updateMany({
        where: { id: row.id, status: { not: "delivered" } },
        data: { delayed: true, delayReason: input.reason, newEta: dayOf(input.newEta), delayedAt: t.at, version: { increment: 1 } },
      });
      if (count !== 1) throw new InvalidTransitionError("shipment", g.shipment.status, g.shipment.status, "report_delay");
      await audit(t.tx, {
        actor: caller.audit,
        action: "shipment.delayed",
        entityType: "Shipment",
        entityId: row.id,
        entityPublicId: row.publicId,
        before: { delayed: cur.delayed, reason: cur.delayReason, newEta: isoDay(cur.newEta) },
        after: { delayed: true, reason: input.reason, newEta: input.newEta },
        metadata: note ? { note } : undefined,
        meta,
      });
      await writeOrderEvent(t, {
        orderId: g.order.id,
        shipmentId: row.id,
        kind: "shipment_delayed",
        party: caller.party,
        note,
        metadata: { shipmentId: row.publicId, shipmentStatus: g.shipment.status, reason: input.reason, newEta: input.newEta },
      });
      // BR-NOT-07: reason and new ETA → buyer members (buyer.shipments.view) and Operations. Templates render no dates
      // (registry rule), so the new ETA travels in `data` for the client to show.
      const params = { shipmentPublicId: row.publicId, orderPublicId: g.order.publicId, reason: input.reason, note };
      const data = { orderId: g.order.publicId, shipmentId: row.publicId, reason: input.reason, newEta: input.newEta };
      t.notices.add("shipment.delayed_buyer", { kind: "buyer", companyId: g.order.buyerCompanyId, permission: "buyer.shipments.view" }, params, { data });
      t.notices.add("shipment.delayed_staff", { kind: "staff", roles: ["operations"] }, params, { data });
    },
    { flags },
  );
  return shipmentDetail(ctx, row.id, "supplier", flags);
}

// ---- BSHP-02 remind supplier (BR-SHP-05; BR-NOT-22 proposed) -------------------------------------------------------
/** BSHP-02 POST /api/v1/buyer/shipments/{shipmentId}/remind-supplier */
export async function remindSupplier(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  const flags = await getFlags();
  const row = await readable(ctx, publicId, "buyer");
  if (!can(ctx.principal, "buyer.orders.place", { buyerCompanyId: row.order.buyerCompanyId })) throw forbidden("missing_permission");
  const caller = partyCaller(ctx, "buyer", "buyer.orders.place", row.order.buyerCompanyId, meta);

  return runTradeTransaction(
    async (t) => {
      const g = await lockShipmentGraph(t, row.id);
      if (!g) throw notFound("Shipment");
      if (!isMissingTracking(g.shipment.status, g.shipment.trackingNumber)) {
        throw conflict("requirements_not_met", "You can remind the supplier only while the shipment has no tracking number.", {
          currentStatus: g.shipment.status,
          attemptedAction: "remind_supplier",
        });
      }
      const limited = t.flags.FF_REMINDER_LIMITS === true;
      if (limited) {
        // Once per order per side: the latest buyer reminder on any shipment of the order.
        const last = await t.tx.shipment.aggregate({ where: { orderId: g.order.id }, _max: { lastBuyerReminderAt: true } });
        const at = last._max.lastBuyerReminderAt;
        if (at && t.at.getTime() - at.getTime() < REMINDER_INTERVAL_MS) {
          const nextAllowedAt = new Date(at.getTime() + REMINDER_INTERVAL_MS);
          const seconds = Math.max(1, Math.ceil((nextAllowedAt.getTime() - t.at.getTime()) / 1000));
          throw new ApiError(
            "RATE_LIMITED",
            "You already reminded the supplier today. Try again later.",
            { reason: "reminder_too_soon", retryAfterSeconds: seconds, nextAllowedAt: nextAllowedAt.toISOString() },
            { "Retry-After": String(seconds) },
          );
        }
      }
      await t.tx.shipment.update({ where: { id: row.id }, data: { lastBuyerReminderAt: t.at } });
      await audit(t.tx, {
        actor: caller.audit,
        action: "shipment.reminded",
        entityType: "Shipment",
        entityId: row.id,
        entityPublicId: row.publicId,
        metadata: { target: "supplier", side: "buyer" },
        meta,
      });
      await writeOrderEvent(t, {
        orderId: g.order.id,
        shipmentId: row.id,
        kind: "reminder_sent",
        party: caller.party,
        metadata: { shipmentId: row.publicId, shipmentStatus: g.shipment.status, target: "supplier" },
      });
      t.notices.add(
        "shipment.reminder_supplier",
        { kind: "supplier", companyId: g.order.supplierId, permission: "supplier.shipments.write" },
        { shipmentPublicId: row.publicId, orderPublicId: g.order.publicId, status: g.shipment.status },
        { data: { orderId: g.order.publicId, shipmentId: row.publicId } },
      );
      // Flushed here (not at the end of the transaction) so the response can report the recipients.
      const flushed = await t.notices.flushCounted(t.tx, t.flags);
      t.queueEmails(flushed.emails);
      return {
        sentAt: t.at.toISOString(),
        recipientCount: flushed.recipients,
        nextAllowedAt: limited ? new Date(t.at.getTime() + REMINDER_INTERVAL_MS).toISOString() : null,
      };
    },
    { flags },
  );
}
