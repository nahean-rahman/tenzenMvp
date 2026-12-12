// T4-21: WF-070 / WF-098 shipment operations (ASHP-01…07; spec 06 §10). The routes check the permission
// (`admin.shipments.view`: Super Admin, Operations, Finance, Disputes, Support — Verification and Moderator are 403;
// `admin.shipments.manage`: Super Admin and Operations), the staff 2FA + 30-minute idle window and impersonation
// (read-only → 403) before any of this runs.
//
// - Reads: order-access `shipmentReadVia` must answer `staff` (the order rule plus `admin.shipments.view`); anything
//   else is 404. Payment status is shown; payment amounts never appear on shipment surfaces.
// - ASHP-05 mark delivered (BR-ORD-15, CTO sign-off 1 and 3) runs in the order state service (`markShipmentDelivered`):
//   evidence required (1–5 of the caller's own `delivery_evidence` uploads, `ready`; staff-only files, UPL-05), the
//   shipment → `delivered` from any earlier state and the order stepping through Shipped / In Transit. The evidence files
//   are attached to the shipment in the same transaction.
// - ASHP-03 nudge and ASHP-04 note write non-status columns / records under the order + shipment locks
//   (`lockShipmentGraph`), each with its audit row and a staff-only `order_events` row.
// - ASHP-06 / ASHP-07 (approved D-31: BR-SHP-09 B-32 FF_SHIPMENT_INCIDENTS, BR-ORD-33 B-84 FF_ORDER_EXCEPTION_RULES): the
//   routes are served only while either flag is on (404 while both are off).
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  can,
  shipmentIdSchema,
  type FlagKey,
  type ShipmentDelayReason,
  type ShipmentStatus,
  SHIPMENT_DELAY_REASONS,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { now } from "../clock";
