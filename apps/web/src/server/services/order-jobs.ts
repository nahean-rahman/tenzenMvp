// CRON-04 `orders-auto-cancel` and CRON-05 `orders-auto-confirm` (T4-22; ADR-010 items 6 and 7; BR-ORD-05, BR-ORD-16,
// BR-DSP-02, BR-NOT-08/14/15, CTO D1 / D12). Both are pure functions of the `at` clock the route passes (now(), or the
// `now` query parameter in development/test only) and change orders ONLY through the order state service
// (order-state/: lockDueOrders, autoCancelLockedOrder, autoConfirmLockedOrder).
//
// Shape (ADR-010 item 7, CTO sign-off item 6):
// - each batch is ONE runTradeTransaction (SET LOCAL lock_timeout 5 s / statement_timeout 10 s) whose first statement
//   selects AND locks at most ORDER_JOB_BATCH (50) due orders after a cursor with `FOR UPDATE SKIP LOCKED`
//   (lockDueOrders); every row is re-checked under its lock by the row action, so a user request that won the race
//   (accept, confirm, hold, Ops cancel) leaves nothing to do;
// - at most MAX_ORDER_JOB_BATCHES (20) batches, and no new batch once ORDER_JOB_BUDGET_MS (40 s) have passed;
// - On Hold orders are not in the job statuses and an open dispute is excluded from CRON-05 (lockDueOrders); a row a
//   user request holds is skipped and taken on the next run;
// - the boundaries are inclusive: deadline ≤ at (CRON-04), auto_confirm_due_at (= delivered_at + 7 d) ≤ at (CRON-05);
// - idempotent: a re-run selects nothing already processed (status / confirmation guards);
// - notices (BR-NOT-15, BR-NOT-08) go into the batch's NoticeBatch and are written in the batch transaction, so a
//   rolled-back batch notifies nobody; e-mails go through the outbox after commit;
// - a batch that times out (409 concurrent_update) is rolled back and the run stops there (the cursor of a batch that
//   never committed is unknown, so its rows and everything after them are taken on the next run); any other error rolls
//   back its batch, sends one `system.job_failed` alert to the active Super Admins (BR-NOT-14) and the route answers 500.
//
// CRON-04 extras: with FF_NOTIFY_EXTRA on (BR-NOT-19 proposed, B-36) the supplier gets one 24-hour warning per deadline
// value for orders due in (at, at + 24 h], recorded as a `deadline_warning` timeline row (metadata
// `deadline`) so it is sent once. With FF_SUSPENDED_SUPPLIER_ORDERS on (BR-SUP-07) a suspended supplier's pending orders
// end at their deadline like every other pending order, which is what this job does anyway.
import { Prisma } from "@tenzen/db";
import type { MachineFlags } from "@tenzen/shared";
import type { PrismaClient } from "@tenzen/db";
import { getFlags } from "../flags";
import { ApiError } from "../http/errors";
import type { CronResult } from "./document-expiry";
import {
  autoCancelLockedOrder,
  autoConfirmLockedOrder,
  lockDueOrders,
  lockPayments,
  notifyOrder,
  orderParties,
  writeOrderEvent,
  SYSTEM_PARTY,
  type LockedOrder,
} from "./order-state";
import { runTradeTransaction, type TradeContext } from "./trade-state";

export const ORDERS_AUTO_CANCEL_JOB = "orders-auto-cancel";
export const ORDERS_AUTO_CONFIRM_JOB = "orders-auto-confirm";
/** ADR-010 item 7: orders per batch transaction. */
export const ORDER_JOB_BATCH = 50;
/** ADR-010 item 7: batches per run. */
export const MAX_ORDER_JOB_BATCHES = 20;
/** ADR-010 item 7: no new batch after this much wall time. */
export const ORDER_JOB_BUDGET_MS = 40_000;
/** BR-NOT-19 (B-36): the warning window before an acceptance deadline. */
export const ACCEPTANCE_WARNING_MS = 24 * 3_600_000;
/** CronResult.affectedIds maxItems (OpenAPI). */
const MAX_AFFECTED_IDS = 500;

/**
 * Run limits and test seams. The routes use the defaults; API tests shrink the limits to exercise the caps, pass a
 * counting client, and inject a failing row hook to drive the failure alert.
 */
export interface OrderJobOptions {
  batchSize?: number;
  maxBatches?: number;
  budgetMs?: number;
  /** Wall clock for the 40 s budget (defaults to Date.now). */
  wallClock?: () => number;
  client?: PrismaClient;
  /** Runs inside the batch transaction before each row action. */
  beforeRow?: (t: TradeContext, order: LockedOrder) => Promise<void>;
}

