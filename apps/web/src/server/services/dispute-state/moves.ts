// ADR-011 items 1 and 8: the dispute state service. `moveDispute` and `createDispute` are the ONLY code that writes
// `disputes.status`; `escalateDispute` is the guarded non-status escalation (scope §5 M4). Each one works on rows locked
// in this transaction (order → payment → dispute, order-state/locks.ts `lockDisputeGraph`), refuses a "view as" session
// first, finds the machine row with the caller's permission key (409 / 403, ADR-010 item 2), writes one audit row through
// transition() / audit() and one `dispute_events` row, and applies a status-guarded update (count 1, else 409) that
// bumps `disputes.version`. Side effects on the order and its payments (dispute hold and release, `has_open_dispute`)
// are order-state's `applyDisputeOpened` / `applyDisputeEnded`, called here so no endpoint can forget them.
import { assertTransitionBy, DISPUTE_OPEN_STATUSES, disputeMachine, InvalidTransitionError, type DisputeStatus } from "@tenzen/shared";
import { audit, transition } from "../../audit";
import { conflict } from "../../http/errors";
import { assertWriteAllowed as assertWritable } from "../../http/write-gate";
import type { OrderCaller } from "../order-state/events";
import {
  applyDisputeEnded,
  applyDisputeOpened,
  heldDispute,
  type LockedDispute,
  type LockedOrder,
  type LockedPayment,
} from "../order-state";
import type { TradeContext } from "../trade-state";
import { writeDisputeEvent } from "./events";

export interface DisputeMoveInput {
  to: DisputeStatus;
  /** Machine action: start_investigation, request_info, resume, party_resume, resolve, close, appeal. */
  action: string;
  caller: OrderCaller;
  /** Extra columns in the same guarded update (decision, notes, refund, info request, owner, …). */
  data?: Record<string, unknown>;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  /** Timeline note (party-visible unless `eventVisibility` = staff). */
  note?: string | null;
  eventVisibility?: "parties" | "staff";
  eventMetadata?: Record<string, unknown>;
}

/** Columns stamped on entering / leaving a status (CHECK disputes_m5_ck). */
function statusColumns(d: LockedDispute, to: DisputeStatus, at: Date): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (d.status === "waiting_info") Object.assign(out, { infoRequestedFrom: null, infoRequestedAt: null });
  if (to === "investigating") out.investigationStartedAt = at;
  if (to === "resolved") out.resolvedAt = at;
  if (to === "closed") out.closedAt = at;
  return out;
}

/** One dispute status change (no order / payment side effects: see `resolveDispute`, `closeDispute`). */
export async function moveDispute(t: TradeContext, row: LockedDispute, m: DisputeMoveInput): Promise<string> {
  assertWritable(m.caller);
  const d = heldDispute(t, row.id);
  if (!d) throw new Error(`dispute-state: dispute ${row.id} must be locked in this transaction before it moves`);
  const from = d.status;
  if (from === m.to) throw new InvalidTransitionError("dispute", from, m.to, m.action);
  assertTransitionBy(disputeMachine, from, m.to, m.action, m.caller.by, t.flags);
  const action = await transition(t.tx, {
    entity: "dispute",
    entityId: d.id,
    entityPublicId: d.publicId,
    from,
    to: m.to,
    action: m.action as never,
    actor: m.caller.audit,
    before: m.before,
    after: m.after,
    metadata: m.metadata,
    meta: m.caller.meta,
    flags: t.flags,
  });
  // Initial stamps first: an explicit `data` (e.g. a resolve's `resolvedAt`) wins.
  const data = { ...statusColumns(d, m.to, t.at), ...m.data, status: m.to, version: { increment: 1 } };
  const { count } = await t.tx.dispute.updateMany({ where: { id: d.id, status: from }, data: data as never });
  if (count !== 1) throw new InvalidTransitionError("dispute", from, m.to, m.action);
  await writeDisputeEvent(t, {
    disputeId: d.id,
    kind: "status_changed",
    fromStatus: from,
    toStatus: m.to,
    party: m.caller.party,
    visibility: m.eventVisibility,
    note: m.note ?? null,
    metadata: { action: m.action, ...(m.eventMetadata ?? {}) },
  });
  d.status = m.to;
  d.version += 1;
  if (m.to === "resolved") d.resolvedAt = t.at;
  if (from === "waiting_info") d.infoRequestedFrom = null;
  if (typeof (m.data as { infoRequestedFrom?: unknown } | undefined)?.infoRequestedFrom === "string")
    d.infoRequestedFrom = (m.data as { infoRequestedFrom: "buyer" | "supplier" }).infoRequestedFrom;
  if (row !== d) Object.assign(row, d);
  return action;
}

