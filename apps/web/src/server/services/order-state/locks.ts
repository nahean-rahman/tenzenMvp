// ADR-010 item 3: row locks of the order state service. One global order for every trade and order path,
// RFQ → quotations → inquiry → order → shipment → payment (ascending id within each entity), checked by the SAME
// TradeLocks object as trade-state.ts, so a transaction that touches both modules can never lock out of order (a call
// out of order throws before it locks anything). Each lock re-reads the row under `SELECT … FOR UPDATE` (jobs:
// `FOR UPDATE SKIP LOCKED`); moves then assert the transition from that row and apply a status-guarded update.
//
// Immutable parents are read WITHOUT a lock before locking in order: `orders.quotation_id` → `quotations.rfq_id` for the
// accept path, `shipments.order_id` for shipment paths (FF_SHIPMENT_REASSIGN is off, so `order_id` never changes; every
// shipment path still re-checks it under the lock and answers 409 `concurrent_update` if it moved, B-86).
import { Prisma } from "@tenzen/db";
import type { DisputeStatus, OrderStatus, PaymentStatus, SettlementStatus, ShipmentStatus } from "@tenzen/shared";
import { concurrentUpdate, lockRfqs, type LockedRfq, type LockOptions, type TradeContext } from "../trade-state";

export interface LockedOrder {
  id: string;
  publicId: string;
  status: OrderStatus;
  buyerCompanyId: string;
  supplierId: string;
  quotationId: string | null;
  inquiryId: string | null;
  totalMinor: bigint;
  currency: string;
  version: number;
  acceptanceDeadline: Date | null;
  onHoldFromStatus: OrderStatus | null;
  hasOpenDispute: boolean;
  deletedAt: Date | null;
  submittedAt: Date | null;
  acceptedAt: Date | null;
  processingStartedAt: Date | null;
  readyAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  autoConfirmDueAt: Date | null;
  deliveryConfirmedAt: Date | null;
  clearedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  rejectedAt: Date | null;
  rejectReason: string | null;
  cancelReason: string | null;
}

export interface LockedShipment {
  id: string;
  publicId: string;
  orderId: string;
  status: ShipmentStatus;
  trackingNumber: string | null;
  version: number;
  deliveredAt: Date | null;
}

export interface LockedPayment {
  id: string;
  orderId: string;
  status: PaymentStatus;
  createdReason: "order_accepted" | "instalment" | "finance_manual";
  /** M5 (ADR-011 items 2–4): the columns the Finance moves read under the lock. Optional for rows created in-transaction. */
  amountMinor?: bigint;
  receivedAmountMinor?: bigint;
  refundedAmountMinor?: bigint;
  currency?: string;
  clearanceEligibleAt?: Date | null;
  receivedAt?: Date | null;
  onHoldFromStatus?: PaymentStatus | null;
  holdSource?: "finance" | "dispute" | null;
  refundDisputeId?: string | null;
  /** D-31 B-97 (PAY-11): Finance closed the row of a cancelled / rejected order. */
  closedAt?: Date | null;
  version?: number;
}

/** A dispute locked in this transaction (ADR-011 item 1: after the order and its payments, before settlements). */
export interface LockedDispute {
  id: string;
  publicId: string;
  orderId: string;
  status: DisputeStatus;
  openedByKind: "buyer" | "supplier";
  ownerId: string | null;
  infoRequestedFrom: "buyer" | "supplier" | null;
  resolvedAt: Date | null;
  escalatedAt: Date | null;
  version: number;
}

/** A settlement locked in this transaction (ADR-011 item 1: always last). */
export interface LockedSettlement {
  id: string;
  publicId: string;
  supplierId: string;
  status: SettlementStatus;
  currency: string;
  netMinor: bigint;
  netUsdMinor: bigint;
  requiresSecondApproval: boolean;
  firstApprovedById: string | null;
  secondApprovedById: string | null;
  createdById: string | null;
  retryCount: number;
  version: number;
}

const asDate = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));
const lockClause = (o: LockOptions) => (o.skipLocked ? Prisma.sql`FOR UPDATE SKIP LOCKED` : Prisma.sql`FOR UPDATE`);