const isConcurrentUpdate = (e: unknown) =>
  e instanceof ApiError &&
  e.code === "CONFLICT" &&
  (e.details as { reason?: unknown } | undefined)?.reason === "concurrent_update";

interface BatchResult {
  selected: number;
  lastId: string | null;
  affected: string[];
}

/** BR-NOT-14: one in-app + e-mail `system.alert` to every active Super Admin; never masks the job's own error. */
export async function alertJobFailure(
  job: string,
  flags: MachineFlags,
  at: Date,
  client?: PrismaClient,
): Promise<void> {
  try {
    await runTradeTransaction(
      async (t) => {
        t.notices.add(
          "system.job_failed",
          { kind: "staff", roles: ["super_admin"] },
          { job },
          { data: { job } },
        );
      },
      { flags, at, client },
    );
  } catch (err) {
    console.error(`[cron ${job}] failure alert could not be sent`, err);
  }
}

async function runOrderJob(
  job: string,
  at: Date,
  batch: (
    t: TradeContext,
    afterId: string | null,
    limit: number,
    o: OrderJobOptions,
  ) => Promise<BatchResult>,
  o: OrderJobOptions,
  extra?: (flags: MachineFlags) => Promise<void>,
): Promise<CronResult> {
  const flags = await getFlags();
  const limit = o.batchSize ?? ORDER_JOB_BATCH;
  const maxBatches = o.maxBatches ?? MAX_ORDER_JOB_BATCHES;
  const budget = o.budgetMs ?? ORDER_JOB_BUDGET_MS;
  const wall = o.wallClock ?? Date.now;
  const started = wall();
  let cursor: string | null = null;
  let processed = 0;
  const affected: string[] = [];
  try {
    for (let i = 0; i < maxBatches; i += 1) {
      if (i > 0 && wall() - started >= budget) break;
      let r: BatchResult;
      try {
        r = await runTradeTransaction((t) => batch(t, cursor, limit, o), {
          flags,
          at,
          client: o.client,
        });
      } catch (e) {
        if (isConcurrentUpdate(e)) break; // rolled back; its rows are taken on the next run
        throw e;
      }
      processed += r.selected;
      affected.push(...r.affected);
      if (r.selected < limit || !r.lastId) break;
      cursor = r.lastId;
    }
    if (extra && wall() - started < budget) await extra(flags);
  } catch (err) {
    await alertJobFailure(job, flags, at, o.client);
    throw err;
  }
  return {
    job,
    ranAt: at.toISOString(),
    processed,
    affected: affected.length,
    affectedIds: affected.slice(0, MAX_AFFECTED_IDS),
  };
}

// ---- CRON-04 ------------------------------------------------------------------------------------------------------
async function autoCancelBatch(
  t: TradeContext,
  afterId: string | null,
  limit: number,
  o: OrderJobOptions,
): Promise<BatchResult> {
  const rows = await lockDueOrders(t, "auto_cancel", { afterId, limit });
  const affected: string[] = [];
  for (const order of rows) {
    if (o.beforeRow) await o.beforeRow(t, order);
    if (await autoCancelLockedOrder(t, order)) affected.push(order.publicId);
  }
  return { selected: rows.length, lastId: rows.at(-1)?.id ?? null, affected };
}

/**
 * BR-NOT-19 (FF_NOTIFY_EXTRA, B-36): pending orders whose deadline is in (at, at + 24 h] and that have no
 * `deadline_warning` row for that deadline value get one supplier notice and that row (a deadline extended after the
 * warning is warned again). One transaction per batch with
 * `FOR UPDATE SKIP LOCKED`, so two runs never warn twice.
 */
