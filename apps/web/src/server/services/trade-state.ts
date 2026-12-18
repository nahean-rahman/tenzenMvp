// ADR-008: the trade-state module. It is the ONLY code that changes `inquiries.status`, `rfqs.status` or
// `quotations.status` (and, from T3-15, the only code that creates an order from a quotation). Endpoints (INQ, SINQ,
// RFQ, BQT, SQT, ATRD) and jobs (CRON-02/03, ASUP-03) call it inside one `runTradeTransaction`. A direct `status:`
// write to these three tables anywhere else is a blocking review finding (ADR-008 item 1).
//
// What this file guarantees:
// - Transaction shape (item 5): one interactive READ COMMITTED transaction that starts with `lock_timeout = 5s` and
//   `statement_timeout = 10s` (SET LOCAL, carry-over C3). A lock wait or statement past those limits (SQLSTATE 55P03 /
//   57014) and a Prisma transaction timeout answer 409 `concurrent_update`, never 500. In-app notification rows are
//   written inside the transaction; queued e-mails go out only after commit (BR-NOT-18), and a failed send never undoes
//   the change.
// - Lock order (item 5; ADR-010 item 3): `SELECT … FOR UPDATE` in one global order, RFQ → quotations (ascending id) →
//   inquiry → order → shipment → payment → dispute → settlement (ADR-011 item 1), enforced per transaction by TradeLocks (the order state service in
//   services/order-state/ locks the last three through the same object); a call out of order throws before it locks anything (a programming error, so a
//   deadlock can never be written by accident). `skipLocked` gives the jobs `FOR UPDATE SKIP LOCKED`.
// - Moves (items 2, 6, 7): `move()` only works on a row locked in this transaction, refuses revision snapshots, checks
//   the machine from the row's EFFECTIVE status (an open quotation past `valid_until` (BR-QT-13) or a live RFQ past its
//   deadline already counts as `expired`, so any move but `expire` is 409 with `details.effectiveStatus`), honours
//   flagged rows (off → 409), writes exactly one audit row through `transition()` (BR-GEN-06) and applies a
//   status-guarded update (`WHERE id AND status = from`, count must be 1) that also bumps the ADR-005 token
//   (`rfqs.version`, `quotations.edit_version`).
// - Side effects (item 3): `applySideEffect()` with a TRADE_SIDE_EFFECTS row is idempotent (target already reached, or a
//   status where WORKFLOWS keeps it unchanged → nothing written), applies a legal move with its own audit row, and
//   otherwise fails the WHOLE operation with 409 `invalid_state_transition` naming the refusing record (`details.entity`).
import { Prisma, SESSION_TIME_ZONE, type PrismaClient } from "@tenzen/db";
import {
  InvalidTransitionError,
  MACHINES,
  ORDER_ACCEPTANCE_DAYS as SHARED_ORDER_ACCEPTANCE_DAYS,
  TRADE_AUDIT_ENTITY_TYPES,
  type Currency,
  effectiveQuotationStatus,
  effectiveRfqStatus,
  findTransition,
  shipToSnapshotFrom,
  type InquiryStatus,
  type MachineFlags,
  type QuotationStatus,
  type RfqStatus,
  type StatusMachine,
} from "@tenzen/shared";
import { SYSTEM_ACTOR, audit, transition, type AuditedEntity, type RequestMeta } from "../audit";
import { loadFxTable } from "../catalog/fx";
import type { AuditActor } from "@tenzen/db";
import { now } from "../clock";
import { db } from "../db";
import { conflict } from "../http/errors";
import { flushNotificationEmails, type PendingNotificationEmail } from "../notify/registry";
import { NoticeBatch } from "./trade-notify";

/** ADR-008 item 5 / carry-over C3: per-transaction limits. */
export const TRADE_LOCK_TIMEOUT = "5s";
export const TRADE_STATEMENT_TIMEOUT = "10s";
/** Prisma's own interactive-transaction limits: above the lock + statement budget so Postgres reports first. */
const TX_TIMEOUT_MS = 20_000;
const TX_MAX_WAIT_MS = 5_000;
/** Jobs and BR-SUP-03 take at most this many rows per lock call (ADR-008 item 5). */
export const TRADE_LOCK_BATCH = 100;

export type TradeEntity = "rfq" | "quotation" | "inquiry";
/** Every entity TradeLocks orders (ADR-010 item 3): the trade entities plus the order-state ones. */
export type LockEntity = TradeEntity | "order" | "shipment" | "payment" | "dispute" | "settlement";

export interface LockedRfq {
  id: string;
  publicId: string;
  status: RfqStatus;
  deadline: Date | null;
  buyerCompanyId: string;
  heldAt: Date | null;
  deletedAt: Date | null;
}
export interface LockedQuotation {
  id: string;
  publicId: string;
  status: QuotationStatus;
  validUntil: Date | null;
  rfqId: string | null;
  inquiryId: string | null;
  parentQuotationId: string | null;
  supplierId: string;
  buyerCompanyId: string;
}
export interface LockedInquiry {
  id: string;
  publicId: string;
  status: InquiryStatus;
  buyerCompanyId: string;
  supplierId: string;
  heldAt: Date | null;
  deletedAt: Date | null;
}
type LockedRow = { rfq: LockedRfq; quotation: LockedQuotation; inquiry: LockedInquiry };
type StatusOf<E extends TradeEntity> = LockedRow[E]["status"];

