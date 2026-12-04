// CTO D1 / BR-PAY-01 / BR-PAY-03 (ADR-010 item 4): the order's payment TRACKING record (D-24: no money moves).
// - Accept (SORD-03) creates one `awaiting` row (`created_reason = order_accepted`, amount = order total, order currency),
//   audit `payment.created` with the system actor and `metadata.triggeredBy`. The partial unique index
//   `payments_one_per_order_uq` backs "one row per order"; a replay of accept is already a 409 on the order guard.
// - Delivery confirmation (ORD-08, CRON-05) moves it to `pending_clearance` from `awaiting` (only while
//   FF_PAYMENT_INSTALMENTS is off, B-13) or `received`, with `clearance_eligible_at` = confirmation + 3 days. With B-13 on
//   and the row still `awaiting` it stays unchanged. No row (an order forced past Accepted) → created first.
// - A payment of an order cancelled after acceptance stays `awaiting` until M5 defines refund records (CTO sign-off 5).
import { ORDER_CLEARANCE_DAYS, PAYMENT_HOLDABLE, addOrderDays, clearanceState, type OrderStatus } from "@tenzen/shared";
import { audit } from "../../audit";
import { conflict, type ApiError } from "../../http/errors";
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
  const movable = payment.status === "received" || (payment.status === "awaiting" && t.flags.FF_PAYMENT_INSTALMENTS !== true);
  if (!movable) return { payment, result: "unchanged" };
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
  input: { note?: string | null } = {},
): Promise<ClearPaymentResult> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  if (p.orderId !== order.id) throw new Error("order-state: payment does not belong to the locked order");
  const state = clearanceState(
    { status: p.status, clearanceEligibleAt: p.clearanceEligibleAt ?? null, holdSource: p.holdSource ?? null },
    { hasOpenDispute: order.hasOpenDispute },
    t.at,
  );
  if (!state.eligible) throw paymentConflict(p, "clear", { blockedBy: state.blockedBy, eligibleAt: state.eligibleAt });
  await movePayment(t, p, {
    to: "cleared",
    action: "clear",
    caller,
    orderPublicId: order.publicId,
    data: { clearedById: caller.party.userId, clearedAt: t.at },
    metadata: input.note ? { note: input.note } : {},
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
  order: Pick<LockedOrder, "publicId" | "buyerCompanyId" | "supplierId">,
  row: LockedPayment,
  caller: OrderCaller,
  input: { dispute: { id: string; publicId: string }; amountMinor: bigint; reference: string; note?: string | null },
): Promise<{ payment: LockedPayment; result: "refunded" | "partially_refunded" }> {
  assertWritable(caller);
  const p = lockedPayment(t, row);
  const POST_RECEIPT = ["received", "pending_clearance", "cleared", "settled", "on_hold"];
  if (!POST_RECEIPT.includes(p.status) || (p.refundDisputeId ?? null) !== null) throw paymentConflict(p, "record_refund");
  const full = p.amountMinor !== undefined && input.amountMinor >= p.amountMinor;
  const to = full ? "refunded" : "partially_refunded";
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
