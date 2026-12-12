// ATRD-07…14: WF-067 trade monitoring writes (06 §8). The routes check the permission (`admin.trade.flag` for ATRD-07
// and ATRD-12: Super Admin, Moderator, Operations; `admin.trade.manage` for ATRD-08…11, 13, 14: Super Admin,
// Operations), the staff 2FA + 30-minute idle window and impersonation (read-only → 403) before any of this runs; the
// record is found through trade-access (admin-trade.ts findTradeRecord, ADR-009).
//
// - ATRD-07 flag: a manual `flag_hits` row (S6: rule NULL, `reason_code`, `created_by_id` = the staff user). Nothing
//   changes for the parties and nobody is notified.
// - ATRD-12 clear: `open` → `dismissed` (flag_hit machine), `resolved_*`. Another record's hit 404; already resolved
//   409. A hit that holds an item releases it exactly as ATRD-13 does, flag on or off (B-70 edge c, CTO D-31).
// - ATRD-09 assign / ATRD-08 escalate (FF_TRADE_ESCALATION, B-75): the per-record `trade_cases` row, created on first
//   use under a row lock. The assignee must be an active staff user holding `admin.trade.view` (422 `invalid_assignee`).
// - ATRD-10 notes: append-only `trade_notes` (S7), never shown to buyers or suppliers.
// - ATRD-11 remove: RFQ live → `removed` through trade-state (ADR-008) with FF_RFQ_CLOSE_RULES deciding the open
//   quotations (on: `not_selected`; off: they stay open, cannot be accepted and expire on validity); buyer notice only
//   with FF_NOTIFY_TRADE_EVENTS (BR-NOT-20). A held RFQ's hold ends with it: mark cleared, holding hit `actioned`
//   (B-70 edge a, CTO D-31).
// - ATRD-13 release / ATRD-14 close-held (FF_TRADE_HOLD, B-70): see releaseHeld / closeHeld. Release delivers the item
//   and applies what its sending endpoint deferred (INQ-01 `inquiry.received`; RFQ-03 `rfq.matching`; INQ-05 / SINQ-04
//   last_message_at, first_replied_at, the status side effect and the notice; a B-71 quotation-thread message just
//   becomes visible, with no notice, as an unheld one; an RFQ that expired while held is delivered as Expired, B-70
//   edges b and d). Close ends it and tells the sender only.
import { randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  assertTransition,
  flagHitMachine,
  roleGrants,
  type RoleCode,
  type TRADE_FLAG_REASONS,
  type TransitionErrorEntity,
} from "@tenzen/shared";
import { SYSTEM_ACTOR, actorOf, audit, type RequestMeta } from "../audit";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import {
  adminRfqDto,
  findTradeRecord,
  flagHitSelect,
  holdingHitIds,
  tradeCaseDto,
  tradeCaseSelect,
  tradeFlagDto,
  tradeNoteDto,
  type TradeKind,
  type TradeRecord,
} from "./admin-trade";
import { matchingSupplierIds } from "./rfqs";
import {
  canReadInquiryMessage,
  inquiryAccessSelect,
  messageSideOf,
  quotationMessageReadVia,
  quotationMessageSideOf,
} from "./trade-access";
import { expireLockedRfqs } from "./trade-expiry";
import { notifyTrade, notifyTradeEscalation, notifyTradeUser } from "./trade-notify";
import {
  TRADE_SIDE_EFFECTS,
  applySideEffect,
  effectiveStatusOf,
  lockInquiry,
  lockQuotation,
  lockQuotations,
  lockRfq,
  move,
  runTradeTransaction,
  type LockedRfq,
  type TradeContext,
} from "./trade-state";

type FlagReason = (typeof TRADE_FLAG_REASONS)[number];

const AUDIT_ENTITY: Record<TradeKind, string> = { inquiry: "Inquiry", rfq: "Rfq", quotation: "Quotation" };
const CASE_COLUMN: Record<TradeKind, string> = { inquiry: "inquiry_id", rfq: "rfq_id", quotation: "quotation_id" };
const NOTE_KEY = { inquiry: "inquiryId", rfq: "rfqId", quotation: "quotationId" } as const;
const publicKey = (kind: TradeKind) => `${kind}PublicId`;

const stateConflict = (entity: TransitionErrorEntity, currentStatus: string, attemptedAction: string, message: string) =>
  conflict("invalid_state_transition", message, { entity, currentStatus, attemptedAction });

// ---- ATRD-07 flag -------------------------------------------------------------------------------------------------