/**
 * Lock rank per entity: RFQ → quotations → inquiry (ADR-008 item 5) → order → shipment → payment (ADR-010 item 3) →
 * dispute → settlement (ADR-011 item 1). Tickets take no trade lock (ticket merge locks both tickets ascending).
 */
const RANK: Record<LockEntity, number> = { rfq: 1, quotation: 2, inquiry: 3, order: 4, shipment: 5, payment: 6, dispute: 7, settlement: 8 };

/**
 * Per-transaction lock bookkeeping. Locks must be taken in ascending rank, and within one entity in ascending id
 * across calls; anything else throws before the SELECT runs.
 */
export class TradeLocks {
  private rank = 0;
  private lastId: Partial<Record<LockEntity, string>> = {};
  private readonly held: Record<LockEntity, Map<string, { id: string }>> = {
    rfq: new Map(),
    quotation: new Map(),
    inquiry: new Map(),
    order: new Map(),
    shipment: new Map(),
    payment: new Map(),
    dispute: new Map(),
    settlement: new Map(),
  };

  /** Throws when locking `ids` of `entity` now would break the global order. Returns the ids sorted. */
  plan(entity: LockEntity, ids: readonly string[]): string[] {
    const sorted = [...new Set(ids)].sort();
    if (RANK[entity] < this.rank) {
      throw new Error(
        `trade-state: lock order violation (${entity} after a higher-ranked lock; order is RFQ → quotations → inquiry → order → shipment → payment → dispute → settlement)`,
      );
    }
    const last = RANK[entity] === this.rank ? this.lastId[entity] : undefined;
    if (last !== undefined && sorted.length && sorted[0]! <= last) {
      throw new Error(`trade-state: lock order violation (${entity} ids must ascend across calls)`);
    }
    return sorted;
  }

  record<E extends TradeEntity>(entity: E, rows: readonly LockedRow[E][], requested: readonly string[]): void;
  record(entity: LockEntity, rows: readonly { id: string }[], requested: readonly string[]): void;
  record(entity: LockEntity, rows: readonly { id: string }[], requested: readonly string[]): void {
    if (requested.length) {
      this.rank = RANK[entity];
      this.lastId[entity] = requested[requested.length - 1];
    }
    for (const r of rows) (this.held[entity] as Map<string, { id: string }>).set(r.id, r);
  }

  get<E extends TradeEntity>(entity: E, id: string): LockedRow[E] | undefined;
  get(entity: LockEntity, id: string): { id: string } | undefined;
  get(entity: LockEntity, id: string): { id: string } | undefined {
    return (this.held[entity] as Map<string, { id: string }>).get(id);
  }
}

export interface TradeContext {
  tx: Prisma.TransactionClient;
  /** Resolved flags for this request (flagged machine rows and flag-gated notices read them). */
  flags: MachineFlags;
  /** The request's clock reading; effective expiry is judged against it. */
  at: Date;
  locks: TradeLocks;
  /** E-mails to send after commit (dispatchNotification results). */
  queueEmails(emails: readonly PendingNotificationEmail[]): void;
  /**
   * ADR-010 item 8 (T4-11, T4-F1): notices collected during the transaction. runTradeTransaction flushes the batch once,
   * at the end of the transaction (recipients, users and preferences read once; one `createMany` for the in-app rows),
   * and sends its e-mails after commit as one outbox `createMany`.
   */
  notices: NoticeBatch;
}

// 40P01 (deadlock detected) too, defensively (security M4 L-4): the lock order makes it unexpected, but it is a retryable
// concurrency failure, never a 500.
const LOCK_ERROR_CODES = new Set(["55P03", "57014", "P2028", "40P01"]);
const LOCK_ERROR_TEXT = /lock timeout|canceling statement due to (lock|statement) timeout|Transaction already closed|expired transaction/i;

/** A unique violation of `orders_one_live_per_quotation` (P2002 / SQLSTATE 23505 on orders.quotation_id). */
export function isOneLiveOrderViolation(err: unknown): boolean {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (e && typeof e === "object" && !seen.has(e)) {
    seen.add(e);
    const o = e as { code?: unknown; message?: unknown; meta?: unknown; cause?: unknown };
    const text = `${typeof o.message === "string" ? o.message : ""} ${JSON.stringify(o.meta ?? null)}`;
    if ((o.code === "P2002" || o.code === "23505") && /orders_one_live_per_quotation|quotation_id/.test(text)) return true;
    e = o.cause;
  }
  return false;
}

/** True for a lock wait / statement timeout (55P03, 57014) or a Prisma interactive-transaction timeout (P2028). */
export function isConcurrencyTimeout(err: unknown): boolean {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (e && typeof e === "object" && !seen.has(e)) {
    seen.add(e);
    const o = e as { code?: unknown; meta?: { code?: unknown }; message?: unknown; originalCode?: unknown; cause?: unknown };
    for (const c of [o.code, o.meta?.code, o.originalCode]) if (typeof c === "string" && LOCK_ERROR_CODES.has(c)) return true;
    if (typeof o.message === "string" && LOCK_ERROR_TEXT.test(o.message)) return true;
    e = o.cause;
  }
  return false;
}

/** 409 `concurrent_update` (ADR-008 item 9). */
export const concurrentUpdate = () => conflict("concurrent_update", "Someone else is changing this. Try again.");

export interface RunTradeOptions {
  flags: MachineFlags;
  /** Defaults to the injectable clock (`now()`); jobs pass their `at`. */
  at?: Date;
  /** Defaults to the app client. */
  client?: PrismaClient;
}

