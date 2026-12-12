// CRON-02 `quotations-expire` and CRON-03 `rfqs-expire` (ADR-008 items 5 and 6, D-25 J1/J2). Both are pure functions of
// the `at` clock the route passes (now(), or the `now` query parameter in development/test only) and run through the
// trade-state module: no status is written here directly.
//
// Shape (ADR-008 item 5, carry-over C3): each batch is ONE runTradeTransaction (SET LOCAL lock_timeout 5s /
// statement_timeout 10s) that reads at most TRADE_LOCK_BATCH candidate ids after a cursor, locks them with
// `FOR UPDATE SKIP LOCKED`, re-checks each row under the lock and moves it with `expire` (system actor, one audit row in
// the same transaction). The loop stops when a batch finds no candidates or after MAX_EXPIRY_BATCHES. A row a user
// request is holding is skipped and taken on the next run (writes already treat it as expired, item 6). Idempotent: the
// status guards and the under-lock re-check make a re-run find nothing. A batch that still hits a lock timeout
// (409 concurrent_update) is left for the next run; the job carries on with the next batch.
//
//   CRON-02: open head quotations (submitted, revision_requested, revised; snapshots excluded) with
//            valid_until < UTC date(at) (BR-QT-03, BR-QT-13 / B-77) → expired. RFQ and inquiry unchanged. Notices
//            `quotation.expired_buyer` / `quotation.expired_supplier` are BR-NOT-20 (B-68): sent only with
//            FF_NOTIFY_TRADE_EVENTS on (trade-notify gates them); suppressed while the source is held (ADR-008 item 8).
//   CRON-03: live RFQs (published, quotes_received, shortlisted), not deleted, deadline ≤ at (BR-RFQ-05) → expired;
//            awarded / closed / cancelled / removed are never touched. FF_RFQ_CLOSE_RULES on (BR-RFQ-12, B-07): open head
//            quotations → not_selected (`rfq_ended`, ADR-008 item 3; the RFQ is locked before them); off: they stay
//            open and expire on validity (CRON-02). Hold marks are ignored for the expiry itself (item 8).
//            BR-NOT-15 (approved, not gated): `rfq.expired_buyer` to the buyer company's members holding
//            `buyer.rfqs.view` and `rfq.expired_supplier` to the members holding `supplier.rfqs.view` of every
//            supplier with a non-draft head quotation on the RFQ. Event keys as the CRON-03 contract / scope §7 list
//            them; the buyer key `quotation.decision` has no buyer preference switch (open question B-80).
// Notices (T4-F1, performance M3 S8, ADR-010 item 8): both jobs add their notices to the transaction's NoticeBatch,
// which runTradeTransaction flushes once per batch: recipients, users and NPREF preferences are read once for the whole
// batch and the in-app rows and outbox e-mails are written with one `createMany` each, instead of a fan-out per RFQ.
import { QUOTATION_OPEN, RFQ_LIVE, type MachineFlags } from "@tenzen/shared";
import { SYSTEM_ACTOR, type RequestMeta } from "../audit";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError } from "../http/errors";
import type { QuotationSource } from "../notify/registry";
import type { CronResult } from "./document-expiry";
import {
  TRADE_LOCK_BATCH,
  TRADE_SIDE_EFFECTS,
  applySideEffect,
  effectiveStatusOf,
  lockQuotations,
  lockRfqs,
  move,
  runTradeTransaction,
  type LockedRfq,
  type TradeContext,
} from "./trade-state";

export const QUOTATIONS_EXPIRE_JOB = "quotations-expire";
export const RFQS_EXPIRE_JOB = "rfqs-expire";
/** ADR-008 item 5: at most this many batches per run. */
export const MAX_EXPIRY_BATCHES = 20;
/** CronResult.affectedIds maxItems (OpenAPI). */
const MAX_AFFECTED_IDS = 500;

/** 00:00 UTC of `at`'s UTC date: a DATE `valid_until` below it has passed (BR-QT-13). */
const utcDayStart = (at: Date) => new Date(`${at.toISOString().slice(0, 10)}T00:00:00.000Z`);

const isConcurrentUpdate = (e: unknown) =>
  e instanceof ApiError && e.code === "CONFLICT" && (e.details as { reason?: unknown } | undefined)?.reason === "concurrent_update";