import { db } from "../db";
import { getFlags, isEnabled } from "../flags";
import { ApiError, conflict, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { staffRef, tradeNoteDto } from "./admin-trade";
import { servedUrls, uploadIdOfPath } from "./catalog/cards";
import { tradeAttachments } from "./inquiry-threads";
import {
  assertOrderWriteAllowed,
  currentDocumentIds,
  orderAccessSelect,
  orderBuyerIdentity,
  shipmentReadVia,
  staffShipmentsWhere,
} from "./order-access";
import {
  lockShipmentGraph,
  markShipmentDelivered,
  orderCaller,
  writeOrderEvent,
  type OrderCaller,
} from "./order-state";
import { offsetCursor, readOffset } from "./paging";
import { runTradeTransaction } from "./trade-state";
import { assertOrderUploads, attachOrderUploads } from "./order-uploads";
import { adminOrderHoldAllowed } from "./admin-orders";
import { trackingUrlOf } from "./order-views";
import { uploadContentPath } from "./uploads";
import { containsText } from "./like";

type Flags = Record<FlagKey, boolean>;
type Ctx = SessionContext;
export type AdminShipmentTab =
  "all" | "in_transit" | "delayed" | "missing_tracking" | "delivered" | "awaiting_confirmation";

/** BR-NOT-22 (proposed, FF_REMINDER_LIMITS, B-89): once per order per side per 24 h. */
export const NUDGE_INTERVAL_MS = 86_400_000;
/** ASHP-05 `deliveredAt` may not lie in the future (clock skew allowance). */
const DELIVERED_AT_SKEW_MS = 5 * 60_000;
/** The Shipped and In Transit shipment groups (BR-SHP-05: without a tracking number they are Missing Tracking). */
const TRACKED: ShipmentStatus[] = [
  "picked_up",
  "at_origin_port",
  "departed",
  "in_transit",
  "arrived",
  "customs_cleared",
  "out_for_delivery",
];
const TENZEN_OPERATIONS = "Tenzen Operations";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const missingTracking = (status: ShipmentStatus, tracking: string | null) =>
  TRACKED.includes(status) && !tracking?.trim();
const delayReasonOf = (v: string | null): ShipmentDelayReason | null =>
  v && (SHIPMENT_DELAY_REASONS as readonly string[]).includes(v)
    ? (v as ShipmentDelayReason)
    : null;
const exceptionsServed = (flags: Partial<Flags>) =>
  !!(flags.FF_SHIPMENT_INCIDENTS || flags.FF_ORDER_EXCEPTION_RULES);

/** The order state service caller for a staff write (`by` = the permission key the route checked). */
const staffCaller = (ctx: Ctx, by: string, meta: RequestMeta): OrderCaller => orderCaller(ctx, "staff", by, null, meta);

/** A malformed id can't name a shipment: 404 like any unknown id. */
export function adminShipmentParam(value: string | undefined): string {
  if (!value || !shipmentIdSchema.safeParse(value).success) throw notFound("Shipment");
  return value;
}

/** ASHP-06/07 gate (x-feature-flag list): 404 while FF_SHIPMENT_INCIDENTS and FF_ORDER_EXCEPTION_RULES are both off. */
export async function shipmentExceptionsServed(): Promise<boolean> {
  return (
    (await isEnabled("FF_SHIPMENT_INCIDENTS")) || (await isEnabled("FF_ORDER_EXCEPTION_RULES"))
  );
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
  exceptionReason: true,
  exceptionSetAt: true,
  exceptionSetBy: { select: { id: true, name: true } },
  deliveredAt: true,
  createdAt: true,
  updatedAt: true,
  carrierRef: { select: { name: true, trackingUrlTemplate: true } },
  order: {
    select: {
      ...orderAccessSelect,
      deliveryConfirmedAt: true,
      deliveredAt: true,
      autoConfirmDueAt: true,
      autoConfirmed: true,
      deliveryCondition: true,
      placedByUserId: true,
      createdById: true,
      buyerCompany: { select: { publicId: true, name: true, country: true } },
      supplier: {
        select: {
          publicId: true,
          slug: true,
          legalName: true,
          brandName: true,
          logoUrl: true,
          verificationLevel: true,
          country: true,
        },
      },
      payments: { where: { createdReason: "order_accepted" }, select: { status: true }, take: 1 },
    },
  },
  events: {
    where: { status: { in: ["picked_up", "at_origin_port", "departed"] } },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    take: 1,
    select: { occurredAt: true },
  },
  orderEvents: {
    where: { kind: "shipment_delayed" },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { note: true },
  },
} as const satisfies Prisma.ShipmentSelect;
type SummaryRow = Prisma.ShipmentGetPayload<{ select: typeof summarySelect }>;


/** components/schemas/ShipmentSummary for staff: both parties, no amounts. */
function summaryDto(r: SummaryRow, flags: Flags, logos: ReadonlyMap<string, string>) {
  const logoId = uploadIdOfPath(r.order.supplier.logoUrl);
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
    trackingUrl: trackingUrlOf(r.carrierRef?.trackingUrlTemplate, r.trackingNumber),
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
    missingTracking: missingTracking(r.status, r.trackingNumber),
    exception: exceptionsServed(flags) ? (r.exceptionType ?? null) : null,
    deliveryConfirmed: r.order.deliveryConfirmedAt !== null,
    paymentStatus: r.order.payments[0]?.status ?? null,
    buyer: {
      id: r.order.buyerCompany.publicId,
      companyName: r.order.buyerCompany.name,
      country: r.order.buyerCompany.country ?? null,
    },
    supplier: {
      id: r.order.supplier.publicId,
      slug: r.order.supplier.slug,
      name: r.order.supplier.brandName?.trim() || r.order.supplier.legalName,
      logoUrl: logoId ? (logos.get(logoId) ?? null) : null,
      verificationLevel: r.order.supplier.verificationLevel,
      country: r.order.supplier.country ?? null,
    },
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

const logosOf = (client: DbOrTx, rows: readonly SummaryRow[]) =>
  servedUrls(
    client,
    rows.map((r) => uploadIdOfPath(r.order.supplier.logoUrl)),
  );

// ---- ASHP-01 list ---------------------------------------------------------------------------------------------------
function tabWhere(tab: AdminShipmentTab, flags: Flags, at: Date): Prisma.ShipmentWhereInput {
  switch (tab) {
    case "in_transit":
      return { status: { in: TRACKED } };
    case "delayed":
      // Supplier report (BR-SHP-02/03); the ETA-passed case only with FF_ORDER_EXCEPTION_RULES on (B-84).
      return flags.FF_ORDER_EXCEPTION_RULES
        ? {
            OR: [
              { delayed: true },
              {
                eta: { lt: new Date(`${at.toISOString().slice(0, 10)}T00:00:00.000Z`) },
                status: { not: "delivered" },
              },
            ],
          }
        : { delayed: true };
    case "missing_tracking":
      return { status: { in: TRACKED }, OR: [{ trackingNumber: null }, { trackingNumber: "" }] };
    case "delivered":
      return { status: "delivered" };
    case "awaiting_confirmation":
      return { status: "delivered", order: { status: "delivered", deliveryConfirmedAt: null } };
    default:
      return {};
  }
}

export const ADMIN_SHIPMENT_TAB_LIST: AdminShipmentTab[] = [
  "all",
  "in_transit",
  "delayed",
  "missing_tracking",
  "delivered",
  "awaiting_confirmation",
];

/** ASHP-01 (WF-070): tabs with counts, filters, newest activity first. */
export async function listAdminShipments(
  ctx: Ctx,
  q: {
    tab: AdminShipmentTab;
    supplierId?: string;
    buyerId?: string;
    carrierId?: string;
    q?: string;
    cursor?: string;
    limit: number;
  },
) {
  void ctx;
  const flags = await getFlags();
  const at = now();
  const client = db();
  const offset = readOffset(q.cursor);
  const filters: Prisma.ShipmentWhereInput[] = [staffShipmentsWhere()];
  if (q.supplierId) filters.push({ order: { supplier: { publicId: q.supplierId } } });
  if (q.buyerId) filters.push({ order: { buyerCompany: { publicId: q.buyerId } } });
  if (q.carrierId) filters.push({ carrierId: q.carrierId });
  if (q.q) {
    const t = q.q.trim();
    filters.push({
      OR: [
        { publicId: containsText(t) },
        { trackingNumber: containsText(t) },
        { order: { publicId: containsText(t) } },
        { order: { buyerCompany: { name: containsText(t) } } },
        { order: { supplier: { legalName: containsText(t) } } },
        { order: { supplier: { brandName: containsText(t) } } },
      ],
    });
  }
  const where = { AND: [...filters, tabWhere(q.tab, flags, at)] };
  // Performance review M4 P3: the page (on `shipments_updated_at_id_idx`), the six tab counts and the exception causes
  // run concurrently instead of one after another.
  const [rows, tabCounts, causes, onTime] = await Promise.all([
    client.shipment.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: q.limit + 1,
      select: summarySelect,
    }),
    Promise.all(
      ADMIN_SHIPMENT_TAB_LIST.map((tab) => client.shipment.count({ where: { AND: [...filters, tabWhere(tab, flags, at)] } })),
    ),
    exceptionCauses(client, filters),
    flags.FF_SUPPLIER_METRICS ? onTimePerformance(client, filters, at) : Promise.resolve(null),
  ]);
  const counts: Record<string, number> = Object.fromEntries(ADMIN_SHIPMENT_TAB_LIST.map((tab, i) => [tab, tabCounts[i]!]));
  const page = rows.slice(0, q.limit);
  const logos = await logosOf(client, page);
  return {
    items: page.map((r) => summaryDto(r, flags, logos)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    counts,
    exceptionCauses: causes,
    onTimePerformance: onTime,
  };
}

/** WF-070 "On-time Performance": this ISO week and the previous ones (UTC, Monday start). */
export const ON_TIME_CHART_WEEKS = 4;

/** Monday 00:00 UTC of the ISO week containing `d`, and that week's ISO number (`W47`). */
export function isoWeekOf(d: Date): { start: Date; label: string } {
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  // ISO week number: the week whose Thursday falls in the year.
  const thu = new Date(start.getTime() + 3 * 86_400_000);
  const jan1 = Date.UTC(thu.getUTCFullYear(), 0, 1);
  const week = 1 + Math.floor((thu.getTime() - jan1) / (7 * 86_400_000));
  return { start, label: `W${week}` };
}

/**
 * WF-070 "On-time Performance" (BR-ADM-08, B-23; FF_SUPPLIER_METRICS on, else null): per ISO week, the shipments
 * matching the current filters that were delivered that week, split into on time (delivered before the end of the
 * shipment's ETA day, UTC; delays are recorded in `new_eta` and never move `eta`) and delayed. Shipments without an
 * ETA are not counted. Oldest week first; the last one is the current, partial week.
 */
async function onTimePerformance(client: DbOrTx, filters: Prisma.ShipmentWhereInput[], at: Date) {
  const current = isoWeekOf(at).start;
  const weeks = Array.from({ length: ON_TIME_CHART_WEEKS }, (_, i) => {
    const start = new Date(current.getTime() - (ON_TIME_CHART_WEEKS - 1 - i) * 7 * 86_400_000);
    return { start, label: isoWeekOf(start).label, onTime: 0, delayed: 0 };
  });
  const rows = await client.shipment.findMany({
    where: { AND: [...filters, { eta: { not: null } }, { deliveredAt: { gte: weeks[0]!.start, lte: at } }] },
    select: { eta: true, deliveredAt: true },
  });
  for (const r of rows) {
    const t = r.deliveredAt!.getTime();
    const w = weeks.findLast((x) => x.start.getTime() <= t);
    if (!w) continue;
    if (t < r.eta!.getTime() + 86_400_000) w.onTime += 1;
    else w.delayed += 1;
  }
  return weeks.map((w) => ({ weekStart: w.start.toISOString().slice(0, 10), label: w.label, onTime: w.onTime, delayed: w.delayed }));
}

/**
 * WF-070 "Top Exception Causes" (T4-35b): supplier-reported delays (BR-SHP-02/03, `delayed = true`) per BR-SHP-03
 * reason over the filtered shipments, every tab; a missing or unknown reason counts as `other`. Largest first, then
 * by reason. Counted in the database, so the card no longer depends on a page of rows.
 */
async function exceptionCauses(client: DbOrTx, filters: Prisma.ShipmentWhereInput[]) {
  const groups = await client.shipment.groupBy({
    by: ["delayReason"],
    where: { AND: [...filters, { delayed: true }] },
    _count: { _all: true },
  });
  const counts = new Map<ShipmentDelayReason, number>();
  for (const g of groups) {
    const reason = delayReasonOf(g.delayReason) ?? "other";
    counts.set(reason, (counts.get(reason) ?? 0) + g._count._all);
  }
  return [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

// ---- ASHP-02 detail -------------------------------------------------------------------------------------------------
/** The shipment as staff may read it (order-access), else 404. */
async function findAdminShipment(ctx: Ctx, publicId: string, client: DbOrTx = db()) {
  const row = await client.shipment.findFirst({
    where: { publicId },
    select: { id: true, publicId: true, status: true, order: { select: orderAccessSelect } },
  });
  if (!row || shipmentReadVia(ctx, row.order) !== "staff") throw notFound("Shipment");
  return row;
}

const exceptionSelect = {
  id: true,
  publicId: true,
  type: true,
  status: true,
  description: true,
  impact: true,
  severity: true,
  evidenceFileIds: true,
  createdAt: true,
  resolvedAt: true,
  resolutionNote: true,
  openedBy: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.ShipmentExceptionSelect;
type ExceptionRow = Prisma.ShipmentExceptionGetPayload<{ select: typeof exceptionSelect }>;

const formerStaff = { id: null, name: "Former staff member", kind: "staff" as const, role: null };

/** WF-098 Incident Timeline rows of the given incidents, oldest first (one query). */
async function incidentTimelines(client: DbOrTx, ids: readonly string[]) {
  const rows = ids.length
    ? await client.shipmentExceptionEvent.findMany({
        where: { exceptionId: { in: [...ids] } },
        orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
        select: { id: true, exceptionId: true, kind: true, note: true, occurredAt: true, actor: { select: { id: true, name: true } } },
      })
    : [];
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.exceptionId, [...(by.get(r.exceptionId) ?? []), r]);
  return by;
}

async function incidentDtos(client: DbOrTx, rows: readonly ExceptionRow[]) {
  const files = await tradeAttachments(
    client,
    rows.flatMap((r) => r.evidenceFileIds),
  );
  const timelines = await incidentTimelines(client, rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.publicId,
    type: r.type as never,
    status: r.status,
    note: r.description,
    impact: r.impact,
    severity: r.severity,
    timeline: (timelines.get(r.id) ?? []).map((e) => ({
      id: e.id,
      kind: e.kind as "opened" | "updated" | "comment" | "resolved",
      note: e.note,
      actor: staffRef(e.actor) ?? formerStaff,
      occurredAt: e.occurredAt.toISOString(),
    })),
    evidence: r.evidenceFileIds
      .map((id) => files.get(id))
      .filter((x): x is NonNullable<typeof x> => !!x),
    createdBy: staffRef(r.openedBy) ?? formerStaff,
    createdAt: r.createdAt.toISOString(),
    resolvedBy: staffRef(r.resolvedBy),
    resolvedAt: iso(r.resolvedAt),
    resolutionNote: r.resolutionNote,
  }));
}

/** ASHP-02: components/schemas/Shipment for staff (all events, both parties, ops notes, incidents with their flag). */
export async function getAdminShipment(ctx: Ctx, publicId: string) {
  const client = db();
  const access = await findAdminShipment(ctx, publicId, client);
  const flags = await getFlags();
  const r = await client.shipment.findUniqueOrThrow({
    where: { id: access.id },
    select: summarySelect,
  });
  const events = await client.shipmentEvent.findMany({
    where: { shipmentId: r.id },
    orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      location: true,
      occurredAt: true,
      note: true,
      source: true,
      createdAt: true,
      createdBy: { select: { name: true } },
    },
  });
  const docs = await client.document.findMany({
    where: { ownerType: "shipment", ownerId: r.id, deletedAt: null },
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
      uploadedBy: { select: { name: true, staffRoles: { select: { role: true }, take: 1 } } },
    },
  });
  const order = await client.order.findUniqueOrThrow({
    where: { id: r.order.id },
    select: { deliveryPhotoFileId: true },
  });
  const confirmation = await client.orderEvent.findFirst({
    where: { orderId: r.order.id, kind: { in: ["delivery_confirmed", "auto_confirmed"] } },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    select: { actorKind: true, note: true, actor: { select: { name: true } } },
  });
  const notes = await client.tradeNote.findMany({
    where: { shipmentId: r.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      body: true,
      authorRole: true,
      createdAt: true,
      author: { select: { id: true, name: true } },
    },
  });
  const incidents = flags.FF_SHIPMENT_INCIDENTS
    ? await incidentDtos(
        client,
        await client.shipmentException.findMany({
          where: { shipmentId: r.id },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: exceptionSelect,
        }),
      )
    : null;
  const served = exceptionsServed(flags);
  const openIncident = !!incidents?.some((i) => i.status === "open");
  const logos = await logosOf(client, [r]);
  const photo = order.deliveryPhotoFileId
    ? ((await tradeAttachments(client, [order.deliveryPhotoFileId])).get(
        order.deliveryPhotoFileId,
      ) ?? null)
    : null;
  const current = currentDocumentIds(docs);
  const supplierName = r.order.supplier.brandName?.trim() || r.order.supplier.legalName;
  const o = r.order;
  const manage = can(ctx.principal, "admin.shipments.manage");
  const awaitingConfirmation = r.status === "delivered" && !o.deliveryConfirmedAt;
  const hold = await adminOrderHoldAllowed(ctx, o.id, flags, now(), client);
  const confirmedBy =
    o.deliveryConfirmedAt && confirmation
      ? confirmation.actorKind === "system"
        ? { kind: "system" as const, name: "Tenzen" }
        : confirmation.actorKind === "staff"
          ? { kind: "staff" as const, name: confirmation.actor?.name ?? TENZEN_OPERATIONS }
          : {
              kind: confirmation.actorKind,
              name: confirmation.actor?.name ?? "Former member",
              companyName: confirmation.actorKind === "buyer" ? o.buyerCompany.name : supplierName,
            }
      : null;
  return {
    ...summaryDto(r, flags, logos),
    events: events.map((e) => ({
      id: e.id,
      status: e.status,
      location: e.location,
      occurredAt: e.occurredAt.toISOString(),
      note: e.note,
      source: e.source,
      author: e.createdBy?.name ?? (e.source === "admin" ? TENZEN_OPERATIONS : null),
      recordedAt: e.createdAt.toISOString(),
    })),
    documents: docs
      .filter((d) => d.fileObject)
      .map((d) => ({
        id: d.id,
        kind: d.kind as never,
        label: d.label,
        fileName: d.fileName ?? d.fileObject!.originalName ?? "file",
        contentType: d.fileObject!.mime,
        sizeBytes: d.sizeBytes ?? d.fileObject!.sizeBytes,
        contentUrl: uploadContentPath(d.fileObject!.id),
        attachedTo: "shipment" as const,
        shipmentId: r.publicId,
        uploadedBy: d.uploadedBy?.staffRoles.length
          ? { kind: "staff" as const, name: d.uploadedBy.name ?? TENZEN_OPERATIONS }
          : {
              kind: "supplier" as const,
              name: d.uploadedBy?.name ?? "Former member",
              companyName: supplierName,
            },
        uploadedAt: d.createdAt.toISOString(),
        current: current.has(d.id),
        locked: flags.FF_ORDER_DOCUMENT_LOCKS ? d.locked : false,
      })),
    delivery: {
      deliveredAt: iso(o.deliveredAt),
      autoConfirmAt:
        o.status === "delivered" && !o.deliveryConfirmedAt ? iso(o.autoConfirmDueAt) : null,
      confirmedAt: iso(o.deliveryConfirmedAt),
      autoConfirmed: o.autoConfirmed,
      condition: o.deliveryCondition,
      photo,
      note:
        o.deliveryConfirmedAt && confirmation?.actorKind === "buyer"
          ? (confirmation.note ?? null)
          : null,
      confirmedBy,
    },
    buyerInfo: await orderBuyerIdentity(client, "staff", o),
    notes: notes.map(tradeNoteDto),
    incidents,
    // BR-ORD-33 / BR-SHP-09: the open Exception flag with its reason, while ASHP-06/07 are served.
    exceptionFlag: served && r.exceptionType ? flagOnlyDto(r) : null,
    actions: {
      update: false,
      addEvent: false,
      nextStatuses: [],
      reportDelay: false,
      uploadDocument: false,
      remindSupplier: false,
      confirmDelivery: false,
      nudge: manage,
      // ASHP-03 targets (T4-35b): the supplier while the shipment is not Delivered, the buyer once it is and the
      // delivery is not confirmed (the rules nudgeShipment enforces).
      nudgeSupplier: manage && r.status !== "delivered",
      nudgeBuyer: manage && awaitingConfirmation,
      addNote: manage,
      markDelivered:
        manage &&
        r.status !== "delivered" &&
        !["on_hold", "cancelled", "rejected"].includes(o.status),
      // AORD-06 on the shipment's order, by the AdminOrderActions `hold` rule (T4-35b).
      hold,
      // ASHP-06 / ASHP-07 (B-84 FF_ORDER_EXCEPTION_RULES, B-32 FF_SHIPMENT_INCIDENTS): one open exception at a time.
      openException: manage && served && !r.exceptionType && !openIncident,
      resolveException: manage && served && (!!r.exceptionType || openIncident),
    },
  };
}