export interface DisputeCreateInput {
  /** `buyer` (DSP-01) or `supplier` (DSP-02). */
  openedByKind: "buyer" | "supplier";
  category: string;
  description: string;
  amountClaimedMinor?: bigint | null;
  /** Order currency (BR-GEN-03). */
  currency: string;
  /** BR-DSP-14 (B-31, FF_DISPUTE_MEDIATION): the 48 h first-response target; null while off. */
  firstResponseDue?: Date | null;
  /**
   * Evidence filed with the opening (DSP-01/02 `evidenceUploadIds`): one `evidence` row per file, inserted before the
   * opening event so its ids are recorded on it (`metadata.evidenceIds`). The endpoint validated the uploads and attaches
   * them (`attachDisputeUploads`) afterwards.
   */
  evidence?: { fileObjectIds: readonly string[]; note?: string | null };
}

/**
 * DSP-01 / DSP-02 core (ADR-011 item 3): inserts the dispute `open` (DSP- id) on the LOCKED order (lock order → payments
 * first, `lockOrderGraph(t, orderId, { payments: true })`), audit `dispute.opened`, `dispute_events` `status_changed`
 * (null → open), then `applyDisputeOpened` (flag + dispute holds). The window (BR-DSP-04), keys, one-open rule (B-11)
 * and evidence attach belong to the endpoint (package B). Returns the new dispute, locked in this transaction.
 */
export async function createDispute(
  t: TradeContext,
  order: LockedOrder,
  payments: LockedPayment[],
  caller: OrderCaller,
  input: DisputeCreateInput,
): Promise<{ dispute: LockedDispute; heldPayments: LockedPayment[]; evidenceIds: string[] }> {
  assertWritable(caller);
  if (!caller.party.userId) throw new Error("dispute-state: a dispute is opened by a user");
  const row = await t.tx.dispute.create({
    data: {
      orderId: order.id,
      openedById: caller.party.userId,
      openedByKind: input.openedByKind,
      category: input.category,
      description: input.description,
      amountClaimedMinor: input.amountClaimedMinor ?? null,
      currency: input.currency,
      status: "open",
      firstResponseDue: input.firstResponseDue ?? null,
    },
    select: { id: true, publicId: true },
  });
  const dispute: LockedDispute = {
    id: row.id,
    publicId: row.publicId,
    orderId: order.id,
    status: "open",
    openedByKind: input.openedByKind,
    ownerId: null,
    infoRequestedFrom: null,
    resolvedAt: null,
    escalatedAt: null,
    version: 1,
  };
  // Our own uncommitted insert: held without changing the lock rank bookkeeping.
  t.locks.record("dispute", [dispute], []);
  await audit(t.tx, {
    actor: caller.audit,
    action: "dispute.opened",
    entityType: "Dispute",
    entityId: dispute.id,
    entityPublicId: dispute.publicId,
    after: {
      status: "open",
      category: input.category,
      openedByKind: input.openedByKind,
      amountClaimedMinor: input.amountClaimedMinor === undefined || input.amountClaimedMinor === null ? null : Number(input.amountClaimedMinor),
      currency: input.currency,
    },
    metadata: { orderId: order.publicId },
    meta: caller.meta,
  });
  const evidenceIds: string[] = [];
  for (const fileObjectId of input.evidence?.fileObjectIds ?? []) {
    const ev = await t.tx.evidence.create({
      data: { disputeId: dispute.id, uploadedById: caller.party.userId, fileObjectId, note: input.evidence?.note?.trim() || null, createdAt: t.at },
      select: { id: true },
    });
    evidenceIds.push(ev.id);
  }
  await writeDisputeEvent(t, {
    disputeId: dispute.id,
    kind: "status_changed",
    fromStatus: null,
    toStatus: "open",
    party: caller.party,
    metadata: { action: "open", orderId: order.publicId, ...(evidenceIds.length ? { evidenceIds } : {}) },
  });
  const heldPayments = await applyDisputeOpened(t, order, payments, caller, dispute);
  return { dispute, heldPayments, evidenceIds };
}

/**
 * ADSP-08 (BR-DSP-09; the endpoint validated decision / notes / refund ≤ order total): `investigating | waiting_info →
 * resolved` with the decision columns, then the ADR-011 item 3 release check (`applyDisputeEnded`).
 */
