// CTO D1 / BR-PAY-01 / BR-PAY-03 (ADR-010 item 4): the order's payment TRACKING record (D-24: no money moves).
// - Accept (SORD-03) creates one `awaiting` row (`created_reason = order_accepted`, amount = order total, order currency),
//   audit `payment.created` with the system actor and `metadata.triggeredBy`. The partial unique index
//   `payments_one_per_order_uq` backs "one row per order"; a replay of accept is already a 409 on the order guard.
// - Delivery confirmation (ORD-08, CRON-05) moves it to `pending_clearance` from `awaiting` (only while
//   FF_PAYMENT_INSTALMENTS is off, B-13) or `received`, with `clearance_eligible_at` = confirmation + 3 days. With B-13 on
//   and the row still `awaiting` it stays unchanged. No row (an order forced past Accepted) → created first.
// - A payment of an order cancelled after acceptance stays `awaiting` (CTO sign-off 5) until Finance closes it with
//   FF_REFUND_OUTCOMES on (PAY-11 `closePayment`, BR-PAY-12 approved D-31, B-97).
// - D-31 B-13 (FF_PAYMENT_INSTALMENTS, BR-PAY-08): Finance may split an Awaiting row into instalment rows
//   (`addInstalment`, PAY-10). Pending Clearance then needs EVERY live row of the order received in full and the
//   delivery confirmed: confirmation moves them together, and so does the last full receipt after confirmation
//   (`advanceInstalmentsToClearance`). Clear (PAY-05) clears the rows together.
import { ORDER_CLEARANCE_DAYS, PAYMENT_HOLDABLE, addOrderDays, clearanceState, type OrderStatus } from "@tenzen/shared";
import { audit } from "../../audit";
import { conflict, validationFailed, type ApiError } from "../../http/errors";
import { writeDisputeEvent } from "../dispute-state/events";
import { hasOpenDispute } from "../finance/eligibility";
import { concurrentUpdate, type TradeContext } from "../trade-state";
import { systemCaller, type OrderCaller } from "./events";
import { heldOrder, heldPayment, type LockedOrder, type LockedPayment } from "./locks";
import { assertWritable, moveOrder, movePayment } from "./moves";

const isUniqueViolation = (err: unknown): boolean => {
  const o = err as { code?: unknown; message?: unknown } | null;
  return !!o && (o.code === "P2002" || o.code === "23505" || (typeof o.message === "string" && /payments_one_per_order_uq/.test(o.message)));
};

/**
 * Returns the order's `order_accepted` tracking record, creating it (`awaiting`) when there is none. `payments` are the
 * order's payment rows already locked in this transaction (lock order: order → payment).
 */
export async function ensurePaymentRecord(
  t: TradeContext,
  order: LockedOrder,
  payments: LockedPayment[],
  trigger: OrderCaller,
): Promise<{ payment: LockedPayment; created: boolean }> {
  const existing = payments.find((p) => p.orderId === order.id && p.createdReason === "order_accepted");
  if (existing) return { payment: existing, created: false };
  const row = await t.tx.payment
    .create({
      data: {
        orderId: order.id,
        amountMinor: order.totalMinor,
        currency: order.currency,
        status: "awaiting",
        createdReason: "order_accepted",
      },
      select: { id: true },
    })
    .catch((err: unknown) => {
      if (isUniqueViolation(err)) throw concurrentUpdate();
      throw err;
    });
  const payment: LockedPayment = {
    id: row.id,
    orderId: order.id,
    status: "awaiting",
    createdReason: "order_accepted",
    amountMinor: order.totalMinor,
    receivedAmountMinor: 0n,
    refundedAmountMinor: 0n,
    currency: order.currency,
    clearanceEligibleAt: null,
    receivedAt: null,
    onHoldFromStatus: null,
    holdSource: null,
    refundDisputeId: null,
    version: 1,
  };
  // Our own uncommitted insert: held without changing the lock rank bookkeeping.
  t.locks.record("payment", [payment], []);
  payments.push(payment);
  await audit(t.tx, {
    actor: systemCaller().audit,
    action: "payment.created",
    entityType: "Payment",
    entityId: payment.id,
    after: { status: "awaiting", amountMinor: Number(order.totalMinor), currency: order.currency, createdReason: "order_accepted" },
    metadata: { orderId: order.publicId, triggeredBy: trigger.party.userId },
    meta: trigger.meta,
  });
  return { payment, created: true };
}

export type PaymentConfirmationResult = "moved" | "hold_updated" | "unchanged";

/**
 * BR-PAY-03: the payment side of a delivery confirmation (buyer ORD-08 or CRON-05).
 * T5-28 (review R1): a payment held (Finance or dispute) from `received` would otherwise be released back to `received`
 * with no `clearance_eligible_at` after the delivery was confirmed, and the order could never complete. While it is
 * `on_hold` from `received`, the confirmation rewrites the hold's return point instead (a guarded non-status update,
 * audit `payment.hold_from_status_changed`): `on_hold_from_status = pending_clearance` and `clearance_eligible_at` =
 * confirmation + 3 days, so the release lands in Pending Clearance with its eligibility date.
 */