/**
 * Runs `fn` in one trade transaction (ADR-008 item 5) and sends the queued e-mails after commit. Timeouts become 409
 * `concurrent_update`; every other error propagates unchanged (InvalidTransitionError → 409 via toApiError).
 */
export async function runTradeTransaction<T>(
  fn: (t: TradeContext) => Promise<T>,
  opts: RunTradeOptions,
): Promise<T> {
  const emails: PendingNotificationEmail[] = [];
  const at = opts.at ?? now();
  let result: T;
  try {
    result = await (opts.client ?? db()).$transaction(
      async (tx) => {
        // Transaction-local, so they hold through Neon's pooled (transaction-mode) endpoint whatever the session has
        // (ADR-010 item 3; security M4 L-6 / review M4 N-1: the UTC pin the deadline comparisons depend on).
        await tx.$queryRaw`SELECT set_config('lock_timeout', ${TRADE_LOCK_TIMEOUT}, true), set_config('statement_timeout', ${TRADE_STATEMENT_TIMEOUT}, true), set_config('TimeZone', ${SESSION_TIME_ZONE}, true)`;
        const t: TradeContext = {
          tx,
          flags: opts.flags,
          at,
          locks: new TradeLocks(),
          queueEmails: (e) => void emails.push(...e),
          notices: new NoticeBatch(),
        };
        const out = await fn(t);
        // One flush per transaction: the in-app rows commit (or roll back) with the change they announce.
        t.queueEmails(await t.notices.flush(tx, t.flags));
        return out;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: TX_TIMEOUT_MS, maxWait: TX_MAX_WAIT_MS },
    );
  } catch (err) {
    if (isConcurrencyTimeout(err)) throw concurrentUpdate();
    throw err;
  }
  await flushNotificationEmails(emails);
  return result;
}

// ---- Locks --------------------------------------------------------------------------------------------------------
export interface LockOptions {
  /** Jobs: `FOR UPDATE SKIP LOCKED` (rows another request holds are left for the next run). */
  skipLocked?: boolean;
}

const asDate = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));

function lockClause(o: LockOptions): Prisma.Sql {
  return o.skipLocked ? Prisma.sql`FOR UPDATE SKIP LOCKED` : Prisma.sql`FOR UPDATE`;
}

/** Locks RFQs (ascending id) and returns the rows found, re-read under the lock. Must precede quotation/inquiry locks. */
export async function lockRfqs(t: TradeContext, ids: readonly string[], o: LockOptions = {}): Promise<LockedRfq[]> {
  const sorted = t.locks.plan("rfq", ids);
  if (!sorted.length) return [];
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT id::text AS id, public_id, status::text AS status, deadline, buyer_company_id::text AS buyer_company_id,
           held_at, deleted_at
      FROM rfqs WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${lockClause(o)}`;
  const out = rows.map(
    (r): LockedRfq => ({
      id: String(r.id),
      publicId: String(r.public_id),
      status: r.status as RfqStatus,
      deadline: asDate(r.deadline),
      buyerCompanyId: String(r.buyer_company_id),
      heldAt: asDate(r.held_at),
      deletedAt: asDate(r.deleted_at),
    }),
  );
  t.locks.record("rfq", out, sorted);
  return out;
}

/** Locks quotations (ascending id); after any RFQ lock, before any inquiry lock. */
export async function lockQuotations(
  t: TradeContext,
  ids: readonly string[],
  o: LockOptions = {},
): Promise<LockedQuotation[]> {
  const sorted = t.locks.plan("quotation", ids);
  if (!sorted.length) return [];
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT id::text AS id, public_id, status::text AS status, valid_until, rfq_id::text AS rfq_id,
           inquiry_id::text AS inquiry_id, parent_quotation_id::text AS parent_quotation_id,
           supplier_id::text AS supplier_id, buyer_company_id::text AS buyer_company_id
      FROM quotations WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${lockClause(o)}`;
  const out = rows.map(
    (r): LockedQuotation => ({
      id: String(r.id),
      publicId: String(r.public_id),
      status: r.status as QuotationStatus,
      validUntil: asDate(r.valid_until),
      rfqId: (r.rfq_id as string | null) ?? null,
      inquiryId: (r.inquiry_id as string | null) ?? null,
      parentQuotationId: (r.parent_quotation_id as string | null) ?? null,
      supplierId: String(r.supplier_id),
      buyerCompanyId: String(r.buyer_company_id),
    }),
  );
  t.locks.record("quotation", out, sorted);
  return out;
}

