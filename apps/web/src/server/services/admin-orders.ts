// T4-21: WF-068 / WF-069 / WF-091 order operations (AORD-01…08, AORD-10…13; spec 06 §9). The routes check the
// permission (`admin.orders.view` all seven staff roles; `admin.orders.intervene` Super Admin and Operations;
// `admin.orders.hold` Super Admin, Operations and Disputes), the staff 2FA + 30-minute idle window and impersonation
// (read-only → 403) before any of this runs.
//
// - Reads go through order-access (ADR-010 item 9): `staffCanReadOrder` / `staffOrderScopeSql` (a buyer's cart Draft is
//   404 and never listed, R-3), payment amounts are masked without `admin.finance.amounts.view` (BR-FIN-11; order totals stay
//   visible, BR-FIN-12, B-28). The order detail is composed from the party-neutral pieces of order-views.ts with the
//   staff audience (staff-only timeline rows included, staff shown by name).
// - Every status change (force status, hold, release, cancel) and the deadline extension run in the order state
//   service (ADR-010; one runTradeTransaction, row locks, audit + order_events rows, D12 checks on every write). This
//   file writes only the non-status records: Ops flags (`flag_hits`, S4) and notes (`trade_notes`, S5), each with its
//   audit row and its staff-only `order_events` row under the order lock.
// - Signals (CTO D3): with FF_ORDER_EXCEPTION_RULES off only the approved ones (open manual flag, supplier suspended,
//   disputed, on hold, supplier-reported delay, missing tracking, awaiting confirmation); the B-84 derived signals only
//   with the flag on; `delivery_issue` only with FF_DELIVERY_CONDITION_ALERTS on (B-91).
// - AORD-12 reassign is proposed (BR-SHP-11, B-86): the route is served only while FF_SHIPMENT_REASSIGN is on.
// - AORD-09 unlock documents is served by order-documents.ts (B-85, FF_ORDER_DOCUMENT_LOCKS); `actions.unlockDocuments`
//   is true only with that flag on, `admin.orders.intervene` and at least one locked document on the order.
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  ORDER_ACCEPTANCE_DAYS,
  ORDER_AUTO_CONFIRM_DAYS,
  ORDER_CLEARANCE_DAYS,
  ORDER_STATUSES,
  autoConfirmDueAt,
  can,
  effectiveOrderStatus,
  findTransition,
  orderIdSchema,
  orderMachine,
  type FlagKey,
  type OrderFlagType,
  type OrderSignal,
  type OrderStatus,
  type TicketStatus,
  type adminOrdersQuerySchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, type RequestMeta } from "../audit";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { staffRef, tradeNoteDto } from "./admin-trade";
import { orderDisputeRefs } from "./dispute-access";
import { ticketAccessSelect, ticketReadVia } from "./ticket-state/access";
import { tradeAttachments } from "./inquiry-threads";
import {
  assertOrderWriteAllowed,
  currentDocumentIds,
  orderAccessSelect,
  orderBuyerIdentity,
  orderDocumentsWhere,
  orderMessageSideSql,
  staffCanReadOrder,
  staffOrderScopeSql,
} from "./order-access";
import {
  cancelOrder,
  extendAcceptanceDeadline,
  forceOrderStatus,
  holdOrder,
  lockOrders,
  lockShipments,
  orderCaller,
  releaseOrder,
  writeOrderEvent,
  type OrderCaller,
} from "./order-state";
import {
  lineFacts,
  orderDetailCore,
  orderSourceOf,
  orderViewSelect,
  shipmentRefOf,
  supplierRefOf,
  type OrderViewRow,
} from "./order-views";
import { raiseOrderFlag } from "./order-flags";
import { offsetCursor, readOffset } from "./paging";
import { concurrentUpdate, runTradeTransaction, type TradeContext } from "./trade-state";
import { uploadContentPath } from "./uploads";
import { likePattern } from "./like";

type Flags = Record<FlagKey, boolean>;
type Ctx = SessionContext;
export type AdminOrdersQuery = z.infer<typeof adminOrdersQuerySchema>;

/** The five 06 §9 types staff may set by hand (AORD-10); `supplier_suspended` and `delivery_issue` are derived. */
export const MANUAL_ORDER_FLAG_TYPES: readonly OrderFlagType[] = [
  "late_acceptance",
  "production_delay",
  "shipment_delayed",
  "document_missing",
  "payment_exception",
];
/** B-84 (FF_ORDER_EXCEPTION_RULES): `late_acceptance` within 48 h of the acceptance deadline. */
export const LATE_ACCEPTANCE_WINDOW_MS = 48 * 3_600_000;
/** AORD-05 with FF_ORDER_CHANGE_REQUESTS on (BR-ORD-24 proposed, B-10): at most 14 days past the current deadline. */
export const MAX_EXTENSION_DAYS = 14;
const DAY_MS = 86_400_000;
const ADMIN_MESSAGES_MAX = 50;

const SHIPPED_OR_LATER: readonly OrderStatus[] = [
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
  "completed",
];
const TRACKED_SHIPMENT_STATUSES = [
  "picked_up",
  "at_origin_port",
  "departed",
  "in_transit",
  "arrived",
  "customs_cleared",
  "out_for_delivery",
];

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ---- Params and callers ---------------------------------------------------------------------------------------------
/** A malformed id can't name an order: 404 like any unknown id (the order endpoints' convention). */
export function adminOrderParam(value: string | undefined): string {
  if (!value || !orderIdSchema.safeParse(value).success) throw notFound("Order");
  return value;
}

export const staffCaller = (ctx: Ctx, by: string, meta: RequestMeta): OrderCaller => orderCaller(ctx, "staff", by, null, meta);

