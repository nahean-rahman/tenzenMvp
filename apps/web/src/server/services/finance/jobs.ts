// Backend package A (T5-09): CRON-06 `clearance-eligibility` — proposed BR-PAY-09 automatic clearance (B-14), served
// only while FF_AUTO_CLEAR is on (the route's flag gate answers 404 otherwise). Eligibility is a predicate, never a stored
// state (CTO D2, ADR-011 item 2), so with the flag off nothing has to run for the clearance queue to be right.
//
// With the flag on the job clears every payment the CTO D2 predicate calls eligible at `at`, exactly as PAY-05 does
// (order-state `clearPayment`: payment → Cleared, order → Payment Cleared → Completed while FF_COMPLETE_ON_SETTLEMENT is
// off, BR-NOT-09 notices) with the system actor. Candidates are read in batches of 50 (ascending id); each payment is
// cleared in its own transaction that locks order → payment with `SKIP LOCKED` and re-checks the predicate under the
// lock, so a row a user request holds is left for the next run and a re-run clears nothing twice (idempotent).
//
// Open issue (T5-13): the frozen payment and order machines list only `admin.finance.clear` on `clear` /
// `clear_payment`; until they also allow `system` behind FF_AUTO_CLEAR, every row is refused (403) and counted as
// processed but not affected.
import { clearanceState } from "@tenzen/shared";
import { db } from "../../db";
import { getFlags } from "../../flags";
import type { CronResult } from "../document-expiry";
import { clearanceEligibleWhere } from "../finance/eligibility";
import { clearPayment, lockOrders, lockPayments, systemCaller } from "../order-state";
import { runTradeTransaction } from "../trade-state";

export const CLEARANCE_JOB = "clearance-eligibility";
export const CLEARANCE_JOB_BATCH = 50;
const MAX_BATCHES = 20;
const MAX_AFFECTED_IDS = 500;

export async function runClearanceEligibility(at: Date): Promise<CronResult> {
  const flags = await getFlags();
  let afterId: string | null = null;
  let processed = 0;
  const affected: string[] = [];
  for (let b = 0; b < MAX_BATCHES; b += 1) {
    const batch: { id: string; orderId: string }[] = await db().payment.findMany({
      where: { AND: [clearanceEligibleWhere(at), ...(afterId ? [{ id: { gt: afterId } }] : [])] },
      orderBy: { id: "asc" },
      take: CLEARANCE_JOB_BATCH,
      select: { id: true, orderId: true },
    });
    if (!batch.length) break;
    afterId = batch[batch.length - 1]!.id;
    for (const c of batch) {
      processed += 1;
      try {
        const done = await runTradeTransaction(
          async (t) => {
            const [order] = await lockOrders(t, [c.orderId], { skipLocked: true });
            if (!order) return null;
            const payments = await lockPayments(t, [c.id], { skipLocked: true });
            const p = payments[0];
            if (!p) return null;
            const state = clearanceState(
              { status: p.status, clearanceEligibleAt: p.clearanceEligibleAt ?? null, holdSource: p.holdSource ?? null },
              { hasOpenDispute: order.hasOpenDispute },
              t.at,
            );
            if (!state.eligible) return null;
            const r = await clearPayment(t, order, p, systemCaller(), {});
            return r.order.publicId;
          },
          { flags, at },
        );
        if (done) affected.push(done);
      } catch (err) {
        console.error(`[cron ${CLEARANCE_JOB}] payment ${c.id} not cleared`, err instanceof Error ? err.message : err);
      }
    }
    if (batch.length < CLEARANCE_JOB_BATCH) break;
  }
  return {
    job: CLEARANCE_JOB,
    ranAt: at.toISOString(),
    processed,
    affected: affected.length,
    affectedIds: affected.slice(0, MAX_AFFECTED_IDS),
  };
}