export async function resolveDispute(
  t: TradeContext,
  graph: { order: LockedOrder; payments: LockedPayment[]; dispute: LockedDispute },
  caller: OrderCaller,
  input: { decision: string; notes: string; refundAmountMinor?: bigint | null },
): Promise<LockedPayment[]> {
  await moveDispute(t, graph.dispute, {
    to: "resolved",
    action: "resolve",
    caller,
    data: {
      decision: input.decision,
      resolutionNotes: input.notes,
      refundAmountMinor: input.refundAmountMinor ?? null,
      decidedById: caller.party.userId,
    },
    after: { decision: input.decision, refundAmountMinor: input.refundAmountMinor === undefined || input.refundAmountMinor === null ? null : Number(input.refundAmountMinor) },
    eventMetadata: { decision: input.decision },
  });
  return applyDisputeEnded(t, graph.order, graph.payments, caller, graph.dispute);
}

/**
 * ADSP-09 (staff, `admin.disputes.manage`) and CRON-08 (system, after 7 days): `resolved → closed`, then the release
 * check again (a no-op when already released).
 */
export async function closeDispute(
  t: TradeContext,
  graph: { order: LockedOrder; payments: LockedPayment[]; dispute: LockedDispute },
  caller: OrderCaller,
  input: { note?: string | null; metadata?: Record<string, unknown> } = {},
): Promise<LockedPayment[]> {
  await moveDispute(t, graph.dispute, { to: "closed", action: "close", caller, note: input.note ?? null, metadata: input.metadata });
  return applyDisputeEnded(t, graph.order, graph.payments, caller, graph.dispute);
}

/**
 * DSP-09/10 (FF_DISPUTE_APPEAL, B-31): `resolved → investigating` (`appeal`, party key), then the dispute holds again
 * (`applyDisputeOpened`: the order is disputed again, BR-PAY-04). The decision fields (decision, notes, refund,
 * decided by) stay as they are until a new resolve (ADSP-08) overwrites them; only the status time `resolved_at` clears.
 */
export async function appealDispute(
  t: TradeContext,
  graph: { order: LockedOrder; payments: LockedPayment[]; dispute: LockedDispute },
  caller: OrderCaller,
  input: { reason: string },
): Promise<LockedPayment[]> {
  await moveDispute(t, graph.dispute, { to: "investigating", action: "appeal", caller, note: input.reason, data: { resolvedAt: null } });
  return applyDisputeOpened(t, graph.order, graph.payments, caller, graph.dispute);
}

/**
 * ADSP-07 (scope §5 M4, B-96): escalation is a guarded NON-status update (`escalated_at`, `escalated_by_id`,
 * `escalation_reason`; `escalated_to_id` only with FF_ESCALATION_ROUTING on), audit `dispute.escalated`, a staff-only
 * `escalated` event. Only from Open / Investigating / Waiting for Information and only once: anything else → 409
 * `invalid_state_transition` (attemptedAction `escalate`).
 */
export async function escalateDispute(
  t: TradeContext,
  row: LockedDispute,
  caller: OrderCaller,
  input: { reason: string; escalateToId?: string | null },
): Promise<void> {
  assertWritable(caller);
  const d = heldDispute(t, row.id);
  if (!d) throw new Error(`dispute-state: dispute ${row.id} must be locked in this transaction`);
  if (!(DISPUTE_OPEN_STATUSES as readonly string[]).includes(d.status))
    throw conflict("invalid_state_transition", `This dispute can't be escalated while ${d.status.replace(/_/g, " ")}.`, { entity: "dispute", currentStatus: d.status, attemptedAction: "escalate" });
  if (d.escalatedAt)
    throw conflict("invalid_state_transition", "This dispute is already escalated.", { entity: "dispute", currentStatus: d.status, attemptedAction: "escalate" });
  const routed = t.flags.FF_ESCALATION_ROUTING === true ? (input.escalateToId ?? null) : null;
  const { count } = await t.tx.dispute.updateMany({
    where: { id: d.id, status: d.status, version: d.version, escalatedAt: null },
    data: { escalatedAt: t.at, escalatedById: caller.party.userId, escalationReason: input.reason, escalatedToId: routed, version: { increment: 1 } },
  });
  if (count !== 1) throw new InvalidTransitionError("dispute", d.status, d.status, "escalate");
  await audit(t.tx, {
    actor: caller.audit,
    action: "dispute.escalated",
    entityType: "Dispute",
    entityId: d.id,
    entityPublicId: d.publicId,
    before: { escalatedAt: d.escalatedAt?.toISOString() ?? null },
    after: { escalatedAt: t.at.toISOString(), escalatedToId: routed },
    metadata: { reason: input.reason },
    meta: caller.meta,
  });
  await writeDisputeEvent(t, { disputeId: d.id, kind: "escalated", party: caller.party, note: input.reason, metadata: routed ? { routed: true } : {} });
  d.escalatedAt = t.at;
  d.version += 1;
  if (row !== d) Object.assign(row, d);
}