/** The order as staff may read it (order-access `staffCanReadOrder`), else 404. */
export async function findAdminOrder(ctx: Ctx, publicId: string, client: DbOrTx = db()) {
  const row = await client.order.findFirst({ where: { publicId }, select: orderAccessSelect });
  if (!row || !staffCanReadOrder(ctx, row)) throw notFound("Order");
  return row;
}

// ---- Signals (CTO D3) -------------------------------------------------------------------------------------------------
/**
 * The `base` CTE of the monitor: one row per readable order (not deleted, not a buyer's cart Draft) with its signals,
 * the time its oldest open signal started, the open manual flag count and the USD total. `extra` adds WHERE terms.
 */
function signalBase(flags: Flags, at: Date, extra: Prisma.Sql[]): Prisma.Sql {
  const rules = !!flags.FF_ORDER_EXCEPTION_RULES;
  const alerts = !!flags.FF_DELIVERY_CONDITION_ALERTS;
  const today = new Date(`${at.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const tracked = Prisma.join(TRACKED_SHIPMENT_STATUSES.map((s) => Prisma.sql`${s}`));
  const shippedOrLater = Prisma.join(SHIPPED_OR_LATER.map((s) => Prisma.sql`${s}`));
  const off = Prisma.sql`NULL::text`;
  const derived = rules
    ? {
        late: Prisma.sql`CASE WHEN o.status = 'pending_supplier_acceptance' AND o.acceptance_deadline <= ${new Date(at.getTime() + LATE_ACCEPTANCE_WINDOW_MS)} THEN 'late_acceptance' END`,
        production: Prisma.sql`CASE WHEN o.status IN ('accepted', 'processing') AND q.lead_time_days IS NOT NULL
                                       AND o.accepted_at + make_interval(days => q.lead_time_days) < ${at} THEN 'production_delay' END`,
        documents: Prisma.sql`CASE WHEN o.status::text IN (${shippedOrLater}) AND NOT EXISTS (
                                       SELECT 1 FROM documents d WHERE d.deleted_at IS NULL AND d.kind IN ('bl', 'awb')
                                          AND ((d.owner_type = 'order' AND d.owner_id = o.id)
                                            OR (d.owner_type = 'shipment' AND d.owner_id IN (SELECT id FROM shipments WHERE order_id = o.id))))
                                     THEN 'document_missing' END`,
        payment: Prisma.sql`CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'on_hold') THEN 'payment_exception' END`,
        exception: Prisma.sql`CASE WHEN sh.exception THEN 'shipment_exception' END`,
        etaPassed: Prisma.sql`OR sh.eta_passed`,
      }
    : {
        late: off,
        production: off,
        documents: off,
        payment: off,
        exception: off,
        etaPassed: Prisma.empty,
      };
  const issue = alerts
    ? Prisma.sql`CASE WHEN o.delivery_condition IN ('damaged', 'short') THEN 'delivery_issue' END`
    : off;
  const where = extra.length ? Prisma.sql`AND ${Prisma.join(extra, " AND ")}` : Prisma.empty;
  return Prisma.sql`
    SELECT o.id,
           -- D12 (UX-5): the effective status, so the tab filter and the counts match the rows.
           CASE WHEN o.status = 'pending_supplier_acceptance' AND o.acceptance_deadline <= ${at} THEN 'cancelled'
                ELSE o.status::text END AS status,
           o.created_at, o.acceptance_deadline,
           (o.total_minor * o.fx_rate_to_usd) AS total_usd, COALESCE(fl.n, 0) AS open_flags,
           ARRAY_REMOVE(ARRAY[
             CASE WHEN s.status = 'suspended' THEN 'supplier_suspended' END,
             CASE WHEN o.has_open_dispute THEN 'disputed' END,
             CASE WHEN o.status = 'on_hold' THEN 'on_hold' END,
             CASE WHEN COALESCE(fl.n, 0) > 0 THEN 'flagged' END,
             CASE WHEN sh.delayed ${derived.etaPassed} THEN 'shipment_delayed' END,
             CASE WHEN sh.missing THEN 'missing_tracking' END,
             CASE WHEN o.status = 'delivered' AND o.delivery_confirmed_at IS NULL THEN 'awaiting_confirmation' END,
             ${derived.late}, ${derived.production}, ${derived.documents}, ${derived.payment}, ${issue}, ${derived.exception}
           ]::text[], NULL) AS signals,
           LEAST(
             fl.first_at,
             CASE WHEN sh.delayed THEN sh.delayed_at END,
             CASE WHEN o.status = 'on_hold' THEN o.on_hold_at END,
             CASE WHEN sh.missing THEN o.shipped_at END,
             CASE WHEN o.status = 'delivered' AND o.delivery_confirmed_at IS NULL THEN o.delivered_at END,
             CASE WHEN s.status = 'suspended' OR o.has_open_dispute THEN o.updated_at END
           ) AS signal_at
      FROM orders o
      JOIN supplier_companies s ON s.id = o.supplier_id
      JOIN buyer_companies b ON b.id = o.buyer_company_id
      LEFT JOIN quotations q ON q.id = o.quotation_id
      -- Performance review M4 P2: grouped joins, not per-order LATERAL subqueries. Over the whole table the planner
      -- aggregates flag_hits and shipments once and hash-joins them; for one order (AORD-02 signals) the join key
      -- equivalence pushes the id into both groupings.
      LEFT JOIN (
        SELECT f.order_id, count(*)::int AS n, min(f.created_at) AS first_at FROM flag_hits f
         WHERE f.status = 'open' AND f.order_flag_type IS NOT NULL GROUP BY f.order_id) fl ON fl.order_id = o.id
      LEFT JOIN (
        SELECT x.order_id, bool_or(x.delayed) AS delayed, min(x.delayed_at) FILTER (WHERE x.delayed) AS delayed_at,
               bool_or(x.status::text IN (${tracked}) AND x.tracking_number IS NULL) AS missing,
               bool_or(x.exception_type IS NOT NULL) AS exception,
               bool_or(x.eta < ${today}::date AND x.status <> 'delivered') AS eta_passed
          FROM shipments x GROUP BY x.order_id) sh ON sh.order_id = o.id
     WHERE ${staffOrderScopeSql("o")} ${where}`;
}

/** Signals of one order (AORD-02, write results). */
async function orderSignals(
  client: DbOrTx,
  orderId: string,
  flags: Flags,
  at: Date,
): Promise<OrderSignal[]> {
  const rows = await client.$queryRaw<{ signals: string[] }[]>`
    WITH base AS (${signalBase(flags, at, [Prisma.sql`o.id = ${orderId}::uuid`])}) SELECT signals FROM base`;
  return (rows[0]?.signals ?? []) as OrderSignal[];
}

// ---- AORD-01 monitor ----------------------------------------------------------------------------------------------
const listSelect = {
  ...orderViewSelect,
  buyerCompany: { select: { publicId: true, name: true, country: true } },
} as const satisfies Prisma.OrderSelect;
type ListRow = Prisma.OrderGetPayload<{ select: typeof listSelect }>;

function totalUsdOf(o: Pick<OrderViewRow, "status" | "totalMinor" | "fxRateToUsd">) {
  if (o.status === "draft") return null;
  return {
    amountMinor: Math.round(Number(o.totalMinor) * Number(o.fxRateToUsd.toString())),
    currency: "USD",
  };
}

function adminSummaryDto(
  o: ListRow,
  facts: Awaited<ReturnType<typeof lineFacts>>,
  signals: OrderSignal[],
  openFlagCount: number,
  at: Date,
) {
  const first = o.items[0] ?? null;
  const firstImage = first?.product?.images[0]?.fileObjectId ?? null;
  const shipment = o.shipments[0] ?? null;
  return {
    id: o.publicId,
    status: o.status,
    effectiveStatus: effectiveOrderStatus(o.status, o.acceptanceDeadline, at),
    hasOpenDispute: o.hasOpenDispute,
    source: orderSourceOf(o),
    total: { amountMinor: Number(o.totalMinor), currency: o.currency },
    itemCount: o.items.length,
    firstItemName: first?.name ?? null,
    firstItemImageUrl: firstImage ? (facts.urls.get(firstImage) ?? null) : null,
    paymentStatus: o.payments[0]?.status ?? null,
    shipment: shipment ? shipmentRefOf(shipment) : null,
    acceptanceDeadline: iso(o.acceptanceDeadline),
    autoConfirmAt: iso(autoConfirmDueAt(o)),
    lines: null,
    createdAt: o.createdAt.toISOString(),
    submittedAt: iso(o.submittedAt),
    updatedAt: o.updatedAt.toISOString(),
    buyer: {
      id: o.buyerCompany.publicId,
      companyName: o.buyerCompany.name,
      country: o.buyerCompany.country ?? null,
    },
    supplier: { ...supplierRefOf(o.supplier, facts.urls), status: o.supplier.status },
    totalUsd: totalUsdOf(o),
    signals,
    openFlagCount,
  };
}

/** AORD-01: the order operations monitor (WF-068). */
export async function listAdminOrders(ctx: Ctx, q: AdminOrdersQuery) {
  void ctx; // the route checked `admin.orders.view`; staffOrdersWhere has no further scope
  const flags = await getFlags();
  const at = now();
  const client = db();
  const offset = readOffset(q.cursor);
  const where: Prisma.Sql[] = [];
  if (q.supplierId) where.push(Prisma.sql`s.public_id = ${q.supplierId}`);
  if (q.buyerId) where.push(Prisma.sql`b.public_id = ${q.buyerId}`);
  if (q.country) where.push(Prisma.sql`(b.country = ${q.country} OR s.country = ${q.country})`);
  if (q.valueMinUsd !== undefined)
    where.push(
      Prisma.sql`o.status <> 'draft' AND o.total_minor * o.fx_rate_to_usd >= ${q.valueMinUsd}`,
    );
  if (q.valueMaxUsd !== undefined)
    where.push(
      Prisma.sql`o.status <> 'draft' AND o.total_minor * o.fx_rate_to_usd <= ${q.valueMaxUsd}`,
    );
  if (q.disputed !== undefined) where.push(Prisma.sql`o.has_open_dispute = ${q.disputed}`);
  if (q.flagType) {
    where.push(Prisma.sql`EXISTS (SELECT 1 FROM flag_hits f WHERE f.order_id = o.id AND f.status = 'open'
                                     AND f.order_flag_type = ${q.flagType}::order_flag_type)`);
  }
  if (q.q) {
    const p = likePattern(q.q.trim());
    where.push(
      Prisma.sql`(o.public_id ILIKE ${p} OR b.name ILIKE ${p} OR s.legal_name ILIKE ${p} OR s.brand_name ILIKE ${p})`,
    );
  }
  const base = signalBase(flags, at, where);
  const statusFilter = q.status?.length
    ? Prisma.sql`status = ANY(${[...q.status]}::text[])`
    : Prisma.sql`true`;
  const signalFilter = q.signal?.length
    ? Prisma.sql`signals && ${[...q.signal]}::text[]`
    : Prisma.sql`true`;
  const order =
    q.sort === "created_desc"
      ? Prisma.sql`created_at DESC, id DESC`
      : q.sort === "value_desc"
        ? Prisma.sql`total_usd DESC NULLS LAST, id DESC`
        : q.sort === "deadline_asc"
          ? Prisma.sql`acceptance_deadline ASC NULLS LAST, id ASC`
          : Prisma.sql`(cardinality(signals) = 0) ASC, signal_at ASC NULLS LAST, created_at DESC, id DESC`;

  // Performance review M4 P2: ONE statement. The signals of every readable order are computed once (MATERIALIZED
  // CTE) and the page, the status counts and the signal counts all read that result (was three statements, each
  // recomputing the CTE).
  const [mon] = await client.$queryRaw<
    { page: { id: string; signals: string[]; open_flags: number }[]; status_counts: Record<string, number>; signal_counts: Record<string, number> }[]
  >`
    WITH base AS MATERIALIZED (${base}),
         page AS (
           SELECT id::text AS id, signals, open_flags, row_number() OVER (ORDER BY ${order}) AS rn
             FROM base WHERE ${statusFilter} AND ${signalFilter}
            ORDER BY ${order} LIMIT ${q.limit + 1} OFFSET ${offset})
    SELECT
      (SELECT COALESCE(json_agg(json_build_object('id', p.id, 'signals', p.signals, 'open_flags', p.open_flags) ORDER BY p.rn), '[]'::json)
         FROM page p) AS page,
      (SELECT COALESCE(json_object_agg(x.status, x.n), '{}'::json)
         FROM (SELECT status, count(*)::int AS n FROM base WHERE ${signalFilter} GROUP BY status) x) AS status_counts,
      (SELECT COALESCE(json_object_agg(y.signal, y.n), '{}'::json)
         FROM (SELECT unnest(signals) AS signal, count(*)::int AS n FROM base WHERE ${statusFilter} GROUP BY 1) y) AS signal_counts`;
  const page = mon!.page;
  const statusRows = Object.entries(mon!.status_counts).map(([status, n]) => ({ status, n }));
  const signalRows = Object.entries(mon!.signal_counts).map(([signal, n]) => ({ signal, n }));

  const pageRows = page.slice(0, q.limit);
  const rows = pageRows.length
    ? await client.order.findMany({
        where: { id: { in: pageRows.map((r) => r.id) } },
        select: listSelect,
      })
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const facts = await lineFacts(client, rows);
  const items = pageRows
    .map((p) => {
      const o = byId.get(p.id);
      return o ? adminSummaryDto(o, facts, p.signals as OrderSignal[], p.open_flags, at) : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const statusCounts: Record<string, number> = {};
  for (const r of statusRows) statusCounts[r.status] = r.n;
  const signalCounts: Record<string, number> = {};
  for (const r of signalRows) signalCounts[r.signal] = r.n;
  return {
    items,
    nextCursor: page.length > q.limit ? offsetCursor(offset + q.limit) : null,
    statusCounts,
    signalCounts,
  };
}

// ---- AORD-03 lifecycle ----------------------------------------------------------------------------------------------
/** AORD-03 (WF-091): live count per status (buyers' cart Drafts excluded), disputed count, the fixed rules (B-16). */
export async function getAdminOrderLifecycle(ctx: Ctx) {
  void ctx;
  const flags = await getFlags();
  // D12 (UX-5): a Pending Supplier Acceptance order past its deadline counts as Cancelled, as its rows show.
  const rows = await db().$queryRaw<{ status: string; n: number; disputed: number }[]>`
    SELECT s.status, count(*)::int AS n, count(*) FILTER (WHERE s.has_open_dispute)::int AS disputed
      FROM (SELECT CASE WHEN status = 'pending_supplier_acceptance' AND acceptance_deadline <= ${now()} THEN 'cancelled'
                        ELSE status::text END AS status, has_open_dispute
              FROM orders WHERE ${staffOrderScopeSql(null)}) s
     GROUP BY s.status`;
  const statusCounts: Record<string, number> = Object.fromEntries(
    ORDER_STATUSES.map((s) => [s, 0]),
  );
  let disputedCount = 0;
  for (const r of rows) {
    statusCounts[r.status] = r.n;
    disputedCount += r.disputed;
  }
  return {
    statusCounts,
    disputedCount,
    rules: {
      autoCancelDays: ORDER_ACCEPTANCE_DAYS as 5,
      autoConfirmDays: ORDER_AUTO_CONFIRM_DAYS as 7,
      clearanceDays: ORDER_CLEARANCE_DAYS as 3,
      editable: !!flags.FF_EDITABLE_ORDER_RULES,
    },
  };
}

// ---- AORD-02 detail -------------------------------------------------------------------------------------------------
const flagSelect = {
  id: true,
  orderFlagType: true,
  ruleId: true,
  details: true,
  reason: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
  resolutionNote: true,
  createdBy: { select: { id: true, name: true } },
  resolvedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.FlagHitSelect;
type FlagRow = Prisma.FlagHitGetPayload<{ select: typeof flagSelect }>;

/** components/schemas/OrderFlag */
export function orderFlagDto(f: FlagRow) {
  return {
    id: f.id,
    type: f.orderFlagType as OrderFlagType,
    source: f.ruleId || (f.details as { source?: unknown } | null)?.source === "rule" ? ("rule" as const) : ("staff" as const),
    note: f.reason,
    status: f.status === "open" ? ("open" as const) : ("cleared" as const),
    createdBy: staffRef(f.createdBy),
    createdAt: f.createdAt.toISOString(),
    clearedBy: staffRef(f.resolvedBy),
    clearedAt: iso(f.resolvedAt),
    clearNote: f.resolutionNote,
  };
}

const noteSelect = {
  id: true,
  body: true,
  authorRole: true,
  createdAt: true,
  author: { select: { id: true, name: true } },
} as const;

/** OrderDocument list of the order and its shipments (staff view: uploaders by name). */
async function orderDocuments(client: DbOrTx, o: OrderViewRow, flags: Flags) {
  const shipmentIds = o.shipments.map((s) => s.id);
  const docs = await client.document.findMany({
    where: orderDocumentsWhere(o.id, shipmentIds),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      ownerType: true,
      ownerId: true,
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
          memberships: {
            select: { companyKind: true, buyerCompanyId: true, supplierCompanyId: true },
          },
        },
      },
    },
  });
  const current = currentDocumentIds(docs);
  const shipmentPublic = new Map(o.shipments.map((s) => [s.id, s.publicId]));
  const supplierName = o.supplier.brandName?.trim() || o.supplier.legalName;
  return docs
    .filter((d) => d.fileObject)
    .map((d) => {
      const u = d.uploadedBy;
      const isBuyer = !!u?.memberships.some(
        (m) => m.companyKind === "buyer" && m.buyerCompanyId === o.buyerCompanyId,
      );
      const isSupplier = !!u?.memberships.some(
        (m) => m.companyKind === "supplier" && m.supplierCompanyId === o.supplierId,
      );
      const kind = isSupplier
        ? ("supplier" as const)
        : isBuyer
          ? ("buyer" as const)
          : u?.staffRoles.length
            ? ("staff" as const)
            : ("supplier" as const);
      return {
        id: d.id,
        kind: d.kind as never,
        label: d.label,
        fileName: d.fileName ?? d.fileObject!.originalName ?? "file",
        contentType: d.fileObject!.mime,
        sizeBytes: d.sizeBytes ?? d.fileObject!.sizeBytes,
        contentUrl: uploadContentPath(d.fileObject!.id),
        attachedTo: d.ownerType === "shipment" ? ("shipment" as const) : ("order" as const),
        shipmentId: d.ownerType === "shipment" ? (shipmentPublic.get(d.ownerId) ?? null) : null,
        uploadedBy: {
          kind,
          name: u?.name ?? "Former member",
          companyName: kind === "supplier" ? supplierName : null,
        },
        uploadedAt: d.createdAt.toISOString(),
        current: current.has(d.id),
        locked: flags.FF_ORDER_DOCUMENT_LOCKS ? d.locked : false,
      };
    });
}

/** The latest order-thread messages, read-only for staff (staff never post in it), oldest first. */
async function orderMessages(client: DbOrTx, orderId: string) {
  // order-access orderThreadMessagesWhere in SQL form (thread, not deleted, not internal); side via orderMessageSideSql.
  const rows = await client.$queryRaw<
    {
      id: string;
      body: string;
      side: string;
      sender_id: string | null;
      sender_name: string | null;
      files: string[];
      kind: string | null;
      created_at: Date;
    }[]
  >`
    SELECT * FROM (
      SELECT m.id::text AS id, m.body, ${orderMessageSideSql("m", "o")} AS side, m.sender_id::text AS sender_id,
             u.name AS sender_name, m.attachment_file_ids::text[] AS files, m.kind::text AS kind, m.created_at
        FROM messages m JOIN orders o ON o.id = m.thread_id LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.thread_type = 'order' AND m.thread_id = ${orderId}::uuid AND m.deleted_at IS NULL AND m.is_internal = false
       ORDER BY m.created_at DESC, m.id DESC LIMIT ${ADMIN_MESSAGES_MAX}) t
     ORDER BY created_at ASC, id ASC`;
  const files = await tradeAttachments(
    client,
    rows.flatMap((r) => r.files),
  );
  return rows.map((r) => {
    const side = r.side === "buyer" || r.side === "supplier" ? r.side : ("system" as const);
    return {
      id: r.id,
      body: r.body,
      side,
      kind: r.kind === "change_request" ? ("change_request" as const) : ("message" as const),
      sender: r.sender_id ? { id: r.sender_id, name: r.sender_name ?? "Former member" } : null,
      isMine: false,
      attachments: r.files
        .map((id) => files.get(id))
        .filter((x): x is NonNullable<typeof x> => !!x),
      createdAt: (r.created_at instanceof Date
        ? r.created_at
        : new Date(String(r.created_at))
      ).toISOString(),
    };
  });
}

/** components/schemas/AdminOrderActions for the caller (BR-GEN-10: the server decides what shows). */
function adminOrderActions(
  ctx: Ctx,
  o: Pick<OrderViewRow, "status" | "acceptanceDeadline" | "shipments">,
  flags: Flags,
  at: Date,
  lockedDocuments = 0,
) {
  const intervene = can(ctx.principal, "admin.orders.intervene");
  const hold = can(ctx.principal, "admin.orders.hold");
  const effective = effectiveOrderStatus(o.status, o.acceptanceDeadline, at);
  const live = effective === o.status; // D12: an overdue order takes only force status
  const row = (to: OrderStatus, action: string, key: string) => {
    const t = findTransition(orderMachine, o.status, to, action, flags);
    return !!t && t.actors.includes(key);
  };
  return {
    forceStatus: intervene,
    extendDeadline: intervene && live && o.status === "pending_supplier_acceptance",
    hold: hold && live && row("on_hold", "hold", "admin.orders.hold"),
    releaseHold: hold && o.status === "on_hold",
    cancel: intervene && live && row("cancelled", "cancel", "admin.orders.intervene"),
    unlockDocuments: intervene && flags.FF_ORDER_DOCUMENT_LOCKS === true && lockedDocuments > 0,
    addFlag: intervene,
    addNote: hold,
    reassignShipment: intervene && !!flags.FF_SHIPMENT_REASSIGN && o.shipments.length > 0,
  };
}

/**
 * The AdminOrderActions `hold` rule for one order, read fresh (ASHP-02 `actions.hold` on WF-098, T4-35b): the caller
 * holds admin.orders.hold, the order is not past its effective acceptance deadline (D12) and orderMachine has a `hold`
 * row from its status for that key.
 */
export async function adminOrderHoldAllowed(ctx: Ctx, orderId: string, flags: Flags, at: Date, client: DbOrTx = db()): Promise<boolean> {
  if (!can(ctx.principal, "admin.orders.hold")) return false;
  const o = await client.order.findUnique({ where: { id: orderId }, select: { status: true, acceptanceDeadline: true } });
  return !!o && adminOrderActions(ctx, { ...o, shipments: [] }, flags, at).hold;
}

/**
 * AORD-02 `linkedTickets` (T5-19): support tickets whose related record is this order (TKT-02 `related`), oldest first,
 * that the caller may read as staff (ticket-state `ticketReadVia`, the one rule), so every listed ticket opens.
 */
async function orderTicketRefs(client: DbOrTx, ctx: Ctx, orderId: string): Promise<{ id: string; status: TicketStatus }[]> {
  if (!can(ctx.principal, "support.tickets.view")) return [];
  const rows = await client.ticket.findMany({
    where: { relatedType: "order", relatedId: orderId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: ticketAccessSelect,
    take: 50,
  });
  const out: { id: string; status: TicketStatus }[] = [];
  for (const t of rows) if ((await ticketReadVia(client, ctx, t)) === "staff") out.push({ id: t.publicId, status: t.status as TicketStatus });
  return out;
}

/** AORD-02: components/schemas/AdminOrder. */
export async function getAdminOrder(ctx: Ctx, publicId: string) {
  const client = db();
  const access = await findAdminOrder(ctx, publicId, client);
  const flags = await getFlags();
  const at = now();
  const o = await client.order.findUniqueOrThrow({ where: { id: access.id }, select: listSelect });
  const { core, supplierRef, parts } = await orderDetailCore(client, ctx, o, at, "staff");
  // AORD-09 (B-85): "Unlock a Document" shows only while FF_ORDER_DOCUMENT_LOCKS is on and a CURRENT version is locked
  // (only current versions can be unlocked, deleted or replaced; superseded history stays locked).
  const lockedDocuments = flags.FF_ORDER_DOCUMENT_LOCKS
    ? await client.document.count({
        where: {
          AND: [
            orderDocumentsWhere(o.id, o.shipments.map((s) => s.id)),
            { locked: true },
            { OR: [{ supersededBy: { is: null } }, { supersededBy: { is: { deletedAt: { not: null } } } }] },
          ],
        },
      })
    : 0;
  const buyerInfo = await orderBuyerIdentity(client, "staff", o);
  const flagRows = await client.flagHit.findMany({
    where: { orderId: o.id, targetType: "order", orderFlagType: { not: null } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: flagSelect,
  });
  const notes = await client.tradeNote.findMany({
    where: { orderId: o.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: noteSelect,
  });
  return {
    ...core,
    buyer: {
      id: o.buyerCompany.publicId,
      companyName: o.buyerCompany.name,
      country: o.buyerCompany.country ?? null,
    },
    buyerInfo: buyerInfo ?? {
      company: {
        id: o.buyerCompany.publicId,
        name: o.buyerCompany.name,
        country: o.buyerCompany.country ?? null,
      },
      contact: null,
    },
    supplier: { ...supplierRef, status: o.supplier.status },
    payment: parts.payment,
    delivery: parts.delivery,
    shipments: parts.shipments,
    timeline: parts.timeline,
    documents: await orderDocuments(client, o, flags),
    flags: flagRows.map(orderFlagDto),
    notes: notes.map(tradeNoteDto),
    messages: await orderMessages(client, o.id),
    signals: await orderSignals(client, o.id, flags, at),
    linkedDisputes: await orderDisputeRefs(client, ctx, o),
    linkedTickets: await orderTicketRefs(client, ctx, o.id),
    actions: adminOrderActions(ctx, o, flags, at, lockedDocuments),
  };
}

// ---- AORD-04…08 interventions (order state service) ------------------------------------------------------------------
async function intervene(
  ctx: Ctx,
  publicId: string,
  fn: (t: TradeContext, orderId: string) => Promise<unknown>,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminOrder(ctx, publicId);
  const flags = await getFlags();
  await runTradeTransaction((t) => fn(t, row.id), { flags });
  return getAdminOrder(ctx, publicId);
}

/**
 * AORD-04 force status (BR-ORD-11): any status but the current one and On Hold; reason; before / after audit. C5-4 /
 * M5 CTO D4 (ADR-011 item 4): `assertForcedOrderStatus` also refuses Payment Cleared / Completed as target AND as source
 * (409), so Finance clearance (PAY-05) stays the only path into them (tests: finance-payments.api.test.ts).
 */
export function adminForceStatus(
  ctx: Ctx,
  publicId: string,
  input: { toStatus: OrderStatus; reason: string },
  meta: RequestMeta,
) {
  return intervene(ctx, publicId, (t, id) =>
    forceOrderStatus(t, id, staffCaller(ctx, "admin.orders.intervene", meta), {
      to: input.toStatus,
      reason: input.reason,
    }),
  );
}

/**
 * AORD-05 extend the acceptance deadline (BR-ORD-09). The order state service refuses a passed deadline (409, CTO
 * sign-off 2) and a new deadline not after now and the current one (422). With FF_ORDER_CHANGE_REQUESTS on (B-10) the
 * new deadline may be at most 14 days past the current one (422).
 */
export function adminExtendDeadline(
  ctx: Ctx,
  publicId: string,
  input: { newDeadline: string; reason: string },
  meta: RequestMeta,
) {
  const newDeadline = new Date(input.newDeadline);
  return intervene(ctx, publicId, async (t, id) => {
    let before: { acceptanceDeadline: Date | null; version: number } | null = null;
    if (t.flags.FF_ORDER_CHANGE_REQUESTS) {
      // Read before the service locks the row; a change in between shows up as a version jump below.
      before = await t.tx.order.findUnique({
        where: { id },
        select: { acceptanceDeadline: true, version: true },
      });
      const current = before?.acceptanceDeadline ?? null;
      if (current && newDeadline.getTime() > current.getTime() + MAX_EXTENSION_DAYS * DAY_MS) {
        throw validationFailed([
          {
            path: "newDeadline",
            code: "extension_too_long",
            message: `Extend by at most ${MAX_EXTENSION_DAYS} days.`,
          },
        ]);
      }
    }
    const order = await extendAcceptanceDeadline(
      t,
      id,
      staffCaller(ctx, "admin.orders.intervene", meta),
      { newDeadline, reason: input.reason },
    );
    if (before && order.version !== before.version + 1) throw concurrentUpdate();
  });
}

/** AORD-06 hold (BR-ORD-10): stores the prior status and reason. */
export function adminHoldOrder(
  ctx: Ctx,
  publicId: string,
  input: { reason: string },
  meta: RequestMeta,
) {
  return intervene(ctx, publicId, (t, id) =>
    holdOrder(t, id, staffCaller(ctx, "admin.orders.hold", meta), input),
  );
}

/** AORD-07 release to `on_hold_from_status` only (O5); a different `toStatus` is 409. */
export function adminReleaseOrder(
  ctx: Ctx,
  publicId: string,
  input: { reason: string; toStatus?: OrderStatus },
  meta: RequestMeta,
) {
  return intervene(ctx, publicId, (t, id) =>
    releaseOrder(t, id, staffCaller(ctx, "admin.orders.hold", meta), {
      reason: input.reason,
      target: input.toStatus ?? null,
    }),
  );
}

/** AORD-08 cancel before Processing (BR-ORD-08); the payment record of an accepted order stays `awaiting`. */
export function adminCancelOrder(
  ctx: Ctx,
  publicId: string,
  input: { reason: string },
  meta: RequestMeta,
) {
  return intervene(ctx, publicId, (t, id) =>
    cancelOrder(t, id, staffCaller(ctx, "admin.orders.intervene", meta), input),
  );
}

// ---- AORD-10 / AORD-13 flags, AORD-11 notes ----------------------------------------------------------------------------
const staffParty = (ctx: Ctx) => ({ kind: "staff" as const, userId: ctx.user.id, companyId: null });

/** Locks the order for a non-status write (serialises with the state service), 404 if it vanished. */
async function lockForNote(t: TradeContext, orderId: string) {
  const [o] = await lockOrders(t, [orderId]);
  if (!o || o.deletedAt) throw notFound("Order");
  return o;
}

/** AORD-10: one open manual flag per type per order (409 `already_exists`); derived types 422. */
export async function adminFlagOrder(
  ctx: Ctx,
  publicId: string,
  input: { type: OrderFlagType; note: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  if (!MANUAL_ORDER_FLAG_TYPES.includes(input.type)) {
    throw validationFailed([
      {
        path: "type",
        code: "derived_flag_type",
        message: "This flag is set automatically and can't be added by hand.",
      },
    ]);
  }
  const row = await findAdminOrder(ctx, publicId);
  const flags = await getFlags();
  return runTradeTransaction(
    async (t) => {
      const o = await lockForNote(t, row.id);
      // The one order-flag writer (order-flags.ts): open-type check, flag row, audit `order.flagged`, staff-only timeline.
      const id = await raiseOrderFlag(t, o, staffCaller(ctx, "admin.orders.intervene", meta), { type: input.type, note: input.note, source: "staff" });
      const f = await t.tx.flagHit.findUniqueOrThrow({ where: { id: id! }, select: flagSelect });
      return orderFlagDto(f);
    },
    { flags },
  );
}

/** AORD-13: clears an open flag of this order (404 another order's; 409 already cleared). */
export async function adminClearOrderFlag(
  ctx: Ctx,
  publicId: string,
  flagId: string,
  input: { note?: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminOrder(ctx, publicId);
  const flags = await getFlags();
  const note = input.note?.trim() || null;
  return runTradeTransaction(
    async (t) => {
      const o = await lockForNote(t, row.id);
      const f = await t.tx.flagHit.findFirst({
        where: { id: flagId, orderId: o.id, targetType: "order", orderFlagType: { not: null } },
        select: { id: true, status: true, orderFlagType: true },
      });
      if (!f) throw notFound("Flag");
      if (f.status !== "open") {
        throw conflict("invalid_state_transition", "This flag is already cleared.", {
          entity: "flag",
          currentStatus: "cleared",
          attemptedAction: "clear_flag",
        });
      }
      const { count } = await t.tx.flagHit.updateMany({
        where: { id: f.id, status: "open" },
        data: {
          status: "dismissed",
          resolvedById: ctx.user.id,
          resolvedAt: t.at,
          resolutionNote: note,
        },
      });
      if (count !== 1)
        throw conflict("invalid_state_transition", "This flag is already cleared.", {
          entity: "flag",
          currentStatus: "cleared",
          attemptedAction: "clear_flag",
        });
      await audit(t.tx, {
        actor: actorOf(ctx),
        action: "order.flag_cleared",
        entityType: "Order",
        entityId: o.id,
        entityPublicId: o.publicId,
        before: { flagId: f.id, flagStatus: "open" },
        after: { flagId: f.id, flagStatus: "cleared" },
        metadata: { type: f.orderFlagType, hasNote: note !== null },
        meta,
      });
      await writeOrderEvent(t, {
        orderId: o.id,
        kind: "flag_cleared",
        party: staffParty(ctx),
        visibility: "staff",
        note,
        metadata: { type: f.orderFlagType },
      });
      return orderFlagDto(
        await t.tx.flagHit.findUniqueOrThrow({ where: { id: f.id }, select: flagSelect }),
      );
    },
    { flags },
  );
}

/** AORD-11: staff-only ops note on the order (`trade_notes.order_id`, S5). */
export async function adminAddOrderNote(
  ctx: Ctx,
  publicId: string,
  input: { body: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await findAdminOrder(ctx, publicId);
  const flags = await getFlags();
  return runTradeTransaction(
    async (t) => {
      const o = await lockForNote(t, row.id);
      const body = input.body.trim();
      const n = await t.tx.tradeNote.create({
        data: { orderId: o.id, authorId: ctx.user.id, authorRole: ctx.staffRoles.join(","), body },
        select: noteSelect,
      });
      await audit(t.tx, {
        actor: actorOf(ctx),
        action: "order.note_added",
        entityType: "Order",
        entityId: o.id,
        entityPublicId: o.publicId,
        after: { noteId: n.id, length: body.length },
        meta,
      });
      // The note text lives in trade_notes; the timeline row only marks that one was added (staff-only).
      await writeOrderEvent(t, {
        orderId: o.id,
        kind: "staff_note",
        party: staffParty(ctx),
        visibility: "staff",
        metadata: { noteId: n.id },
      });
      return { note: tradeNoteDto(n) };
    },
    { flags },
  );
}

// ---- AORD-12 reassign (proposed, FF_SHIPMENT_REASSIGN) ----------------------------------------------------------------
/**
 * BR-SHP-11 (B-86): moves the shipment to another order of the same buyer company and supplier; statuses unchanged on
 * both orders; one audit row and one staff-only `shipment_reassigned` row on each order. The shipment must belong to
 * `orderId` (404); another pair → 422; FF_MULTI_SHIPMENT off and the target has a shipment → 409 `shipment_exists`.
 */
export async function adminReassignShipment(
  ctx: Ctx,
  publicId: string,
  shipmentPublicId: string,
  input: { targetOrderId: string; reason: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const source = await findAdminOrder(ctx, publicId);
  const shipment = await db().shipment.findFirst({
    where: { publicId: shipmentPublicId, orderId: source.id },
    select: { id: true },
  });
  if (!shipment) throw notFound("Shipment");
  if (input.targetOrderId === publicId) {
    throw validationFailed([
      { path: "targetOrderId", code: "same_order", message: "Choose another order." },
    ]);
  }
  const target = await db().order.findFirst({
    where: { publicId: input.targetOrderId },
    select: orderAccessSelect,
  });
  if (!target || !staffCanReadOrder(ctx, target)) {
    throw validationFailed([
      { path: "targetOrderId", code: "unknown_order", message: "Choose an existing order." },
    ]);
  }
  if (target.buyerCompanyId !== source.buyerCompanyId || target.supplierId !== source.supplierId) {
    throw validationFailed([
      {
        path: "targetOrderId",
        code: "other_parties",
        message: "Choose an order of the same buyer and supplier.",
      },
    ]);
  }
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const orders = await lockOrders(t, [source.id, target.id]);
      if (orders.length !== 2 || orders.some((o) => o.deletedAt)) throw notFound("Order");
      const [s] = await lockShipments(t, [shipment.id]);
      if (!s || s.orderId !== source.id) throw concurrentUpdate();
      if (!t.flags.FF_MULTI_SHIPMENT) {
        const existing = await t.tx.shipment.findFirst({
          where: { orderId: target.id },
          select: { publicId: true },
        });
        if (existing)
          throw conflict("shipment_exists", "The target order already has a shipment.", {
            shipmentId: existing.publicId,
          });
      }
      await t.tx.shipment.update({
        where: { id: s.id },
        data: { orderId: target.id, version: { increment: 1 } },
      });
      for (const [o, other, dir] of [
        [source, target, "from"],
        [target, source, "to"],
      ] as const) {
        await audit(t.tx, {
          actor: actorOf(ctx),
          action: "shipment.reassigned",
          entityType: "Shipment",
          entityId: s.id,
          entityPublicId: s.publicId,
          before: { orderId: source.publicId },
          after: { orderId: target.publicId },
          metadata: {
            reason: input.reason,
            side: dir,
            orderId: o.publicId,
            otherOrderId: other.publicId,
          },
          meta,
        });
        await writeOrderEvent(t, {
          orderId: o.id,
          shipmentId: s.id,
          kind: "shipment_reassigned",
          party: staffParty(ctx),
          visibility: "staff",
          note: input.reason,
          metadata: {
            shipmentId: s.publicId,
            fromOrderId: source.publicId,
            toOrderId: target.publicId,
          },
        });
      }
    },
    { flags },
  );
  return getAdminOrder(ctx, publicId);
}