export async function movePaymentOnConfirmation(
  t: TradeContext,
  order: LockedOrder,
  payments: LockedPayment[],
  trigger: OrderCaller,
): Promise<{ payment: LockedPayment; result: PaymentConfirmationResult }> {
  const { payment } = await ensurePaymentRecord(t, order, payments, trigger);
  if (payment.status === "on_hold" && payment.onHoldFromStatus === "received") {
    const clearanceEligibleAt = addOrderDays(t.at, ORDER_CLEARANCE_DAYS);
    const { count } = await t.tx.payment.updateMany({
      where: { id: payment.id, status: "on_hold", onHoldFromStatus: "received" },
      data: { onHoldFromStatus: "pending_clearance", clearanceEligibleAt, version: { increment: 1 } },
    });
    if (count !== 1) throw concurrentUpdate();
    await audit(t.tx, {
      actor: systemCaller(trigger).audit,
      action: "payment.hold_from_status_changed",
      entityType: "Payment",
      entityId: payment.id,
      before: { status: "on_hold", onHoldFromStatus: "received", clearanceEligibleAt: null },
      after: { status: "on_hold", onHoldFromStatus: "pending_clearance", clearanceEligibleAt: clearanceEligibleAt.toISOString() },
      metadata: { orderId: order.publicId, reason: "delivery_confirmed", holdSource: payment.holdSource ?? null, triggeredBy: trigger.party.userId },
      meta: trigger.meta,
    });
    Object.assign(payment, { onHoldFromStatus: "pending_clearance", clearanceEligibleAt });
    if (payment.version !== undefined) payment.version += 1;
    return { payment, result: "hold_updated" };
  }
  if (t.flags.FF_PAYMENT_INSTALMENTS === true) {
    // B-13 (approved D-31): every live row received in full, then all of them move together.
    const moved = await moveRowsToClearance(t, order, payments, trigger, t.at);
    await completeIfFullyRefunded(t, order, payments, trigger);
    return { payment, result: moved ? "moved" : "unchanged" };
  }
  if (payment.status !== "received" && payment.status !== "awaiting") {
    await completeIfFullyRefunded(t, order, payments, trigger);
    return { payment, result: "unchanged" };
  }
  await movePayment(t, payment, {
    to: "pending_clearance",
    action: "delivery_confirmed",
    caller: systemCaller(trigger),
    orderPublicId: order.publicId,
    data: { clearanceEligibleAt: addOrderDays(t.at, ORDER_CLEARANCE_DAYS) },
    metadata: { triggeredBy: trigger.party.userId },
  });
  return { payment, result: "moved" };
}

/** The payment rows of an order that still take part in its clearance: not refunded and not closed (B-13, B-97). */
export function liveRows(order: Pick<LockedOrder, "id">, payments: readonly LockedPayment[]): LockedPayment[] {
  return payments.filter(
    (p) => p.orderId === order.id && p.createdReason !== "finance_manual" && p.status !== "refunded" && (p.closedAt ?? null) === null,
  );
}

/** Received in full, held from Received with the full amount, or already past Pending Clearance. */
const fullyReceived = (p: LockedPayment): boolean => {
  if (p.status === "pending_clearance" || p.status === "cleared" || p.status === "settled") return true;
  const full = p.amountMinor !== undefined && p.receivedAmountMinor !== undefined && p.receivedAmountMinor >= p.amountMinor;
  return full && (p.status === "received" || (p.status === "on_hold" && p.onHoldFromStatus === "received"));
};

/**
 * B-13 (BR-PAY-08 approved D-31; FF_PAYMENT_INSTALMENTS on): when every live row of the order is received in full,
 * each `received` row moves to Pending Clearance (system, `delivery_confirmed`) and each row held from Received gets
 * Pending Clearance as its return point, all with `clearance_eligible_at` = `confirmedAt` + 3 days. Returns whether
 * anything changed.
 */
async function moveRowsToClearance(t: TradeContext, order: LockedOrder, payments: readonly LockedPayment[], trigger: OrderCaller, confirmedAt: Date): Promise<boolean> {
  const rows = liveRows(order, payments).map((p) => lockedPayment(t, p));
  if (!rows.length || !rows.every(fullyReceived)) return false;
  const clearanceEligibleAt = addOrderDays(confirmedAt, ORDER_CLEARANCE_DAYS);
  let changed = false;
  for (const p of rows) {
    if (p.status === "received") {
      await movePayment(t, p, {
        to: "pending_clearance",
        action: "delivery_confirmed",
        caller: systemCaller(trigger),
        orderPublicId: order.publicId,
        data: { clearanceEligibleAt },
        metadata: { triggeredBy: trigger.party.userId, ...(rows.length > 1 ? { instalments: rows.length } : {}) },
      });
      p.clearanceEligibleAt = clearanceEligibleAt;
      changed = true;
    } else if (p.status === "on_hold" && p.onHoldFromStatus === "received") {
      const { count } = await t.tx.payment.updateMany({
        where: { id: p.id, status: "on_hold", onHoldFromStatus: "received" },
        data: { onHoldFromStatus: "pending_clearance", clearanceEligibleAt, version: { increment: 1 } },
      });
      if (count !== 1) throw concurrentUpdate();
      await audit(t.tx, {
        actor: systemCaller(trigger).audit,
        action: "payment.hold_from_status_changed",
        entityType: "Payment",
        entityId: p.id,
        before: { status: "on_hold", onHoldFromStatus: "received", clearanceEligibleAt: null },
        after: { status: "on_hold", onHoldFromStatus: "pending_clearance", clearanceEligibleAt: clearanceEligibleAt.toISOString() },
        metadata: { orderId: order.publicId, reason: "full_receipt", holdSource: p.holdSource ?? null, triggeredBy: trigger.party.userId },
        meta: trigger.meta,
      });
      Object.assign(p, { onHoldFromStatus: "pending_clearance", clearanceEligibleAt });
      if (p.version !== undefined) p.version += 1;
      changed = true;
    }
  }
  return changed;
}