export async function flagTradeRecord(
  ctx: SessionContext,
  kind: TradeKind,
  publicId: string,
  input: { reason: FlagReason; note?: string },
  meta: RequestMeta,
) {
  const rec = await findTradeRecord(ctx, kind, publicId);
  const flags = await getFlags();
  const note = input.note?.trim() || null;
  const hit = await db().$transaction(async (tx) => {
    const h = await tx.flagHit.create({
      data: {
        targetType: kind,
        targetId: rec.id,
        ruleId: null,
        reasonCode: input.reason,
        createdById: ctx.user.id,
        action: "flag",
        status: "open",
        reason: note ?? `Flagged by staff: ${input.reason.replace(/_/g, " ")}`,
        details: { source: "staff", [publicKey(kind)]: rec.publicId, hasNote: note !== null },
      },
      select: flagHitSelect,
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: `${kind}.flagged`,
      entityType: AUDIT_ENTITY[kind],
      entityId: rec.id,
      entityPublicId: rec.publicId,
      after: { reasonCode: input.reason, flagStatus: "open" },
      metadata: { flagHitId: h.id, hasNote: note !== null },
      meta,
    });
    return h;
  });
  return tradeFlagDto(hit, { publicId: rec.publicId }, false, flags);
}

// ---- ATRD-12 clear flag -------------------------------------------------------------------------------------------

/** The hit targets this record or one of its thread's messages (inquiry or B-71 quotation thread; ATRD-12 ownership). */
async function hitBelongs(tx: DbOrTx, rec: TradeRecord, h: { target_type: string; target_id: string }): Promise<boolean> {
  if (h.target_type === rec.kind) return h.target_id === rec.id;
  if (rec.kind === "rfq" || h.target_type !== "message") return false;
  const m = await tx.message.findFirst({ where: { id: h.target_id, threadType: rec.kind, threadId: rec.id }, select: { id: true } });
  return m !== null;
}

/**
 * ATRD-12. B-70 edge (c), settled by the CTO within the approved rule (D-31): dismissing a hit that holds an item
 * releases the item exactly as ATRD-13 Release does (delivered + the deferred notices), whatever FF_TRADE_HOLD says, so
 * a cleared flag never leaves content hidden. Any other open hit: `open` → `dismissed` with the note.
 */
export async function clearTradeFlag(
  ctx: SessionContext,
  kind: TradeKind,
  publicId: string,
  flagId: string,
  input: { note?: string },
  meta: RequestMeta,
) {
  const rec = await findTradeRecord(ctx, kind, publicId);
  const flags = await getFlags();
  const note = input.note?.trim() || null;
  const held = await heldItemOfHit(db(), flagId);
  if (held) {
    if (!(await hitBelongs(db(), rec, { target_type: held.hitTargetType, target_id: held.hitTargetId }))) throw notFound("Flag");
    const released = await releaseTarget(ctx, held.target, flags, meta, { note, via: "clear_flag" });
    return released.flag;
  }
  const hit = await db().$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ id: string; target_type: string; target_id: string; status: string; rule_id: string | null }[]>`
      SELECT id::text AS id, target_type::text AS target_type, target_id::text AS target_id, status::text AS status,
             rule_id::text AS rule_id
        FROM flag_hits WHERE id = ${flagId}::uuid FOR UPDATE`;
    if (!row || !(await hitBelongs(tx, rec, row))) throw notFound("Flag");
    if (row.status !== "open") {
      throw stateConflict("flag", row.status, "clear_flag", "This flag is already resolved.");
    }
    if ((await holdingHitIds(tx, [row.id])).has(row.id)) {
      // It started holding an item after the check above (a concurrent D-09 hold): let the caller retry.
      throw conflict("concurrent_update", "Someone else is changing this. Try again.");
    }
    assertTransition(flagHitMachine, "open", "dismissed", "dismiss");
    const updated = await tx.flagHit.update({
      where: { id: row.id },
      data: { status: "dismissed", resolvedById: ctx.user.id, resolvedAt: now(), resolutionNote: note },
      select: flagHitSelect,
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: `${kind}.flag_cleared`,
      entityType: AUDIT_ENTITY[kind],
      entityId: rec.id,
      entityPublicId: rec.publicId,
      before: { flagStatus: "open" },
      after: { flagStatus: "dismissed" },
      metadata: { flagHitId: row.id, targetType: row.target_type, ruleId: row.rule_id, hasNote: note !== null },
      meta,
    });
    return updated;
  });
  return tradeFlagDto(hit, { publicId: rec.publicId, inquiryPublicId: kind === "inquiry" ? rec.publicId : null }, false, flags);
}

// ---- Trade cases (ATRD-08 / ATRD-09) ------------------------------------------------------------------------------

/** The record's trade_cases row, created on first use, locked for this transaction. */
async function lockCase(tx: Prisma.TransactionClient, rec: TradeRecord) {
  const col = Prisma.raw(`"${CASE_COLUMN[rec.kind]}"`);
  const at = now();
  await tx.$executeRaw`
    INSERT INTO trade_cases (id, ${col}, created_at, updated_at)
    VALUES (${randomUUID()}::uuid, ${rec.id}::uuid, ${at}, ${at})
    ON CONFLICT (${col}) DO NOTHING`;
  const [row] = await tx.$queryRaw<{ id: string; assigned_to_id: string | null; escalated_at: Date | null }[]>`
    SELECT id::text AS id, assigned_to_id::text AS assigned_to_id, escalated_at
      FROM trade_cases WHERE ${col} = ${rec.id}::uuid FOR UPDATE`;
  return row!;
}

