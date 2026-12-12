// ADR-010 items 2, 4 and 6: the status change primitives of orders, shipments and payments. They are the ONLY code that
// writes `orders.status`, `shipments.status` or `payments.status`. Each one:
//   1. works only on a row locked in this transaction (TradeLocks);
//   2. refuses a write a deadline already decided (D12: an order past its acceptance deadline is effectively
//      `cancelled`, so any move but the job's own cancel is 409 with `details.effectiveStatus`);
//   3. finds the machine row (from, to, action) with the request's flags (flagged / `unlessFlag` rows) → else 409, and
//      checks the caller's permission key is an actor of that row (CTO D2) → else 403, writing nothing;
//   4. writes exactly one audit row through transition() (BR-GEN-06) and, for orders and shipments, one `order_events`
//      row (D8), in the same transaction;
//   5. applies a status-guarded update (`WHERE id AND status = from`, count must be 1) that bumps the ADR-005 version.
import {
  ORDER_AUTO_CONFIRM_DAYS,
  ORDER_STEP_ACTIONS,
  InvalidTransitionError,
  addOrderDays,
  assertTransitionBy,
  effectiveOrderStatus,
  orderMachine,
  orderStatusForShipments,
  orderStepsTo,
  paymentMachine,
  shipmentMachine,
  type OrderStatus,
  type PaymentStatus,
  type ShipmentStatus,
} from "@tenzen/shared";
import { transition } from "../../audit";
import { conflict } from "../../http/errors";
import { assertOrderWriteAllowed } from "../order-access";
import type { TradeContext } from "../trade-state";
import { writeOrderEvent, type OrderCaller } from "./events";
import { heldOrder, heldPayment, heldShipment, type LockedOrder, type LockedPayment, type LockedShipment } from "./locks";

/**
 * BR-IMP-02 / ADR-010 item 9: a "view as" session never writes. The route refuses first; the service re-checks through
 * order-access (T4-10), which owns the rule.
 */
export function assertWritable(caller: OrderCaller): void {
  assertOrderWriteAllowed(caller);
}

/**
 * B-88 / BR-ORD-35 (proposed, FF_HOLD_PAUSES_TIMERS on; ADR-010 item 11): a buyer or supplier write on an On Hold order
 * is 409 `order_on_hold` (instead of the off-behaviour `invalid_state_transition`), before anything is written. Staff
 * (release, force status, notes) and the system are not refused. Order messages stay open, so the thread does not call
 * this. Flag off → no-op.
 */
export function assertOrderNotHeld(
  t: Pick<TradeContext, "flags">,
  order: { status: string },
  caller: Pick<OrderCaller, "party">,
  attemptedAction: string,
): void {
  if (t.flags.FF_HOLD_PAUSES_TIMERS !== true || order.status !== "on_hold") return;
  if (caller.party.kind !== "buyer" && caller.party.kind !== "supplier") return;
  throw conflict("order_on_hold", "This order is on hold. Tenzen Operations must release it before it can change.", {
    entity: "order",
    currentStatus: "on_hold",
    attemptedAction,
  });
}

/**
 * Columns stamped when an order ENTERS a status, each only while still null (so a release or a force status never
 * rewrites a fact; ADR-010 item 4). Entering Delivered also sets the CRON-05 due date (item 6).
 */
export function entryStamps(order: LockedOrder, to: OrderStatus, at: Date): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  const stamp = (key: keyof LockedOrder) => {
    if (order[key] === null) d[key] = at;
  };
  switch (to) {
    case "accepted":
      stamp("acceptedAt");
      break;
    case "processing":
      stamp("processingStartedAt");
      break;
    case "ready_for_shipment":
      stamp("readyAt");
      break;
    case "shipped":
      stamp("shippedAt");
      break;
    case "delivered":
      if (order.deliveredAt === null) {
        d.deliveredAt = at;
        d.autoConfirmDueAt = addOrderDays(at, ORDER_AUTO_CONFIRM_DAYS);
      }
      break;
    case "payment_cleared":
      stamp("clearedAt");
      break;
    case "completed":
      stamp("completedAt");
      break;
    case "cancelled":
      stamp("cancelledAt");
      break;
    case "rejected":
      stamp("rejectedAt");
      break;
    default:
      break;
  }
  return d;
}

/** Hold columns for a move into or out of On Hold (CHECKs orders_on_hold_ck / orders_on_hold_time_ck). */
export function holdColumns(from: OrderStatus, to: OrderStatus, at: Date): Record<string, unknown> {
  if (to === "on_hold") return { onHoldFromStatus: from, onHoldAt: at };
  if (from === "on_hold") return { onHoldFromStatus: null, onHoldAt: null, onHoldReason: null };
  return {};
}