/**
 * PAY-03 with FF_PAYMENT_INSTALMENTS on (B-13): after a receipt, an order whose delivery is already confirmed moves its
 * rows to Pending Clearance once every live row is received in full (eligible 3 days after the confirmation).
 */
export async function advanceInstalmentsToClearance(t: TradeContext, order: LockedOrder, payments: readonly LockedPayment[], trigger: OrderCaller): Promise<boolean> {
  if (t.flags.FF_PAYMENT_INSTALMENTS !== true || !order.deliveryConfirmedAt) return false;
  return moveRowsToClearance(t, order, payments, trigger, order.deliveryConfirmedAt);
}

/**
 * PAY-10 (B-13, BR-PAY-08 approved D-31; FF_PAYMENT_INSTALMENTS, checked by the caller): splits `amountMinor` off an
 * `awaiting` row with nothing received into a new `instalment` row (same currency, `awaiting`). The source row keeps the
 * rest (guarded non-status update) and takes `sourceLabel` when given. Audit `payment.instalment_added` on both rows.
 */
export async function addInstalment(
  t: TradeContext,
  order: LockedOrder,
  payments: LockedPayment[],
  row: LockedPayment,
  caller: OrderCaller,
  input: { amountMinor: bigint; label: string; sourceLabel?: string | null; note?: string | null },
): Promise<LockedPayment> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  const ENDED = ["cancelled", "rejected", "completed", "draft", "pending_supplier_acceptance"];
  if (p.status !== "awaiting" || (p.receivedAmountMinor ?? 0n) > 0n || (p.closedAt ?? null) !== null || ENDED.includes(order.status))
    throw paymentConflict(p, "add_instalment", { orderStatus: order.status });
  const amount = p.amountMinor ?? 0n;
  if (input.amountMinor >= amount)
    throw validationFailed([{ path: "amountMinor", code: "too_large", message: "An instalment must be less than the payment amount." }]);
  const rest = amount - input.amountMinor;
  const { count } = await t.tx.payment.updateMany({
    where: { id: p.id, status: "awaiting", amountMinor: amount, receivedAmountMinor: 0n },
    data: { amountMinor: rest, ...(input.sourceLabel ? { label: input.sourceLabel } : {}), version: { increment: 1 } },
  });
  if (count !== 1) throw concurrentUpdate();
  p.amountMinor = rest;
  if (p.version !== undefined) p.version += 1;
  const created = await t.tx.payment.create({
    data: {
      orderId: order.id,
      amountMinor: input.amountMinor,
      currency: p.currency ?? order.currency,
      status: "awaiting",
      createdReason: "instalment",
      label: input.label,
    },
    select: { id: true },
  });
  const next: LockedPayment = {
    id: created.id,
    orderId: order.id,
    status: "awaiting",
    createdReason: "instalment",
    amountMinor: input.amountMinor,
    receivedAmountMinor: 0n,
    refundedAmountMinor: 0n,
    currency: p.currency ?? order.currency,
    clearanceEligibleAt: null,
    receivedAt: null,
    onHoldFromStatus: null,
    holdSource: null,
    refundDisputeId: null,
    closedAt: null,
    version: 1,
  };
  t.locks.record("payment", [next], []);
  payments.push(next);
  const meta = { orderId: order.publicId, ...(input.note ? { note: input.note } : {}) };
  await audit(t.tx, {
    actor: caller.audit,
    action: "payment.instalment_added",
    entityType: "Payment",
    entityId: p.id,
    before: { amountMinor: Number(amount) },
    after: { amountMinor: Number(rest), ...(input.sourceLabel ? { label: input.sourceLabel } : {}) },
    metadata: { ...meta, instalmentPaymentId: next.id },
    meta: caller.meta,
  });
  await audit(t.tx, {
    actor: caller.audit,
    action: "payment.instalment_added",
    entityType: "Payment",
    entityId: next.id,
    after: { status: "awaiting", amountMinor: Number(input.amountMinor), currency: next.currency, createdReason: "instalment", label: input.label },
    metadata: { ...meta, sourcePaymentId: p.id },
    meta: caller.meta,
  });
  return next;
}