async function caseOf(rec: TradeRecord) {
  const key = NOTE_KEY[rec.kind];
  const flags = await getFlags();
  const c = await db().tradeCase.findFirst({ where: { [key]: rec.id }, select: tradeCaseSelect });
  return tradeCaseDto(rec.kind, rec.publicId, c, flags);
}

/** ATRD-09 */
export async function assignTradeRecord(
  ctx: SessionContext,
  kind: TradeKind,
  publicId: string,
  input: { assigneeUserId: string | null },
  meta: RequestMeta,
) {
  const rec = await findTradeRecord(ctx, kind, publicId);
  const target = input.assigneeUserId;
  if (target) {
    // The assignee must be able to open the case: an active staff user whose role grants admin.trade.view.
    const u = await db().user.findFirst({
      where: { id: target, status: "active", deletedAt: null },
      select: { staffRoles: { select: { role: true } } },
    });
    const ok = !!u && u.staffRoles.some((r) => roleGrants(`staff.${r.role}` as RoleCode, "admin.trade.view"));
    if (!ok) {
      throw validationFailed([
        { path: "assigneeUserId", code: "invalid_assignee", message: "Choose an active staff member who can open trade monitoring." },
      ]);
    }
  }
  await db().$transaction(async (tx) => {
    const c = await lockCase(tx, rec);
    const before = c.assigned_to_id;
    if (before === target) return; // no-op without an audit row
    await tx.tradeCase.update({ where: { id: c.id }, data: { assignedToId: target, assignedAt: target ? now() : null } });
    await audit(tx, {
      actor: actorOf(ctx),
      action: target ? "trade_case.assigned" : "trade_case.unassigned",
      entityType: "TradeCase",
      entityId: c.id,
      entityPublicId: rec.publicId,
      before: { assignedToId: before },
      after: { assignedToId: target, [publicKey(kind)]: rec.publicId },
      meta,
    });
  });
  return caseOf(rec);
}

/** ATRD-08 (FF_TRADE_ESCALATION; the route answers 404 while it is off). */
export async function escalateTradeRecord(
  ctx: SessionContext,
  kind: TradeKind,
  publicId: string,
  input: { reason: string },
  meta: RequestMeta,
) {
  const rec = await findTradeRecord(ctx, kind, publicId);
  const reason = input.reason.trim();
  await db().$transaction(async (tx) => {
    const c = await lockCase(tx, rec);
    if (c.escalated_at) throw stateConflict("trade_case", "escalated", "escalate", "This case is already escalated.");
    const at = now();
    await tx.tradeCase.update({
      where: { id: c.id },
      data: { escalatedAt: at, escalatedById: ctx.user.id, escalationReason: reason },
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "trade_case.escalated",
      entityType: "TradeCase",
      entityId: c.id,
      entityPublicId: rec.publicId,
      before: { escalatedAt: null },
      after: { escalatedAt: at.toISOString(), reason, [publicKey(kind)]: rec.publicId },
      meta,
    });
    await notifyTradeEscalation(tx, { entityType: kind, entityPublicId: rec.publicId, reason }, { [`${kind}Id`]: rec.publicId });
  });
  return caseOf(rec);
}

// ---- ATRD-10 notes ------------------------------------------------------------------------------------------------

export async function addTradeNote(ctx: SessionContext, kind: TradeKind, publicId: string, input: { body: string }, meta: RequestMeta) {
  const rec = await findTradeRecord(ctx, kind, publicId);
  return db().$transaction(async (tx) => {
    const n = await tx.tradeNote.create({
      data: { [NOTE_KEY[kind]]: rec.id, authorId: ctx.user.id, authorRole: ctx.staffRoles.join(","), body: input.body.trim() },
      select: { id: true, body: true, authorRole: true, createdAt: true, author: { select: { id: true, name: true } } },
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "trade_note.created",
      entityType: "TradeNote",
      entityId: n.id,
      entityPublicId: rec.publicId,
      after: { [publicKey(kind)]: rec.publicId, length: n.body.length },
      meta,
    });
    return tradeNoteDto(n);
  });
}

// ---- ATRD-11 remove RFQ -------------------------------------------------------------------------------------------

/**
 * `removed` on a locked RFQ (ADR-008 `remove`, allowed on a live RFQ even past its deadline) plus the FF_RFQ_CLOSE_RULES
 * side effect on its open head quotations (on: `not_selected`, `rfq_ended`; off: unchanged). `data` adds column writes.
 */
