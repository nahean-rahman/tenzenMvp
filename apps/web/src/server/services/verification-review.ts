// VCASE-01..14: verification console (WF-085, WF-062, WF-086, WF-088). Staff-only, cross-tenant: the role check is
// the route's permission key; a case / document id that does not exist (or a document of another supplier than the
// case's) is 404. Every status change goes through transition() (verification_case, document, supplier) and writes
// its audit row in the same transaction; supplier notifications (BR-NOT-10) are written in it too and e-mailed after.
import { randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  DATA_MATCH_FIELDS,
  VERIFICATION_AUDIT_ACTIONS,
  can,
  type DataMatchField,
  type DataMatchMark,
  type VerificationLevelValue,
  type assignRequestSchema,
  type caseApproveSchema,
  type caseRejectSchema,
  type dataMatchUpdateSchema,
  type documentDecisionSchema,
  type escalateSchema,
  type noteCreateSchema,
  type requestInfoSchema,
  type verificationAuditExportQuerySchema,
  type verificationAuditQuerySchema,
  type verificationCasesQuerySchema,
  type verificationDocumentsQuerySchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { now } from "../clock";
import { bumpVersion } from "../concurrency";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { decodeCursor, encodeCursor } from "./uploads";
import { companyView, writeLegal } from "./supplier-company";
import {
  CASE_OPEN,
  actorNames,
  auditEventDto,
  checklist,
  dayStart,
  decodeOffset,
  documentDto,
  encodeOffset,
  isoDay,
  levelRank,
  missingForLevel,
  renewalOf,
  verificationDocs,
} from "./verification";
import { notifyStaff, notifySupplierMembers, sendQueuedEmails, type QueuedEmail } from "./verification-notify";
import { containsText } from "./like";

type CaseRow = Prisma.VerificationCaseGetPayload<object>;
type Q<T extends z.ZodType> = z.infer<T>;

const HOUR = 3_600_000;
const DAY = 86_400_000;
const REVIEWER_ROLES = ["super_admin", "verification"] as const;
const TAB_STATUSES = {
  new: ["submitted", "resubmitted"],
  in_review: ["in_review"],
  info_requested: ["info_requested"],
  escalated: ["escalated"],
  completed: ["approved", "rejected"],
} as const;
const LEVEL_LABEL: Record<string, string> = {
  unverified: "Unverified",
  verified: "Verified",
  verified_exporter: "Verified Exporter",
  audited: "Audited Factory",
};

// ---- helpers -------------------------------------------------------------------------------------------------------

async function loadCase(tx: DbOrTx, caseId: string): Promise<CaseRow> {
  const c = await tx.verificationCase.findUnique({ where: { id: caseId } });
  if (!c) throw notFound("Verification case");
  return c;
}

/** Assignee must be an active staff member holding Super Admin or Verification (VCASE-04, BR-VER-23) → else 422. */
async function assertReviewer(tx: DbOrTx, userId: string) {
  const u = await tx.user.findFirst({
    where: { id: userId, deletedAt: null, status: "active", staffRoles: { some: { role: { in: [...REVIEWER_ROLES] } } } },
    select: { id: true, name: true },
  });
  if (!u) {
    throw validationFailed([
      { path: "assigneeUserId", code: "invalid_assignee", message: "Choose a Super Admin or Verification team member." },
    ]);
  }
  return u;
}

function actorRef(u: { id: string; name: string } | null | undefined, role = "staff") {
  return u ? { id: u.id, name: u.name, kind: "staff" as const, role } : null;
}

/** components/schemas/FlagHit for a supplier: rule hits on the supplier plus the WF-061 supplier risk flags. */
export async function supplierFlagHits(tx: DbOrTx, supplierIds: string[], publicIds: Map<string, string>) {
  if (supplierIds.length === 0) return new Map<string, unknown[]>();
  const [hits, flags] = await Promise.all([
    tx.flagHit.findMany({
      where: { supplierId: { in: supplierIds }, targetType: "supplier", status: "open" },
      orderBy: { createdAt: "desc" },
    }),
    tx.supplierFlag.findMany({ where: { supplierId: { in: supplierIds }, status: "open" }, orderBy: { createdAt: "desc" } }),
  ]);
  const out = new Map<string, unknown[]>();
  const push = (sid: string, v: unknown) => out.set(sid, [...(out.get(sid) ?? []), v]);
  for (const h of hits) {
    push(h.supplierId!, {
      id: h.id,
      ruleId: h.ruleId,
      label: h.reason,
      severity: h.severity,
      action: h.action,
      status: h.status,
      targetType: h.targetType,
      targetId: publicIds.get(h.supplierId!) ?? h.targetId,
      matchedText: h.matched ? h.matched.slice(0, 300) : null,
      createdAt: h.createdAt.toISOString(),
      resolvedAt: h.resolvedAt?.toISOString() ?? null,
      resolvedBy: null,
      resolutionNote: h.resolutionNote,
    });
  }
  for (const f of flags) {
    push(f.supplierId, {
      id: f.id,
      ruleId: f.ruleId,
      label: f.reason,
      severity: f.severity,
      action: "flag",
      status: f.status,
      targetType: "supplier",
      targetId: publicIds.get(f.supplierId) ?? f.supplierId,
      matchedText: null,
      createdAt: f.createdAt.toISOString(),
      resolvedAt: f.resolvedAt?.toISOString() ?? null,
      resolvedBy: null,
      resolutionNote: null,
    });
  }
  return out;
}

function allowedActions(ctx: SessionContext, c: CaseRow): string[] {
  if (!can(ctx.principal, "admin.verification.review")) return [];
  const s = c.status;
  const out: string[] = [];
  if (["submitted", "resubmitted", "in_review", "info_requested", "escalated"].includes(s)) out.push("assign");
  if (s === "in_review" || s === "escalated") out.push("approve", "reject");
  if (s === "in_review") out.push("request_info");
  if (s === "in_review" || s === "info_requested") out.push("escalate");
  if ((DATA_MATCH_STATUSES as readonly string[]).includes(s)) out.push("data_match");
  out.push("note");
  return out;
}

/** Case statuses in which the reviewer fills in Data Match (VCASE-15): while the case is being reviewed. */
const DATA_MATCH_STATUSES = ["in_review", "info_requested", "escalated"] as const;

type DataMatchEntry = { documentValue: string | null; mark: DataMatchMark | null; markedById: string; markedAt: string };

function dataMatchOf(c: CaseRow): Partial<Record<DataMatchField, DataMatchEntry>> {
  const raw = c.dataMatch;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Partial<Record<DataMatchField, DataMatchEntry>> = {};
  for (const f of DATA_MATCH_FIELDS) {
    const v = (raw as Record<string, unknown>)[f];
    if (v && typeof v === "object" && !Array.isArray(v)) out[f] = v as DataMatchEntry;
  }
  return out;
}

/** components/schemas/DataMatchRow map: the reviewer's value and mark per field, with who marked it last. */
async function dataMatchDto(tx: DbOrTx, c: CaseRow) {
  const rows = dataMatchOf(c);
  const ids = [...new Set(Object.values(rows).map((r) => r!.markedById))];
  const names = new Map(
    (ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]),
  );
  return Object.fromEntries(
    Object.entries(rows).map(([f, r]) => [
      f,
      {
        documentValue: r!.documentValue,
        mark: r!.mark,
        markedBy: actorRef(names.has(r!.markedById) ? { id: r!.markedById, name: names.get(r!.markedById)! } : null) ?? {
          id: null,
          name: "Former staff member",
          kind: "staff" as const,
          role: "staff",
        },
        markedAt: r!.markedAt,
      },
    ]),
  );
}