const ORDER_COLUMNS = Prisma.sql`
  id::text AS id, public_id, status::text AS status, buyer_company_id::text AS buyer_company_id,
  supplier_id::text AS supplier_id, quotation_id::text AS quotation_id, inquiry_id::text AS inquiry_id,
  total_minor, currency, version, acceptance_deadline, on_hold_from_status::text AS on_hold_from_status,
  has_open_dispute, deleted_at, submitted_at, accepted_at, processing_started_at, ready_at, shipped_at, delivered_at,
  auto_confirm_due_at, delivery_confirmed_at, cleared_at, completed_at, cancelled_at, rejected_at, reject_reason,
  cancel_reason`;

function toOrder(r: Record<string, unknown>): LockedOrder {
  return {
    id: String(r.id),
    publicId: String(r.public_id),
    status: r.status as OrderStatus,
    buyerCompanyId: String(r.buyer_company_id),
    supplierId: String(r.supplier_id),
    quotationId: (r.quotation_id as string | null) ?? null,
    inquiryId: (r.inquiry_id as string | null) ?? null,
    totalMinor: BigInt(r.total_minor as bigint | number | string),
    currency: String(r.currency),
    version: Number(r.version),
    acceptanceDeadline: asDate(r.acceptance_deadline),
    onHoldFromStatus: (r.on_hold_from_status as OrderStatus | null) ?? null,
    hasOpenDispute: r.has_open_dispute === true,
    deletedAt: asDate(r.deleted_at),
    submittedAt: asDate(r.submitted_at),
    acceptedAt: asDate(r.accepted_at),
    processingStartedAt: asDate(r.processing_started_at),
    readyAt: asDate(r.ready_at),
    shippedAt: asDate(r.shipped_at),
    deliveredAt: asDate(r.delivered_at),
    autoConfirmDueAt: asDate(r.auto_confirm_due_at),
    deliveryConfirmedAt: asDate(r.delivery_confirmed_at),
    clearedAt: asDate(r.cleared_at),
    completedAt: asDate(r.completed_at),
    cancelledAt: asDate(r.cancelled_at),
    rejectedAt: asDate(r.rejected_at),
    rejectReason: (r.reject_reason as string | null) ?? null,
    cancelReason: (r.cancel_reason as string | null) ?? null,
  };
}

/** Locks orders (ascending id); after any RFQ / quotation / inquiry lock, before shipments and payments. */
export async function lockOrders(t: TradeContext, ids: readonly string[], o: LockOptions = {}): Promise<LockedOrder[]> {
  const sorted = t.locks.plan("order", ids);
  if (!sorted.length) return [];
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT ${ORDER_COLUMNS} FROM orders WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${lockClause(o)}`;
  const out = rows.map(toOrder);
  t.locks.record("order", out, sorted);
  return out;
}

/** Locks shipments (ascending id); after the order lock. */
export async function lockShipments(t: TradeContext, ids: readonly string[], o: LockOptions = {}): Promise<LockedShipment[]> {
  const sorted = t.locks.plan("shipment", ids);
  if (!sorted.length) return [];
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT id::text AS id, public_id, order_id::text AS order_id, status::text AS status, tracking_number, version,
           delivered_at
      FROM shipments WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${lockClause(o)}`;
  const out = rows.map(
    (r): LockedShipment => ({
      id: String(r.id),
      publicId: String(r.public_id),
      orderId: String(r.order_id),
      status: r.status as ShipmentStatus,
      trackingNumber: (r.tracking_number as string | null) ?? null,
      version: Number(r.version),
      deliveredAt: asDate(r.delivered_at),
    }),
  );
  t.locks.record("shipment", out, sorted);
  return out;
}