/** Applies the written columns to the locked copy so later steps in the transaction see them. */
function applyToLocked(order: LockedOrder, data: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(data)) {
    if (k in order && (v === null || v instanceof Date || typeof v === "string" || typeof v === "boolean")) {
      (order as unknown as Record<string, unknown>)[k] = v;
    }
  }
}

export interface OrderMoveInput {
  to: OrderStatus;
  action: string;
  caller: OrderCaller;
  /** Extra columns in the same guarded update (reasons, actor ids, deadlines, …). */
  data?: Record<string, unknown>;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  /** Audit metadata (triggeredBy, job, shipmentEventId, …). */
  metadata?: Record<string, unknown>;
  /** Timeline note (reasons; staff notes are shown only to staff by the read side). */
  note?: string | null;
  shipmentId?: string | null;
  /** Timeline metadata (public IDs and shipment statuses only). */
  eventMetadata?: Record<string, unknown>;
  /** The job's own cancel of an overdue order (CRON-04): legal on a row time already ended. */
  allowTimeEnded?: boolean;
}

/** One order status change (items 2, 4, 5, 6). Returns the audit action written. */
export async function moveOrder(t: TradeContext, row: LockedOrder, m: OrderMoveInput): Promise<string> {
  assertWritable(m.caller);
  const order = heldOrder(t, row.id);
  if (!order) throw new Error(`order-state: order ${row.id} must be locked in this transaction before it moves`);
  const from = order.status;
  assertOrderNotHeld(t, order, m.caller, m.action);
  const effective = effectiveOrderStatus(from, order.acceptanceDeadline, t.at);
  if (effective !== from && !m.allowTimeEnded) throw new InvalidTransitionError("order", from, m.to, m.action, effective);
  assertTransitionBy(orderMachine, from, m.to, m.action, m.caller.by, t.flags);
  const action = await transition(t.tx, {
    entity: "order",
    entityId: order.id,
    entityPublicId: order.publicId,
    from,
    to: m.to,
    action: m.action as never,
    actor: m.caller.audit,
    before: m.before,
    after: m.after,
    metadata: m.metadata,
    meta: m.caller.meta,
    flags: t.flags,
  });
  const data = {
    ...entryStamps(order, m.to, t.at),
    ...holdColumns(from, m.to, t.at),
    ...m.data,
    status: m.to,
    statusChangedAt: t.at,
    version: { increment: 1 },
  };
  const { count } = await t.tx.order.updateMany({ where: { id: order.id, status: from }, data: data as never });
  if (count !== 1) throw new InvalidTransitionError("order", from, m.to, m.action);
  await writeOrderEvent(t, {
    orderId: order.id,
    shipmentId: m.shipmentId ?? null,
    kind: "status_changed",
    fromStatus: from,
    toStatus: m.to,
    party: m.caller.party,
    note: m.note ?? null,
    metadata: { action: m.action, ...(m.eventMetadata ?? {}) },
  });
  applyToLocked(order, { ...data, status: m.to } as Record<string, unknown>);
  order.version += 1;
  if (row !== order) Object.assign(row, order);
  return action;
}