/**
 * BR-PAY-12 (approved D-31, B-97; FF_REFUND_OUTCOMES): an order in Delivered or Payment Cleared whose every payment row
 * is refunded moves to Completed without clearance (system `complete`). Returns whether it moved.
 */
async function completeIfFullyRefunded(t: TradeContext, order: LockedOrder, payments: readonly LockedPayment[], trigger: OrderCaller): Promise<boolean> {
  if (t.flags.FF_REFUND_OUTCOMES !== true) return false;
  const held = heldOrder(t, order.id) ?? order;
  if (held.status !== "delivered" && held.status !== "payment_cleared") return false;
  const rows = payments.filter((p) => p.orderId === order.id && p.createdReason !== "finance_manual" && (p.closedAt ?? null) === null);
  if (!rows.length || !rows.every((p) => (heldPayment(t, p.id) ?? p).status === "refunded")) return false;
  await moveOrder(t, held, {
    to: "completed",
    action: "complete",
    caller: systemCaller(trigger),
    metadata: { triggeredBy: trigger.party.userId, reason: "fully_refunded" },
  });
  if (order !== held) order.status = held.status;
  return true;
}

/**
 * PAY-11 (BR-PAY-12 approved D-31, B-97; FF_REFUND_OUTCOMES, checked by the caller): Finance closes the payment row of
 * an order cancelled or rejected after acceptance. Nothing received (`awaiting`) → closed (guarded non-status update,
 * audit `payment.closed`). Money received (`received`, `pending_clearance`, or held from one of them) → the received
 * amount is recorded as refunded (`record_refund`, no dispute: D-06 has none for a cancelled order) and the row closed.
 */
export async function closePayment(
  t: TradeContext,
  order: Pick<LockedOrder, "publicId" | "status">,
  row: LockedPayment,
  caller: OrderCaller,
  input: { reason: string; refundReference?: string | null; refundCaller: OrderCaller },
): Promise<{ payment: LockedPayment; result: "closed" | "refunded" }> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  const RECEIVED = p.status === "received" || p.status === "pending_clearance" || (p.status === "on_hold" && (p.onHoldFromStatus === "received" || p.onHoldFromStatus === "pending_clearance"));
  if ((order.status !== "cancelled" && order.status !== "rejected") || (p.closedAt ?? null) !== null || (p.status !== "awaiting" && !RECEIVED))
    throw paymentConflict(p, "close", { orderStatus: order.status });
  let result: "closed" | "refunded" = "closed";
  const received = p.receivedAmountMinor ?? 0n;
  if (RECEIVED && received > 0n) {
    if (!input.refundReference)
      throw validationFailed([{ path: "refundReference", code: "required", message: "Money was received: enter the refund reference." }]);
    await movePayment(t, p, {
      to: "refunded",
      action: "record_refund",
      caller: input.refundCaller,
      orderPublicId: order.publicId,
      data: { ...HOLD_CLEARED, refundedAmountMinor: received },
      metadata: { reference: input.refundReference, reason: "order_" + order.status },
    });
    Object.assign(p, { ...HOLD_CLEARED, refundedAmountMinor: received });
    result = "refunded";
  }
  const { count } = await t.tx.payment.updateMany({
    where: { id: p.id, closedAt: null },
    data: { closedAt: t.at, closedById: caller.party.userId, closeReason: input.reason, version: { increment: 1 } },
  });
  if (count !== 1) throw concurrentUpdate();
  await audit(t.tx, {
    actor: caller.audit,
    action: "payment.closed",
    entityType: "Payment",
    entityId: p.id,
    before: { status: p.status, closedAt: null },
    after: { status: p.status, closedAt: t.at.toISOString(), ...(result === "refunded" ? { refundedAmountMinor: Number(received) } : {}) },
    metadata: { orderId: order.publicId, orderStatus: order.status, reason: input.reason, ...(input.refundReference ? { refundReference: input.refundReference } : {}) },
    meta: caller.meta,
  });
  p.closedAt = t.at;
  if (p.version !== undefined) p.version += 1;
  return { payment: p, result };
}

// ==== M5 Finance moves (ADR-011 items 2–5; CTO D2–D4; contract PAY-03/05/06/07/08, STL-05, DSP-01/02, ADSP-08/09,
// CRON-08). This module stays the ONLY writer of `payments.status` (and, through moveOrder, of the order's clearance
// moves). Every function works on rows locked in this transaction in the global order order → payment → dispute →
// settlement (order-state/locks.ts), re-checks under the lock, writes its audit row(s) through movePayment / audit() and
// its timeline rows in the same transaction, and refuses a "view as" session first (assertWritable). ====================

/** The payment refuses `attemptedAction` in its current state (409 `invalid_state_transition`, entity `payment`). */
function paymentConflict(p: LockedPayment, attemptedAction: string, extra: Record<string, unknown> = {}): ApiError {
  return conflict("invalid_state_transition", `This payment can't ${attemptedAction.replace(/_/g, " ")} while ${p.status.replace(/_/g, " ")}.`, {
    entity: "payment",
    currentStatus: p.status,
    attemptedAction,
    ...extra,
  });
}

