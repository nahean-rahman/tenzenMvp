// CRON-08 `disputes-auto-close` (BR-DSP-10: Resolved → Closed after 7 days with no appeal; T5-10). A pure function of the
// `at` clock the route passes (now(), or the `now` query parameter in development/test only). Shape as CRON-04/05
// (ADR-010 item 7):
// - each batch is ONE runTradeTransaction: due ids after a cursor (`resolved_at ≤ at − 7 d`, ascending id, at most
//   DISPUTE_JOB_BATCH), then the order → payment → dispute locks with `FOR UPDATE SKIP LOCKED` (lockDisputeGraphs);
//   every row is re-checked under its lock (a dispute appealed or closed meanwhile is left alone);
// - the close goes through dispute-state `closeDispute` (actor `system`; audit `dispute.closed`, a `dispute_events` row)
//   and its hold release check (audit `payment.released` when the last open dispute ends; a no-op when already released);
// - a graph whose order payments were not all locked (another request holds one) is skipped and taken on the next run,
//   so a dispute hold is never left behind;
// - idempotent: a closed dispute is never selected again; no notice (the parties saw the resolution);
// - at most MAX_DISPUTE_JOB_BATCHES batches and no new batch after DISPUTE_JOB_BUDGET_MS; a batch that times out stops
//   the run (rolled back, taken next time); any other error alerts the Super Admins (BR-NOT-14) and the route answers 500.
import type { PrismaClient } from "@tenzen/db";
import { getFlags } from "../../flags";
import { ApiError } from "../../http/errors";
import type { CronResult } from "../document-expiry";
import { alertJobFailure } from "../order-jobs";
import { closeDispute } from "../dispute-state";
import { dueResolvedDisputeIds, lockDisputeGraphs, systemCaller, type DisputeGraph } from "../order-state";
import { runTradeTransaction, type TradeContext } from "../trade-state";

export const DISPUTES_AUTO_CLOSE_JOB = "disputes-auto-close";
/** BR-DSP-10: days after `resolved_at`. */
export const DISPUTE_AUTO_CLOSE_DAYS = 7;
export const DISPUTE_JOB_BATCH = 50;
export const MAX_DISPUTE_JOB_BATCHES = 20;
export const DISPUTE_JOB_BUDGET_MS = 40_000;
const MAX_AFFECTED_IDS = 500;
const DAY_MS = 86_400_000;

export interface DisputeJobOptions {
  batchSize?: number;
  maxBatches?: number;
  budgetMs?: number;
  wallClock?: () => number;
  client?: PrismaClient;
  /** Test seam: runs inside the batch transaction before each close. */
  beforeRow?: (t: TradeContext, g: DisputeGraph) => Promise<void>;
}

const isConcurrentUpdate = (e: unknown) =>
  e instanceof ApiError && e.code === "CONFLICT" && (e.details as { reason?: unknown } | undefined)?.reason === "concurrent_update";

async function closeBatch(t: TradeContext, afterId: string | null, limit: number, o: DisputeJobOptions) {
  const resolvedBefore = new Date(t.at.getTime() - DISPUTE_AUTO_CLOSE_DAYS * DAY_MS);
  const ids = await dueResolvedDisputeIds(t, { resolvedBefore, afterId, limit });
  const graphs = await lockDisputeGraphs(t, ids, { skipLocked: true });
  const affected: string[] = [];
  for (const g of graphs) {
    // Re-check under the lock: still Resolved and still due.
    if (g.dispute.status !== "resolved" || !g.dispute.resolvedAt || g.dispute.resolvedAt.getTime() > resolvedBefore.getTime()) continue;
    const all = await t.tx.payment.count({ where: { orderId: g.order.id } });
    if (all !== g.payments.length) continue;
    if (o.beforeRow) await o.beforeRow(t, g);
    await closeDispute(t, g, systemCaller(), { metadata: { job: DISPUTES_AUTO_CLOSE_JOB } });
    affected.push(g.dispute.publicId);
  }
  return { selected: ids.length, lastId: ids.at(-1) ?? null, affected };
}

export async function runDisputesAutoClose(at: Date, o: DisputeJobOptions = {}): Promise<CronResult> {
  const flags = await getFlags();
  const limit = o.batchSize ?? DISPUTE_JOB_BATCH;
  const maxBatches = o.maxBatches ?? MAX_DISPUTE_JOB_BATCHES;
  const budget = o.budgetMs ?? DISPUTE_JOB_BUDGET_MS;
  const wall = o.wallClock ?? Date.now;
  const started = wall();
  let cursor: string | null = null;
  let processed = 0;
  const affected: string[] = [];
  try {
    for (let i = 0; i < maxBatches; i += 1) {
      if (i > 0 && wall() - started >= budget) break;
      let r: Awaited<ReturnType<typeof closeBatch>>;
      try {
        const after = cursor;
        r = await runTradeTransaction((t) => closeBatch(t, after, limit, o), { flags, at, client: o.client });
      } catch (e) {
        if (isConcurrentUpdate(e)) break;
        throw e;
      }
      processed += r.selected;
      affected.push(...r.affected);
      if (r.selected < limit || !r.lastId) break;
      cursor = r.lastId;
    }
  } catch (err) {
    await alertJobFailure(DISPUTES_AUTO_CLOSE_JOB, flags, at, o.client);
    throw err;
  }
  return { job: DISPUTES_AUTO_CLOSE_JOB, ranAt: at.toISOString(), processed, affected: affected.length, affectedIds: affected.slice(0, MAX_AFFECTED_IDS) };
}