/** Locks inquiries (ascending id); always last. */
export async function lockInquiries(t: TradeContext, ids: readonly string[], o: LockOptions = {}): Promise<LockedInquiry[]> {
  const sorted = t.locks.plan("inquiry", ids);
  if (!sorted.length) return [];
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT id::text AS id, public_id, status::text AS status, buyer_company_id::text AS buyer_company_id,
           supplier_id::text AS supplier_id, held_at, deleted_at
      FROM inquiries WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${lockClause(o)}`;
  const out = rows.map(
    (r): LockedInquiry => ({
      id: String(r.id),
      publicId: String(r.public_id),
      status: r.status as InquiryStatus,
      buyerCompanyId: String(r.buyer_company_id),
      supplierId: String(r.supplier_id),
      heldAt: asDate(r.held_at),
      deletedAt: asDate(r.deleted_at),
    }),
  );
  t.locks.record("inquiry", out, sorted);
  return out;
}

const one = <T>(rows: T[], what: string): T => {
  const r = rows[0];
  if (!r) throw new Error(`trade-state: ${what} not found under lock`);
  return r;
};
export const lockRfq = async (t: TradeContext, id: string) => one(await lockRfqs(t, [id]), "rfq");
export const lockQuotation = async (t: TradeContext, id: string) => one(await lockQuotations(t, [id]), "quotation");
export const lockInquiry = async (t: TradeContext, id: string) => one(await lockInquiries(t, [id]), "inquiry");

/**
 * The parents of a quotation, read WITHOUT a lock (they never change), so a path that knows only the quotation can lock
 * the RFQ first (ADR-008 item 5).
 */
export async function quotationParents(
  t: TradeContext,
  quotationId: string,
): Promise<{ rfqId: string | null; inquiryId: string | null } | null> {
  return t.tx.quotation.findUnique({ where: { id: quotationId }, select: { rfqId: true, inquiryId: true } });
}

/**
 * Locks a quotation together with its RFQ (first) and inquiry (last) in the global order and returns all three rows.
 * The usual entry point for the quotation actions (submit, revise, shortlist, reject, withdraw, request revision).
 */
export async function lockQuotationGraph(
  t: TradeContext,
  quotationId: string,
): Promise<{ rfq: LockedRfq | null; quotation: LockedQuotation; inquiry: LockedInquiry | null } | null> {
  const parents = await quotationParents(t, quotationId);
  if (!parents) return null;
  const rfq = parents.rfqId ? ((await lockRfqs(t, [parents.rfqId]))[0] ?? null) : null;
  const quotation = (await lockQuotations(t, [quotationId]))[0];
  if (!quotation) return null;
  const inquiry = parents.inquiryId ? ((await lockInquiries(t, [parents.inquiryId]))[0] ?? null) : null;
  return { rfq, quotation, inquiry };
}

// ---- Effective status ---------------------------------------------------------------------------------------------
/** The status time has given a locked row (ADR-008 item 6); inquiries have no time rule. */
export function effectiveStatusOf<E extends TradeEntity>(t: TradeContext, entity: E, row: LockedRow[E]): StatusOf<E> {
  if (entity === "quotation") {
    const q = row as LockedQuotation;
    return effectiveQuotationStatus(q.status, q.validUntil, t.at) as StatusOf<E>;
  }
  if (entity === "rfq") {
    const r = row as LockedRfq;
    return effectiveRfqStatus(r.status, r.deadline, t.at) as StatusOf<E>;
  }
  return row.status as StatusOf<E>;
}

// ---- Moves --------------------------------------------------------------------------------------------------------
export interface MoveInput<E extends TradeEntity> {
  to: StatusOf<E>;
  action: string;
  actor: AuditActor;
  /** Extra column writes in the same guarded update (decided_at, cancel_reason, awarded_quotation_id, ...). */
  data?: Record<string, unknown>;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: unknown;
  meta?: RequestMeta;
  /**
   * The move is legal on a row time already ended (ADR-008 item 6 lists accept, shortlist, revision, submit and deadline
   * extension only). Used by the staff RFQ remove (ATRD-11, ATRD-14 close-held): an RFQ past its deadline that CRON-03
   * has not written `expired` yet may still be removed (contract ATRD-11).
   */
  allowTimeEnded?: boolean;
}

const TOKEN: Record<TradeEntity, Record<string, unknown>> = {
  rfq: { version: { increment: 1 } },
  quotation: { editVersion: { increment: 1 } },
  inquiry: {},
};

async function guardedUpdate(
  t: TradeContext,
  entity: TradeEntity,
  id: string,
  from: string,
  data: Record<string, unknown>,
): Promise<number> {
  const where = { id, status: from } as never;
  if (entity === "rfq") return (await t.tx.rfq.updateMany({ where, data: data as never })).count;
  if (entity === "quotation") return (await t.tx.quotation.updateMany({ where, data: data as never })).count;
  return (await t.tx.inquiry.updateMany({ where, data: data as never })).count;
}

/**
 * The one status change primitive (ADR-008 items 2, 5, 6, 7). The row must be locked in this transaction. Checks the
 * machine from the effective status with the request's flags, writes exactly one audit row (transition(), same
 * transaction) and applies the status-guarded update. Returns the audit action written.
 */
export async function move<E extends TradeEntity>(
  t: TradeContext,
  entity: E,
  row: LockedRow[E],
  m: MoveInput<E>,
): Promise<string> {
  const locked = t.locks.get(entity, row.id);
  if (!locked) throw new Error(`trade-state: ${entity} ${row.id} must be locked in this transaction before it moves`);
  if (entity === "quotation" && (locked as LockedQuotation).parentQuotationId) {
    throw new Error("trade-state: quotation revision snapshots are immutable history (ADR-008 item 7)");
  }
  const from = locked.status as string;
  const effective = effectiveStatusOf(t, entity, locked) as string;
  if (effective !== from && m.action !== "expire" && !m.allowTimeEnded) {
    // Time already ended the record: refuse and write nothing (ADR-008 item 6).
    throw new InvalidTransitionError(entity, from, m.to, m.action, effective);
  }
  const action = await transition(t.tx, {
    entity: entity as AuditedEntity,
    entityId: locked.id,
    entityPublicId: locked.publicId,
    from: from as never,
    to: m.to as never,
    action: m.action as never,
    actor: m.actor,
    before: m.before,
    after: m.after,
    metadata: m.metadata,
    meta: m.meta,
    flags: t.flags,
  });
  const count = await guardedUpdate(t, entity, locked.id, from, { ...m.data, status: m.to, ...TOKEN[entity] });
  if (count !== 1) {
    // A missed lock shows up as a 409, never as a double write (ADR-008 item 5).
    throw new InvalidTransitionError(entity, from, m.to, m.action);
  }
  locked.status = m.to as never;
  if (row !== locked) row.status = m.to as never;
  return action;
}

// ---- Revision snapshots (ADR-008 item 7) --------------------------------------------------------------------------
/**
 * SQT-07: freezes the locked head quotation's current version as an immutable snapshot row: `parent_quotation_id` =
 * head, `version` = n, every commercial and decision field copied, the status frozen as it is now (`revision_requested`),
 * `public_id` = `<head public id>-v<n>` (no QT counter value is used). The caller then updates the head to n + 1 and
 * moves it with `move()`. Snapshots never go through `transition()` again.
 */
export async function snapshotQuotationVersion(
  t: TradeContext,
  head: LockedQuotation,
): Promise<{ id: string; publicId: string; version: number }> {
  const locked = t.locks.get("quotation", head.id);
  if (!locked) throw new Error(`trade-state: quotation ${head.id} must be locked before it is snapshotted`);
  if (locked.parentQuotationId) throw new Error("trade-state: a revision snapshot cannot be snapshotted (ADR-008 item 7)");
  const h = await t.tx.quotation.findUniqueOrThrow({ where: { id: locked.id } });
  const publicId = `${h.publicId}-v${h.version}`;
  const snap = await t.tx.quotation.create({
    data: {
      publicId,
      parentQuotationId: h.id,
      version: h.version,
      status: h.status,
      supplierId: h.supplierId,
      buyerCompanyId: h.buyerCompanyId,
      rfqId: h.rfqId,
      inquiryId: h.inquiryId,
      productId: h.productId,
      createdById: h.createdById,
      items: (h.items ?? []) as Prisma.InputJsonValue,
      quantity: h.quantity,
      unit: h.unit,
      unitPriceMinor: h.unitPriceMinor,
      freightMinor: h.freightMinor,
      totalMinor: h.totalMinor,
      currency: h.currency,
      moq: h.moq,
      leadTimeDays: h.leadTimeDays,
      incoterm: h.incoterm,
      port: h.port,
      paymentTerms: h.paymentTerms,
      validUntil: h.validUntil,
      sampleTerms: h.sampleTerms,
      attachmentFileIds: h.attachmentFileIds,
      notes: h.notes,
      shortlisted: h.shortlisted,
      shortlistedAt: h.shortlistedAt,
      submittedAt: h.submittedAt,
      decidedAt: h.decidedAt,
      decidedById: h.decidedById,
      rejectReason: h.rejectReason,
      rejectNote: h.rejectNote,
      revisionRequestNote: h.revisionRequestNote,
      revisionRequestFields: h.revisionRequestFields,
      withdrawnAt: h.withdrawnAt,
      withdrawReason: h.withdrawReason,
      editVersion: h.editVersion,
    },
    select: { id: true, publicId: true, version: true },
  });
  return snap;
}

// ---- Cross-entity side effects (ADR-008 item 3) -------------------------------------------------------------------
export interface SideEffectSpec<E extends TradeEntity> {
  entity: E;
  to: StatusOf<E>;
  action: string;
  /** Statuses in which WORKFLOWS keeps this record unchanged for the trigger. */
  unchangedFrom: readonly StatusOf<E>[];
  /**
   * A proposed side effect (flagged machine row): while its flag is off the record stays unchanged instead of failing
   * (e.g. inquiry `quoted → converted_order` without FF_INQUIRY_STATUS_AUTOMATION).
   */
  optional?: boolean;
  /**
   * A row whose time already ended it (effectively `expired`, ADR-008 item 6) is left for the expiry job instead of
   * failing the trigger: used for the system moves on sibling quotations (accept, RFQ ended, suspension).
   */
  skipWhenTimeEnded?: boolean;
}

/** ADR-008 item 3 table (plus the flagged rows of item 2) as data. */
export const TRADE_SIDE_EFFECTS = {
  /** Submit an RFQ quotation (SQT-05): RFQ published → quotes_received (BR-RFQ-06). */
  rfqOnQuotationSubmitted: {
    entity: "rfq",
    to: "quotes_received",
    action: "first_quotation",
    unchangedFrom: ["quotes_received", "shortlisted"],
  },
  /** Submit an inquiry quotation (SQT-05): inquiry sent/awaiting_supplier/replied → quoted (BR-INQ-04). */
  inquiryOnQuotationSubmitted: {
    entity: "inquiry",
    to: "quoted",
    action: "quotation_sent",
    unchangedFrom: ["quoted"],
  },
  /** Shortlist (BQT-03): RFQ quotes_received → shortlisted (BR-RFQ-07). */
  rfqOnShortlist: {
    entity: "rfq",
    to: "shortlisted",
    action: "shortlist",
    unchangedFrom: ["shortlisted"],
  },
  /** Supplier reply, not internal (SINQ-04): inquiry sent/awaiting_supplier → replied (BR-INQ-03). */
  inquiryOnSupplierReply: {
    entity: "inquiry",
    to: "replied",
    action: "supplier_reply",
    unchangedFrom: ["replied", "quoted", "converted_rfq", "converted_order"],
  },
  /** Buyer message (INQ-05): replied → awaiting_supplier only with FF_INQUIRY_STATUS_AUTOMATION (B-05). */
  inquiryOnBuyerMessage: {
    entity: "inquiry",
    to: "awaiting_supplier",
    action: "buyer_message",
    unchangedFrom: ["sent", "awaiting_supplier", "quoted", "converted_rfq", "converted_order"],
    optional: true,
  },
  /** Supplier opens the thread (SINQ-05 read receipt): sent → awaiting_supplier with FF_INQUIRY_STATUS_AUTOMATION. */
  inquiryOnSupplierOpened: {
    entity: "inquiry",
    to: "awaiting_supplier",
    action: "supplier_opened",
    unchangedFrom: ["awaiting_supplier", "replied", "quoted", "converted_rfq", "converted_order"],
    optional: true,
  },
  /** Accept of an inquiry quotation: quoted → converted_order with FF_INQUIRY_STATUS_AUTOMATION (ADR-008 item 4.5). */
  inquiryOnQuotationAccepted: {
    entity: "inquiry",
    to: "converted_order",
    action: "quotation_accepted",
    unchangedFrom: [],
    optional: true,
  },
  /** Accept on an RFQ: every other open head quotation → not_selected (BR-RFQ-08, ADR-008 item 4.4). */
  siblingOnOtherAccepted: {
    entity: "quotation",
    to: "not_selected",
    action: "other_accepted",
    unchangedFrom: [],
    skipWhenTimeEnded: true,
  },
  /** RFQ Cancelled / Expired / Removed: open quotations → not_selected with FF_RFQ_CLOSE_RULES (B-07). */
  quotationOnRfqEnded: {
    entity: "quotation",
    to: "not_selected",
    action: "rfq_ended",
    unchangedFrom: [],
    skipWhenTimeEnded: true,
    optional: true,
  },
  /** ASUP-03 (BR-SUP-03): each open RFQ quotation of the suspended supplier → withdrawn. */
  quotationOnSupplierSuspended: {
    entity: "quotation",
    to: "withdrawn",
    action: "supplier_suspended",
    unchangedFrom: [],
    skipWhenTimeEnded: true,
  },
} as const satisfies Record<string, SideEffectSpec<TradeEntity>>;

export type SideEffectResult = "applied" | "unchanged";

/**
 * Applies one cross-entity side effect to a locked row (ADR-008 item 3): target already reached or a WORKFLOWS
 * "unchanged" status → "unchanged" (nothing written); legal → moved with its own audit row ("applied"); an optional
 * (flagged) effect whose flag is off → "unchanged"; anything else → InvalidTransitionError naming the record (409
 * `invalid_state_transition`, `details.entity`, plus `details.effectiveStatus` when time ended it), which rolls the
 * whole operation back. With `skipWhenTimeEnded` a row time already ended is "unchanged" (the job writes its expiry).
 */
export async function applySideEffect<E extends TradeEntity>(
  t: TradeContext,
  spec: SideEffectSpec<E>,
  row: LockedRow[E],
  m: Omit<MoveInput<E>, "to" | "action">,
): Promise<SideEffectResult> {
  const locked = t.locks.get(spec.entity, row.id);
  if (!locked) throw new Error(`trade-state: ${spec.entity} ${row.id} must be locked before a side effect`);
  const from = locked.status as string;
  const effective = effectiveStatusOf(t, spec.entity, locked) as string;
  if (effective !== from) {
    if (spec.skipWhenTimeEnded) return "unchanged";
    throw new InvalidTransitionError(spec.entity, from, spec.to, spec.action, effective);
  }
  if (from === spec.to || (spec.unchangedFrom as readonly string[]).includes(from)) return "unchanged";
  const machine = MACHINES[spec.entity] as StatusMachine<string>;
  if (spec.optional && !findTransition(machine, from, spec.to, spec.action, t.flags)) {
    const flagged = machine.transitions.some((r) => r.from === from && r.to === spec.to && r.action === spec.action && r.flag);
    if (flagged) return "unchanged";
  }
  await move(t, spec.entity, locked, { ...m, to: spec.to, action: spec.action });
  return "applied";
}

// ---- Accept → order (ADR-008 item 4; BR-QT-07, BR-RFQ-08, BR-ORD-03/04, CTO D2) ------------------------------------
// The ONLY code that creates an order from a quotation. BQT-06 calls `lockAcceptGraph`, re-checks ownership and the
// preconditions under the locks, then `acceptLockedQuotation`, all in one runTradeTransaction (any throw rolls back the
// quotation, RFQ, siblings, inquiry, order, audit rows and in-app notifications together).

/** BR-ORD-05 / CLAUDE.md: an unaccepted order auto-cancels after 5 days (constant while FF_EDITABLE_ORDER_RULES is off). */
export const ORDER_ACCEPTANCE_DAYS = SHARED_ORDER_ACCEPTANCE_DAYS;
const DAY_MS = 86_400_000;

/** The rows accept works on, all locked in the global order. */
export interface AcceptGraph {
  rfq: LockedRfq | null;
  quotation: LockedQuotation;
  /** Every other open head quotation of the RFQ (submitted / revision_requested / revised), locked; [] for inquiries. */
  siblings: LockedQuotation[];
  inquiry: LockedInquiry | null;
}

/**
 * Locks for accept (ADR-008 items 4.2 and 5): the RFQ first; then, in ONE ascending-id call, the quotation and every
 * other open head quotation of that RFQ (read after the RFQ lock: every quotation status change locks the RFQ first, so
 * the set cannot change underneath); the inquiry last. Null when the quotation does not exist.
 */
export async function lockAcceptGraph(t: TradeContext, quotationId: string): Promise<AcceptGraph | null> {
  const parents = await quotationParents(t, quotationId);
  if (!parents) return null;
  const rfq = parents.rfqId ? ((await lockRfqs(t, [parents.rfqId]))[0] ?? null) : null;
  const siblingIds = rfq
    ? (
        await t.tx.quotation.findMany({
          where: {
            rfqId: rfq.id,
            parentQuotationId: null,
            id: { not: quotationId },
            status: { in: ["submitted", "revision_requested", "revised"] },
          },
          select: { id: true },
        })
      ).map((r) => r.id)
    : [];
  const locked = await lockQuotations(t, [quotationId, ...siblingIds]);
  const quotation = locked.find((q) => q.id === quotationId);
  if (!quotation) return null;
  const inquiry = parents.inquiryId ? ((await lockInquiries(t, [parents.inquiryId]))[0] ?? null) : null;
  return { rfq, quotation, siblings: locked.filter((q) => q.id !== quotationId), inquiry };
}

export interface AcceptInput {
  /** The buyer user (decided_by_id, orders.created_by_id). */
  userId: string;
  actor: AuditActor;
  meta?: RequestMeta;
  /** FF_ACCEPT_SHIP_TO (BR-ORD-32 proposed, B-69); off → ship_to stays null. */
  acceptShipTo: boolean;
}

export interface AcceptedOrderRow {
  id: string;
  publicId: string;
  status: "pending_supplier_acceptance";
  currency: string;
  subtotalMinor: bigint;
  shippingCostMinor: bigint;
  totalMinor: bigint;
  fxRateToUsd: string;
  incoterm: string | null;
  paymentTerms: string | null;
  acceptanceDeadline: Date;
  quotationVersion: number;
  shipTo: Record<string, unknown> | null;
  createdAt: Date;
}

export interface AcceptResult {
  notSelected: { id: string; publicId: string; supplierId: string }[];
  order: AcceptedOrderRow;
}

/** BR-GEN-04: `fx_rate_to_usd` = 1 for USD, else the FX-01 rate in force; none → 409 `fx_rate_unavailable`. */
async function fxRateToUsd(t: TradeContext, currency: string): Promise<string> {
  if (currency === "USD") return "1";
  const rate = (await loadFxTable(t.tx)).rate(currency as Currency, "USD");
  if (!rate) {
    throw conflict("fx_rate_unavailable", `No exchange rate to USD is set for ${currency}, so this quotation can't be accepted yet.`, {
      currency,
    });
  }
  return rate.rate;
}

