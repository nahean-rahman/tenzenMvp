// Backend package B (T5-10): the admin dispute console (WF-072 / WF-106 list and board, WF-073 / WF-107 detail, WF-108
// mediation, WF-109 resolution). ADSP-01 list, ADSP-02 detail, ADSP-03 assign, ADSP-04 start investigation, ADSP-05
// request info, ADSP-06 resume, ADSP-07 escalate, ADSP-08 resolve, ADSP-09 close, ADSP-10 / ADSP-11 thread and internal
// notes, ADSP-12 staff evidence. ADSP-13 proposals are FF_DISPUTE_MEDIATION (B-31) and answer 404 at the route.
//
// Readers hold `admin.disputes.view` (Super Admin, Operations, Finance, Disputes, Support); writers
// `admin.disputes.manage` (Super Admin, Disputes), both checked by the route; the console is cross-tenant (staff role
// check only). Status moves go through dispute-state (`moveDispute`, `resolveDispute`, `closeDispute`), which also runs
// the hold release of ADR-011 item 3; assignment and escalation are guarded non-status updates (scope §5 M4). Every
// write runs in one runTradeTransaction with the order → payment → dispute locks, its audit row and timeline row.
import { type Prisma } from "@tenzen/db";
import {
  can,
  DISPUTE_OPEN_STATUSES,
  DISPUTE_STATUSES,
  type DisputeAssignRequestInput,
  type DisputePriorityRequestInput,
  type DisputeEscalateRequestInput,
  type DisputeEvidenceCreateInput,
  type DisputeNoteRequestInput,
  type DisputeRequestInfoInput,
  type DisputeResolveRequestInput,
  type DisputeStaffMessageCreateInput,
  type Principal,
  type StaffRole,
  type adminListDisputesQuerySchema,
  type adminListDisputeMessagesQuerySchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { audit, type RequestMeta } from "../../audit";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { notFound, validationFailed } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import type { SessionContext } from "../../session";
import { disputeMessagesWhere, staffDisputesWhere } from "../dispute-access";
import {
  closeDispute,
  escalateDispute,
  moveDispute,
  notifyDispute,
  notifyDisputeEscalated,
  resolveDispute,
  writeDisputeEvent,
} from "../dispute-state";
import { lockDisputeGraph, orderCaller, type DisputeGraph, type OrderCaller } from "../order-state";
import { offsetCursor, readOffset } from "../paging";
import { concurrentUpdate, runTradeTransaction, type TradeContext } from "../trade-state";
import { assertDisputeUploads, attachDisputeUploads, disputeActionRefused, readableDispute } from "./common";
import {
  adminDisputeDto,
  adminSummaryDto,
  disputeDetailSelect,
  loadDisputeDetail,
  loadEvidenceDtos,
  mayViewDisputeAmounts,
  messageDtos,
  messageSelect,
} from "./dto";
import { insertEvidence } from "./party";
import { containsText } from "../like";

type ListQuery = z.infer<typeof adminListDisputesQuerySchema>;
type MessagesQuery = z.infer<typeof adminListDisputeMessagesQuerySchema>;

const MANAGE = "admin.disputes.manage";
const OPEN = DISPUTE_OPEN_STATUSES as readonly string[];
const REFUND_DECISIONS = ["full_refund", "partial_refund"];

// ---- ADSP-01 list ------------------------------------------------------------------------------------------------------
export async function listAdminDisputes(ctx: SessionContext, q: ListQuery) {
  const flags = await getFlags();
  const offset = readOffset(q.cursor);
  const filters: Prisma.DisputeWhereInput[] = [staffDisputesWhere()];
  if (q.category) filters.push({ category: q.category });
  if (q.ownerId) filters.push({ ownerId: q.ownerId });
  if (q.unassigned !== undefined) filters.push({ ownerId: q.unassigned ? null : { not: null } });
  if (q.escalated !== undefined) filters.push({ escalatedAt: q.escalated ? { not: null } : null });
  if (q.orderId) filters.push({ order: { publicId: q.orderId } });
  if (q.supplierId) filters.push({ order: { supplier: { publicId: q.supplierId } } });
  if (q.buyerId) filters.push({ order: { buyerCompany: { publicId: q.buyerId } } });
  if (q.q) {
    const s = q.q.trim();
    const has = containsText(s);
    filters.push({
      OR: [
        { publicId: has },
        { order: { publicId: has } },
        { order: { buyerCompany: { name: has } } },
        { order: { supplier: { legalName: has } } },
        { order: { supplier: { brandName: has } } },
      ],
    });
  }
  const base: Prisma.DisputeWhereInput = { AND: filters };
  const where: Prisma.DisputeWhereInput = q.status?.length ? { AND: [...filters, { status: { in: [...q.status] } }] } : base;
  const orderBy: Prisma.DisputeOrderByWithRelationInput[] =
    q.sort === "created_desc"
      ? [{ createdAt: "desc" }, { id: "desc" }]
      : q.sort === "updated_desc"
        ? [{ updatedAt: "desc" }, { id: "desc" }]
        : [{ createdAt: "asc" }, { id: "asc" }];
  const [rows, counts] = await Promise.all([
    db().dispute.findMany({ where, orderBy, skip: offset, take: q.limit + 1, select: disputeDetailSelect }),
    db().dispute.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
  ]);
  const statusCounts = Object.fromEntries(DISPUTE_STATUSES.map((s) => [s, 0])) as Record<(typeof DISPUTE_STATUSES)[number], number>;
  for (const c of counts) statusCounts[c.status as keyof typeof statusCounts] = c._count._all;
  const visible = mayViewDisputeAmounts(ctx);
  return {
    items: rows.slice(0, q.limit).map((d) => adminSummaryDto(d, visible, flags)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    statusCounts,
  };
}

// ---- ADSP-02 detail ----------------------------------------------------------------------------------------------------
async function adminView(ctx: SessionContext, disputeId: string) {
  const flags = await getFlags();
  return adminDisputeDto(db(), ctx, await loadDisputeDetail(db(), disputeId), flags);
}

export async function getAdminDispute(ctx: SessionContext, publicId: string) {
  const row = await readableDispute(db(), ctx, publicId, "staff");
  return adminView(ctx, row.id);
}

// ---- Write scaffold ----------------------------------------------------------------------------------------------------
async function lockedGraph(t: TradeContext, disputeId: string): Promise<DisputeGraph> {
  const g = await lockDisputeGraph(t, disputeId);
  if (!g || g.order.deletedAt) throw notFound("Dispute");
  return g;
}

/**
 * One staff write: refuses a "view as" session, resolves the dispute (404), builds the staff caller with the key the
 * route checked, runs `fn` on the locked graph in one trade transaction and answers with the fresh AdminDispute.
 */
async function adminWrite(
  ctx: SessionContext,
  publicId: string,
  meta: RequestMeta,
  fn: (t: TradeContext, g: DisputeGraph, caller: OrderCaller) => Promise<void>,
  pre?: () => Promise<void>,
) {
  assertWriteAllowed(ctx);
  const row = await readableDispute(db(), ctx, publicId, "staff");
  if (pre) await pre();
  const caller = orderCaller(ctx, "staff", MANAGE, null, meta);
  const flags = await getFlags();
  await runTradeTransaction(async (t) => fn(t, await lockedGraph(t, row.id), caller), { flags });
  return adminView(ctx, row.id);
}

const noticeTarget = (g: DisputeGraph) => ({
  publicId: g.dispute.publicId,
  status: g.dispute.status,
  order: { publicId: g.order.publicId, buyerCompanyId: g.order.buyerCompanyId, supplierId: g.order.supplierId },
});

/** Guarded non-status update of the dispute (owner); count 1 else 409 `concurrent_update`. */
async function updateOwner(t: TradeContext, g: DisputeGraph, ownerId: string) {
  const { count } = await t.tx.dispute.updateMany({
    where: { id: g.dispute.id, status: g.dispute.status, version: g.dispute.version },
    data: { ownerId, assignedAt: t.at, version: { increment: 1 } },
  });
  if (count !== 1) throw concurrentUpdate();
  g.dispute.ownerId = ownerId;
  g.dispute.version += 1;
}

// ---- ADSP-03 assign ----------------------------------------------------------------------------------------------------
/** The assignee must be an active staff user holding `admin.disputes.manage` (422 `not_assignable`). */
async function assertAssignable(userId: string, field: string, key: "admin.disputes.manage" | "super_admin") {
  const u = await db().user.findUnique({
    where: { id: userId },
    select: {
      status: true,
      deletedAt: true,
      staffRoles: { select: { role: true } },
      customRoles: { select: { customRole: { select: { permissions: { select: { permissionKey: true } } } } } },
    },
  });
  const roles = (u?.staffRoles ?? []).map((r) => r.role as StaffRole);
  const principal: Principal = {
    userId,
    staffRoles: roles,
    memberships: [],
    twoFactorVerified: true,
    customPermissions: (u?.customRoles ?? []).flatMap((c) => c.customRole.permissions.map((p) => p.permissionKey)) as Principal["customPermissions"],
  };
  const ok = !!u && u.status === "active" && !u.deletedAt && (key === "super_admin" ? roles.includes("super_admin") : can(principal, key));
  if (!ok) {
    throw validationFailed([
      {
        path: field,
        code: "not_assignable",
        message: key === "super_admin" ? "Choose an active Super Admin." : "Choose an active staff member who manages disputes.",
      },
    ]);
  }
}

export async function assignDispute(ctx: SessionContext, publicId: string, input: DisputeAssignRequestInput, meta: RequestMeta) {
  return adminWrite(
    ctx,
    publicId,
    meta,
    async (t, g, caller) => {
      if (!OPEN.includes(g.dispute.status)) throw disputeActionRefused(g.dispute.status, "assign");
      const before = g.dispute.ownerId;
      if (before === input.ownerId) return; // the same owner again: no-op, no audit row
      await updateOwner(t, g, input.ownerId);
      await audit(t.tx, {
        actor: caller.audit,
        action: "dispute.assigned",
        entityType: "Dispute",
        entityId: g.dispute.id,
        entityPublicId: g.dispute.publicId,
        before: { ownerId: before },
        after: { ownerId: input.ownerId },
        meta,
      });
      await writeDisputeEvent(t, { disputeId: g.dispute.id, kind: "assigned", party: caller.party, visibility: "staff", metadata: { ownerId: input.ownerId, previousOwnerId: before } });
    },
    () => assertAssignable(input.ownerId, "ownerId", MANAGE),
  );
}

// ---- ADSP-14 priority (BR-DSP-14, B-31 approved D-31, ungated) -----------------------------------------------------
/**
 * Disputes staff set Low / Medium / High (every dispute opens Medium). An open dispute only; the same priority again is a
 * no-op without an audit row. A guarded non-status update with its own audit row and a staff timeline entry.
 */
export async function setDisputePriority(ctx: SessionContext, publicId: string, input: DisputePriorityRequestInput, meta: RequestMeta) {
  return adminWrite(ctx, publicId, meta, async (t, g, caller) => {
    if (!OPEN.includes(g.dispute.status)) throw disputeActionRefused(g.dispute.status, "set_priority");
    const row = await t.tx.dispute.findUniqueOrThrow({ where: { id: g.dispute.id }, select: { priority: true } });
    if (row.priority === input.priority) return;
    const { count } = await t.tx.dispute.updateMany({
      where: { id: g.dispute.id, status: g.dispute.status, version: g.dispute.version },
      data: { priority: input.priority, version: { increment: 1 } },
    });
    if (count !== 1) throw concurrentUpdate();
    g.dispute.version += 1;
    await audit(t.tx, {
      actor: caller.audit,
      action: "dispute.priority_changed",
      entityType: "Dispute",
      entityId: g.dispute.id,
      entityPublicId: g.dispute.publicId,
      before: { priority: row.priority },
      after: { priority: input.priority },
      meta,
    });
    await writeDisputeEvent(t, {
      disputeId: g.dispute.id,
      kind: "priority_changed",
      party: caller.party,
      visibility: "staff",
      metadata: { priority: input.priority, from: row.priority },
    });
  });
}

// ---- ADSP-04 start investigation ---------------------------------------------------------------------------------------
export async function startInvestigation(ctx: SessionContext, publicId: string, input: DisputeNoteRequestInput, meta: RequestMeta) {
  return adminWrite(ctx, publicId, meta, async (t, g, caller) => {
    // An unassigned dispute gets the caller as owner (in the same guarded update as the move).
    const data = g.dispute.ownerId ? undefined : { ownerId: ctx.user.id, assignedAt: t.at };
    await moveDispute(t, g.dispute, { to: "investigating", action: "start_investigation", caller, data, note: input.note?.trim() || null });
    if (data) g.dispute.ownerId = ctx.user.id;
    notifyDispute(t, noticeTarget(g), "updated", { change: "status" });
  });
}

// ---- ADSP-05 request info ----------------------------------------------------------------------------------------------
export async function requestDisputeInfo(ctx: SessionContext, publicId: string, input: DisputeRequestInfoInput, meta: RequestMeta) {
  return adminWrite(ctx, publicId, meta, async (t, g, caller) => {
    await moveDispute(t, g.dispute, {
      to: "waiting_info",
      action: "request_info",
      caller,
      data: { infoRequestedFrom: input.from, infoRequestedAt: t.at },
      after: { infoRequestedFrom: input.from },
      eventMetadata: { from: input.from },
    });
    // The request is a non-internal staff message on the 3-way thread (BR-DSP-08).
    const m = await t.tx.message.create({
      data: { threadType: "dispute", threadId: g.dispute.id, senderId: ctx.user.id, body: input.message, attachmentFileIds: [], isInternal: false, createdAt: t.at },
      select: { id: true },
    });
    await writeDisputeEvent(t, { disputeId: g.dispute.id, kind: "info_requested", party: caller.party, metadata: { messageId: m.id, side: "staff", from: input.from } });
    // Notice: the named party in-app + e-mail; the other party in-app only; Disputes staff in-app.
    notifyDispute(t, noticeTarget(g), "updated", { change: "info_requested", infoRequestedFrom: input.from });
  });
}

// ---- ADSP-06 resume ----------------------------------------------------------------------------------------------------
export async function resumeDispute(ctx: SessionContext, publicId: string, input: DisputeNoteRequestInput, meta: RequestMeta) {
  return adminWrite(ctx, publicId, meta, async (t, g, caller) => {
    await moveDispute(t, g.dispute, { to: "investigating", action: "resume", caller, note: input.note?.trim() || null });
    notifyDispute(t, noticeTarget(g), "updated", { change: "status" });
  });
}

// ---- ADSP-07 escalate (non-status, BR-DSP-12; routing B-96) -------------------------------------------------------------
export async function escalateDisputeCase(ctx: SessionContext, publicId: string, input: DisputeEscalateRequestInput, meta: RequestMeta) {
  const flags = await getFlags();
  const routing = flags.FF_ESCALATION_ROUTING === true;
  return adminWrite(
    ctx,
    publicId,
    meta,
    async (t, g, caller) => {
      // Open / Investigating / Waiting for Information only, and only once: escalateDispute answers 409.
      await escalateDispute(t, g.dispute, caller, { reason: input.reason.trim(), escalateToId: routing ? (input.escalateToId ?? null) : null });
      if (routing && input.escalateToId) {
        await updateOwner(t, g, input.escalateToId);
        notifyDisputeEscalated(t, g.dispute, input.reason.trim());
      }
    },
    async () => {
      if (!routing && input.escalateToId !== undefined) {
        throw validationFailed([{ path: "escalateToId", code: "not_allowed", message: "Escalation routing is not enabled; leave the target empty." }]);
      }
      if (routing) {
        if (!input.escalateToId) throw validationFailed([{ path: "escalateToId", code: "required", message: "Choose the Super Admin to escalate to." }]);
        await assertAssignable(input.escalateToId, "escalateToId", "super_admin");
      }
    },
  );
}

// ---- ADSP-08 resolve (BR-DSP-09) ---------------------------------------------------------------------------------------
export async function resolveDisputeCase(ctx: SessionContext, publicId: string, input: DisputeResolveRequestInput, meta: RequestMeta) {
  const refund = REFUND_DECISIONS.includes(input.decision);
  return adminWrite(
    ctx,
    publicId,
    meta,
    async (t, g, caller) => {
      const amount = input.refundAmountMinor === undefined ? null : BigInt(input.refundAmountMinor);
      if (amount !== null && amount > g.order.totalMinor) {
        throw validationFailed([{ path: "refundAmountMinor", code: "exceeds_order_total", message: "The refund can't be more than the order total." }]);
      }
      await resolveDispute(t, g, caller, { decision: input.decision, notes: input.notes.trim(), refundAmountMinor: amount });
      notifyDispute(t, noticeTarget(g), "resolved");
    },
    async () => {
      if (refund && input.refundAmountMinor === undefined) {
        throw validationFailed([{ path: "refundAmountMinor", code: "required", message: "Enter the refund amount for a refund decision." }]);
      }
      if (!refund && input.refundAmountMinor !== undefined) {
        throw validationFailed([{ path: "refundAmountMinor", code: "not_allowed", message: "A refund amount applies only to a full or partial refund." }]);
      }
    },
  );
}

// ---- ADSP-09 close -----------------------------------------------------------------------------------------------------
export async function closeDisputeCase(ctx: SessionContext, publicId: string, input: DisputeNoteRequestInput, meta: RequestMeta) {
  return adminWrite(ctx, publicId, meta, async (t, g, caller) => {
    await closeDispute(t, g, caller, { note: input.note?.trim() || null });
    notifyDispute(t, noticeTarget(g), "updated", { change: "status" });
  });
}

// ---- ADSP-10 / ADSP-11 thread ------------------------------------------------------------------------------------------
export async function listAdminDisputeMessages(ctx: SessionContext, publicId: string, q: MessagesQuery) {
  const row = await readableDispute(db(), ctx, publicId, "staff");
  const offset = readOffset(q.cursor);
  const rows = await db().message.findMany({
    where: disputeMessagesWhere(row.id, "staff"),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    skip: offset,
    take: q.limit + 1,
    select: messageSelect,
  });
  const d = await loadDisputeDetail(db(), row.id);
  return {
    items: await messageDtos(db(), "staff", d, rows.slice(0, q.limit)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

export async function postAdminDisputeMessage(ctx: SessionContext, publicId: string, input: DisputeStaffMessageCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const row = await readableDispute(db(), ctx, publicId, "staff");
  const uploads = input.attachmentUploadIds ?? [];
  await assertDisputeUploads(db(), ctx.user.id, uploads, "attachmentUploadIds");
  const internal = input.internal === true;
  const caller = orderCaller(ctx, "staff", MANAGE, null, meta);
  const flags = await getFlags();
  const id = await runTradeTransaction(
    async (t) => {
      const g = await lockedGraph(t, row.id);
      if (g.dispute.status === "closed") throw disputeActionRefused("closed", internal ? "internal_note" : "message", "A closed dispute can't take new messages.");
      const m = await t.tx.message.create({
        data: { threadType: "dispute", threadId: g.dispute.id, senderId: ctx.user.id, body: input.body, attachmentFileIds: [...uploads], isInternal: internal, createdAt: t.at },
        select: { id: true },
      });
      await attachDisputeUploads(t.tx, ctx.user.id, uploads, "Message", m.id);
      await audit(t.tx, {
        actor: caller.audit,
        action: internal ? "dispute.internal_note_added" : "dispute.message_posted",
        entityType: "Dispute",
        entityId: g.dispute.id,
        entityPublicId: g.dispute.publicId,
        metadata: { messageId: m.id, side: "staff", internal, attachments: uploads.length },
        meta,
      });
      await writeDisputeEvent(t, {
        disputeId: g.dispute.id,
        kind: internal ? "internal_note" : "message_posted",
        party: caller.party,
        // BR-DSP-07: an internal note is staff-only (CHECK: internal_note rows carry the note) and notifies nobody.
        note: internal ? input.body : null,
        metadata: { messageId: m.id, side: "staff" },
      });
      if (!internal) notifyDispute(t, noticeTarget(g), "updated", { change: "message" });
      return m.id;
    },
    { flags },
  );
  const d = await loadDisputeDetail(db(), row.id);
  const rows = await db().message.findMany({ where: { id }, select: messageSelect });
  return (await messageDtos(db(), "staff", d, rows))[0]!;
}

// ---- ADSP-12 staff evidence --------------------------------------------------------------------------------------------
export async function addAdminDisputeEvidence(ctx: SessionContext, publicId: string, input: DisputeEvidenceCreateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const row = await readableDispute(db(), ctx, publicId, "staff");
  await assertDisputeUploads(db(), ctx.user.id, input.uploadIds, "uploadIds");
  const caller = orderCaller(ctx, "staff", MANAGE, null, meta);
  const flags = await getFlags();
  const ids = await runTradeTransaction(
    async (t) => insertEvidence(t, await lockedGraph(t, row.id), caller, "staff", ctx.user.id, input.uploadIds, input.note?.trim() || null),
    { flags },
  );
  const d = await loadDisputeDetail(db(), row.id);
  return { items: await loadEvidenceDtos(db(), "staff", d, ids) };
}