/**
 * Runs batches until one reads nothing or the cap is reached. A batch that times out on a lock is skipped (its rows
 * are taken next run) and the cursor still advances past its candidates.
 */
async function runBatches(
  job: string,
  at: Date,
  candidates: (afterId: string | null) => Promise<string[]>,
  batch: (t: TradeContext, ids: string[]) => Promise<string[]>,
  flags: MachineFlags,
): Promise<CronResult> {
  let cursor: string | null = null;
  let processed = 0;
  const affected: string[] = [];
  for (let i = 0; i < MAX_EXPIRY_BATCHES; i += 1) {
    const ids = await candidates(cursor);
    if (!ids.length) break;
    processed += ids.length;
    cursor = ids[ids.length - 1]!;
    try {
      affected.push(...(await runTradeTransaction((t) => batch(t, ids), { flags, at })));
    } catch (e) {
      if (!isConcurrentUpdate(e)) throw e; // rolled back: these rows are taken on the next run
    }
  }
  return {
    job,
    ranAt: at.toISOString(),
    processed,
    affected: affected.length,
    affectedIds: affected.slice(0, MAX_AFFECTED_IDS),
  };
}

// ---- CRON-02 ------------------------------------------------------------------------------------------------------
export async function runQuotationsExpire(at: Date): Promise<CronResult> {
  const flags = await getFlags();
  const dayStart = utcDayStart(at);
  return runBatches(
    QUOTATIONS_EXPIRE_JOB,
    at,
    async (afterId) =>
      (
        await db().quotation.findMany({
          where: {
            parentQuotationId: null,
            status: { in: [...QUOTATION_OPEN] },
            validUntil: { lt: dayStart },
            ...(afterId ? { id: { gt: afterId } } : {}),
          },
          select: { id: true },
          orderBy: { id: "asc" },
          take: TRADE_LOCK_BATCH,
        })
      ).map((q) => q.id),
    async (t, ids) => {
      const locked = await lockQuotations(t, ids, { skipLocked: true });
      const expired: string[] = [];
      for (const q of locked) {
        // Re-check under the lock: a user request may have moved it (or a revision snapshot slipped in).
        if (q.parentQuotationId || effectiveStatusOf(t, "quotation", q) !== "expired" || q.status === "expired") continue;
        const from = q.status;
        await move(t, "quotation", q, {
          to: "expired",
          action: "expire",
          actor: SYSTEM_ACTOR,
          before: { status: from, validUntil: q.validUntil?.toISOString().slice(0, 10) ?? null },
          metadata: { job: QUOTATIONS_EXPIRE_JOB },
        });
        expired.push(q.publicId);
        const parents = await t.tx.quotation.findUniqueOrThrow({
          where: { id: q.id },
          select: { rfq: { select: { publicId: true, heldAt: true } }, inquiry: { select: { publicId: true, heldAt: true } } },
        });
        const source: QuotationSource | null = parents.rfq
          ? { kind: "rfq", publicId: parents.rfq.publicId }
          : parents.inquiry
            ? { kind: "inquiry", publicId: parents.inquiry.publicId }
            : null;
        if (!source) continue; // no context to link to (not created by SQT-01): expired, nobody to point at
        const held = !!(parents.rfq?.heldAt ?? parents.inquiry?.heldAt);
        const data = { quotationId: q.publicId };
        // BR-NOT-20 (proposed, B-68): both parties, only with FF_NOTIFY_TRADE_EVENTS on (notifyTrade gates it).
        t.notices.add(
          "quotation.expired_buyer",
          { kind: "buyer", companyId: q.buyerCompanyId, permission: "buyer.quotations.view" },
          { quotationPublicId: q.publicId, source },
          { held, data },
        );
        t.notices.add(
          "quotation.expired_supplier",
          { kind: "supplier", companyId: q.supplierId, permission: "supplier.quotations.view" },
          { quotationPublicId: q.publicId, source },
          { held, data },
        );
      }
      return expired;
    },
    flags,
  );
}