/**
 * BR-ORD-32 (approved D-31, B-69): with FF_ACCEPT_SHIP_TO on, a snapshot of the buyer company's default ship-to address
 * (BR-ACC-15), else the RFQ destination country and port; off (or nothing to snapshot) → null ("To be agreed with the
 * supplier").
 */
async function shipToSnapshot(
  t: TradeContext,
  on: boolean,
  buyerCompanyId: string,
  rfq: { destinationCountry: string | null; destinationPort: string | null } | null,
): Promise<Record<string, unknown> | null> {
  if (!on) return null;
  const a = await t.tx.address.findFirst({
    where: { buyerCompanyId, type: "ship_to", isDefault: true, deletedAt: null },
    select: {
      id: true,
      label: true,
      contactName: true,
      contactPhone: true,
      line1: true,
      line2: true,
      city: true,
      region: true,
      postcode: true,
      country: true,
    },
  });
  // One rule with the accept confirm modal (packages/shared ship-to.ts).
  return shipToSnapshotFrom(a, rfq) as Record<string, unknown> | null;
}

/**
 * ADR-008 item 4, steps 3–6, on a graph locked by `lockAcceptGraph` whose preconditions the caller has checked:
 * quotation → accepted (buyer), RFQ → awarded with awarded_quotation_id (buyer), each open sibling → not_selected
 * (system, metadata.triggeredBy / acceptedQuotationId; a sibling time already expired is left for CRON-02), the inquiry
 * side effect (FF_INQUIRY_STATUS_AUTOMATION), and the order in pending_supplier_acceptance with one order line and its
 * `order.created` audit row. Money is copied in minor units without conversion (BR-GEN-03); a computed total that
 * differs from the quotation total throws (500, rollback). The FX rate is read before anything is written.
 */