const HOLD_CLEARED = { onHoldFromStatus: null, holdSource: null, holdReason: null, heldById: null, heldAt: null } as const;

function lockedPayment(t: TradeContext, p: LockedPayment): LockedPayment {
  const held = heldPayment(t, p.id);
  if (!held) throw new Error(`order-state: payment ${p.id} must be locked in this transaction`);
  return held;
}

/**
 * PAY-06 (CTO D3): a Finance hold. `received` / `pending_clearance` → `on_hold` with `hold_source = finance`, the prior
 * status stored, the reason, who and when. Anything else (including a payment already on hold) → 409.
 */
export async function holdPayment(
  t: TradeContext,
  order: Pick<LockedOrder, "publicId">,
  row: LockedPayment,
  caller: OrderCaller,
  input: { reason: string },
): Promise<LockedPayment> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  if (!(PAYMENT_HOLDABLE as readonly string[]).includes(p.status)) throw paymentConflict(p, "hold");
  const from = p.status;
  await movePayment(t, p, {
    to: "on_hold",
    action: "hold",
    caller,
    orderPublicId: order.publicId,
    data: { onHoldFromStatus: from, holdSource: "finance", holdReason: input.reason, heldById: caller.party.userId, heldAt: t.at },
    metadata: { holdSource: "finance", reason: input.reason },
  });
  Object.assign(p, { onHoldFromStatus: from, holdSource: "finance" });
  return p;
}

/**
 * PAY-07 (CTO D3, ADR-011 item 3): release of a FINANCE hold. A dispute hold → 409 with `details.holdSource = dispute`.
 * The payment returns to its stored `on_hold_from_status` (never a client target). If the order still has an open
 * dispute the payment stays `on_hold` and its source switches to `dispute` (audit `payment.hold_source_changed`).
 */
export async function releasePayment(
  t: TradeContext,
  order: Pick<LockedOrder, "publicId" | "hasOpenDispute">,
  row: LockedPayment,
  caller: OrderCaller,
  input: { note?: string | null } = {},
): Promise<{ payment: LockedPayment; result: "released" | "switched_to_dispute" }> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  if (p.status !== "on_hold") throw paymentConflict(p, "release");
  if (p.holdSource !== "finance") throw paymentConflict(p, "release", { holdSource: p.holdSource ?? "dispute" });
  if (order.hasOpenDispute) {
    const { count } = await t.tx.payment.updateMany({
      where: { id: p.id, status: "on_hold", holdSource: "finance" },
      data: { holdSource: "dispute", holdReason: null, heldById: null, version: { increment: 1 } },
    });
    if (count !== 1) throw paymentConflict(p, "release");
    await audit(t.tx, {
      actor: caller.audit,
      action: "payment.hold_source_changed",
      entityType: "Payment",
      entityId: p.id,
      before: { status: "on_hold", holdSource: "finance" },
      after: { status: "on_hold", holdSource: "dispute" },
      metadata: { orderId: order.publicId, reason: "open_dispute", ...(input.note ? { note: input.note } : {}) },
      meta: caller.meta,
    });
    p.holdSource = "dispute";
    if (p.version !== undefined) p.version += 1;
    return { payment: p, result: "switched_to_dispute" };
  }
  const to = p.onHoldFromStatus;
  if (to !== "received" && to !== "pending_clearance") throw paymentConflict(p, "release");
  await movePayment(t, p, {
    to,
    action: "release",
    caller,
    orderPublicId: order.publicId,
    data: HOLD_CLEARED,
    metadata: { holdSource: "finance", ...(input.note ? { note: input.note } : {}) },
  });
  Object.assign(p, { onHoldFromStatus: null, holdSource: null });
  return { payment: p, result: "released" };
}

export interface ClearPaymentResult {
  payment: LockedPayment;
  order: LockedOrder;
  /** D-24: clear is allowed without a recorded receipt; the response says so. */
  receiptRecorded: boolean;
  /** Order statuses entered: `payment_cleared`, then `completed` while FF_COMPLETE_ON_SETTLEMENT is off (B-12). */
  orderSteps: OrderStatus[];
}

/**
 * PAY-05 (CTO D2, D4; ADR-011 items 2 and 4): the clearance predicate under the lock (not eligible → 409 with
 * `details.blockedBy`), then in this transaction: payment `pending_clearance → cleared` (`cleared_by_id`, `cleared_at`),
 * order `delivered → payment_cleared` (`clear_payment`, the Finance caller) and, while FF_COMPLETE_ON_SETTLEMENT is off,
 * `payment_cleared → completed` (`complete`, system, `metadata.triggeredBy`). One audit + one timeline row per move.
 * Notices (BR-NOT-09) go into the batch. The caller locks order → payment first (`lockOrderGraph(t, id, { payments: true })`).
 */
