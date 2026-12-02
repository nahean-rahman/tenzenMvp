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
// - ASHP-06 / ASHP-07 are proposed (BR-SHP-09 B-32 FF_SHIPMENT_INCIDENTS, BR-ORD-33 B-84 FF_ORDER_EXCEPTION_RULES): the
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
import { lockShipmentGraph, markShipmentDelivered, writeOrderEvent, type OrderCaller } from "./order-state";
import { offsetCursor, readOffset } from "./paging";
import { runTradeTransaction } from "./trade-state";
import { uploadContentPath } from "./uploads";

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
const insensitive = (q: string) => ({ contains: q, mode: "insensitive" as const });
const missingTracking = (status: ShipmentStatus, tracking: string | null) =>
  TRACKED.includes(status) && !tracking?.trim();
const delayReasonOf = (v: string | null): ShipmentDelayReason | null =>
  v && (SHIPMENT_DELAY_REASONS as readonly string[]).includes(v)
    ? (v as ShipmentDelayReason)
    : null;
const exceptionsServed = (flags: Partial<Flags>) =>
  !!(flags.FF_SHIPMENT_INCIDENTS || flags.FF_ORDER_EXCEPTION_RULES);

/** The order state service caller for a staff write (`by` = the permission key the route checked). */
function staffCaller(ctx: Ctx, by: string, meta: RequestMeta): OrderCaller {
  return {
    by,
    audit: actorOf(ctx),
    party: { kind: "staff", userId: ctx.user.id, companyId: null },
    meta,
    impersonation: ctx.impersonation ?? undefined,
  };
}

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