export async function acceptLockedQuotation(t: TradeContext, g: AcceptGraph, input: AcceptInput): Promise<AcceptResult> {
  const q = await t.tx.quotation.findUniqueOrThrow({
    where: { id: g.quotation.id },
    select: {
      id: true,
      publicId: true,
      version: true,
      supplierId: true,
      buyerCompanyId: true,
      productId: true,
      quantity: true,
      unit: true,
      unitPriceMinor: true,
      freightMinor: true,
      totalMinor: true,
      currency: true,
      incoterm: true,
      paymentTerms: true,
      notes: true,
      product: { select: { name: true } },
      rfq: { select: { title: true, description: true, destinationCountry: true, destinationPort: true } },
      inquiry: { select: { product: { select: { name: true } } } },
    },
  });
  if (q.quantity === null || q.unit === null || q.unitPriceMinor === null || q.totalMinor === null) {
    throw new Error(`trade-state: quotation ${q.publicId} has incomplete commercial fields and cannot become an order`);
  }
  // Order values first (BR-QT-08 / BR-GEN-03): nothing is written before every check has passed.
  const subtotal = BigInt(q.quantity) * q.unitPriceMinor;
  const shipping = q.freightMinor;
  const total = subtotal + shipping;
  if (total !== q.totalMinor) {
    throw new Error(`trade-state: order total ${total} differs from quotation ${q.publicId} total ${q.totalMinor}`);
  }
  const fx = await fxRateToUsd(t, q.currency);
  const shipTo = await shipToSnapshot(t, input.acceptShipTo, q.buyerCompanyId, q.rfq);

  // Step 3: the quotation (actor: the buyer).
  await move(t, "quotation", g.quotation, {
    to: "accepted",
    action: "accept",
    actor: input.actor,
    data: { decidedAt: t.at, decidedById: input.userId },
    after: { version: q.version, totalMinor: Number(q.totalMinor), currency: q.currency },
    meta: input.meta,
  });

  // Step 4: RFQ awarded, siblings not selected (BR-RFQ-08).
  const notSelected: AcceptResult["notSelected"] = [];
  if (g.rfq) {
    await move(t, "rfq", g.rfq, {
      to: "awarded",
      action: "award",
      actor: input.actor,
      data: { awardedQuotationId: q.id },
      after: { awardedQuotationId: q.publicId },
      meta: input.meta,
    });
    for (const s of g.siblings) {
      const r = await applySideEffect(t, TRADE_SIDE_EFFECTS.siblingOnOtherAccepted, s, {
        actor: SYSTEM_ACTOR,
        metadata: { triggeredBy: input.userId, acceptedQuotationId: q.publicId },
        meta: input.meta,
      });
      if (r === "applied") notSelected.push({ id: s.id, publicId: s.publicId, supplierId: s.supplierId });
    }
  }

  // Step 5: inquiry quotation — no siblings; the inquiry moves only with FF_INQUIRY_STATUS_AUTOMATION (B-05).
  if (g.inquiry) {
    await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnQuotationAccepted, g.inquiry, {
      actor: SYSTEM_ACTOR,
      metadata: { triggeredBy: input.userId, acceptedQuotationId: q.publicId },
      meta: input.meta,
    });
  }

  // Step 6: the order (BR-ORD-03/04) in the order machine's entry state.
  const acceptanceDeadline = new Date(t.at.getTime() + ORDER_ACCEPTANCE_DAYS * DAY_MS);
  const name = q.product?.name ?? q.rfq?.title ?? q.inquiry?.product?.name ?? `Quotation ${q.publicId}`;
  // `orders_one_live_per_quotation` (partial unique index, 20261129020000_v1_rules) is the database guarantee of one
  // live order per quotation (security review M3 L-3); a violation (a row another path inserted) answers 409, not 500.
  const order = await t.tx.order
    .create({
      data: {
        buyerCompanyId: q.buyerCompanyId,
        supplierId: q.supplierId,
        quotationId: q.id,
        createdById: input.userId,
        // The accepting buyer places the order: the SORD-02 buyer contact (D5; DATABASE_SCHEMA `placed_by_user_id`).
        placedByUserId: input.userId,
        status: "pending_supplier_acceptance",
        subtotalMinor: subtotal,
        shippingCostMinor: shipping,
        totalMinor: total,
        currency: q.currency,
        fxRateToUsd: fx,
        incoterm: q.incoterm,
        paymentTerms: q.paymentTerms,
        shipTo: shipTo === null ? Prisma.DbNull : (shipTo as Prisma.InputJsonValue),
        submittedAt: t.at,
        statusChangedAt: t.at,
        acceptanceDeadline,
        items: {
          create: {
            productId: q.productId,
            position: 0,
            name,
            specs: { quotationId: q.publicId, quotationVersion: q.version, description: q.rfq?.description ?? q.notes ?? null },
            quantity: q.quantity,
            unit: q.unit,
            unitPriceMinor: q.unitPriceMinor,
            lineTotalMinor: subtotal,
          },
        },
      },
      select: { id: true, publicId: true, createdAt: true },
    })
    .catch((err: unknown) => {
      if (isOneLiveOrderViolation(err)) throw concurrentUpdate();
      throw err;
    });
  await audit(t.tx, {
    actor: input.actor,
    action: "order.created",
    entityType: TRADE_AUDIT_ENTITY_TYPES.order,
    entityId: order.id,
    entityPublicId: order.publicId,
    after: {
      status: "pending_supplier_acceptance",
      quotationId: q.publicId,
      quotationVersion: q.version,
      totalMinor: Number(total),
      currency: q.currency,
      fxRateToUsd: fx,
      acceptanceDeadline: acceptanceDeadline.toISOString(),
    },
    meta: input.meta,
  });
  return {
    notSelected,
    order: {
      id: order.id,
      publicId: order.publicId,
      status: "pending_supplier_acceptance",
      currency: q.currency,
      subtotalMinor: subtotal,
      shippingCostMinor: shipping,
      totalMinor: total,
      fxRateToUsd: fx,
      incoterm: q.incoterm,
      paymentTerms: q.paymentTerms,
      acceptanceDeadline,
      quotationVersion: q.version,
      shipTo,
      createdAt: order.createdAt,
    },
  };
}