export async function clearPayment(
  t: TradeContext,
  order: LockedOrder,
  row: LockedPayment,
  caller: OrderCaller,
  input: { note?: string | null; siblings?: readonly LockedPayment[] } = {},
): Promise<ClearPaymentResult> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  if (p.orderId !== order.id) throw new Error("order-state: payment does not belong to the locked order");
  // B-13 (FF_PAYMENT_INSTALMENTS): the order clears once, so every live instalment row of the order clears together and
  // each must pass the predicate.
  const others = t.flags.FF_PAYMENT_INSTALMENTS === true ? liveRows(order, input.siblings ?? []).filter((s) => s.id !== p.id).map((s) => lockedPayment(t, s)) : [];
  for (const x of [p, ...others]) {
    const state = clearanceState(
      { status: x.status, clearanceEligibleAt: x.clearanceEligibleAt ?? null, holdSource: x.holdSource ?? null },
      { hasOpenDispute: order.hasOpenDispute },
      t.at,
    );
    if (!state.eligible)
      throw paymentConflict(x, "clear", { blockedBy: state.blockedBy, eligibleAt: state.eligibleAt, ...(x !== p ? { paymentId: x.id } : {}) });
  }
  for (const x of [p, ...others])
    await movePayment(t, x, {
      to: "cleared",
      action: "clear",
      caller,
      orderPublicId: order.publicId,
      data: { clearedById: caller.party.userId, clearedAt: t.at },
      metadata: { ...(input.note ? { note: input.note } : {}), ...(others.length ? { instalments: others.length + 1 } : {}) },
    });
  const steps: OrderStatus[] = [];
  await moveOrder(t, order, { to: "payment_cleared", action: "clear_payment", caller, metadata: { paymentId: p.id } });
  steps.push("payment_cleared");
  if (t.flags.FF_COMPLETE_ON_SETTLEMENT !== true) {
    await moveOrder(t, order, {
      to: "completed",
      action: "complete",
      caller: systemCaller(caller),
      metadata: { triggeredBy: caller.party.userId, paymentId: p.id },
    });
    steps.push("completed");
  }
  notifyPaymentCleared(t, order);
  return { payment: p, order, receiptRecorded: (p.receivedAt ?? null) !== null, orderSteps: steps };
}

/** BR-NOT-09: buyer and supplier members (`*.orders.view`; the notice carries no amount) and Finance staff (in-app). */
export function notifyPaymentCleared(t: TradeContext, order: Pick<LockedOrder, "publicId" | "buyerCompanyId" | "supplierId">): void {
  const params = { orderPublicId: order.publicId };
  const data = { orderId: order.publicId };
  t.notices.add("payment.cleared_buyer", { kind: "buyer", companyId: order.buyerCompanyId, permission: "buyer.orders.view" }, params, { data });
  t.notices.add("payment.cleared_supplier", { kind: "supplier", companyId: order.supplierId, permission: "supplier.orders.view" }, params, { data });
  t.notices.add("payment.cleared_finance", { kind: "staff", roles: ["finance"] }, params, { data, inAppOnly: true });
}

/**
 * PAY-03 (D-24 tracking only): `awaiting → received` (`record_receipt`) with the received amount (default: the payment
 * amount), time, reference and recorder; a `pending_clearance` payment without a receipt records the same fields as a
 * guarded non-status update (audit `payment.receipt_recorded`; eligibility unchanged, CTO D2). Anything else, or a
 * receipt already recorded → 409 (attemptedAction `record_receipt`).
 */
export async function recordReceipt(
  t: TradeContext,
  order: Pick<LockedOrder, "publicId">,
  row: LockedPayment,
  caller: OrderCaller,
  input: { amountMinor?: bigint | null; receivedAt: Date; reference: string; note?: string | null },
): Promise<{ payment: LockedPayment; result: "received" | "receipt_recorded" }> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  const amount = input.amountMinor ?? p.amountMinor ?? null;
  const fields = {
    receivedAmountMinor: amount ?? undefined,
    receivedAt: input.receivedAt,
    receivedReference: input.reference,
    recordedById: caller.party.userId,
  };
  const meta = { reference: input.reference, receivedAt: input.receivedAt.toISOString(), ...(input.note ? { note: input.note } : {}) };
  if (p.status === "awaiting") {
    await movePayment(t, p, { to: "received", action: "record_receipt", caller, orderPublicId: order.publicId, data: fields, metadata: meta });
    p.receivedAt = input.receivedAt;
    return { payment: p, result: "received" };
  }
  if (p.status === "pending_clearance" && (p.receivedAt ?? null) === null) {
    const { count } = await t.tx.payment.updateMany({
      where: { id: p.id, status: "pending_clearance", receivedAt: null },
      data: { ...fields, version: { increment: 1 } },
    });
    if (count !== 1) throw paymentConflict(p, "record_receipt");
    await audit(t.tx, {
      actor: caller.audit,
      action: "payment.receipt_recorded",
      entityType: "Payment",
      entityId: p.id,
      before: { receivedAt: null },
      after: { receivedAt: input.receivedAt.toISOString(), reference: input.reference },
      metadata: { orderId: order.publicId, ...meta },
      meta: caller.meta,
    });
    p.receivedAt = input.receivedAt;
    if (p.version !== undefined) p.version += 1;
    return { payment: p, result: "receipt_recorded" };
  }
  throw paymentConflict(p, "record_receipt");
}

