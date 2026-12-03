// CTO D1 / BR-PAY-01 / BR-PAY-03 (ADR-010 item 4): the order's payment TRACKING record (D-24: no money moves).
// - Accept (SORD-03) creates one `awaiting` row (`created_reason = order_accepted`, amount = order total, order currency),
//   audit `payment.created` with the system actor and `metadata.triggeredBy`. The partial unique index
//   `payments_one_per_order_uq` backs "one row per order"; a replay of accept is already a 409 on the order guard.
// - Delivery confirmation (ORD-08, CRON-05) moves it to `pending_clearance` from `awaiting` (only while
//   FF_PAYMENT_INSTALMENTS is off, B-13) or `received`, with `clearance_eligible_at` = confirmation + 3 days. With B-13 on
//   and the row still `awaiting` it stays unchanged. No row (an order forced past Accepted) → created first.
// - A payment of an order cancelled after acceptance stays `awaiting` until M5 defines refund records (CTO sign-off 5).
import { ORDER_CLEARANCE_DAYS, addOrderDays } from "@tenzen/shared";
import { audit } from "../../audit";
import { concurrentUpdate, type TradeContext } from "../trade-state";
import { systemCaller, type OrderCaller } from "./events";
import type { LockedOrder, LockedPayment } from "./locks";
import { movePayment } from "./moves";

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
  const payment: LockedPayment = { id: row.id, orderId: order.id, status: "awaiting", createdReason: "order_accepted" };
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

export type PaymentConfirmationResult = "moved" | "unchanged";

/** BR-PAY-03: the payment side of a delivery confirmation (buyer ORD-08 or CRON-05). */
export async function movePaymentOnConfirmation(
  t: TradeContext,
  order: LockedOrder,
  payments: LockedPayment[],
  trigger: OrderCaller,
): Promise<{ payment: LockedPayment; result: PaymentConfirmationResult }> {
  const { payment } = await ensurePaymentRecord(t, order, payments, trigger);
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