export interface ShipmentMoveInput {
  to: ShipmentStatus;
  action: string;
  caller: OrderCaller;
  /** When the event happened (SSHP-05 `occurredAt`); defaults to the request clock. */
  occurredAt?: Date;
  location?: string | null;
  note?: string | null;
  data?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

const EVENT_SOURCE = { buyer: "system", supplier: "supplier", staff: "admin", system: "system" } as const;

/**
 * One shipment status change: machine row + actor, one audit row, the guarded update, the `shipment_events` row
 * (BR-SHP-07) and the order timeline entry `shipment_status`. Same status → 409. Returns the shipment event id.
 */
export async function moveShipment(t: TradeContext, row: LockedShipment, m: ShipmentMoveInput): Promise<string> {
  assertWritable(m.caller);
  const shipment = heldShipment(t, row.id);
  if (!shipment) throw new Error(`order-state: shipment ${row.id} must be locked in this transaction before it moves`);
  const from = shipment.status;
  if (from === m.to) throw new InvalidTransitionError("shipment", from, m.to, m.action);
  assertTransitionBy(shipmentMachine, from, m.to, m.action, m.caller.by, t.flags);
  await transition(t.tx, {
    entity: "shipment",
    entityId: shipment.id,
    entityPublicId: shipment.publicId,
    from,
    to: m.to,
    action: m.action as never,
    actor: m.caller.audit,
    metadata: m.metadata,
    meta: m.caller.meta,
    flags: t.flags,
  });
  const data: Record<string, unknown> = { ...m.data, status: m.to, version: { increment: 1 } };
  if (m.to === "delivered" && shipment.deliveredAt === null) data.deliveredAt = m.occurredAt ?? t.at;
  const { count } = await t.tx.shipment.updateMany({ where: { id: shipment.id, status: from }, data: data as never });
  if (count !== 1) throw new InvalidTransitionError("shipment", from, m.to, m.action);
  const ev = await t.tx.shipmentEvent.create({
    data: {
      shipmentId: shipment.id,
      status: m.to,
      location: m.location ?? null,
      occurredAt: m.occurredAt ?? t.at,
      note: m.note ?? null,
      source: EVENT_SOURCE[m.caller.party.kind],
      createdById: m.caller.party.userId,
    },
    select: { id: true },
  });
  await writeOrderEvent(t, {
    orderId: shipment.orderId,
    shipmentId: shipment.id,
    kind: "shipment_status",
    party: m.caller.party,
    metadata: { shipmentId: shipment.publicId, fromShipmentStatus: from, shipmentStatus: m.to },
  });
  shipment.status = m.to;
  shipment.version += 1;
  if (data.deliveredAt instanceof Date) shipment.deliveredAt = data.deliveredAt;
  if (row !== shipment) Object.assign(row, shipment);
  return ev.id;
}

/**
 * BR-ORD-13 with stepping (ADR-010 item 4, S3, CTO D4): the order follows its shipments to
 * `orderStatusForShipments(…)` (BR-SHP-12, B-87: the least advanced of the order's shipments; with one shipment exactly
 * `orderStatusForShipment(shipment.status)`) through EVERY lifecycle status in between, each step its own machine row
 * (`ship`, `in_transit`, `deliver`), the triggering actor, one audit row and one `order_events` row. No counterpart,
 * equal or behind (after a force status) → unchanged; order in a side state (on hold, cancelled, rejected) → 409 for
 * the whole request. Returns the statuses entered.
 */
export async function followShipment(
  t: TradeContext,
  order: LockedOrder,
  shipment: LockedShipment,
  caller: OrderCaller,
  o: { shipmentEventId?: string; metadata?: Record<string, unknown> } = {},
): Promise<OrderStatus[]> {
  // Every shipment of the order, read under the order lock (each shipment write locks its order first), with the
  // moving shipment's new status.
  const siblings = await t.tx.shipment.findMany({ where: { orderId: order.id }, select: { id: true, status: true } });
  const target = orderStatusForShipments([
    shipment.status,
    ...siblings.filter((s) => s.id !== shipment.id).map((s) => s.status as ShipmentStatus),
  ]);
  const steps = orderStepsTo(order.status, target);
  if (steps === null) throw new InvalidTransitionError("order", order.status, target ?? order.status, "follow_shipment");
  for (const to of steps) {
    const action = ORDER_STEP_ACTIONS[to];
    if (!action) throw new InvalidTransitionError("order", order.status, to, "follow_shipment");
    await moveOrder(t, order, {
      to,
      action,
      caller,
      shipmentId: shipment.id,
      metadata: { ...(o.metadata ?? {}), shipmentId: shipment.publicId, shipmentStatus: shipment.status, ...(o.shipmentEventId ? { shipmentEventId: o.shipmentEventId } : {}) },
      eventMetadata: { shipmentId: shipment.publicId, shipmentStatus: shipment.status },
    });
  }
  return steps;
}

export interface PaymentMoveInput {
  to: PaymentStatus;
  action: string;
  caller: OrderCaller;
  data?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  /** The order's public id for the timeline entry. */
  orderPublicId: string;
}

/** One payment tracking status change (D-24: tracking only, no money moves) with its audit and timeline rows. */
export async function movePayment(t: TradeContext, row: LockedPayment, m: PaymentMoveInput): Promise<string> {
  assertWritable(m.caller);
  const payment = heldPayment(t, row.id);
  if (!payment) throw new Error(`order-state: payment ${row.id} must be locked in this transaction before it moves`);
  const from = payment.status;
  assertTransitionBy(paymentMachine, from, m.to, m.action, m.caller.by, t.flags);
  const action = await transition(t.tx, {
    entity: "payment",
    entityId: payment.id,
    from,
    to: m.to,
    action: m.action as never,
    actor: m.caller.audit,
    metadata: { orderId: m.orderPublicId, ...(m.metadata ?? {}) },
    meta: m.caller.meta,
    flags: t.flags,
  });
  const { count } = await t.tx.payment.updateMany({
    where: { id: payment.id, status: from },
    data: { ...m.data, status: m.to, version: { increment: 1 } } as never,
  });
  if (count !== 1) throw new InvalidTransitionError("payment", from, m.to, m.action);
  await writeOrderEvent(t, {
    orderId: payment.orderId,
    kind: "payment_status",
    party: m.caller.party,
    metadata: { fromPaymentStatus: from, paymentStatus: m.to },
  });
  payment.status = m.to;
  if (payment.version !== undefined) payment.version += 1;
  if (row !== payment) row.status = m.to;
  return action;
}