/**
 * PAY-08 (BR-PAY-07, D-06): the payment part of recording a refund. The caller (finance package) has checked the
 * dispute (same order, resolved / closed, refund decision) and the amounts (≤ dispute refund, ≤ payment amount, 422).
 * Post-receipt statuses only (`received`, `pending_clearance`, `cleared`, `settled`, `on_hold`) and no refund recorded
 * yet, else 409. Full amount → `refunded`, less → `partially_refunded`; hold columns cleared; `refunded_amount_minor`,
 * `refund_dispute_id`; a party-visible `refund_recorded` dispute event (no amount). Nothing else moves while
 * FF_REFUND_OUTCOMES is off (B-97). Notices to buyer and supplier members.
 */
export async function recordRefund(
  t: TradeContext,
  order: Pick<LockedOrder, "id" | "publicId" | "buyerCompanyId" | "supplierId" | "status">,
  row: LockedPayment,
  caller: OrderCaller,
  input: {
    dispute: { id: string; publicId: string };
    amountMinor: bigint;
    reference: string;
    note?: string | null;
    /** All locked payment rows of the order (B-97: completes the order once every row is refunded). */
    siblings?: readonly LockedPayment[];
  },
): Promise<{ payment: LockedPayment; result: "refunded" | "partially_refunded" }> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  const POST_RECEIPT = ["received", "pending_clearance", "cleared", "settled", "on_hold"];
  if (!POST_RECEIPT.includes(p.status) || (p.refundDisputeId ?? null) !== null) throw paymentConflict(p, "record_refund");
  const full = p.amountMinor !== undefined && input.amountMinor >= p.amountMinor;
  const to = full ? "refunded" : "partially_refunded";
  // B-97: the status the remainder of a partial refund returns to (a held payment: its stored prior status).
  const resumeTo = p.status === "on_hold" ? (p.onHoldFromStatus ?? null) : p.status;
  await movePayment(t, p, {
    to,
    action: full ? "record_refund" : "record_partial_refund",
    caller,
    orderPublicId: order.publicId,
    data: { ...HOLD_CLEARED, refundedAmountMinor: input.amountMinor, refundDisputeId: input.dispute.id },
    metadata: { disputeId: input.dispute.publicId, reference: input.reference, ...(input.note ? { note: input.note } : {}) },
  });
  await writeDisputeEvent(t, {
    disputeId: input.dispute.id,
    kind: "refund_recorded",
    party: caller.party,
    metadata: { partial: !full, paymentStatus: to },
  });
  Object.assign(p, { ...HOLD_CLEARED, refundDisputeId: input.dispute.id, refundedAmountMinor: input.amountMinor });
  if (t.flags.FF_REFUND_OUTCOMES === true) {
    // BR-PAY-12 (approved D-31, B-97): the remainder (amount − refunded) goes back to the normal path; a full refund that
    // leaves every row refunded completes a Delivered / Payment Cleared order without clearance.
    if (!full && resumeTo && resumeTo !== "on_hold" && resumeTo !== "partially_refunded")
      await movePayment(t, p, {
        to: resumeTo,
        action: "resume_after_refund",
        caller: systemCaller(caller),
        orderPublicId: order.publicId,
        metadata: { triggeredBy: caller.party.userId, disputeId: input.dispute.publicId, remainderMinor: Number((p.amountMinor ?? 0n) - input.amountMinor) },
      });
    if (full) {
      const held = heldOrder(t, order.id);
      if (held) await completeIfFullyRefunded(t, held, input.siblings?.length ? input.siblings : [p], caller);
    }
  }
  const params = { orderPublicId: order.publicId, disputePublicId: input.dispute.publicId, partial: !full };
  const data = { orderId: order.publicId, disputeId: input.dispute.publicId };
  t.notices.add("payment.refund_recorded_buyer", { kind: "buyer", companyId: order.buyerCompanyId, permission: "buyer.orders.view" }, params, { data });
  t.notices.add("payment.refund_recorded_supplier", { kind: "supplier", companyId: order.supplierId, permission: "supplier.orders.view" }, params, { data });
  return { payment: p, result: to };
}

/**
 * STL-05 (ADR-011 item 5): every included payment `cleared → settled` (`settlement_paid`, system actor,
 * `metadata.triggeredBy`, `settlementId`). A payment no longer `cleared` fails the whole call with 409 (entity `payment`).
 * The caller locked payments → settlement (`lockSettlementGraph`).
 */
export async function settlePayments(
  t: TradeContext,
  payments: readonly LockedPayment[],
  trigger: OrderCaller,
  settlement: { publicId: string },
): Promise<void> {
  assertWritable(trigger);
  const orders = payments.length
    ? await t.tx.order.findMany({ where: { id: { in: payments.map((p) => p.orderId) } }, select: { id: true, publicId: true } })
    : [];
  const publicOf = new Map(orders.map((o) => [o.id, o.publicId]));
  for (const row of payments) {
    const p = lockedPayment(t, row);
    if (p.status !== "cleared") throw paymentConflict(p, "settlement_paid");
    await movePayment(t, p, {
      to: "settled",
      action: "settlement_paid",
      caller: systemCaller(trigger),
      orderPublicId: publicOf.get(p.orderId) ?? "",
      metadata: { triggeredBy: trigger.party.userId, settlementId: settlement.publicId },
    });
  }
}