// ---- ASHP-03 nudge --------------------------------------------------------------------------------------------------
/**
 * ASHP-03 (BR-SHP-08): `supplier` → any shipment not delivered, notice to the supplier's members holding
 * `supplier.shipments.write`; `buyer` → only Delivered and unconfirmed, notice to the buyer's members holding
 * `buyer.orders.confirm_delivery`. Records `last_staff_nudge_at`, audit `shipment.reminded`, staff-only `nudge` row.
 * FF_REMINDER_LIMITS on (BR-NOT-22, B-89): once per order per side per 24 h, else 429 `reminder_too_soon`.
 */
export async function nudgeShipment(
  ctx: Ctx,
  publicId: string,
  input: { target: "supplier" | "buyer"; message?: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminShipment(ctx, publicId);
  const flags = await getFlags();
  const message = input.message?.trim() || null;
  return runTradeTransaction(
    async (t) => {
      const g = await lockShipmentGraph(t, row.id);
      if (!g) throw notFound("Shipment");
      const { order, shipment } = g;
      if (input.target === "supplier" && shipment.status === "delivered") {
        throw conflict("invalid_state_transition", "This shipment is already delivered.", {
          entity: "shipment",
          currentStatus: shipment.status,
          attemptedAction: "nudge_supplier",
        });
      }
      if (
        input.target === "buyer" &&
        !(order.status === "delivered" && order.deliveryConfirmedAt === null)
      ) {
        throw conflict(
          "invalid_state_transition",
          "The buyer can be asked to confirm only a delivered, unconfirmed order.",
          {
            entity: "order",
            currentStatus: order.status,
            attemptedAction: "nudge_buyer",
          },
        );
      }
      if (t.flags.FF_REMINDER_LIMITS) {
        const recent = await t.tx.orderEvent.findMany({
          where: {
            orderId: order.id,
            kind: "nudge",
            occurredAt: { gt: new Date(t.at.getTime() - NUDGE_INTERVAL_MS) },
          },
          orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
          select: { occurredAt: true, metadata: true },
        });
        const last = recent.find(
          (e) => (e.metadata as { target?: unknown } | null)?.target === input.target,
        );
        if (last) {
          const nextAllowedAt = new Date(last.occurredAt.getTime() + NUDGE_INTERVAL_MS);
          const seconds = Math.max(1, Math.ceil((nextAllowedAt.getTime() - t.at.getTime()) / 1000));
          throw new ApiError(
            "RATE_LIMITED",
            "This side was already nudged in the last 24 hours. Try again later.",
            {
              reason: "reminder_too_soon",
              retryAfterSeconds: seconds,
              nextAllowedAt: nextAllowedAt.toISOString(),
            },
            { "Retry-After": String(seconds) },
          );
        }
      }
      await t.tx.shipment.update({ where: { id: shipment.id }, data: { lastStaffNudgeAt: t.at } });
      await audit(t.tx, {
        actor: actorOf(ctx),
        action: "shipment.reminded",
        entityType: "Shipment",
        entityId: shipment.id,
        entityPublicId: shipment.publicId,
        metadata: { target: input.target, side: "staff", hasMessage: message !== null },
        meta,
      });
      await writeOrderEvent(t, {
        orderId: order.id,
        shipmentId: shipment.id,
        kind: "nudge",
        party: { kind: "staff", userId: ctx.user.id, companyId: null },
        visibility: "staff",
        note: message,
        metadata: {
          shipmentId: shipment.publicId,
          shipmentStatus: shipment.status,
          target: input.target,
        },
      });
      const params = {
        shipmentPublicId: shipment.publicId,
        orderPublicId: order.publicId,
        status: shipment.status,
      };
      const data = { orderId: order.publicId, shipmentId: shipment.publicId };
      if (input.target === "supplier") {
        t.notices.add(
          "shipment.nudge_supplier",
          { kind: "supplier", companyId: order.supplierId, permission: "supplier.shipments.write" },
          params,
          { data },
        );
      } else {
        t.notices.add(
          "shipment.nudge_buyer",
          {
            kind: "buyer",
            companyId: order.buyerCompanyId,
            permission: "buyer.orders.confirm_delivery",
          },
          params,
          { data },
        );
      }
      // Flushed here so the response can report the recipients; the e-mails still go out after commit.
      const flushed = await t.notices.flushCounted(t.tx, t.flags);
      t.queueEmails(flushed.emails);
      return {
        sentAt: t.at.toISOString(),
        recipientCount: flushed.recipients,
        nextAllowedAt: t.flags.FF_REMINDER_LIMITS
          ? new Date(t.at.getTime() + NUDGE_INTERVAL_MS).toISOString()
          : null,
      };
    },
    { flags },
  );
}

// ---- ASHP-04 note ---------------------------------------------------------------------------------------------------
/** ASHP-04: staff-only ops note on the shipment (`trade_notes.shipment_id`, S5). */
export async function addShipmentNote(
  ctx: Ctx,
  publicId: string,
  input: { body: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminShipment(ctx, publicId);
  const flags = await getFlags();
  return runTradeTransaction(
    async (t) => {
      const g = await lockShipmentGraph(t, row.id);
      if (!g) throw notFound("Shipment");
      const body = input.body.trim();
      const n = await t.tx.tradeNote.create({
        data: {
          shipmentId: g.shipment.id,
          authorId: ctx.user.id,
          authorRole: ctx.staffRoles.join(","),
          body,
        },
        select: {
          id: true,
          body: true,
          authorRole: true,
          createdAt: true,
          author: { select: { id: true, name: true } },
        },
      });
      await audit(t.tx, {
        actor: actorOf(ctx),
        action: "shipment.note_added",
        entityType: "Shipment",
        entityId: g.shipment.id,
        entityPublicId: g.shipment.publicId,
        after: { noteId: n.id, length: body.length },
        meta,
      });
      await writeOrderEvent(t, {
        orderId: g.order.id,
        shipmentId: g.shipment.id,
        kind: "staff_note",
        party: { kind: "staff", userId: ctx.user.id, companyId: null },
        visibility: "staff",
        metadata: { shipmentId: g.shipment.publicId, noteId: n.id },
      });
      return { note: tradeNoteDto(n) };
    },
    { flags },
  );
}

// ---- ASHP-05 mark delivered -----------------------------------------------------------------------------------------
/**
 * ASHP-05 (BR-ORD-15, CTO D2 / sign-off 1 and 3): evidence required; the shipment → delivered and the order steps
 * through every status up to Delivered (one audit and one timeline row each); BR-NOT-07 to the buyer. Not a delivery
 * confirmation: the 7-day auto-confirm window starts.
 */
export async function markDeliveredByOps(
  ctx: Ctx,
  publicId: string,
  input: { evidenceUploadIds: string[]; deliveredAt?: string; reason: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminShipment(ctx, publicId);
  if (row.status === "delivered") {
    throw conflict("invalid_state_transition", "This shipment is already delivered.", {
      entity: "shipment",
      currentStatus: "delivered",
      attemptedAction: "deliver",
    });
  }
  const at = now();
  const deliveredAt = input.deliveredAt ? new Date(input.deliveredAt) : undefined;
  if (deliveredAt && deliveredAt.getTime() > at.getTime() + DELIVERED_AT_SKEW_MS) {
    throw validationFailed([
      {
        path: "deliveredAt",
        code: "in_future",
        message: "The delivery date can't be in the future.",
      },
    ]);
  }
  await assertOrderUploads(db(), ctx.user.id, "delivery_evidence", input.evidenceUploadIds, "evidenceUploadIds", true);
  const flags = await getFlags();
  const result = await runTradeTransaction(
    async (t) => {
      const r = await markShipmentDelivered(
        t,
        row.id,
        staffCaller(ctx, "admin.shipments.manage", meta),
        {
          evidenceFileIds: input.evidenceUploadIds,
          deliveredAt,
          reason: input.reason,
        },
      );
      await attachOrderUploads(t.tx, ctx.user.id, "delivery_evidence", input.evidenceUploadIds, row.id);
      return { orderPublicId: r.order.publicId, orderStatus: r.order.status, steps: r.orderSteps };
    },
    { flags, at },
  );
  return {
    shipment: await getAdminShipment(ctx, publicId),
    order: { id: result.orderPublicId, status: result.orderStatus, steps: result.steps },
  };
}

// ---- ASHP-06 / ASHP-07 exceptions (proposed) ---------------------------------------------------------------------------
function flagOnlyDto(
  s: {
    exceptionType: string | null;
    exceptionReason: string | null;
    exceptionSetAt: Date | null;
    exceptionSetBy: { id: string; name: string } | null;
  },
  resolved?: { by: { id: string; name: string }; at: Date; note: string | null },
) {
  return {
    id: null,
    type: s.exceptionType as never,
    status: resolved ? ("resolved" as const) : ("open" as const),
    note: s.exceptionReason ?? "",
    evidence: [],
    createdBy: staffRef(s.exceptionSetBy) ?? formerStaff,
    createdAt: (s.exceptionSetAt ?? new Date(0)).toISOString(),
    resolvedBy: resolved ? staffRef(resolved.by) : null,
    resolvedAt: resolved ? resolved.at.toISOString() : null,
    resolutionNote: resolved?.note ?? null,
  };
}

/** `impact`, `severity`, `comment` and evidence belong to EXC- incident records (FF_SHIPMENT_INCIDENTS). */
function refuseIncidentFields(input: Record<string, unknown>, keys: readonly string[]): void {
  const off = keys.filter((k) => input[k] !== undefined && !(Array.isArray(input[k]) && (input[k] as unknown[]).length === 0));
  if (off.length) {
    throw validationFailed(
      off.map((k) => ({ path: k, code: "incidents_off", message: "This is kept only on incident records." })),
    );
  }
}

/**
 * ASHP-06: sets the shipment Exception flag (customs hold, lost, damaged; BR-SHP-02) with a reason (BR-ORD-33, B-84)
 * and, with FF_SHIPMENT_INCIDENTS on (BR-SHP-09, B-32), opens an `EXC-…` incident with severity, impact, optional
 * evidence and its first timeline row (`opened`). A shipment with an open exception is 409 `already_exists`. Not a
 * status change.
 */
export async function openShipmentException(
  ctx: Ctx,
  publicId: string,
  input: {
    type: "customs_hold" | "lost" | "damaged";
    note: string;
    impact?: string;
    severity?: "low" | "medium" | "high";
    evidenceUploadIds?: string[];
  },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminShipment(ctx, publicId);
  const flags = await getFlags();
  if (!flags.FF_SHIPMENT_INCIDENTS) refuseIncidentFields(input, ["impact", "severity", "evidenceUploadIds"]);
  const evidence = flags.FF_SHIPMENT_INCIDENTS ? (input.evidenceUploadIds ?? []) : [];
  await assertOrderUploads(db(), ctx.user.id, "delivery_evidence", evidence, "evidenceUploadIds", true);
  const note = input.note.trim();
  const impact = input.impact?.trim() || null;
  return runTradeTransaction(
    async (t) => {
      const g = await lockShipmentGraph(t, row.id);
      if (!g) throw notFound("Shipment");
      const s = await t.tx.shipment.findUniqueOrThrow({
        where: { id: row.id },
        select: { exceptionType: true },
      });
      const openIncident = await t.tx.shipmentException.findFirst({
        where: { shipmentId: row.id, status: "open" },
        select: { publicId: true },
      });
      if (s.exceptionType || openIncident)
        throw conflict("already_exists", "This shipment already has an open exception.");
      const updated = await t.tx.shipment.update({
        where: { id: row.id },
        data: {
          exceptionType: input.type,
          exceptionReason: note,
          exceptionSetAt: t.at,
          exceptionSetById: ctx.user.id,
        },
        select: {
          exceptionType: true,
          exceptionReason: true,
          exceptionSetAt: true,
          exceptionSetBy: { select: { id: true, name: true } },
        },
      });
      let incident: ExceptionRow | null = null;
      if (t.flags.FF_SHIPMENT_INCIDENTS) {
        incident = await t.tx.shipmentException.create({
          data: {
            shipmentId: row.id,
            type: input.type,
            description: note,
            impact,
            ...(input.severity ? { severity: input.severity } : {}),
            evidenceFileIds: evidence,
            openedById: ctx.user.id,
          },
          select: exceptionSelect,
        });
        await t.tx.shipmentExceptionEvent.create({
          data: { exceptionId: incident.id, kind: "opened", note, actorId: ctx.user.id, occurredAt: t.at },
        });
        await attachOrderUploads(t.tx, ctx.user.id, "delivery_evidence", evidence, row.id);
      }
      await audit(t.tx, {
        actor: actorOf(ctx),
        action: "shipment.exception_opened",
        entityType: "Shipment",
        entityId: row.id,
        entityPublicId: row.publicId,
        before: { exceptionType: null },
        after: {
          exceptionType: input.type,
          incidentId: incident?.publicId ?? null,
          ...(incident ? { severity: incident.severity, impact } : {}),
        },
        metadata: { note, evidence: evidence.length },
        meta,
      });
      return incident ? (await incidentDtos(t.tx, [incident]))[0]! : flagOnlyDto(updated);
    },
    { flags },
  );
}

/**
 * ASHP-07: updates the reason or resolves (`status = resolved` + `resolutionNote`), which clears the shipment Exception
 * flag. `exceptionId` is an `EXC-…` id (FF_SHIPMENT_INCIDENTS on, else 404) or `current` for the flag-only form. On an
 * incident, `impact` / `severity` / `note` changes add an `updated` timeline row, `comment` a `comment` row and the
 * resolution a `resolved` row (resolving `current` resolves the open incidents too). A resolved exception is 409.
 */
export async function updateShipmentException(
  ctx: Ctx,
  publicId: string,
  exceptionId: string,
  input: {
    note?: string;
    impact?: string;
    severity?: "low" | "medium" | "high";
    comment?: string;
    status?: "resolved";
    resolutionNote?: string;
  },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminShipment(ctx, publicId);
  const flags = await getFlags();
  if (exceptionId !== "current" && !flags.FF_SHIPMENT_INCIDENTS) throw notFound("Exception");
  if (exceptionId === "current") refuseIncidentFields(input, ["impact", "severity", "comment"]);
  const resolving = input.status === "resolved";
  const resolutionNote = input.resolutionNote?.trim() ?? null;
  const alreadyResolved = () =>
    conflict("invalid_state_transition", "This exception is already resolved.", {
      entity: "shipment",
      currentStatus: "resolved",
      attemptedAction: "resolve",
    });
  return runTradeTransaction(
    async (t) => {
      const g = await lockShipmentGraph(t, row.id);
      if (!g) throw notFound("Shipment");
      const s = await t.tx.shipment.findUniqueOrThrow({
        where: { id: row.id },
        select: {
          exceptionType: true,
          exceptionReason: true,
          exceptionSetAt: true,
          exceptionSetBy: { select: { id: true, name: true } },
        },
      });
      const clear = {
        exceptionType: null,
        exceptionReason: null,
        exceptionSetAt: null,
        exceptionSetById: null,
      };
      const timeline = (exceptionId: string, kind: "updated" | "comment" | "resolved", note: string | null) =>
        t.tx.shipmentExceptionEvent.create({ data: { exceptionId, kind, note, actorId: ctx.user.id, occurredAt: t.at } });
      let dto;
      if (exceptionId === "current") {
        if (!s.exceptionType) throw alreadyResolved();
        if (resolving) {
          await t.tx.shipment.update({ where: { id: row.id }, data: clear });
          if (t.flags.FF_SHIPMENT_INCIDENTS) {
            const open = await t.tx.shipmentException.findMany({
              where: { shipmentId: row.id, status: "open" },
              select: { id: true },
            });
            await t.tx.shipmentException.updateMany({
              where: { id: { in: open.map((o) => o.id) } },
              data: { status: "resolved", resolvedAt: t.at, resolvedById: ctx.user.id, resolutionNote },
            });
            for (const o of open) await timeline(o.id, "resolved", resolutionNote);
          }
          dto = flagOnlyDto(s, {
            by: { id: ctx.user.id, name: ctx.user.name ?? "" },
            at: t.at,
            note: resolutionNote,
          });
        } else {
          const u = await t.tx.shipment.update({
            where: { id: row.id },
            data: { exceptionReason: input.note?.trim() ?? s.exceptionReason },
            select: {
              exceptionType: true,
              exceptionReason: true,
              exceptionSetAt: true,
              exceptionSetBy: { select: { id: true, name: true } },
            },
          });
          dto = flagOnlyDto(u);
        }
      } else {
        const inc = await t.tx.shipmentException.findFirst({
          where: { publicId: exceptionId, shipmentId: row.id },
          select: exceptionSelect,
        });
        if (!inc) throw notFound("Exception");
        if (inc.status === "resolved") throw alreadyResolved();
        const changes: string[] = [];
        if (input.note && input.note.trim() !== inc.description) changes.push("note");
        if (input.impact && input.impact.trim() !== inc.impact) changes.push("impact");
        if (input.severity && input.severity !== inc.severity) changes.push("severity");
        await t.tx.shipmentException.update({
          where: { id: inc.id },
          data: {
            ...(input.note ? { description: input.note.trim() } : {}),
            ...(input.impact ? { impact: input.impact.trim() } : {}),
            ...(input.severity ? { severity: input.severity } : {}),
            ...(resolving
              ? { status: "resolved" as const, resolvedAt: t.at, resolvedById: ctx.user.id, resolutionNote }
              : {}),
          },
        });
        // The reason on the shipment flag follows the incident's description.
        if (input.note && s.exceptionType) {
          await t.tx.shipment.update({ where: { id: row.id }, data: { exceptionReason: input.note.trim() } });
        }
        if (changes.length) {
          const what = changes.map((c) => (c === "note" ? "description" : c)).join(", ");
          await timeline(inc.id, "updated", `Changed ${what}.`);
        }
        if (input.comment) await timeline(inc.id, "comment", input.comment.trim());
        if (resolving) {
          await timeline(inc.id, "resolved", resolutionNote);
          const stillOpen = await t.tx.shipmentException.count({
            where: { shipmentId: row.id, status: "open" },
          });
          if (!stillOpen) await t.tx.shipment.update({ where: { id: row.id }, data: clear });
        }
        const fresh = await t.tx.shipmentException.findUniqueOrThrow({ where: { id: inc.id }, select: exceptionSelect });
        dto = (await incidentDtos(t.tx, [fresh]))[0]!;
      }
      await audit(t.tx, {
        actor: actorOf(ctx),
        action: "shipment.exception_updated",
        entityType: "Shipment",
        entityId: row.id,
        entityPublicId: row.publicId,
        before: { exceptionType: s.exceptionType },
        after: { status: resolving ? "resolved" : "open" },
        metadata: {
          exceptionId,
          noteChanged: !!input.note,
          resolved: resolving,
          ...(input.impact ? { impactChanged: true } : {}),
          ...(input.severity ? { severity: input.severity } : {}),
          ...(input.comment ? { comment: true } : {}),
        },
        meta,
      });
      return dto;
    },
    { flags },
  );
}