async function warnDueSoon(flags: MachineFlags, at: Date, o: OrderJobOptions): Promise<void> {
  if (!flags.FF_NOTIFY_EXTRA) return;
  const until = new Date(at.getTime() + ACCEPTANCE_WARNING_MS);
  const limit = o.batchSize ?? ORDER_JOB_BATCH;
  let cursor: string | null = null;
  for (let i = 0; i < (o.maxBatches ?? MAX_ORDER_JOB_BATCHES); i += 1) {
    let r: { n: number; last: string | null };
    try {
      r = await runTradeTransaction(
        async (t) => {
          const after = cursor ? Prisma.sql`AND o.id > ${cursor}::uuid` : Prisma.empty;
          t.locks.plan("order", []);
          const rows = await t.tx.$queryRaw<
            {
              id: string;
              public_id: string;
              buyer_company_id: string;
              supplier_id: string;
              acceptance_deadline: Date;
            }[]
          >`
          SELECT o.id::text AS id, o.public_id, o.buyer_company_id::text AS buyer_company_id, o.supplier_id::text AS supplier_id,
                 o.acceptance_deadline
            FROM orders o
           WHERE o.status = 'pending_supplier_acceptance' AND o.deleted_at IS NULL
             AND o.acceptance_deadline > ${at} AND o.acceptance_deadline <= ${until} ${after}
           ORDER BY o.id LIMIT ${limit} FOR UPDATE OF o SKIP LOCKED`;
          t.locks.record(
            "order",
            rows,
            rows.map((x) => x.id),
          );
          // Already warned for this deadline value? Compared here, on values read through the same driver, not in SQL
          // against the JSON text (the session time zone would shift one side).
          const warned = rows.length
            ? await t.tx.orderEvent.findMany({
                where: { orderId: { in: rows.map((x) => x.id) }, kind: "deadline_warning" },
                select: { orderId: true, metadata: true },
              })
            : [];
          const warnedKeys = new Set(
            warned.map(
              (e) =>
                `${e.orderId}|${String((e.metadata as { deadline?: unknown } | null)?.deadline ?? "")}`,
            ),
          );
          for (const row of rows) {
            const deadline =
              row.acceptance_deadline instanceof Date
                ? row.acceptance_deadline
                : new Date(String(row.acceptance_deadline));
            if (warnedKeys.has(`${row.id}|${deadline.toISOString()}`)) continue;
            await writeOrderEvent(t, {
              orderId: row.id,
              kind: "deadline_warning",
              party: SYSTEM_PARTY,
              metadata: { deadline: deadline.toISOString() },
            });
            const names = await orderParties(t, row.buyer_company_id, row.supplier_id);
            notifyOrder(
              t,
              {
                publicId: row.public_id,
                buyerCompanyId: row.buyer_company_id,
                supplierId: row.supplier_id,
              },
              "order.acceptance_warning",
              "supplier",
              {
                companyName: names.buyerName,
              },
            );
          }
          return { n: rows.length, last: rows.at(-1)?.id ?? null };
        },
        { flags, at, client: o.client },
      );
    } catch (e) {
      if (isConcurrentUpdate(e)) break;
      throw e;
    }
    if (r.n < limit || !r.last) break;
    cursor = r.last;
  }
}

/** CRON-04 (BR-ORD-05): Pending Supplier Acceptance with `acceptance_deadline` ≤ at → Cancelled (`cancel_reason = auto`). */
export function runOrdersAutoCancel(at: Date, o: OrderJobOptions = {}): Promise<CronResult> {
  return runOrderJob(ORDERS_AUTO_CANCEL_JOB, at, autoCancelBatch, o, (flags) =>
    warnDueSoon(flags, at, o),
  );
}

// ---- CRON-05 ------------------------------------------------------------------------------------------------------
async function autoConfirmBatch(
  t: TradeContext,
  afterId: string | null,
  limit: number,
  o: OrderJobOptions,
): Promise<BatchResult> {
  const rows = await lockDueOrders(t, "auto_confirm", { afterId, limit });
  // Lock order (ADR-010 item 3): every order of the batch first, then their payment records in one ascending call.
  const ids = rows.map((r) => r.id);
  const payments = ids.length
    ? await lockPayments(
        t,
        (
          await t.tx.payment.findMany({ where: { orderId: { in: ids } }, select: { id: true } })
        ).map((p) => p.id),
      )
    : [];
  const affected: string[] = [];
  for (const order of rows) {
    if (o.beforeRow) await o.beforeRow(t, order);
    if (
      await autoConfirmLockedOrder(
        t,
        order,
        payments.filter((p) => p.orderId === order.id),
      )
    )
      affected.push(order.publicId);
  }
  return { selected: rows.length, lastId: rows.at(-1)?.id ?? null, affected };
}

/**
 * CRON-05 (BR-ORD-16, D1): Delivered, unconfirmed, no open dispute, `auto_confirm_due_at` ≤ at → confirmed
 * (`auto_confirmed = true`), payment record → `pending_clearance`. The order stays Delivered.
 */
export function runOrdersAutoConfirm(at: Date, o: OrderJobOptions = {}): Promise<CronResult> {
  return runOrderJob(ORDERS_AUTO_CONFIRM_JOB, at, autoConfirmBatch, o);
}