/**
 * STL-05 with FF_COMPLETE_ON_SETTLEMENT on (BR-ORD-20, B-12): each locked order still in `payment_cleared` →
 * `completed` (system, `triggeredBy`). Off → nothing (PAY-05 already completed it).
 */
export async function completeOrdersOnSettlement(t: TradeContext, orders: readonly LockedOrder[], trigger: OrderCaller): Promise<LockedOrder[]> {
  if (t.flags.FF_COMPLETE_ON_SETTLEMENT !== true) return [];
  const moved: LockedOrder[] = [];
  for (const order of orders) {
    if (order.status !== "payment_cleared") continue;
    await moveOrder(t, order, { to: "completed", action: "complete", caller: systemCaller(trigger), metadata: { triggeredBy: trigger.party.userId } });
    moved.push(order);
  }
  return moved;
}

/** Sets `orders.has_open_dispute` on the locked order (non-status, BR-DSP-02); returns whether it changed. */
async function setOrderDisputeFlag(t: TradeContext, order: LockedOrder, value: boolean): Promise<boolean> {
  const held = heldOrder(t, order.id);
  if (!held) throw new Error(`order-state: order ${order.id} must be locked in this transaction`);
  if (held.hasOpenDispute === value) return false;
  await t.tx.order.update({ where: { id: held.id }, data: { hasOpenDispute: value } });
  held.hasOpenDispute = value;
  if (order !== held) order.hasOpenDispute = value;
  return true;
}

/**
 * DSP-01/02 (ADR-011 item 3, CTO D3): side effects of opening a dispute on a locked order and its locked payments:
 * `orders.has_open_dispute = true`; every `received` / `pending_clearance` payment → `on_hold` with `hold_source =
 * dispute`, the prior status stored (audit `payment.on_hold`, actor `system`, `triggeredBy`); `awaiting` keeps its status
 * (the predicate still blocks); a payment already held (by Finance) stays as is. Returns the payments it held.
 */
export async function applyDisputeOpened(
  t: TradeContext,
  order: LockedOrder,
  payments: readonly LockedPayment[],
  trigger: OrderCaller,
  dispute: { publicId: string },
): Promise<LockedPayment[]> {
  assertWritable(trigger);
  await setOrderDisputeFlag(t, order, true);
  const held: LockedPayment[] = [];
  for (const row of payments) {
    const p = lockedPayment(t, row);
    if (p.orderId !== order.id || !(PAYMENT_HOLDABLE as readonly string[]).includes(p.status)) continue;
    const from = p.status;
    await movePayment(t, p, {
      to: "on_hold",
      action: "hold",
      caller: systemCaller(trigger),
      orderPublicId: order.publicId,
      data: { onHoldFromStatus: from, holdSource: "dispute", holdReason: null, heldById: null, heldAt: t.at },
      metadata: { holdSource: "dispute", disputeId: dispute.publicId, triggeredBy: trigger.party.userId },
    });
    Object.assign(p, { onHoldFromStatus: from, holdSource: "dispute" });
    held.push(p);
  }
  return held;
}

/**
 * ADSP-08 / ADSP-09 / CRON-08 / DSP-09 (ADR-011 item 3, BR-DSP-11): after the dispute moved, recompute
 * `orders.has_open_dispute` = another dispute of the order is still Open / Investigating / Waiting for Information. When
 * none is left the flag clears and every DISPUTE hold releases to its `on_hold_from_status` (audit `payment.released`,
 * actor `system`); a Finance hold is untouched. An appeal (back to Investigating) re-holds through `applyDisputeOpened`.
 * Returns the payments released (empty when an open dispute remains).
 */
export async function applyDisputeEnded(
  t: TradeContext,
  order: LockedOrder,
  payments: readonly LockedPayment[],
  trigger: OrderCaller,
  dispute: { id: string; publicId: string },
): Promise<LockedPayment[]> {
  assertWritable(trigger);
  if (await hasOpenDispute(t.tx, order.id, { excludeDisputeId: dispute.id })) {
    await setOrderDisputeFlag(t, order, true);
    return [];
  }
  await setOrderDisputeFlag(t, order, false);
  const released: LockedPayment[] = [];
  for (const row of payments) {
    const p = lockedPayment(t, row);
    if (p.orderId !== order.id || p.status !== "on_hold" || p.holdSource !== "dispute") continue;
    const to = p.onHoldFromStatus;
    if (to !== "received" && to !== "pending_clearance") throw paymentConflict(p, "release");
    await movePayment(t, p, {
      to,
      action: "release",
      caller: systemCaller(trigger),
      orderPublicId: order.publicId,
      data: HOLD_CLEARED,
      metadata: { holdSource: "dispute", disputeId: dispute.publicId, triggeredBy: trigger.party.userId },
    });
    Object.assign(p, { onHoldFromStatus: null, holdSource: null });
    released.push(p);
  }
  return released;
}