function noteDto(n: Prisma.InternalNoteGetPayload<{ include: { author: { select: { id: true; name: true } } } }>) {
  return {
    id: n.id,
    body: n.body,
    author: n.author
      ? { id: n.author.id, name: n.author.name, kind: "staff" as const, role: n.authorRole }
      : { id: null, name: "Former staff member", kind: "staff" as const, role: n.authorRole },
    createdAt: n.createdAt.toISOString(),
  };
}

async function caseDetail(tx: DbOrTx, ctx: SessionContext, caseId: string) {
  const c = await loadCase(tx, caseId);
  const view = await companyView(tx, c.supplierId, false);
  const [docs, notes, assignee] = await Promise.all([
    verificationDocs(tx, c.supplierId),
    tx.internalNote.findMany({
      where: { verificationCaseId: c.id },
      include: { author: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    c.assignedToId ? tx.user.findUnique({ where: { id: c.assignedToId }, select: { id: true, name: true } }) : null,
  ]);
  const flags = await supplierFlagHits(tx, [c.supplierId], new Map([[c.supplierId, view.row.publicId]]));
  const target =
    levelRank(c.levelRequested) >= levelRank(view.row.verificationLevel)
      ? (c.levelRequested as VerificationLevelValue)
      : (view.row.verificationLevel as VerificationLevelValue);
  return {
    id: c.id,
    status: c.status,
    levelRequested: c.levelRequested,
    submittedAt: c.submittedAt?.toISOString() ?? null,
    decidedAt: c.decidedAt?.toISOString() ?? null,
    assignee: actorRef(assignee),
    supplier: view.dto,
    checklist: checklist(target, docs),
    documents: docs.filter((d) => d.fileObjectId).map(documentDto),
    notes: notes.map(noteDto),
    flags: flags.get(c.supplierId) ?? [],
    allowedActions: allowedActions(ctx, c),
    pendingChanges: c.pendingChanges ?? null,
    dataMatch: await dataMatchDto(tx, c),
  };
}

/** Runs a console write: the transaction, then the queued e-mails, then the fresh case detail. */
async function caseWrite(
  ctx: SessionContext,
  caseId: string,
  fn: (tx: Prisma.TransactionClient, c: CaseRow) => Promise<QueuedEmail[] | void>,
) {
  const emails = await db().$transaction(async (tx) => (await fn(tx, await loadCase(tx, caseId))) ?? []);
  await sendQueuedEmails(emails);
  return caseDetail(db(), ctx, caseId);
}

async function supplierOf(tx: DbOrTx, c: CaseRow) {
  return tx.supplierCompany.findUniqueOrThrow({ where: { id: c.supplierId } });
}

// ---- VCASE-01 dashboard ------------------------------------------------------------------------------------------

export async function verificationDashboard(ctx: SessionContext) {
  const tx = db();
  const at = now();
  const since = new Date(at.getTime() - 30 * DAY);
  const [byStatus, expiringDocs, decided, oldest, myAssigned] = await Promise.all([
    tx.verificationCase.groupBy({ by: ["status"], _count: { _all: true } }),
    tx.document.count({ where: { ownerType: "supplier_company", deletedAt: null, status: "expiring" } }),
    tx.verificationCase.findMany({
      where: { status: { in: ["approved", "rejected"] }, decidedAt: { gte: since } },
      select: { submittedAt: true, decidedAt: true },
    }),
    tx.verificationCase.findFirst({
      where: { status: { in: [...CASE_OPEN] }, submittedAt: { not: null } },
      orderBy: { submittedAt: "asc" },
      select: { submittedAt: true },
    }),
    tx.verificationCase.count({ where: { assignedToId: ctx.user.id, status: { in: [...CASE_OPEN] } } }),
  ]);
  const n = (s: string) => byStatus.find((x) => x.status === s)?._count._all ?? 0;
  const spans = decided.flatMap((d) => (d.submittedAt && d.decidedAt ? [d.decidedAt.getTime() - d.submittedAt.getTime()] : []));
  return {
    counts: {
      new: n("submitted") + n("resubmitted"),
      inReview: n("in_review"),
      infoRequested: n("info_requested"),
      escalated: n("escalated"),
      expiringDocs,
      completed30d: decided.length,
    },
    avgDecisionHours: spans.length ? Math.round((spans.reduce((a, b) => a + b, 0) / spans.length / HOUR) * 10) / 10 : null,
    oldestOpenAgeHours: oldest?.submittedAt ? Math.floor((at.getTime() - oldest.submittedAt.getTime()) / HOUR) : null,
    myAssigned,
  };
}

// ---- VCASE-02 queue ------------------------------------------------------------------------------------------------

export async function listVerificationCases(ctx: SessionContext, q: Q<typeof verificationCasesQuerySchema>) {
  const tx = db();
  const at = now();
  const where: Prisma.VerificationCaseWhereInput = {
    status: { in: q.tab ? [...TAB_STATUSES[q.tab]] : ["submitted", "resubmitted", "in_review", "info_requested", "escalated", "approved", "rejected"] },
    supplier: { deletedAt: null },
  };
  if (q.assignee) where.assignedToId = q.assignee === "me" ? ctx.user.id : q.assignee;
  if (q.levelRequested) where.levelRequested = q.levelRequested;
  if (q.q) {
    where.supplier = {
      deletedAt: null,
      OR: [
        { legalName: containsText(q.q) },
        { brandName: containsText(q.q) },
        { publicId: q.q.toUpperCase() },
      ],
    };
  }
  const orderBy: Prisma.VerificationCaseOrderByWithRelationInput[] =
    q.sort === "submitted_desc"
      ? [{ submittedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }]
      : [{ submittedAt: { sort: "asc", nulls: "last" } }, { id: "asc" }];
  const offset = decodeOffset(q.cursor);
  const rows = await tx.verificationCase.findMany({
    where,
    orderBy,
    skip: offset,
    take: q.limit + 1,
    include: {
      supplier: { select: { id: true, publicId: true, legalName: true, brandName: true } },
      assignedTo: { select: { id: true, name: true } },
    },
  });
  const page = rows.slice(0, q.limit);
  const supplierIds = [...new Set(page.map((r) => r.supplierId))];
  const [docCounts, flags] = await Promise.all([
    tx.document.groupBy({
      by: ["ownerId"],
      where: { ownerType: "supplier_company", ownerId: { in: supplierIds }, deletedAt: null, fileObjectId: { not: null } },
      _count: { _all: true },
    }),
    supplierFlagHits(tx, supplierIds, new Map(page.map((r) => [r.supplierId, r.supplier.publicId]))),
  ]);
  return {
    items: page.map((r) => ({
      id: r.id,
      supplier: { id: r.supplier.publicId, name: r.supplier.brandName ?? r.supplier.legalName },
      levelRequested: r.levelRequested,
      status: r.status,
      docsCount: docCounts.find((d) => d.ownerId === r.supplierId)?._count._all ?? 0,
      submittedAt: r.submittedAt?.toISOString() ?? null,
      ageHours: r.submittedAt ? Math.max(0, Math.floor(((r.decidedAt ?? at).getTime() - r.submittedAt.getTime()) / HOUR)) : 0,
      assignee: actorRef(r.assignedTo),
      flags: flags.get(r.supplierId) ?? [],
    })),
    nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
  };
}

// ---- VCASE-03 detail -----------------------------------------------------------------------------------------------

export async function getVerificationCase(ctx: SessionContext, caseId: string) {
  return caseDetail(db(), ctx, caseId);
}

// ---- VCASE-04 assign -------------------------------------------------------------------------------------------------

export async function assignVerificationCase(ctx: SessionContext, caseId: string, body: Q<typeof assignRequestSchema>, meta: RequestMeta) {
  const actor = actorOf(ctx);
  return caseWrite(ctx, caseId, async (tx, c) => {
    const assignee = await assertReviewer(tx, body.assigneeUserId);
    const before = { assigneeUserId: c.assignedToId };
    const after = { assigneeUserId: assignee.id, assigneeName: assignee.name };
    if (c.status === "submitted" || c.status === "resubmitted") {
      await transition(tx, {
        entity: "verification_case",
        entityId: c.id,
        entityPublicId: c.publicId,
        from: c.status,
        to: "in_review",
        action: "start_review",
        actor,
        before,
        after,
        meta,
      });
      const r = await tx.verificationCase.updateMany({ where: { id: c.id, status: c.status }, data: { status: "in_review", assignedToId: assignee.id } });
      if (r.count !== 1) throw conflict("stale_version", "This case changed meanwhile. Reload to see the changes.");
    } else if (c.status === "in_review" || c.status === "info_requested" || c.status === "escalated") {
      await audit(tx, {
        actor,
        action: "verification_case.assigned",
        entityType: "VerificationCase",
        entityId: c.id,
        entityPublicId: c.publicId,
        before: { status: c.status, ...before },
        after: { status: c.status, ...after },
        meta,
      });
      await tx.verificationCase.update({ where: { id: c.id }, data: { assignedToId: assignee.id } });
    } else {
      throw conflict("invalid_state_transition", "This case can't be assigned in its current status.", {
        currentStatus: c.status,
        attemptedAction: "assign",
      });
    }
    if (assignee.id !== ctx.user.id) {
      await notifyStaff(tx, { userIds: [assignee.id] }, {
        type: "verification.case_assigned",
        title: "A verification case was assigned to you",
        link: `/admin/verification/${c.id}`,
        data: { caseId: c.id },
      });
    }
  });
}

// ---- VCASE-05 document decision ----------------------------------------------------------------------------------

export async function decideVerificationDocument(
  ctx: SessionContext,
  caseId: string,
  documentId: string,
  body: Q<typeof documentDecisionSchema>,
  meta: RequestMeta,
) {
  const actor = actorOf(ctx);
  const flags = await getFlags();
  const result = await db().$transaction(async (tx) => {
    const c = await loadCase(tx, caseId);
    const d = await tx.document.findFirst({
      where: { id: documentId, ownerType: "supplier_company", ownerId: c.supplierId, deletedAt: null, fileObjectId: { not: null } },
    });
    if (!d) throw notFound("Document");
    // Security M-3: decide only the file the reviewer viewed.
    if (body.uploadId && body.uploadId !== d.fileObjectId) {
      throw conflict("stale_version", "This document's file was replaced after you opened it. Reload to review the new file.", {
        currentUploadId: d.fileObjectId,
      });
    }
    // BR-VER-26 (proposed, FF_VERIFICATION_DOCUMENT_RENEWAL): a renewal on an approved case is decided on its own.
    const renewed = renewalOf(d);
    const renewalReview = flags.FF_VERIFICATION_DOCUMENT_RENEWAL && c.status === "approved" && !!renewed && d.verificationCaseId === c.id;
    if (!renewalReview && c.status !== "in_review" && c.status !== "escalated") {
      throw conflict("invalid_state_transition", "Documents are decided while the case is in review or escalated.", {
        currentStatus: c.status,
        attemptedAction: body.decision,
      });
    }
    const to = body.decision === "approve" ? "approved" : body.decision === "reject" ? "rejected" : "info_requested";
    await transition(tx, {
      entity: "document",
      entityId: d.id,
      from: d.status,
      to,
      action: body.decision,
      actor,
      after: { ...(body.reasonCode ? { reasonCode: body.reasonCode } : {}), ...(body.comment ? { comment: body.comment } : {}) },
      metadata: { caseId: c.id, kind: d.kind },
      meta,
    });
    const r = await tx.document.updateMany({
      where: { id: d.id, status: d.status },
      data: {
        status: to,
        reviewerId: ctx.user.id,
        reviewedAt: now(),
        rejectReasonCode: body.decision === "reject" ? body.reasonCode! : null,
        comment: body.comment ?? null,
      },
    });
    if (r.count !== 1) throw conflict("stale_version", "This document changed meanwhile. Reload to see the changes.");
    // BR-VER-26: an approved renewal supersedes the document it renews (soft-deleted, its file kept for the record).
    if (renewed && to === "approved") {
      const old = await tx.document.findFirst({ where: { id: renewed, ownerType: "supplier_company", ownerId: c.supplierId, deletedAt: null } });
      if (old) {
        await tx.document.update({ where: { id: old.id }, data: { deletedAt: now() } });
        await audit(tx, {
          actor,
          action: "verification_document.superseded",
          entityType: "Document",
          entityId: old.id,
          before: { status: old.status, uploadId: old.fileObjectId },
          after: { supersededBy: d.id },
          metadata: { caseId: c.id, kind: old.kind },
          meta,
        });
      }
    }
    return d.id;
  });
  const d = await db().document.findUniqueOrThrow({ where: { id: result }, include: { fileObject: true } });
  return documentDto(d);
}

// ---- VCASE-06 request info ----------------------------------------------------------------------------------------

export async function requestVerificationInfo(ctx: SessionContext, caseId: string, body: Q<typeof requestInfoSchema>, meta: RequestMeta) {
  const actor = actorOf(ctx);
  return caseWrite(ctx, caseId, async (tx, c) => {
    await transition(tx, {
      entity: "verification_case",
      entityId: c.id,
      entityPublicId: c.publicId,
      from: c.status,
      to: "info_requested",
      action: "request_info",
      actor,
      after: { message: body.message, template: body.template ?? null, documentKinds: body.documentKinds ?? [] },
      meta,
    });
    const at = now();
    const r = await tx.verificationCase.updateMany({
      where: { id: c.id, status: c.status },
      data: { status: "info_requested", infoRequestedAt: at, infoRequestTemplate: body.template ?? null, infoRequestMessage: body.message },
    });
    if (r.count !== 1) throw conflict("stale_version", "This case changed meanwhile. Reload to see the changes.");
    // BR-VER-06: the named documents still awaiting review go to Info Requested with the same message.
    if (body.documentKinds?.length) {
      const docs = await tx.document.findMany({
        where: { ownerType: "supplier_company", ownerId: c.supplierId, deletedAt: null, kind: { in: body.documentKinds }, status: "pending_review", fileObjectId: { not: null } },
      });
      for (const d of docs) {
        await transition(tx, {
          entity: "document",
          entityId: d.id,
          from: "pending_review",
          to: "info_requested",
          action: "request_info",
          actor,
          after: { comment: body.message },
          metadata: { caseId: c.id, kind: d.kind },
          meta,
        });
        await tx.document.update({ where: { id: d.id }, data: { status: "info_requested", reviewerId: ctx.user.id, reviewedAt: at, comment: body.message } });
      }
    }
    return notifySupplierMembers(tx, c.supplierId, {
      type: "verification.info_requested",
      title: "Verification needs more information",
      body: body.message,
      link: "/supplier/verification",
      data: { caseId: c.id },
    });
  });
}

/** Legal fields held on the case for re-review (BR-VER-08); non-empty only for a re-review. */
function pendingFields(c: CaseRow): string[] {
  return c.pendingChanges && typeof c.pendingChanges === "object" && !Array.isArray(c.pendingChanges) ? Object.keys(c.pendingChanges) : [];
}

// ---- VCASE-07 approve ----------------------------------------------------------------------------------------------

/** Applies legal changes held during re-review (BR-VER-08, SUP-02 pending_changes) to the live profile. */
async function applyPendingChanges(tx: Prisma.TransactionClient, c: CaseRow, actorId: string, actor: ReturnType<typeof actorOf>, meta: RequestMeta) {
  const pending = (c.pendingChanges && typeof c.pendingChanges === "object" && !Array.isArray(c.pendingChanges)
    ? c.pendingChanges
    : {}) as Record<string, { from: unknown; to: unknown }>;
  const fields = Object.keys(pending);
  if (fields.length === 0) return;
  const company = await tx.supplierCompany.findUniqueOrThrow({ where: { id: c.supplierId } });
  const legal: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(pending)) if (k.startsWith("legal.")) legal[k.slice(6)] = v.to ?? undefined;
  if (Object.keys(legal).length) await writeLegal(tx, c.supplierId, c.id, legal as Parameters<typeof writeLegal>[3], actorId);
  await tx.supplierCompany.update({
    where: { id: c.supplierId },
    data: { ...(typeof pending.legalName?.to === "string" ? { legalName: pending.legalName.to } : {}), ...bumpVersion },
  });
  await audit(tx, {
    actor,
    action: "supplier_company.legal_updated",
    entityType: "SupplierCompany",
    entityId: company.id,
    entityPublicId: company.publicId,
    before: Object.fromEntries(Object.entries(pending).map(([k, v]) => [k, v.from])),
    after: Object.fromEntries(Object.entries(pending).map(([k, v]) => [k, v.to])),
    metadata: { appliedFromReview: true, caseId: c.id },
    meta,
  });
}

/** Sets the company level (and activates a pending company) with its audit row. */
export async function setCompanyLevel(
  tx: Prisma.TransactionClient,
  company: Prisma.SupplierCompanyGetPayload<object>,
  level: VerificationLevelValue,
  actor: ReturnType<typeof actorOf>,
  extra: { reason?: string | null; caseId?: string | null },
  meta?: RequestMeta,
) {
  const activate = company.status === "pending" && level !== "unverified";
  if (company.verificationLevel === level && !activate) return false;
  const before = { verificationLevel: company.verificationLevel };
  const after = { verificationLevel: level, ...(extra.reason ? { reason: extra.reason } : {}) };
  const metadata = { caseId: extra.caseId ?? null };
  if (activate) {
    await transition(tx, {
      entity: "supplier",
      entityId: company.id,
      entityPublicId: company.publicId,
      from: "pending",
      to: "active",
      action: "approve",
      actor,
      before,
      after,
      metadata,
      meta,
    });
  } else {
    await audit(tx, {
      actor,
      action: "supplier_company.level_changed",
      entityType: "SupplierCompany",
      entityId: company.id,
      entityPublicId: company.publicId,
      before: { status: company.status, ...before },
      after: { status: company.status, ...after },
      metadata,
      meta,
    });
  }
  await tx.supplierCompany.update({
    where: { id: company.id },
    data: { verificationLevel: level, ...(activate ? { status: "active" } : {}), ...bumpVersion },
  });
  return true;
}

export async function approveVerificationCase(ctx: SessionContext, caseId: string, body: Q<typeof caseApproveSchema>, meta: RequestMeta) {
  const flags = await getFlags();
  const actor = actorOf(ctx);
  return caseWrite(ctx, caseId, async (tx, c) => {
    if (c.status !== "in_review" && c.status !== "escalated") {
      // Same 409 the machine gives, before any other check.
      await transition(tx, { entity: "verification_case", entityId: c.id, from: c.status, to: "approved", action: "approve", actor });
    }
    // BR-VER-21 (proposed, FF_VERIFICATION_PARTIAL_APPROVE): off → exactly the requested level.
    if (!flags.FF_VERIFICATION_PARTIAL_APPROVE && body.level !== c.levelRequested) {
      throw validationFailed([{ path: "level", code: "level_mismatch", message: `Approve the requested level (${LEVEL_LABEL[c.levelRequested]}).` }]);
    }
    if (flags.FF_VERIFICATION_PARTIAL_APPROVE) {
      if (levelRank(body.level) > levelRank(c.levelRequested)) {
        throw validationFailed([{ path: "level", code: "above_requested", message: "You can't grant more than the requested level." }]);
      }
      if (body.level !== c.levelRequested && !body.note?.trim()) {
        throw validationFailed([{ path: "note", code: "required", message: "Tell the supplier why a lower level was granted." }]);
      }
    }
    const at = now();
    // T1-09 carry-over: approving a re-review applies the held legal changes. A re-review is about those fields only:
    // the level is kept (BR-VER-09; level changes go through ASUP-05), so it can't silently re-verify a company.
    // Review M1 NF-5: the kept level is the company's current one (ASUP-05 may have changed it after the original
    // approval, leaving the case's levelRequested stale), so the document check and the message use it.
    const reReview = pendingFields(c).length > 0;
    const company = await supplierOf(tx, c);
    const keptLevel = company.verificationLevel as VerificationLevelValue;
    const docs = await verificationDocs(tx, c.supplierId);
    const missingKinds = missingForLevel(reReview ? keptLevel : body.level, docs, at);
    if (missingKinds.length) {
      throw conflict("requirements_not_met", "Every required document must be approved and current first.", { missingKinds });
    }
    await transition(tx, {
      entity: "verification_case",
      entityId: c.id,
      entityPublicId: c.publicId,
      from: c.status,
      to: "approved",
      action: "approve",
      actor,
      after: { levelGranted: body.level, ...(body.note ? { comment: body.note } : {}) },
      meta,
    });
    const r = await tx.verificationCase.updateMany({
      where: { id: c.id, status: c.status },
      data: {
        status: "approved",
        decidedAt: at,
        decidedById: ctx.user.id,
        levelGranted: body.level,
        decisionReason: body.note ?? null,
        pendingChanges: Prisma.DbNull,
      },
    });
    if (r.count !== 1) throw conflict("stale_version", "This case changed meanwhile. Reload to see the changes.");
    await applyPendingChanges(tx, c, ctx.user.id, actor, meta);
    if (reReview) {
      return notifySupplierMembers(tx, c.supplierId, {
        type: "verification.approved",
        title: "Your legal detail changes were approved",
        body: body.note ?? `Your legal details are updated. Your company stays ${LEVEL_LABEL[keptLevel]}.`,
        link: "/supplier/verification",
        data: { caseId: c.id, level: keptLevel, reReview: true },
      });
    }
    await setCompanyLevel(tx, await supplierOf(tx, c), body.level, actor, { reason: body.note ?? null, caseId: c.id }, meta);
    return notifySupplierMembers(tx, c.supplierId, {
      type: "verification.approved",
      title: `Verification approved: ${LEVEL_LABEL[body.level]}`,
      body: body.note ?? `Your company is now ${LEVEL_LABEL[body.level]}.`,
      link: "/supplier/verification",
      data: { caseId: c.id, level: body.level },
    });
  });
}

// ---- VCASE-08 reject ----------------------------------------------------------------------------------------------

export async function rejectVerificationCase(ctx: SessionContext, caseId: string, body: Q<typeof caseRejectSchema>, meta: RequestMeta) {
  const flags = await getFlags();
  const actor = actorOf(ctx);
  return caseWrite(ctx, caseId, async (tx, c) => {
    const discarded = pendingFields(c);
    // Review M1 R1 (BR-VER-25, proposed, FF_VERIFICATION_REREVIEW_RESTORE, B-56): rejecting the re-review of an
    // approved case returns it to Approved; the held changes are discarded and the level is unchanged. Off: the case
    // is Rejected (level kept, BR-VER-09); the next legal edit opens a new re-review case (BR-VER-08).
    // "Approved before" = it carries an earlier decision (re-reviews opened on a not-started / new case have none).
    const wasApproved = c.levelGranted !== null || c.decidedAt !== null;
    const restore = flags.FF_VERIFICATION_REREVIEW_RESTORE && discarded.length > 0 && wasApproved;
    await transition(tx, {
      entity: "verification_case",
      entityId: c.id,
      entityPublicId: c.publicId,
      from: c.status,
      to: restore ? "approved" : "rejected",
      action: restore ? "reject_re_review" : "reject",
      actor,
      after: { reasonCode: body.reasonCode, comment: body.comment, ...(restore ? { levelKept: true } : {}) },
      metadata: discarded.length ? { discardedPendingChanges: discarded } : undefined,
      meta,
    });
    const r = await tx.verificationCase.updateMany({
      where: { id: c.id, status: c.status },
      data: restore
        ? { status: "approved", decidedAt: now(), decidedById: ctx.user.id, pendingChanges: Prisma.DbNull }
        : {
            status: "rejected",
            decidedAt: now(),
            decidedById: ctx.user.id,
            decisionReason: `${body.reasonCode}: ${body.comment}`,
            pendingChanges: Prisma.DbNull,
          },
    });
    if (r.count !== 1) throw conflict("stale_version", "This case changed meanwhile. Reload to see the changes.");
    // Review M1 NF-4: rejecting a re-review discards the held legal changes and keeps the level (BR-VER-09) whether
    // or not the case returns to Approved, so the supplier is told about the changes, not "verification not approved".
    if (discarded.length > 0) {
      return notifySupplierMembers(tx, c.supplierId, {
        type: "verification.re_review_rejected",
        title: "Your legal detail changes were not approved",
        body: body.comment,
        link: "/supplier/verification",
        data: { caseId: c.id, reasonCode: body.reasonCode, fields: discarded },
      });
    }
    return notifySupplierMembers(tx, c.supplierId, {
      type: "verification.rejected",
      title: "Verification was not approved",
      body: body.comment,
      link: "/supplier/verification",
      data: { caseId: c.id, reasonCode: body.reasonCode },
    });
  });
}

// ---- VCASE-09 escalate --------------------------------------------------------------------------------------------

export async function escalateVerificationCase(ctx: SessionContext, caseId: string, body: Q<typeof escalateSchema>, meta: RequestMeta) {
  const actor = actorOf(ctx);
  return caseWrite(ctx, caseId, async (tx, c) => {
    const assignee = await assertReviewer(tx, body.assigneeUserId);
    await transition(tx, {
      entity: "verification_case",
      entityId: c.id,
      entityPublicId: c.publicId,
      from: c.status,
      to: "escalated",
      action: "escalate",
      actor,
      after: { reason: body.reason, assigneeUserId: assignee.id },
      meta,
    });
    const r = await tx.verificationCase.updateMany({
      where: { id: c.id, status: c.status },
      data: { status: "escalated", escalatedAt: now(), escalatedToId: assignee.id, escalationReason: body.reason, assignedToId: assignee.id },
    });
    if (r.count !== 1) throw conflict("stale_version", "This case changed meanwhile. Reload to see the changes.");
    await audit(tx, {
      actor,
      action: "verification_case.assigned",
      entityType: "VerificationCase",
      entityId: c.id,
      entityPublicId: c.publicId,
      before: { status: "escalated", assigneeUserId: c.assignedToId },
      after: { status: "escalated", assigneeUserId: assignee.id, assigneeName: assignee.name },
      meta,
    });
    await notifyStaff(tx, { userIds: [assignee.id] }, {
      type: "verification.case_escalated",
      title: "A verification case was escalated to you",
      body: body.reason,
      link: `/admin/verification/${c.id}`,
      data: { caseId: c.id },
    });
  });
}

// ---- VCASE-15 Data Match ------------------------------------------------------------------------------------------

/**
 * WF-086 Data Match (B-22 / BR-VER-17, approved D-31): the reviewer types the value the document shows for one field
 * and marks it Match or Check. Manual comparison only: no OCR, no registry lookup, and nothing is compared
 * automatically. Allowed while the case is in review (in_review, info_requested, escalated); 409 otherwise.
 * One audit row per change (`verification_case.data_match_updated`); sending the same values again writes nothing.
 */
export async function updateDataMatch(ctx: SessionContext, caseId: string, body: Q<typeof dataMatchUpdateSchema>, meta: RequestMeta) {
  const actor = actorOf(ctx);
  return caseWrite(ctx, caseId, async (tx, c) => {
    await tx.$queryRaw`SELECT id FROM verification_cases WHERE id = ${c.id}::uuid FOR UPDATE`;
    const locked = await loadCase(tx, c.id);
    if (!(DATA_MATCH_STATUSES as readonly string[]).includes(locked.status)) {
      throw conflict("invalid_state_transition", "Data match can be filled in only while the case is in review.", {
        currentStatus: locked.status,
        attemptedAction: "data_match",
      });
    }
    const rows = dataMatchOf(locked);
    const prev = rows[body.field] ?? null;
    const next = {
      documentValue: body.documentValue !== undefined ? body.documentValue || null : (prev?.documentValue ?? null),
      mark: body.mark !== undefined ? body.mark : (prev?.mark ?? null),
    };
    if (prev && prev.documentValue === next.documentValue && prev.mark === next.mark) return;
    if (!prev && next.documentValue === null && next.mark === null) return;
    const entry: DataMatchEntry = { ...next, markedById: ctx.user.id, markedAt: now().toISOString() };
    await tx.verificationCase.update({
      where: { id: c.id },
      data: { dataMatch: { ...rows, [body.field]: entry } as Prisma.InputJsonValue },
    });
    await audit(tx, {
      actor,
      action: "verification_case.data_match_updated",
      entityType: "VerificationCase",
      entityId: c.id,
      entityPublicId: c.publicId,
      before: { field: body.field, documentValue: prev?.documentValue ?? null, mark: prev?.mark ?? null },
      after: { field: body.field, ...next },
      meta,
    });
  });
}

// ---- VCASE-10 compliance note ------------------------------------------------------------------------------------

export async function addInternalNote(
  ctx: SessionContext,
  target: { supplierId: string; caseId?: string | null; supplierPublicId: string },
  body: Q<typeof noteCreateSchema>,
  meta: RequestMeta,
) {
  const actor = actorOf(ctx);
  const id = await db().$transaction(async (tx) => {
    const n = await tx.internalNote.create({
      data: { id: randomUUID(), supplierId: target.supplierId, verificationCaseId: target.caseId ?? null, authorId: ctx.user.id, authorRole: actor.role, body: body.body },
    });
    // The note body is never copied into the audit log (VCASE-13 shows the event without it).
    await audit(tx, {
      actor,
      action: "internal_note.created",
      entityType: "InternalNote",
      entityId: n.id,
      metadata: { supplierId: target.supplierPublicId, caseId: target.caseId ?? null },
      meta,
    });
    return n.id;
  });
  const n = await db().internalNote.findUniqueOrThrow({ where: { id }, include: { author: { select: { id: true, name: true } } } });
  return noteDto(n);
}

export async function addComplianceNote(ctx: SessionContext, caseId: string, body: Q<typeof noteCreateSchema>, meta: RequestMeta) {
  const c = await loadCase(db(), caseId);
  const s = await supplierOf(db(), c);
  return addInternalNote(ctx, { supplierId: c.supplierId, caseId: c.id, supplierPublicId: s.publicId }, body, meta);
}

// ---- audit-trail queries (VCASE-11, VCASE-13, VCASE-14, ASUP-08) ---------------------------------------------------

/** Entity ids (uuids) that make up a supplier's verification history. */
export async function supplierEntityIds(tx: DbOrTx, supplierIds: string[], caseId?: string) {
  const [cases, docs, notes] = await Promise.all([
    tx.verificationCase.findMany({ where: { supplierId: { in: supplierIds }, ...(caseId ? { id: caseId } : {}) }, select: { id: true, supplierId: true } }),
    tx.document.findMany({
      where: { ownerType: "supplier_company", ownerId: { in: supplierIds }, ...(caseId ? { OR: [{ verificationCaseId: caseId }, { verificationCaseId: null }] } : {}) },
      select: { id: true, ownerId: true },
    }),
    tx.internalNote.findMany({ where: { supplierId: { in: supplierIds }, ...(caseId ? { verificationCaseId: caseId } : {}) }, select: { id: true, supplierId: true } }),
  ]);
  const owner = new Map<string, string>();
  for (const s of supplierIds) owner.set(s, s);
  for (const c of cases) owner.set(c.id, c.supplierId);
  for (const d of docs) owner.set(d.id, d.ownerId);
  for (const n of notes) owner.set(n.id, n.supplierId);
  return { ids: [...owner.keys()], owner, caseOf: new Map(cases.map((c) => [c.id, c.id])) };
}

export async function caseHistory(caseId: string, q: { cursor?: string; limit: number }) {
  const tx = db();
  const c = await loadCase(tx, caseId);
  const { ids } = await supplierEntityIds(tx, [c.supplierId], c.id);
  const entityIds = ids.filter((id) => id !== c.supplierId);
  const cur = decodeCursor(q.cursor);
  const rows = await tx.auditLog.findMany({
    where: {
      entityId: { in: entityIds },
      ...(cur ? { OR: [{ createdAt: { lt: cur.createdAt } }, { createdAt: cur.createdAt, id: { lt: cur.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const names = await actorNames(tx, page);
  const last = page.at(-1);
  return { items: page.map((r) => auditEventDto(r, names)), nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null };
}

type AuditQuery = Q<typeof verificationAuditExportQuerySchema> & { cursor?: string; limit?: number };

async function auditWhere(tx: DbOrTx, q: AuditQuery): Promise<Prisma.AuditLogWhereInput | null> {
  const where: Prisma.AuditLogWhereInput = { action: { in: q.action ? [q.action] : [...VERIFICATION_AUDIT_ACTIONS] } };
  const and: Prisma.AuditLogWhereInput[] = [];
  if (q.actorUserId) where.actorId = q.actorUserId;
  if (q.from) and.push({ createdAt: { gte: new Date(`${q.from}T00:00:00Z`) } });
  if (q.to) and.push({ createdAt: { lt: new Date(new Date(`${q.to}T00:00:00Z`).getTime() + DAY) } });
  let supplierIds: string[] | null = null;
  if (q.supplierId) {
    const s = await tx.supplierCompany.findUnique({ where: { publicId: q.supplierId }, select: { id: true } });
    if (!s) return null;
    supplierIds = [s.id];
  }
  if (q.q) {
    const found = await tx.supplierCompany.findMany({
      where: {
        OR: [{ legalName: containsText(q.q) }, { brandName: containsText(q.q) }, { publicId: q.q.toUpperCase() }],
        ...(supplierIds ? { id: { in: supplierIds } } : {}),
      },
      select: { id: true },
      take: 500,
    });
    supplierIds = found.map((s) => s.id);
    if (supplierIds.length === 0) return null;
  }
  if (q.caseId) {
    const c = await tx.verificationCase.findUnique({ where: { id: q.caseId }, select: { supplierId: true } });
    if (!c || (supplierIds && !supplierIds.includes(c.supplierId))) return null;
    const { ids } = await supplierEntityIds(tx, [c.supplierId], q.caseId);
    and.push({ entityId: { in: ids.filter((id) => id !== c.supplierId) } });
  } else if (supplierIds) {
    const { ids } = await supplierEntityIds(tx, supplierIds);
    and.push({ entityId: { in: ids } });
  }
  if (and.length) where.AND = and;
  return where;
}

/** Resolves supplier + case of each audit row (verification entity types only). */
async function withSuppliers(tx: DbOrTx, rows: Prisma.AuditLogGetPayload<object>[]) {
  const byType = (t: string) => [...new Set(rows.filter((r) => r.entityType === t && r.entityId).map((r) => r.entityId!))];
  const [cases, docs, notes] = await Promise.all([
    tx.verificationCase.findMany({ where: { id: { in: byType("VerificationCase") } }, select: { id: true, supplierId: true } }),
    tx.document.findMany({ where: { id: { in: byType("Document") } }, select: { id: true, ownerId: true, verificationCaseId: true } }),
    tx.internalNote.findMany({ where: { id: { in: byType("InternalNote") } }, select: { id: true, supplierId: true, verificationCaseId: true } }),
  ]);
  const info = new Map<string, { supplierId: string; caseId: string | null }>();
  for (const id of byType("SupplierCompany")) info.set(id, { supplierId: id, caseId: null });
  for (const c of cases) info.set(c.id, { supplierId: c.supplierId, caseId: c.id });
  for (const d of docs) info.set(d.id, { supplierId: d.ownerId, caseId: d.verificationCaseId });
  for (const n of notes) info.set(n.id, { supplierId: n.supplierId, caseId: n.verificationCaseId });
  const sids = [...new Set([...info.values()].map((v) => v.supplierId))];
  const suppliers = new Map(
    (await tx.supplierCompany.findMany({ where: { id: { in: sids } }, select: { id: true, publicId: true, legalName: true, brandName: true } })).map((s) => [s.id, s]),
  );
  return rows.flatMap((r) => {
    const i = r.entityId ? info.get(r.entityId) : undefined;
    const s = i ? suppliers.get(i.supplierId) : undefined;
    return s ? [{ row: r, supplier: { id: s.publicId, name: s.brandName ?? s.legalName }, caseId: i!.caseId }] : [];
  });
}

export async function verificationAudit(q: Q<typeof verificationAuditQuerySchema>) {
  const tx = db();
  const where = await auditWhere(tx, q);
  if (!where) return { items: [], nextCursor: null };
  const cur = decodeCursor(q.cursor);
  const rows = await tx.auditLog.findMany({
    where: {
      ...where,
      entityType: { in: ["SupplierCompany", "VerificationCase", "Document", "InternalNote"] },
      ...(cur ? { OR: [{ createdAt: { lt: cur.createdAt } }, { createdAt: cur.createdAt, id: { lt: cur.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const [resolved, names] = await Promise.all([withSuppliers(tx, page), actorNames(tx, page)]);
  const last = page.at(-1);
  return {
    items: resolved.map((x) => ({ ...auditEventDto(x.row, names), supplier: x.supplier, caseId: x.caseId })),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}

/** One CSV cell: formula-injection prefix, RFC 4180 quoting (shared with the STL-10 streamed export). */
export const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // CSV formula injection guard
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/** VCASE-14 (proposed, FF_EXTRA_EXPORTS; the route is flag-gated): same filters, max 50,000 rows. */
export async function exportVerificationAudit(ctx: SessionContext, q: Q<typeof verificationAuditExportQuerySchema>, meta: RequestMeta) {
  const tx = db();
  const where = await auditWhere(tx, q);
  const rows = where
    ? await tx.auditLog.findMany({
        where: { ...where, entityType: { in: ["SupplierCompany", "VerificationCase", "Document", "InternalNote"] } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 50_000,
      })
    : [];
  const [resolved, names] = await Promise.all([withSuppliers(tx, rows), actorNames(tx, rows)]);
  const changed = (r: Prisma.AuditLogGetPayload<object>) => {
    const a = (r.after ?? {}) as Record<string, unknown>;
    const b = (r.before ?? {}) as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).join(" ");
  };
  const csv = toCsv([
    ["at", "supplier_id", "supplier_name", "case_id", "action", "entity_type", "entity_id", "actor", "actor_role", "changed_fields"],
    ...resolved.map((x) => {
      const e = auditEventDto(x.row, names);
      return [e.at, x.supplier.id, x.supplier.name, x.caseId ?? "", e.action, e.entityType, e.entityId, e.actor.name, e.actor.role ?? "", changed(x.row)];
    }),
  ]);
  await audit(db(), {
    actor: actorOf(ctx),
    action: "audit_log.exported",
    entityType: "AuditLog",
    metadata: { scope: "verification", rows: resolved.length, filters: q },
    meta,
  });
  return csv;
}

// ---- VCASE-12 expiring / expired documents ---------------------------------------------------------------------------

export async function listExpiringDocuments(q: Q<typeof verificationDocumentsQuerySchema>) {
  const tx = db();
  const today = dayStart(now());
  const offset = decodeOffset(q.cursor);
  const rows = await tx.document.findMany({
    where: { ownerType: "supplier_company", deletedAt: null, status: q.status, expiresAt: { not: null } },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    skip: offset,
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const suppliers = new Map(
    (
      await tx.supplierCompany.findMany({
        where: { id: { in: [...new Set(page.map((d) => d.ownerId))] } },
        select: { id: true, publicId: true, legalName: true, brandName: true },
      })
    ).map((s) => [s.id, s]),
  );
  return {
    items: page.flatMap((d) => {
      const s = suppliers.get(d.ownerId);
      if (!s) return [];
      return [
        {
          documentId: d.id,
          kind: d.kind,
          supplier: { id: s.publicId, name: s.brandName ?? s.legalName },
          expiresAt: isoDay(d.expiresAt)!,
          daysLeft: Math.round((d.expiresAt!.getTime() - today.getTime()) / DAY),
          status: d.status,
        },
      ];
    }),
    nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null,
  };
}