function trackingUrlOf(
  template: string | null | undefined,
  tracking: string | null,
): string | null {
  if (!template || !tracking) return null;
  const url = template.replace("{tracking}", encodeURIComponent(tracking));
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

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
        { publicId: insensitive(t) },
        { trackingNumber: insensitive(t) },
        { order: { publicId: insensitive(t) } },
        { order: { buyerCompany: { name: insensitive(t) } } },
        { order: { supplier: { legalName: insensitive(t) } } },
        { order: { supplier: { brandName: insensitive(t) } } },
      ],
    });
  }
  const where = { AND: [...filters, tabWhere(q.tab, flags, at)] };
  const rows = await client.shipment.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
    select: summarySelect,
  });
  const counts: Record<string, number> = {};
  for (const tab of ADMIN_SHIPMENT_TAB_LIST)
    counts[tab] = await client.shipment.count({
      where: { AND: [...filters, tabWhere(tab, flags, at)] },
    });
  const page = rows.slice(0, q.limit);
  const logos = await logosOf(client, page);
  return {
    items: page.map((r) => summaryDto(r, flags, logos)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    counts,
  };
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
  evidenceFileIds: true,
  createdAt: true,
  resolvedAt: true,
  resolutionNote: true,
  openedBy: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.ShipmentExceptionSelect;
type ExceptionRow = Prisma.ShipmentExceptionGetPayload<{ select: typeof exceptionSelect }>;

const formerStaff = { id: null, name: "Former staff member", kind: "staff" as const, role: null };

async function incidentDtos(client: DbOrTx, rows: readonly ExceptionRow[]) {
  const files = await tradeAttachments(
    client,
    rows.flatMap((r) => r.evidenceFileIds),
  );
  return rows.map((r) => ({
    id: r.publicId,
    type: r.type as never,
    status: r.status,
    note: r.description,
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
    actions: {
      update: false,
      addEvent: false,
      nextStatuses: [],
      reportDelay: false,
      uploadDocument: false,
      remindSupplier: false,
      confirmDelivery: false,
      nudge: manage,
      addNote: manage,
      markDelivered:
        manage &&
        r.status !== "delivered" &&
        !["on_hold", "cancelled", "rejected"].includes(o.status),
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

// ---- Evidence uploads (`delivery_evidence`, staff) -------------------------------------------------------------------
const EVIDENCE_HINT = "Upload the evidence again (PDF, JPG or PNG) and use the new upload.";

/** The caller's own `delivery_evidence` uploads, live and `ready` (else 422 `invalid_upload`; attached → 409). */
async function assertEvidence(
  client: DbOrTx,
  ownerId: string,
  ids: readonly string[],
  field: string,
): Promise<void> {
  if (!ids.length) return;
  const files = await client.fileObject.findMany({
    where: { id: { in: [...ids] } },
    select: {
      id: true,
      ownerId: true,
      purpose: true,
      status: true,
      deletedAt: true,
      attachedId: true,
    },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  ids.forEach((id, i) => {
    const f = byId.get(id);
    if (!f || f.deletedAt || f.ownerId !== ownerId || f.purpose !== "delivery_evidence") {
      throw validationFailed([
        { path: `${field}.${i}`, code: "invalid_upload", message: EVIDENCE_HINT },
      ]);
    }
  });
  for (const id of ids) {
    const f = byId.get(id)!;
    if (f.status === "attached" || f.attachedId)
      throw conflict("upload_in_use", "A file is already attached elsewhere.");
  }
  ids.forEach((id, i) => {
    if (byId.get(id)!.status !== "ready")
      throw validationFailed([
        { path: `${field}.${i}`, code: "invalid_upload", message: EVIDENCE_HINT },
      ]);
  });
}

/** Attaches the evidence to the shipment in the write transaction; a file attached meanwhile is 409. */
async function attachEvidence(
  tx: DbOrTx,
  ownerId: string,
  ids: readonly string[],
  shipmentId: string,
): Promise<void> {
  if (!ids.length) return;
  const r = await tx.fileObject.updateMany({
    where: {
      id: { in: [...ids] },
      ownerId,
      purpose: "delivery_evidence",
      status: "ready",
      attachedId: null,
      deletedAt: null,
    },
    data: { status: "attached", attachedType: "Shipment", attachedId: shipmentId },
  });
  if (r.count !== ids.length)
    throw conflict("upload_in_use", "A file is already attached elsewhere.");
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
  await assertEvidence(db(), ctx.user.id, input.evidenceUploadIds, "evidenceUploadIds");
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
      await attachEvidence(t.tx, ctx.user.id, input.evidenceUploadIds, row.id);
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

/**
 * ASHP-06: sets the shipment Exception flag (customs hold, lost, damaged; BR-SHP-02) and, with FF_SHIPMENT_INCIDENTS
 * on, opens an `EXC-…` incident with optional evidence. A shipment with an open exception is 409 `already_exists`.
 * Not a status change.
 */
export async function openShipmentException(
  ctx: Ctx,
  publicId: string,
  input: { type: "customs_hold" | "lost" | "damaged"; note: string; evidenceUploadIds?: string[] },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminShipment(ctx, publicId);
  const flags = await getFlags();
  const evidence = flags.FF_SHIPMENT_INCIDENTS ? (input.evidenceUploadIds ?? []) : [];
  if (!flags.FF_SHIPMENT_INCIDENTS && input.evidenceUploadIds?.length) {
    throw validationFailed([
      {
        path: "evidenceUploadIds",
        code: "incidents_off",
        message: "Evidence is kept only on incident records.",
      },
    ]);
  }
  await assertEvidence(db(), ctx.user.id, evidence, "evidenceUploadIds");
  const note = input.note.trim();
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
            evidenceFileIds: evidence,
            openedById: ctx.user.id,
          },
          select: exceptionSelect,
        });
        await attachEvidence(t.tx, ctx.user.id, evidence, row.id);
      }
      await audit(t.tx, {
        actor: actorOf(ctx),
        action: "shipment.exception_opened",
        entityType: "Shipment",
        entityId: row.id,
        entityPublicId: row.publicId,
        before: { exceptionType: null },
        after: { exceptionType: input.type, incidentId: incident?.publicId ?? null },
        metadata: { note, evidence: evidence.length },
        meta,
      });
      return incident ? (await incidentDtos(t.tx, [incident]))[0]! : flagOnlyDto(updated);
    },
    { flags },
  );
}

/**
 * ASHP-07: updates the note or resolves (`status = resolved` + `resolutionNote`), which clears the shipment Exception
 * flag. `exceptionId` is an `EXC-…` id (FF_SHIPMENT_INCIDENTS on, else 404) or `current` for the flag-only form. A
 * resolved exception is 409.
 */
export async function updateShipmentException(
  ctx: Ctx,
  publicId: string,
  exceptionId: string,
  input: { note?: string; status?: "resolved"; resolutionNote?: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminShipment(ctx, publicId);
  const flags = await getFlags();
  if (exceptionId !== "current" && !flags.FF_SHIPMENT_INCIDENTS) throw notFound("Exception");
  const resolving = input.status === "resolved";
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
      let dto;
      if (exceptionId === "current") {
        if (!s.exceptionType) throw alreadyResolved();
        if (resolving) {
          await t.tx.shipment.update({ where: { id: row.id }, data: clear });
          if (t.flags.FF_SHIPMENT_INCIDENTS) {
            await t.tx.shipmentException.updateMany({
              where: { shipmentId: row.id, status: "open" },
              data: {
                status: "resolved",
                resolvedAt: t.at,
                resolvedById: ctx.user.id,
                resolutionNote: input.resolutionNote?.trim() ?? null,
              },
            });
          }
          dto = flagOnlyDto(s, {
            by: { id: ctx.user.id, name: ctx.user.name ?? "" },
            at: t.at,
            note: input.resolutionNote?.trim() ?? null,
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
        const updated = await t.tx.shipmentException.update({
          where: { id: inc.id },
          data: {
            ...(input.note ? { description: input.note.trim() } : {}),
            ...(resolving
              ? {
                  status: "resolved" as const,
                  resolvedAt: t.at,
                  resolvedById: ctx.user.id,
                  resolutionNote: input.resolutionNote?.trim() ?? null,
                }
              : {}),
          },
          select: exceptionSelect,
        });
        if (resolving) {
          const stillOpen = await t.tx.shipmentException.count({
            where: { shipmentId: row.id, status: "open" },
          });
          if (!stillOpen) await t.tx.shipment.update({ where: { id: row.id }, data: clear });
        }
        dto = (await incidentDtos(t.tx, [updated]))[0]!;
      }
      await audit(t.tx, {
        actor: actorOf(ctx),
        action: "shipment.exception_updated",
        entityType: "Shipment",
        entityId: row.id,
        entityPublicId: row.publicId,
        before: { exceptionType: s.exceptionType },
        after: { status: resolving ? "resolved" : "open" },
        metadata: { exceptionId, noteChanged: !!input.note, resolved: resolving },
        meta,
      });
      return dto;
    },
    { flags },
  );
}
