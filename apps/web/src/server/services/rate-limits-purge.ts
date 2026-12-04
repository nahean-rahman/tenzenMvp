// CRON-10 rate_limits purge (M6 carry-over C6-8; security L-2, reviewer N1). Deletes every `rate_limits` row whose
// `last_request` (epoch ms) is older than `at − RATE_LIMIT_RETENTION_MS` (7 days), whatever its key: the /api/v1
// fixed windows, the Better Auth rows and the Tenzen auth counters (`tz:signin-fail:*`, `tz:otp-resend:*`,
// `tz:lock-mail:*`, `tz:2fa-session:*`). Pure function of the clock it is given (`at`). Not a business rule: no spec 06
// entity changes. Each batch is its own short statement under the statement timeout; at most
// RATE_LIMIT_PURGE_MAX_BATCHES batches and no new batch after the time budget, the next run removes the rest.
// One `rate_limit.purged` audit row (system actor) per run that deleted at least one row; keys are never returned or
// logged (they hold session ids and e-mail hashes).
import {
  RATE_LIMIT_PURGE_BATCH,
  RATE_LIMIT_PURGE_JOB,
  RATE_LIMIT_PURGE_MAX_BATCHES,
  RATE_LIMIT_RETENTION_MS,
} from "@tenzen/shared";
import { SYSTEM_ACTOR, audit } from "../audit";
import { db } from "../db";
import type { CronResult } from "./document-expiry";

/** No new batch starts after this much wall time (contract: 40 s). */
export const RATE_LIMIT_PURGE_BUDGET_MS = 40_000;

export interface PurgeOptions {
  batchSize?: number;
  maxBatches?: number;
  budgetMs?: number;
  /** Wall clock for the time budget (not the job clock `at`); injectable for tests. */
  wallClock?: () => number;
}

/** CronResult without `affectedIds`: the deleted keys are never returned (contract). */
export type RateLimitsPurgeResult = Omit<CronResult, "affectedIds">;

export async function runRateLimitsPurge(at: Date, opts: PurgeOptions = {}): Promise<RateLimitsPurgeResult> {
  const batchSize = opts.batchSize ?? RATE_LIMIT_PURGE_BATCH;
  const maxBatches = opts.maxBatches ?? RATE_LIMIT_PURGE_MAX_BATCHES;
  const budgetMs = opts.budgetMs ?? RATE_LIMIT_PURGE_BUDGET_MS;
  const wall = opts.wallClock ?? Date.now;
  const cutoff = BigInt(at.getTime() - RATE_LIMIT_RETENTION_MS);
  const started = wall();

  let deleted = 0;
  let batches = 0;
  while (batches < maxBatches && wall() - started < budgetMs) {
    // The outer `last_request` filter is re-checked on the row version being deleted, so a counter bumped between
    // the inner select and the delete (a window that is running again) is never removed.
    const n = await db().$executeRaw`
      DELETE FROM rate_limits
      WHERE id IN (SELECT id FROM rate_limits WHERE last_request < ${cutoff} ORDER BY id LIMIT ${batchSize})
        AND last_request < ${cutoff}`;
    batches += 1;
    deleted += n;
    if (n < batchSize) break;
  }

  if (deleted > 0) {
    await audit(db(), {
      actor: SYSTEM_ACTOR,
      action: "rate_limit.purged",
      entityType: "RateLimit",
      metadata: { deleted, cutoff: new Date(Number(cutoff)).toISOString(), batches },
    });
  }
  return { job: RATE_LIMIT_PURGE_JOB, ranAt: at.toISOString(), processed: deleted, affected: deleted };
}
