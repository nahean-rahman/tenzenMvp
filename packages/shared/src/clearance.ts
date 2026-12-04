// Clearance eligibility (ADR-011 item 2, CTO D2; BR-PAY-03/04/05; components/schemas/ClearanceState). Eligibility is a
// predicate evaluated at read and write time, never a stored state: a payment is eligible for Finance clearance (PAY-05)
// exactly when
//   payments.status = pending_clearance ∧ clearance_eligible_at ≤ at ∧ orders.has_open_dispute = false ∧ not on hold.
// `clearance_eligible_at` is set once by delivery confirmation (ORD-08 / CRON-05) to confirmation + 3 days
// (ORDER_CLEARANCE_DAYS). The server's SQL form is `clearanceEligibleWhere(at)` in
// apps/web/src/server/services/finance/eligibility.ts; the UI imports this function for badges ("Eligible",
// "Eligible on 27 Nov 2026", "Held: dispute"). Pure; no Zod, so browser bundles stay small.
import type { PaymentStatus } from "./status-machines";

/** components/schemas/ClearanceBlockedBy: why a payment is not (yet) clearable. */
export const CLEARANCE_BLOCKERS = ["not_pending", "not_yet", "dispute", "hold"] as const;
export type ClearanceBlockedBy = (typeof CLEARANCE_BLOCKERS)[number];

/** components/schemas/ClearanceState. `eligibleAt` is an ISO timestamp (or null before confirmation). */
export interface ClearanceState {
  eligible: boolean;
  eligibleAt: string | null;
  blockedBy: ClearanceBlockedBy | null;
}

/** The payment facts the predicate reads (a Prisma row or a DTO). */
export interface ClearancePaymentInput {
  status: PaymentStatus | string;
  clearanceEligibleAt: Date | string | null;
}

/** The order facts the predicate reads. */
export interface ClearanceOrderInput {
  hasOpenDispute: boolean;
}

const toDate = (v: Date | string | null): Date | null =>
  v === null ? null : v instanceof Date ? v : new Date(v);

/**
 * The CTO D2 predicate with the reason it fails. Order of the reasons (first match wins): a payment on hold → `hold`
 * (a dispute hold also reports `dispute`, see below); not Pending Clearance → `not_pending`; an open dispute on the order
 * → `dispute`; `clearance_eligible_at` missing or after `at` → `not_yet`. Boundaries are timestamps compared with `≤ at`
 * (no day rounding, ADR-010 item 6).
 *
 * `holdSource` (optional): a payment held by a dispute reports `dispute` rather than `hold`, so the UI reads
 * "Held: dispute" for both an `on_hold` dispute row and an `awaiting` / `pending_clearance` row of a disputed order.
 */
export function clearanceState(
  payment: ClearancePaymentInput & { holdSource?: "finance" | "dispute" | null },
  order: ClearanceOrderInput,
  at: Date,
): ClearanceState {
  const eligibleAtDate = toDate(payment.clearanceEligibleAt);
  const eligibleAt = eligibleAtDate ? eligibleAtDate.toISOString() : null;
  let blockedBy: ClearanceBlockedBy | null = null;
  if (payment.status === "on_hold")
    blockedBy = payment.holdSource === "dispute" ? "dispute" : "hold";
  else if (payment.status !== "pending_clearance") blockedBy = "not_pending";
  else if (order.hasOpenDispute) blockedBy = "dispute";
  else if (!eligibleAtDate || eligibleAtDate.getTime() > at.getTime()) blockedBy = "not_yet";
  return { eligible: blockedBy === null, eligibleAt, blockedBy };
}

/** Boolean form of clearanceState (the queue filter and PAY-05's guard). */
export function isClearanceEligible(
  payment: ClearancePaymentInput,
  order: ClearanceOrderInput,
  at: Date,
): boolean {
  return clearanceState(payment, order, at).eligible;
}
