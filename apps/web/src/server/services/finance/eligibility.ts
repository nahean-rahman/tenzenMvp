// ADR-011 item 2 (CTO D2; BR-PAY-03/04/05) and CTO D7: the SQL side of the clearance predicate and the open-dispute
// rule. The pure predicate is `clearanceState` in @tenzen/shared (clearance.ts); this file holds its query forms, so the
// PAY-04 queue, the PAY-01 / ADASH-01 counts and PAY-05's guard can never disagree:
//   eligible ⇔ payments.status = pending_clearance ∧ clearance_eligible_at ≤ at ∧ orders.has_open_dispute = false
//              ∧ payment not on hold (implied by the status).
// "Eligible" is never stored; no job has to run for the queue to be right. (ADR-011 names this file
// `finance/clearance.ts`; the task plan T5-08 names it `finance/eligibility.ts`, which is this file.)
import { Prisma, type DbOrTx } from "@tenzen/db";
import { DISPUTE_OPEN_STATUSES } from "@tenzen/shared";

/** Prisma `where` for payments eligible for clearance at `at` (PAY-04 `view=eligible`, counts). */
export function clearanceEligibleWhere(at: Date): Prisma.PaymentWhereInput {
  return {
    status: "pending_clearance",
    clearanceEligibleAt: { lte: at },
    order: { hasOpenDispute: false, deletedAt: null },
  };
}

/** Pending Clearance but not yet eligible by time (PAY-04 `view=upcoming`): no open dispute, eligible date after `at`. */
export function clearanceUpcomingWhere(at: Date): Prisma.PaymentWhereInput {
  return {
    status: "pending_clearance",
    OR: [{ clearanceEligibleAt: null }, { clearanceEligibleAt: { gt: at } }],
    order: { hasOpenDispute: false, deletedAt: null },
  };
}

/** Blocked (PAY-04 `view=blocked`): on hold, or Pending Clearance on an order with an open dispute. */
export function clearanceBlockedWhere(): Prisma.PaymentWhereInput {
  return {
    OR: [{ status: "on_hold" }, { status: "pending_clearance", order: { hasOpenDispute: true } }],
    order: { deletedAt: null },
  };
}

/**
 * The SQL form of `clearanceEligibleWhere` for raw queries (dashboards). `p` / `o` are the aliases of `payments` and
 * `orders` in the caller's query.
 */
export function clearanceEligibleSql(at: Date, aliases: { payment: string; order: string } = { payment: "p", order: "o" }): Prisma.Sql {
  const p = Prisma.raw(aliases.payment);
  const o = Prisma.raw(aliases.order);
  return Prisma.sql`${p}.status = 'pending_clearance' AND ${p}.clearance_eligible_at <= ${at} AND ${o}.has_open_dispute = false AND ${o}.deleted_at IS NULL`;
}

/**
 * CTO D7 / BR-PAY-04: does the order have a dispute in Open / Investigating / Waiting for Information? Reads the
 * disputes themselves (index `disputes_live_by_order_idx`), not the `orders.has_open_dispute` flag, so the resolve /
 * close path can recompute the flag (`excludeDisputeId`: the dispute being resolved or closed in this transaction).
 */
export async function hasOpenDispute(
  client: DbOrTx,
  orderId: string,
  o: { excludeDisputeId?: string } = {},
): Promise<boolean> {
  const n = await client.dispute.count({
    where: {
      orderId,
      status: { in: [...DISPUTE_OPEN_STATUSES] },
      ...(o.excludeDisputeId ? { id: { not: o.excludeDisputeId } } : {}),
    },
  });
  return n > 0;
}