// ---- CRON-03 ------------------------------------------------------------------------------------------------------
export async function runRfqsExpire(at: Date): Promise<CronResult> {
  const flags = await getFlags();
  return runBatches(
    RFQS_EXPIRE_JOB,
    at,
    async (afterId) =>
      (
        await db().rfq.findMany({
          where: {
            status: { in: [...RFQ_LIVE] },
            deletedAt: null,
            deadline: { lte: at },
            ...(afterId ? { id: { gt: afterId } } : {}),
          },
          select: { id: true },
          orderBy: { id: "asc" },
          take: TRADE_LOCK_BATCH,
        })
      ).map((r) => r.id),
    async (t, ids) => {
      // RFQs first (ADR-008 item 5); a row another request holds is left for the next run.
      const locked = (await lockRfqs(t, ids, { skipLocked: true })).filter(
        (r) => !r.deletedAt && r.status !== "expired" && effectiveStatusOf(t, "rfq", r) === "expired",
      );
      return expireLockedRfqs(t, locked, { metadata: { job: RFQS_EXPIRE_JOB }, notifySuppliers: true });
    },
    flags,
  );
}

/**
 * CRON-03's effect on RFQs already locked in this transaction whose time ended (`expire`, system actor): the
 * FF_RFQ_CLOSE_RULES side effect on their open head quotations and the BR-NOT-15 notices. `notifySuppliers` false sends
 * the buyer notice only: ATRD-13 releasing an RFQ that expired while held (B-70 edge b, approved D-31) delivers it as
 * Expired, tells the buyer as usual and tells no supplier (none could see it). Returns the expired public ids.
 */
export async function expireLockedRfqs(
  t: TradeContext,
  locked: LockedRfq[],
  o: { metadata: Record<string, unknown>; notifySuppliers: boolean; meta?: RequestMeta },
): Promise<string[]> {
  const expired: string[] = [];
  for (const r of locked) {
    await move(t, "rfq", r, {
      to: "expired",
      action: "expire",
      actor: SYSTEM_ACTOR,
      before: { status: r.status, deadline: r.deadline?.toISOString() ?? null },
      metadata: o.metadata,
      ...(o.meta ? { meta: o.meta } : {}),
    });
    expired.push(r.publicId);
  }
  if (!expired.length) return expired;

  // FF_RFQ_CLOSE_RULES (B-07): open head quotations → not_selected, locked after every RFQ of this batch in one
  // ascending call (a waiting lock: the RFQ locks already keep user requests out).
  if (t.flags.FF_RFQ_CLOSE_RULES) {
    const open = await t.tx.quotation.findMany({
      where: { rfqId: { in: locked.map((r) => r.id) }, parentQuotationId: null, status: { in: [...QUOTATION_OPEN] } },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    const byId = new Map(locked.map((r) => [r.id, r.publicId]));
    for (const q of await lockQuotations(t, open.map((x) => x.id))) {
      await applySideEffect(t, TRADE_SIDE_EFFECTS.quotationOnRfqEnded, q, {
        actor: SYSTEM_ACTOR,
        data: { decidedAt: t.at },
        metadata: { ...o.metadata, rfqId: byId.get(q.rfqId ?? "") ?? null },
        ...(o.meta ? { meta: o.meta } : {}),
      });
    }
  }

  // BR-NOT-15: buyer and every quoting supplier (non-draft head quotation); in-app rows when the batch flushes at the
  // end of this transaction, e-mail after commit.
  const details = await t.tx.rfq.findMany({
    where: { id: { in: locked.map((r) => r.id) } },
    select: { id: true, publicId: true, title: true, heldAt: true, buyerCompanyId: true },
    orderBy: { id: "asc" },
  });
  const quoting = o.notifySuppliers
    ? await t.tx.quotation.findMany({
        where: { rfqId: { in: details.map((d) => d.id) }, parentQuotationId: null, status: { not: "draft" } },
        select: { rfqId: true, supplierId: true },
        distinct: ["rfqId", "supplierId"],
        orderBy: [{ rfqId: "asc" }, { supplierId: "asc" }],
      })
    : [];
  for (const d of details) {
    const params = { rfqPublicId: d.publicId, rfqTitle: d.title };
    const data = { rfqId: d.publicId };
    t.notices.add("rfq.expired_buyer", { kind: "buyer", companyId: d.buyerCompanyId, permission: "buyer.rfqs.view" }, params, {
      data,
    });
    for (const q of quoting.filter((x) => x.rfqId === d.id)) {
      t.notices.add(
        "rfq.expired_supplier",
        { kind: "supplier", companyId: q.supplierId, permission: "supplier.rfqs.view" },
        params,
        // A held RFQ is invisible to suppliers (ADR-008 item 8): they are not told until staff release it.
        { held: !!d.heldAt, data },
      );
    }
  }
  return expired;
}