async function removeLockedRfq(
  t: TradeContext,
  ctx: SessionContext,
  row: LockedRfq,
  reason: string,
  data: Record<string, unknown>,
  meta: RequestMeta,
) {
  await move(t, "rfq", row, {
    to: "removed",
    action: "remove",
    actor: actorOf(ctx),
    data: { removedReason: reason, ...data },
    after: { removedReason: reason },
    meta,
    allowTimeEnded: true,
  });
  if (!t.flags.FF_RFQ_CLOSE_RULES) return;
  const open = await t.tx.quotation.findMany({
    where: { rfqId: row.id, parentQuotationId: null, status: { in: ["submitted", "revision_requested", "revised"] } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  for (const q of await lockQuotations(t, open.map((x) => x.id))) {
    await applySideEffect(t, TRADE_SIDE_EFFECTS.quotationOnRfqEnded, q, {
      actor: SYSTEM_ACTOR,
      metadata: { triggeredBy: ctx.user.id, rfqId: row.publicId },
      data: { decidedAt: t.at },
      meta,
    });
  }
}

/**
 * ATRD-11. B-70 edge (a), settled by the CTO within the approved rule (D-31): removing a held RFQ also ends the hold in
 * the same transaction: `held_at` / `hold_flag_hit_id` are cleared and the holding hit is `actioned` with the removal
 * reason, so no hold is left that ATRD-12/13/14 would have to resolve. The buyer notice is the normal removal one.
 */
export async function removeRfq(ctx: SessionContext, publicId: string, input: { reason: string }, meta: RequestMeta) {
  const rec = await findTradeRecord(ctx, "rfq", publicId);
  const flags = await getFlags();
  const reason = input.reason.trim();
  await runTradeTransaction(
    async (t) => {
      const row = await lockRfq(t, rec.id);
      if (row.deletedAt) throw notFound("RFQ");
      const r = await t.tx.rfq.findUniqueOrThrow({ where: { id: row.id }, select: { title: true, holdFlagHitId: true } });
      const held = !!row.heldAt;
      await removeLockedRfq(t, ctx, row, reason, held ? { heldAt: null, holdFlagHitId: null } : {}, meta);
      if (held && r.holdFlagHitId) await resolveHoldHit(t, r.holdFlagHitId, "actioned", ctx.user.id, reason);
      // BR-NOT-20 (proposed, B-68): the buyer hears about it only with FF_NOTIFY_TRADE_EVENTS (trade-notify gate).
      await notifyTrade(
        t,
        "rfq.removed",
        { kind: "buyer", companyId: row.buyerCompanyId, permission: "buyer.rfqs.view" },
        { rfqPublicId: row.publicId, rfqTitle: r.title },
        { data: { rfqId: row.publicId } },
      );
    },
    { flags },
  );
  return adminRfqDto(ctx, rec);
}

// ---- ATRD-13 / ATRD-14 held content (FF_TRADE_HOLD; the routes answer 404 while it is off) ------------------------

export type HoldKind = "inquiry" | "rfq" | "message";

interface HoldTarget {
  kind: HoldKind;
  /** Inquiry / RFQ id, or for a message the id of its thread's record (the inquiry, or the B-71 head quotation). */
  id: string;
  publicId: string;
  messageId?: string;
  /** A message's thread: the inquiry thread, or the B-71 quotation thread (BR-RFQ-18, FF_RFQ_MESSAGES). */
  thread?: "inquiry" | "quotation";
}

/** The quotation head columns a quotation-thread hold needs. */
const holdQuotationSelect = {
  id: true,
  publicId: true,
  supplierId: true,
  buyerCompanyId: true,
  status: true,
  rfqId: true,
  parentQuotationId: true,
} as const;

/** The held item by its path id, through trade-access (unknown, soft-deleted, an RFQ draft or a hidden message → 404). */
async function findHoldTarget(ctx: SessionContext, kind: HoldKind, entityId: string): Promise<HoldTarget> {
  if (kind !== "message") {
    const rec = await findTradeRecord(ctx, kind, entityId);
    return { kind, id: rec.id, publicId: rec.publicId };
  }
  const m = await db().message.findUnique({
    where: { id: entityId },
    select: { id: true, threadType: true, threadId: true, isInternal: true, heldAt: true, deletedAt: true },
  });
  if (!m) throw notFound("Message");
  if (m.threadType === "quotation") {
    const q = await db().quotation.findFirst({ where: { id: m.threadId, parentQuotationId: null }, select: holdQuotationSelect });
    const side = q ? await quotationMessageSideOf(db(), m.id) : null;
    if (!q || !side || quotationMessageReadVia(ctx, q, { ...m, side }) !== "staff") throw notFound("Message");
    return { kind, id: q.id, publicId: q.publicId, messageId: m.id, thread: "quotation" };
  }
  if (m.threadType !== "inquiry") throw notFound("Message");
  const inq = await db().inquiry.findUnique({ where: { id: m.threadId }, select: inquiryAccessSelect });
  const side = await messageSideOf(db(), m.id);
  if (!inq || !side || !canReadInquiryMessage(ctx, inq, { ...m, side })) throw notFound("Message");
  return { kind, id: inq.id, publicId: inq.publicId, messageId: m.id, thread: "inquiry" };
}

/** The item a hit currently holds (held inquiry, RFQ or not-hidden message), with the hit's own target; else null. */
async function heldItemOfHit(
  client: DbOrTx,
  hitId: string,
): Promise<{ target: HoldTarget; hitTargetType: string; hitTargetId: string } | null> {
  const hit = await client.flagHit.findUnique({ where: { id: hitId }, select: { targetType: true, targetId: true, status: true } });
  if (!hit || hit.status !== "open") return null;
  const base = { hitTargetType: hit.targetType as string, hitTargetId: hit.targetId };
  const inq = await client.inquiry.findFirst({
    where: { holdFlagHitId: hitId, heldAt: { not: null }, deletedAt: null },
    select: { id: true, publicId: true },
  });
  if (inq) return { ...base, target: { kind: "inquiry", id: inq.id, publicId: inq.publicId } };
  const rfq = await client.rfq.findFirst({
    where: { holdFlagHitId: hitId, heldAt: { not: null }, deletedAt: null },
    select: { id: true, publicId: true },
  });
  if (rfq) return { ...base, target: { kind: "rfq", id: rfq.id, publicId: rfq.publicId } };
  const m = await client.message.findFirst({
    where: { holdFlagHitId: hitId, heldAt: { not: null }, deletedAt: null },
    select: { id: true, threadType: true, threadId: true },
  });
  if (!m) return null;
  if (m.threadType === "quotation") {
    const q = await client.quotation.findUnique({ where: { id: m.threadId }, select: { id: true, publicId: true } });
    return q ? { ...base, target: { kind: "message", id: q.id, publicId: q.publicId, messageId: m.id, thread: "quotation" } } : null;
  }
  if (m.threadType !== "inquiry") return null;
  const i = await client.inquiry.findUnique({ where: { id: m.threadId }, select: { id: true, publicId: true } });
  return i ? { ...base, target: { kind: "message", id: i.id, publicId: i.publicId, messageId: m.id, thread: "inquiry" } } : null;
}

/** Resolves the holding hit (`dismissed` on release, `actioned` on close) and returns it for the response. */
async function resolveHoldHit(
  t: TradeContext,
  hitId: string | null,
  status: "dismissed" | "actioned",
  userId: string,
  note: string | null,
) {
  if (!hitId) throw new Error("trade hold: the held item has no holding flag hit");
  assertTransition(flagHitMachine, "open", status, status === "dismissed" ? "dismiss" : "action");
  await t.tx.flagHit.updateMany({
    where: { id: hitId, status: "open" },
    data: { status, resolvedById: userId, resolvedAt: t.at, resolutionNote: note },
  });
  return t.tx.flagHit.findUniqueOrThrow({ where: { id: hitId }, select: flagHitSelect });
}

const notHeld = (entity: HoldKind, currentStatus: string, action: "release" | "close_held") =>
  stateConflict(entity, currentStatus, action, entity === "message" ? "This message is not held." : `This ${entity === "rfq" ? "RFQ" : entity} is not held.`);

function holdResult(
  target: HoldTarget,
  status: string,
  hit: Awaited<ReturnType<typeof resolveHoldHit>>,
  flags: Record<string, boolean>,
  after: Record<string, unknown>,
  reason: string | null,
) {
  const inquiryPublicId = target.kind === "rfq" || target.thread === "quotation" ? null : target.publicId;
  return {
    entityType: target.kind,
    entityId: target.kind === "message" ? target.messageId! : target.publicId,
    status,
    flag: tradeFlagDto(hit, { publicId: target.publicId, inquiryPublicId }, false, flags),
    after,
    reason,
  };
}

/** ATRD-13 Release (B-70 default). */
export async function releaseHeld(ctx: SessionContext, kind: HoldKind, entityId: string, meta: RequestMeta) {
  const target = await findHoldTarget(ctx, kind, entityId);
  return releaseTarget(ctx, target, await getFlags(), meta, { note: null, via: "release" });
}

/**
 * Release of one held item (ATRD-13, and ATRD-12 on a holding hit, B-70 edge c): the hold mark is cleared, the holding
 * hit `dismissed` (with the ATRD-12 note), one `*.released` audit row (`metadata.via`), and the effects and notices the
 * sending endpoint deferred are applied now.
 */
async function releaseTarget(
  ctx: SessionContext,
  target: HoldTarget,
  flags: Awaited<ReturnType<typeof getFlags>>,
  meta: RequestMeta,
  o: { note: string | null; via: "release" | "clear_flag" },
) {
  const actor = actorOf(ctx);
  return runTradeTransaction(
    async (t) => {
      if (target.kind === "rfq") {
        const row = await lockRfq(t, target.id);
        if (row.deletedAt) throw notFound("RFQ");
        if (!row.heldAt) throw notHeld("rfq", row.status, "release");
        const r = await t.tx.rfq.findUniqueOrThrow({
          where: { id: row.id },
          select: { holdFlagHitId: true, title: true, visibility: true, categoryId: true },
        });
        await t.tx.rfq.update({ where: { id: row.id }, data: { heldAt: null, holdFlagHitId: null } });
        row.heldAt = null;
        const hit = await resolveHoldHit(t, r.holdFlagHitId, "dismissed", ctx.user.id, o.note);
        await audit(t.tx, {
          actor,
          action: "rfq.released",
          entityType: "Rfq",
          entityId: row.id,
          entityPublicId: row.publicId,
          before: { held: true },
          after: { held: false },
          metadata: { flagHitId: hit.id, via: o.via },
          meta,
        });
        // B-70 edge (b), settled by the CTO (D-31): an RFQ whose deadline passed while it was held is delivered as
        // Expired. If CRON-03 has not written that yet, the release does (system `expire`, the FF_RFQ_CLOSE_RULES side
        // effect) and sends the buyer the normal BR-NOT-15 expiry notice; if CRON-03 already expired it, the buyer had
        // that notice then. No supplier is told: no supplier could see the RFQ, and it is no longer open to quote.
        if (effectiveStatusOf(t, "rfq", row) === "expired") {
          if (row.status !== "expired") {
            await expireLockedRfqs(t, [row], { metadata: { releasedBy: ctx.user.id, via: o.via }, notifySuppliers: false, meta });
          }
          return holdResult(target, "expired", hit, flags, { notifiedSupplierCount: 0 }, null);
        }
        // BR-NOT-03 suppressed at publish: `rfq.matching` to the audience RFQ-03 would have notified. An RFQ that has
        // otherwise ended (cancelled while held) has no matching audience any more.
        const audience = await matchingSupplierIds(t, {
          id: row.id,
          status: effectiveStatusOf(t, "rfq", row),
          visibility: r.visibility,
          heldAt: null,
          deletedAt: null,
          categoryId: r.categoryId,
        });
        let notified = 0;
        for (const companyId of audience) {
          const n = await notifyTrade(
            t,
            "rfq.matching",
            { kind: "supplier", companyId, permission: "supplier.rfqs.view" },
            { rfqPublicId: row.publicId, rfqTitle: r.title, invited: r.visibility === "invited" },
            { data: { rfqId: row.publicId } },
          );
          if (n > 0) notified += 1;
        }
        return holdResult(target, effectiveStatusOf(t, "rfq", row), hit, flags, { notifiedSupplierCount: notified }, null);
      }

      if (target.thread === "quotation") return releaseQuotationMessage(t, ctx, target, flags, meta, o);

      const inq = await lockInquiry(t, target.id);
      if (inq.deletedAt) throw notFound("Inquiry");
      const facts = await t.tx.inquiry.findUniqueOrThrow({
        where: { id: inq.id },
        select: {
          holdFlagHitId: true,
          buyerCompany: { select: { name: true } },
          supplier: { select: { legalName: true, brandName: true } },
          product: { select: { name: true } },
        },
      });

      if (target.kind === "inquiry") {
        if (!inq.heldAt) throw notHeld("inquiry", inq.status, "release");
        await t.tx.inquiry.update({ where: { id: inq.id }, data: { heldAt: null, holdFlagHitId: null } });
        inq.heldAt = null;
        const hit = await resolveHoldHit(t, facts.holdFlagHitId, "dismissed", ctx.user.id, o.note);
        await audit(t.tx, {
          actor,
          action: "inquiry.released",
          entityType: "Inquiry",
          entityId: inq.id,
          entityPublicId: inq.publicId,
          before: { held: true },
          after: { held: false },
          metadata: { flagHitId: hit.id, via: o.via },
          meta,
        });
        // BR-NOT-01 suppressed by INQ-01 while held.
        await notifyTrade(
          t,
          "inquiry.received",
          { kind: "supplier", companyId: inq.supplierId, permission: "supplier.inquiries.view" },
          { inquiryPublicId: inq.publicId, buyerCompanyName: facts.buyerCompany.name, productName: facts.product?.name ?? null },
          { data: { inquiryId: inq.publicId } },
        );
        return holdResult(target, inq.status, hit, flags, { status: inq.status }, null);
      }

      // A held message of the inquiry thread (INQ-05 buyer message or SINQ-04 supplier reply).
      const m = await t.tx.message.findUniqueOrThrow({
        where: { id: target.messageId! },
        select: { id: true, heldAt: true, holdFlagHitId: true, deletedAt: true },
      });
      if (m.deletedAt) throw notFound("Message");
      if (!m.heldAt) throw notHeld("message", "visible", "release");
      const side = await messageSideOf(t.tx, m.id);
      await t.tx.message.update({ where: { id: m.id }, data: { heldAt: null, holdFlagHitId: null } });
      const hit = await resolveHoldHit(t, m.holdFlagHitId, "dismissed", ctx.user.id, o.note);
      await audit(t.tx, {
        actor,
        action: "message.released",
        entityType: "Message",
        entityId: m.id,
        entityPublicId: inq.publicId,
        before: { held: true },
        after: { held: false },
        metadata: { flagHitId: hit.id, inquiryId: inq.publicId, side, via: o.via },
        meta,
      });
      await deliverReleasedMessage(t, ctx, inq, m.id, side, facts, meta);
      return holdResult(target, "visible", hit, flags, { inquiryStatus: inq.status, side }, null);
    },
    { flags },
  );
}

/**
 * Release of a held B-71 quotation-thread message (BQT-09 / SQT-14 posted it; B-70 edge d, settled by the CTO, D-31).
 * It becomes visible to the other party (BQT-08 / SQT-13 list it again) and gets exactly the notice a message that was
 * never held gets: BR-RFQ-18 / B-71 define no quotation-thread notice (08 §L has no such event), so none is sent, the
 * same as BQT-09 / SQT-14 for an unheld message. The quotation's status does not change.
 */
async function releaseQuotationMessage(
  t: TradeContext,
  ctx: SessionContext,
  target: HoldTarget,
  flags: Awaited<ReturnType<typeof getFlags>>,
  meta: RequestMeta,
  o: { note: string | null; via: "release" | "clear_flag" },
) {
  const q = await lockQuotation(t, target.id);
  const m = await t.tx.message.findUniqueOrThrow({
    where: { id: target.messageId! },
    select: { id: true, heldAt: true, holdFlagHitId: true, deletedAt: true },
  });
  if (m.deletedAt) throw notFound("Message");
  if (!m.heldAt) throw notHeld("message", "visible", "release");
  const side = await quotationMessageSideOf(t.tx, m.id);
  await t.tx.message.update({ where: { id: m.id }, data: { heldAt: null, holdFlagHitId: null } });
  const hit = await resolveHoldHit(t, m.holdFlagHitId, "dismissed", ctx.user.id, o.note);
  await audit(t.tx, {
    actor: actorOf(ctx),
    action: "message.released",
    entityType: "Message",
    entityId: m.id,
    entityPublicId: q.publicId,
    before: { held: true },
    after: { held: false },
    metadata: { flagHitId: hit.id, quotationId: q.publicId, side, via: o.via },
    meta,
  });
  return holdResult(target, "visible", hit, flags, { quotationStatus: effectiveStatusOf(t, "quotation", q), side }, null);
}

/**
 * The effects INQ-05 / SINQ-04 deferred for a held message, applied at release (delivery) time: last_message_at,
 * first_replied_at (supplier reply, set once), the status side effect (ADR-008 item 3; not on a closed inquiry, whose
 * machine has no such move) and the notice (BR-NOT-02 to the buyer; BR-NOT-21 to the supplier only with
 * FF_NOTIFY_INQUIRY_MESSAGES; none while the inquiry itself is held).
 */
async function deliverReleasedMessage(
  t: TradeContext,
  ctx: SessionContext,
  inq: Awaited<ReturnType<typeof lockInquiry>>,
  messageId: string,
  side: string | null,
  facts: { buyerCompany: { name: string }; supplier: { legalName: string; brandName: string | null } },
  meta: RequestMeta,
) {
  if (side !== "buyer" && side !== "supplier") return;
  const open = inq.status !== "closed";
  const deferred = { actor: SYSTEM_ACTOR, meta, metadata: { messageId, releasedBy: ctx.user.id } };
  await t.tx.inquiry.update({ where: { id: inq.id }, data: { lastMessageAt: t.at } });
  if (side === "buyer") {
    if (open) await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnBuyerMessage, inq, deferred);
    await notifyTrade(
      t,
      "inquiry.buyer_message",
      { kind: "supplier", companyId: inq.supplierId, permission: "supplier.inquiries.view" },
      { inquiryPublicId: inq.publicId, companyName: facts.buyerCompany.name },
      { held: !!inq.heldAt, data: { inquiryId: inq.publicId } },
    );
    return;
  }
  await t.tx.inquiry.updateMany({ where: { id: inq.id, firstRepliedAt: null }, data: { firstRepliedAt: t.at } });
  if (open) await applySideEffect(t, TRADE_SIDE_EFFECTS.inquiryOnSupplierReply, inq, deferred);
  await notifyTrade(
    t,
    "inquiry.replied",
    { kind: "buyer", companyId: inq.buyerCompanyId, permission: "buyer.inquiries.view" },
    { inquiryPublicId: inq.publicId, companyName: facts.supplier.brandName?.trim() || facts.supplier.legalName },
    { held: !!inq.heldAt, data: { inquiryId: inq.publicId } },
  );
}

/** ATRD-14 Close (B-70 default): inquiry → closed, RFQ → removed, message hidden; the sender is told why (in-app). */
export async function closeHeld(ctx: SessionContext, kind: HoldKind, entityId: string, input: { reason: string }, meta: RequestMeta) {
  const target = await findHoldTarget(ctx, kind, entityId);
  const flags = await getFlags();
  const reason = input.reason.trim();
  const actor = actorOf(ctx);
  return runTradeTransaction(
    async (t) => {
      if (target.kind === "rfq") {
        const row = await lockRfq(t, target.id);
        if (row.deletedAt) throw notFound("RFQ");
        if (!row.heldAt) throw notHeld("rfq", row.status, "close_held");
        const r = await t.tx.rfq.findUniqueOrThrow({ where: { id: row.id }, select: { holdFlagHitId: true, createdById: true } });
        await removeLockedRfq(t, ctx, row, reason, { heldAt: null, holdFlagHitId: null }, meta);
        const hit = await resolveHoldHit(t, r.holdFlagHitId, "actioned", ctx.user.id, reason);
        await notifyTradeUser(t, "rfq.held_closed", r.createdById, { what: "rfq", rfqPublicId: row.publicId, reason }, { data: { rfqId: row.publicId } });
        return holdResult(target, "removed", hit, flags, { status: "removed" }, reason);
      }

      if (target.thread === "quotation") {
        // A held B-71 quotation-thread message: hidden (soft-deleted), never delivered; the sender is told why.
        const q = await lockQuotation(t, target.id);
        const head = await t.tx.quotation.findUniqueOrThrow({ where: { id: q.id }, select: { rfq: { select: { publicId: true } } } });
        const m = await t.tx.message.findUniqueOrThrow({
          where: { id: target.messageId! },
          select: { id: true, heldAt: true, holdFlagHitId: true, deletedAt: true, senderId: true },
        });
        if (m.deletedAt) throw notFound("Message");
        if (!m.heldAt) throw notHeld("message", "visible", "close_held");
        const side = await quotationMessageSideOf(t.tx, m.id);
        await t.tx.message.update({ where: { id: m.id }, data: { deletedAt: t.at, heldAt: null, holdFlagHitId: null } });
        const hit = await resolveHoldHit(t, m.holdFlagHitId, "actioned", ctx.user.id, reason);
        await audit(t.tx, {
          actor,
          action: "message.hidden",
          entityType: "Message",
          entityId: m.id,
          entityPublicId: q.publicId,
          before: { held: true, hidden: false },
          after: { held: false, hidden: true },
          metadata: { flagHitId: hit.id, quotationId: q.publicId, side, reason },
          meta,
        });
        await notifyTradeUser(
          t,
          side === "supplier" ? "quotation.message_held_closed_supplier" : "quotation.message_held_closed_buyer",
          m.senderId,
          { what: "message", quotationPublicId: q.publicId, rfqPublicId: head.rfq?.publicId, reason },
          { data: { quotationId: q.publicId, messageId: m.id } },
        );
        return holdResult(target, "hidden", hit, flags, { quotationStatus: effectiveStatusOf(t, "quotation", q) }, reason);
      }

      const inq = await lockInquiry(t, target.id);
      if (inq.deletedAt) throw notFound("Inquiry");
      const facts = await t.tx.inquiry.findUniqueOrThrow({ where: { id: inq.id }, select: { holdFlagHitId: true, createdById: true } });

      if (target.kind === "inquiry") {
        if (!inq.heldAt) throw notHeld("inquiry", inq.status, "close_held");
        // ADR-008 flagged row `close_held` (FF_TRADE_HOLD): open → closed, hold mark cleared in the same guarded update.
        await move(t, "inquiry", inq, {
          to: "closed",
          action: "close_held",
          actor,
          data: { closedAt: t.at, closedById: ctx.user.id, heldAt: null, holdFlagHitId: null },
          after: { closedAt: t.at.toISOString(), reason },
          meta,
        });
        const hit = await resolveHoldHit(t, facts.holdFlagHitId, "actioned", ctx.user.id, reason);
        await notifyTradeUser(
          t,
          "inquiry.held_closed_buyer",
          facts.createdById,
          { what: "inquiry", inquiryPublicId: inq.publicId, reason },
          { data: { inquiryId: inq.publicId } },
        );
        return holdResult(target, "closed", hit, flags, { status: "closed" }, reason);
      }

      const m = await t.tx.message.findUniqueOrThrow({
        where: { id: target.messageId! },
        select: { id: true, heldAt: true, holdFlagHitId: true, deletedAt: true, senderId: true },
      });
      if (m.deletedAt) throw notFound("Message");
      if (!m.heldAt) throw notHeld("message", "visible", "close_held");
      const side = await messageSideOf(t.tx, m.id);
      // Hidden = soft-deleted, never delivered (B-70); the hold mark is cleared.
      await t.tx.message.update({ where: { id: m.id }, data: { deletedAt: t.at, heldAt: null, holdFlagHitId: null } });
      const hit = await resolveHoldHit(t, m.holdFlagHitId, "actioned", ctx.user.id, reason);
      await audit(t.tx, {
        actor,
        action: "message.hidden",
        entityType: "Message",
        entityId: m.id,
        entityPublicId: inq.publicId,
        before: { held: true, hidden: false },
        after: { held: false, hidden: true },
        metadata: { flagHitId: hit.id, inquiryId: inq.publicId, side, reason },
        meta,
      });
      await notifyTradeUser(
        t,
        side === "supplier" ? "inquiry.held_closed_supplier" : "inquiry.held_closed_buyer",
        m.senderId,
        { what: "message", inquiryPublicId: inq.publicId, reason },
        { data: { inquiryId: inq.publicId, messageId: m.id } },
      );
      return holdResult(target, "hidden", hit, flags, { inquiryStatus: inq.status }, reason);
    },
    { flags },
  );
}