/** Locks payment tracking records (ascending id); always last. */
export async function lockPayments(t: TradeContext, ids: readonly string[], o: LockOptions = {}): Promise<LockedPayment[]> {
  const sorted = t.locks.plan("payment", ids);
  if (!sorted.length) return [];
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT id::text AS id, order_id::text AS order_id, status::text AS status, created_reason::text AS created_reason,
           amount_minor, received_amount_minor, refunded_amount_minor, currency, clearance_eligible_at, received_at,
           on_hold_from_status::text AS on_hold_from_status, hold_source::text AS hold_source,
           refund_dispute_id::text AS refund_dispute_id, closed_at, version
      FROM payments WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${lockClause(o)}`;
  const out = rows.map(
    (r): LockedPayment => ({
      id: String(r.id),
      orderId: String(r.order_id),
      status: r.status as PaymentStatus,
      createdReason: r.created_reason as LockedPayment["createdReason"],
      amountMinor: BigInt(r.amount_minor as bigint | number | string),
      receivedAmountMinor: BigInt(r.received_amount_minor as bigint | number | string),
      refundedAmountMinor: BigInt(r.refunded_amount_minor as bigint | number | string),
      currency: String(r.currency),
      clearanceEligibleAt: asDate(r.clearance_eligible_at),
      receivedAt: asDate(r.received_at),
      onHoldFromStatus: (r.on_hold_from_status as PaymentStatus | null) ?? null,
      holdSource: (r.hold_source as "finance" | "dispute" | null) ?? null,
      refundDisputeId: (r.refund_dispute_id as string | null) ?? null,
      closedAt: asDate(r.closed_at),
      version: Number(r.version),
    }),
  );
  t.locks.record("payment", out, sorted);
  return out;
}

/** Locks disputes (ascending id); after the order and its payments (ADR-011 item 1). */
export async function lockDisputes(t: TradeContext, ids: readonly string[], o: LockOptions = {}): Promise<LockedDispute[]> {
  const sorted = t.locks.plan("dispute", ids);
  if (!sorted.length) return [];
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT id::text AS id, public_id, order_id::text AS order_id, status::text AS status,
           opened_by_kind::text AS opened_by_kind, owner_id::text AS owner_id,
           info_requested_from::text AS info_requested_from, resolved_at, escalated_at, version
      FROM disputes WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${lockClause(o)}`;
  const out = rows.map(toDispute);
  t.locks.record("dispute", out, sorted);
  return out;
}

function toDispute(r: Record<string, unknown>): LockedDispute {
  return {
    id: String(r.id),
    publicId: String(r.public_id),
    orderId: String(r.order_id),
    status: r.status as DisputeStatus,
    openedByKind: r.opened_by_kind as "buyer" | "supplier",
    ownerId: (r.owner_id as string | null) ?? null,
    infoRequestedFrom: (r.info_requested_from as "buyer" | "supplier" | null) ?? null,
    resolvedAt: asDate(r.resolved_at),
    escalatedAt: asDate(r.escalated_at),
    version: Number(r.version),
  };
}

/**
 * CRON-08 candidates (ADR-010 item 7 pattern): ids of disputes Resolved at or before `resolvedBefore`, after `afterId`,
 * ascending, at most `limit`. Not locked: the lock order is order → payment → dispute, so the job then calls
 * `lockDisputeGraphs(t, ids, { skipLocked: true })` in its batch transaction and re-checks each status under the lock.
 */
export async function dueResolvedDisputeIds(
  t: TradeContext,
  o: { resolvedBefore: Date; afterId?: string | null; limit: number },
): Promise<string[]> {
  const after = o.afterId ? Prisma.sql`AND id > ${o.afterId}::uuid` : Prisma.empty;
  const rows = await t.tx.$queryRaw<{ id: string }[]>`
    SELECT id::text AS id FROM disputes
     WHERE status = 'resolved' AND resolved_at <= ${o.resolvedBefore} ${after}
     ORDER BY id LIMIT ${o.limit}`;
  return rows.map((r) => r.id);
}

export interface DisputeGraph {
  order: LockedOrder;
  payments: LockedPayment[];
  dispute: LockedDispute;
}

/**
 * ADR-011 item 1: dispute paths lock the order(s), then their payments, then the dispute(s), ascending id within each
 * entity; the immutable parent `disputes.order_id` is read without a lock first. Jobs pass `skipLocked` (rows another
 * request holds are left for the next run). Returns one graph per dispute that was locked with its order.
 */
export async function lockDisputeGraphs(t: TradeContext, disputeIds: readonly string[], o: LockOptions = {}): Promise<DisputeGraph[]> {
  if (!disputeIds.length) return [];
  const parents = await t.tx.dispute.findMany({ where: { id: { in: [...disputeIds] } }, select: { id: true, orderId: true } });
  const orders = await lockOrders(t, [...new Set(parents.map((p) => p.orderId))], o);
  const orderIds = orders.map((x) => x.id);
  const paymentIds = orderIds.length
    ? (await t.tx.payment.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })).map((p) => p.id)
    : [];
  const payments = await lockPayments(t, paymentIds, o);
  const lockable = parents.filter((p) => orderIds.includes(p.orderId)).map((p) => p.id);
  const disputes = await lockDisputes(t, lockable, o);
  return disputes.map((dispute) => ({
    dispute,
    order: orders.find((x) => x.id === dispute.orderId)!,
    payments: payments.filter((p) => p.orderId === dispute.orderId),
  }));
}

/** One dispute's graph (order → payments → dispute); null when the dispute does not exist. */
export async function lockDisputeGraph(t: TradeContext, disputeId: string): Promise<DisputeGraph | null> {
  return (await lockDisputeGraphs(t, [disputeId]))[0] ?? null;
}

/** Locks settlements (ascending id); always last (ADR-011 item 1). */
export async function lockSettlements(t: TradeContext, ids: readonly string[], o: LockOptions = {}): Promise<LockedSettlement[]> {
  const sorted = t.locks.plan("settlement", ids);
  if (!sorted.length) return [];
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT id::text AS id, public_id, supplier_id::text AS supplier_id, status::text AS status, currency, net_minor,
           net_usd_minor, requires_second_approval, first_approved_by_id::text AS first_approved_by_id,
           second_approved_by_id::text AS second_approved_by_id, created_by_id::text AS created_by_id, retry_count, version
      FROM settlements WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${lockClause(o)}`;
  const out = rows.map(
    (r): LockedSettlement => ({
      id: String(r.id),
      publicId: String(r.public_id),
      supplierId: String(r.supplier_id),
      status: r.status as SettlementStatus,
      currency: String(r.currency),
      netMinor: BigInt(r.net_minor as bigint | number | string),
      netUsdMinor: BigInt(r.net_usd_minor as bigint | number | string),
      requiresSecondApproval: r.requires_second_approval === true,
      firstApprovedById: (r.first_approved_by_id as string | null) ?? null,
      secondApprovedById: (r.second_approved_by_id as string | null) ?? null,
      createdById: (r.created_by_id as string | null) ?? null,
      retryCount: Number(r.retry_count),
      version: Number(r.version),
    }),
  );
  t.locks.record("settlement", out, sorted);
  return out;
}

/**
 * ADR-011 items 1 and 5: a settlement path locks the included payments (ascending; their orders are not needed: payment
 * moves on settlement never move an order while FF_COMPLETE_ON_SETTLEMENT is off) and then the settlement. With
 * `orders: true` (FF_COMPLETE_ON_SETTLEMENT on, STL-05) the payments' orders are locked first. `settlement_items.payment_id`
 * is read without a lock (immutable once created). Null when the settlement does not exist.
 */
export async function lockSettlementGraph(
  t: TradeContext,
  settlementId: string,
  want: { orders?: boolean } = {},
): Promise<{ orders: LockedOrder[]; payments: LockedPayment[]; settlement: LockedSettlement } | null> {
  const items = await t.tx.settlementItem.findMany({ where: { settlementId }, select: { paymentId: true, orderId: true } });
  const exists = items.length > 0 || (await t.tx.settlement.count({ where: { id: settlementId } })) > 0;
  if (!exists) return null;
  const orders = want.orders ? await lockOrders(t, [...new Set(items.map((i) => i.orderId))]) : [];
  const payments = await lockPayments(t, items.map((i) => i.paymentId).filter((x): x is string => x !== null));
  const settlement = (await lockSettlements(t, [settlementId]))[0];
  if (!settlement) return null;
  return { orders, payments, settlement };
}

/** The locked copy this transaction holds (moves only work on it). */
export const heldOrder = (t: TradeContext, id: string) => t.locks.get("order", id) as LockedOrder | undefined;
export const heldShipment = (t: TradeContext, id: string) => t.locks.get("shipment", id) as LockedShipment | undefined;
export const heldPayment = (t: TradeContext, id: string) => t.locks.get("payment", id) as LockedPayment | undefined;
export const heldDispute = (t: TradeContext, id: string) => t.locks.get("dispute", id) as LockedDispute | undefined;
export const heldSettlement = (t: TradeContext, id: string) => t.locks.get("settlement", id) as LockedSettlement | undefined;

export interface OrderGraphWant {
  /** Lock the RFQ the order's quotation came from (SORD-03 accept: always, so the D11 side effect is race-free). */
  rfq?: boolean;
  /** Lock the order's shipments (confirm delivery, Ops paths). */
  shipments?: boolean;
  /** Lock the order's payment tracking records (accept, confirm delivery). */
  payments?: boolean;
}

export interface OrderGraph {
  rfq: LockedRfq | null;
  order: LockedOrder;
  shipments: LockedShipment[];
  payments: LockedPayment[];
}

/**
 * Locks an order and, on request, its RFQ (first), its shipments and its payments (after), in the global order. The
 * shipment and payment ids are read without a lock after the order lock: every path that inserts one holds the order
 * lock, so the set cannot change underneath. Null when the order does not exist.
 */
export async function lockOrderGraph(t: TradeContext, orderId: string, want: OrderGraphWant = {}): Promise<OrderGraph | null> {
  let rfq: LockedRfq | null = null;
  if (want.rfq) {
    const parents = await t.tx.order.findUnique({ where: { id: orderId }, select: { quotation: { select: { rfqId: true } } } });
    if (!parents) return null;
    const rfqId = parents.quotation?.rfqId ?? null;
    rfq = rfqId ? ((await lockRfqs(t, [rfqId]))[0] ?? null) : null;
  }
  const order = (await lockOrders(t, [orderId]))[0];
  if (!order) return null;
  const shipments = want.shipments
    ? await lockShipments(t, (await t.tx.shipment.findMany({ where: { orderId }, select: { id: true } })).map((s) => s.id))
    : [];
  const payments = want.payments
    ? await lockPayments(t, (await t.tx.payment.findMany({ where: { orderId }, select: { id: true } })).map((p) => p.id))
    : [];
  return { rfq, order, shipments, payments };
}

/**
 * Shipment paths (SSHP-04/05/06, ASHP-05): reads `shipments.order_id` without a lock, then locks the order and the
 * shipment (and, on request, the payments). A shipment that moved to another order meanwhile (B-86) → 409
 * `concurrent_update`. Null when the shipment does not exist.
 */
export async function lockShipmentGraph(
  t: TradeContext,
  shipmentId: string,
  want: { payments?: boolean } = {},
): Promise<{ order: LockedOrder; shipment: LockedShipment; payments: LockedPayment[] } | null> {
  const parent = await t.tx.shipment.findUnique({ where: { id: shipmentId }, select: { orderId: true } });
  if (!parent) return null;
  const order = (await lockOrders(t, [parent.orderId]))[0];
  if (!order) return null;
  const shipment = (await lockShipments(t, [shipmentId]))[0];
  if (!shipment) return null;
  if (shipment.orderId !== order.id) throw concurrentUpdate();
  const payments = want.payments
    ? await lockPayments(t, (await t.tx.payment.findMany({ where: { orderId: order.id }, select: { id: true } })).map((p) => p.id))
    : [];
  return { order, shipment, payments };
}

/**
 * Jobs (ADR-010 item 7): selects AND locks one batch of due orders in a single statement under the transaction's
 * `SET LOCAL` budget (no candidate read outside a transaction, the Perf S7 lesson), `FOR UPDATE SKIP LOCKED`, after
 * `afterId`, ascending id. `auto_cancel`: Pending Supplier Acceptance with `acceptance_deadline ≤ at` (CRON-04);
 * `auto_confirm`: Delivered, unconfirmed, no open dispute, `auto_confirm_due_at ≤ at` (CRON-05). On Hold orders are
 * never selected (B-88 off). Rows another request holds are skipped and taken on the next run.
 */
export async function lockDueOrders(
  t: TradeContext,
  job: "auto_cancel" | "auto_confirm",
  o: { afterId?: string | null; limit: number },
): Promise<LockedOrder[]> {
  const after = o.afterId ? Prisma.sql`AND id > ${o.afterId}::uuid` : Prisma.empty;
  const due =
    job === "auto_cancel"
      ? Prisma.sql`status = 'pending_supplier_acceptance' AND acceptance_deadline <= ${t.at}`
      : Prisma.sql`status = 'delivered' AND delivery_confirmed_at IS NULL AND has_open_dispute = false AND auto_confirm_due_at <= ${t.at}`;
  t.locks.plan("order", []);
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT ${ORDER_COLUMNS} FROM orders
     WHERE ${due} AND deleted_at IS NULL ${after}
     ORDER BY id LIMIT ${o.limit} FOR UPDATE SKIP LOCKED`;
  const out = rows.map(toOrder);
  t.locks.record("order", out, out.map((r) => r.id));
  return out;
}
