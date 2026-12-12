// VER-01..05: supplier verification center (WF-034, WF-087, WF-032). Ownership: the caller's supplier membership is
// the only company these endpoints touch; a document of another company is 404. Status changes go through the shared
// machines via transition() (verification_case, document); an illegal move is 409 invalid_state_transition.
// Also the shared verification helpers used by the console (verification-review.ts), admin suppliers and CRON-01:
// document DTO, BR-VER-03 checklist, BR-VER-04 requirements, audit-event DTOs and cursors.
import { randomUUID } from "node:crypto";
import { type Prisma, type DbOrTx } from "@tenzen/db";
import {
  DOCUMENT_KIND_LABELS,
  LEVEL_OWN_DOCUMENTS,
  VERIFICATION_LEVEL_ORDER,
  requiredDocumentKinds,
  type VerificationLevelValue,
  type verificationDocumentCreateSchema,
  type verificationDocumentReplaceSchema,
  type verificationSubmitSchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { latestCase, supplierMembership } from "./supplier-company";
import { notifyStaff } from "./verification-notify";
import { quotedUserText } from "../notify/registry";
import { assertSuspendedSupplierMayWrite } from "./supplier-suspension";

type DocRow = Prisma.DocumentGetPayload<{ include: { fileObject: true } }>;
type CaseRow = Prisma.VerificationCaseGetPayload<object>;
type CreateInput = z.infer<typeof verificationDocumentCreateSchema>;
type ReplaceInput = z.infer<typeof verificationDocumentReplaceSchema>;
type SubmitInput = z.infer<typeof verificationSubmitSchema>;

/** Document kinds that belong to supplier verification (trade documents such as PI or B/L do not). */
export const VERIFICATION_DOCUMENT_KINDS = [
  "trade_license",
  "tin_bin",
  "ownership",
  "factory_evidence",
  "erc",
  "irc",
  "certification",
  "audit_report",
  "other",
] as const;
/** Optional checklist entries (BR-VER-03 "certifications optional"; IRC is never required). */
const OPTIONAL_KINDS = ["irc", "certification"] as const;
/** Kinds whose number / issuer / expiry the profile's legal block mirrors (supplier-company.ts writeLegal). */
const LEGAL_KINDS = ["trade_license", "tin_bin", "erc", "irc"] as const;
/** Case statuses in which a reviewer owns the document set (VER-02 kind present / VER-04 → 409). */
export const CASE_IN_REVIEW = ["submitted", "in_review", "resubmitted", "escalated"] as const;
/** Open (undecided) case statuses. */
export const CASE_OPEN = ["submitted", "in_review", "info_requested", "resubmitted", "escalated"] as const;
const PROFILE_SOURCE = "company_profile";
const UPLOAD_PURPOSE = "verification_document";
export const DOCUMENT_ATTACH_TYPE = "Document";

// ---- small helpers -------------------------------------------------------------------------------------------------

export const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const dayStart = (d: Date) => new Date(`${d.toISOString().slice(0, 10)}T00:00:00Z`);
export const levelRank = (l: string) => VERIFICATION_LEVEL_ORDER.indexOf(l as VerificationLevelValue);
const reviewDataOf = (d: { reviewData: Prisma.JsonValue }) =>
  (d.reviewData && typeof d.reviewData === "object" && !Array.isArray(d.reviewData) ? d.reviewData : {}) as Record<string, unknown>;
const fromProfile = (d: { reviewData: Prisma.JsonValue }) => reviewDataOf(d).source === PROFILE_SOURCE;

/** The level whose own documents include `kind`, or `optional`. */
function requiredFor(kind: string): "verified" | "verified_exporter" | "audited" | "optional" {
  for (const l of ["verified", "verified_exporter", "audited"] as const) {
    if ((LEVEL_OWN_DOCUMENTS[l] as readonly string[]).includes(kind)) return l;
  }
  return "optional";
}

/** Verification documents of a supplier (not deleted, verification kinds, not the profile's certification list). */
export async function verificationDocs(tx: DbOrTx, supplierId: string): Promise<DocRow[]> {
  const rows = await tx.document.findMany({
    where: { ownerType: "supplier_company", ownerId: supplierId, deletedAt: null, kind: { in: [...VERIFICATION_DOCUMENT_KINDS] } },
    include: { fileObject: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.filter((d) => !fromProfile(d));
}

export function documentDto(d: DocRow) {
  const rd = reviewDataOf(d);
  return {
    id: d.id,
    kind: d.kind,
    uploadId: d.fileObjectId!,
    fileName: d.fileName ?? d.fileObject?.originalName ?? "document.pdf",
    contentType: d.fileObject?.mime ?? "application/pdf",
    sizeBytes: d.sizeBytes ?? d.fileObject?.sizeBytes ?? 0,
    contentUrl: `/api/v1/uploads/${d.fileObjectId}/content`,
    number: d.number,
    issuer: d.issuer,
    issuedAt: isoDay(d.issuedAt),
    expiresAt: isoDay(d.expiresAt),
    status: d.status,
    rejectReasonCode: d.rejectReasonCode,
    adminComment: d.comment,
    supplierNote: typeof rd.supplierNote === "string" ? rd.supplierNote : null,
    uploadedAt: typeof rd.uploadedAt === "string" ? rd.uploadedAt : d.createdAt.toISOString(),
    reviewedAt: d.reviewedAt ? d.reviewedAt.toISOString() : null,
    renewalOf: renewalOf(d),
  };
}

/** Latest document of a kind: one carrying a file wins over a `not_uploaded` placeholder. */
function bestOfKind(docs: DocRow[], kind: string): DocRow | undefined {
  const of = docs.filter((d) => d.kind === kind);
  return of.filter((d) => d.fileObjectId).at(-1) ?? of.at(-1);
}

/** BR-VER-03 checklist for `level` (required kinds of it and every lower level) plus the optional kinds. */
export function checklist(level: VerificationLevelValue, docs: DocRow[]) {
  const target = level === "unverified" ? "verified" : level;
  const kinds = [...requiredDocumentKinds(target), ...OPTIONAL_KINDS];
  return kinds.map((kind) => {
    const d = bestOfKind(docs, kind);
    return {
      kind,
      label: DOCUMENT_KIND_LABELS[kind] ?? kind,
      requiredFor: requiredFor(kind),
      status: d?.status ?? "not_uploaded",
      documentId: d?.fileObjectId ? d.id : null,
    };
  });
}

/**
 * BR-VER-04: kinds required for `level` (and all lower levels) without an Approved, unexpired document. `expiring`
 * documents are still approved and valid until their expiry date.
 */
export function missingForLevel(level: VerificationLevelValue, docs: DocRow[], at: Date): string[] {
  if (level === "unverified") return [];
  const today = dayStart(at);
  return requiredDocumentKinds(level).filter(
    (kind) =>
      !docs.some(
        (d) =>
          d.kind === kind &&
          d.fileObjectId &&
          (d.status === "approved" || d.status === "expiring") &&
          (!d.expiresAt || d.expiresAt >= today),
      ),
  );
}

/** Highest level whose BR-VER-04 requirements `docs` satisfy. */
export function highestSatisfiedLevel(docs: DocRow[], at: Date): VerificationLevelValue {
  let best: VerificationLevelValue = "unverified";
  for (const l of ["verified", "verified_exporter", "audited"] as const) {
    if (missingForLevel(l, docs, at).length === 0) best = l;
    else break;
  }
  return best;
}

// ---- audit rows as API events --------------------------------------------------------------------------------------

type AuditRow = Prisma.AuditLogGetPayload<object>;
export type ActorKind = "user" | "staff" | "system";

export async function actorNames(tx: DbOrTx, rows: { actorId: string | null }[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.flatMap((r) => (r.actorId ? [r.actorId] : [])))];
  if (ids.length === 0) return new Map();
  const users = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

export function actorKind(r: { actorId: string | null; actorRole: string | null }): ActorKind {
  if (!r.actorId) return "system";
  return r.actorRole?.startsWith("staff") ? "staff" : "user";
}

const asObj = (v: Prisma.JsonValue | null) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function reasonOf(r: AuditRow): string | null {
  for (const src of [asObj(r.after), asObj(r.metadata)]) {
    for (const k of ["reason", "comment", "message"]) {
      const v = src?.[k];
      if (typeof v === "string" && v) return v;
    }
  }
  return null;
}

/** components/schemas/AuditEvent for staff (names shown). */
export function auditEventDto(r: AuditRow, names: Map<string, string>) {
  const kind = actorKind(r);
  return {
    id: r.id,
    at: r.createdAt.toISOString(),
    actor: {
      id: r.actorId,
      name: kind === "system" ? "System" : (names.get(r.actorId!) ?? "Unknown user"),
      kind,
      role: r.actorRole,
    },
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityPublicId ?? r.entityId ?? "",
    before: asObj(r.before),
    after: asObj(r.after),
    reason: reasonOf(r),
  };
}

// ---- cursors ------------------------------------------------------------------------------------------------------

/** Offset cursor for lists with several sort orders (VCASE-02, ASUP-01). */
export function encodeOffset(n: number): string {
  return Buffer.from(`o:${n}`).toString("base64url");
}
export function decodeOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const m = /^o:(\d{1,9})$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!m) throw validationFailed([{ path: "cursor", code: "invalid_cursor", message: "Invalid cursor." }]);
  return Number(m[1]);
}

// ---- VER-01 -------------------------------------------------------------------------------------------------------

/** Case timeline for the supplier: staff appear as "Tenzen Verification" (CaseTimelineEvent). */
async function supplierTimeline(tx: DbOrTx, vcase: CaseRow, docIds: string[]) {
  const rows = await tx.auditLog.findMany({
    where: {
      OR: [
        { entityType: "VerificationCase", entityId: vcase.id },
        ...(docIds.length ? [{ entityType: "Document", entityId: { in: docIds } }] : []),
      ],
      action: { not: "internal_note.created" },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 200,
  });
  const names = await actorNames(tx, rows);
  return rows.map((r) => {
    const kind = actorKind(r);
    return {
      at: r.createdAt.toISOString(),
      type: r.action.replace(/^verification_(case|document)\./, (_m, e: string) => (e === "case" ? "" : "document_")),
      actorLabel: kind === "staff" ? "Tenzen Verification" : kind === "system" ? "System" : (names.get(r.actorId!) ?? "User"),
      comment: reasonOf(r),
    };
  });
}

export async function verificationView(tx: DbOrTx, supplierId: string) {
  const company = await tx.supplierCompany.findFirst({ where: { id: supplierId, deletedAt: null } });
  if (!company) throw notFound("Supplier company");
  const vcase = await latestCase(tx, supplierId);
  if (!vcase) throw notFound("Verification case");
  const docs = await verificationDocs(tx, supplierId);
  const withFile = docs.filter((d) => d.fileObjectId);
  const target =
    levelRank(vcase.levelRequested) >= levelRank(company.verificationLevel)
      ? (vcase.levelRequested as VerificationLevelValue)
      : (company.verificationLevel as VerificationLevelValue);
  return {
    caseId: vcase.id,
    status: vcase.status,
    currentLevel: company.verificationLevel,
    levelRequested: vcase.levelRequested,
    submittedAt: vcase.submittedAt?.toISOString() ?? null,
    decidedAt: vcase.decidedAt?.toISOString() ?? null,
    checklist: checklist(target, docs),
    documents: withFile.map(documentDto),
    lastInfoRequest:
      vcase.infoRequestedAt && vcase.infoRequestMessage
        ? {
            message: vcase.infoRequestMessage,
            requestedAt: vcase.infoRequestedAt.toISOString(),
            documentIds: withFile.filter((d) => d.status === "info_requested").map((d) => d.id),
          }
        : null,
    timeline: await supplierTimeline(tx, vcase, docs.map((d) => d.id)),
  };
}

export async function getSupplierVerification(ctx: SessionContext) {
  return verificationView(db(), supplierMembership(ctx).companyId);
}

// ---- VER-02 / VER-03 / VER-04 --------------------------------------------------------------------------------------

function dateOrNull(v: string | undefined): Date | null | undefined {
  return v === undefined ? undefined : new Date(`${v}T00:00:00Z`);
}

function assertDates(input: { issuedAt?: string; expiresAt?: string }) {
  const issued = dateOrNull(input.issuedAt);
  const expires = dateOrNull(input.expiresAt);
  const issues = [];
  if (issued && issued > now()) issues.push({ path: "issuedAt", code: "in_future", message: "The issue date can't be in the future." });
  if (expires && expires < dayStart(now())) issues.push({ path: "expiresAt", code: "expired", message: "This document has already expired." });
  if (issued && expires && expires <= issued) {
    issues.push({ path: "expiresAt", code: "before_issue", message: "The expiry date must be after the issue date." });
  }
  if (issues.length) throw validationFailed(issues);
}

/** A completed verification-document upload of the caller (or their company), not attached to anything. */
async function usableUpload(tx: DbOrTx, ctx: SessionContext, companyId: string, uploadId: string) {
  const f = await tx.fileObject.findFirst({
    where: {
      id: uploadId,
      deletedAt: null,
      purpose: UPLOAD_PURPOSE,
      OR: [{ ownerId: ctx.user.id }, { companyKind: "supplier", companyId }],
    },
  });
  if (!f || f.status === "pending") {
    throw validationFailed([{ path: "uploadId", code: "invalid_upload", message: "Upload the file again and use the new upload." }]);
  }
  if (f.attachedId || f.status === "attached") {
    throw conflict("upload_in_use", "This upload is already attached to another document.");
  }
  return f;
}

async function attach(tx: DbOrTx, fileId: string, documentId: string) {
  await tx.fileObject.update({
    where: { id: fileId },
    data: { attachedType: DOCUMENT_ATTACH_TYPE, attachedId: documentId, status: "attached" },
  });
}

async function detach(tx: DbOrTx, fileId: string | null) {
  if (!fileId) return;
  await tx.fileObject.updateMany({
    where: { id: fileId, attachedType: DOCUMENT_ATTACH_TYPE },
    data: { attachedType: null, attachedId: null, status: "ready" },
  });
}

async function loadDoc(tx: DbOrTx, id: string): Promise<DocRow | null> {
  return tx.document.findFirst({ where: { id }, include: { fileObject: true } });
}

/** The caller's company document (verification kinds only); anything else is 404. */
async function ownDoc(tx: DbOrTx, companyId: string, documentId: string): Promise<DocRow> {
  const d = await tx.document.findFirst({
    where: { id: documentId, ownerType: "supplier_company", ownerId: companyId, deletedAt: null, kind: { in: [...VERIFICATION_DOCUMENT_KINDS] } },
    include: { fileObject: true },
  });
  if (!d || fromProfile(d) || !d.fileObjectId) throw notFound("Document");
  return d;
}

export async function addVerificationDocument(ctx: SessionContext, input: CreateInput, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "verification"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierMembership(ctx);
  if (!(VERIFICATION_DOCUMENT_KINDS as readonly string[]).includes(input.kind)) {
    throw validationFailed([{ path: "kind", code: "invalid_kind", message: "This document type is not part of verification." }]);
  }
  assertDates(input);
  const actor = actorOf(ctx, "supplier");
  return db().$transaction(async (tx) => {
    const vcase = await latestCase(tx, m.companyId);
    if (!vcase) throw notFound("Verification case");
    const docs = await verificationDocs(tx, m.companyId);
    const sameKind = docs.filter((d) => d.kind === input.kind);
    if ((CASE_IN_REVIEW as readonly string[]).includes(vcase.status) && sameKind.some((d) => d.fileObjectId)) {
      throw conflict("kind_present", "This document is being reviewed. Replace the existing one instead.", {
        currentStatus: vcase.status,
      });
    }
    const f = await usableUpload(tx, ctx, m.companyId, input.uploadId);
    const at = now();
    const fileData = {
      fileObjectId: f.id,
      fileName: f.originalName ?? null,
      sizeBytes: f.sizeBytes,
      verificationCaseId: vcase.id,
      uploadedById: ctx.user.id,
      reviewData: { supplierNote: input.note ?? null, uploadedAt: at.toISOString() } as Prisma.InputJsonValue,
    };
    const details = {
      ...(input.number !== undefined ? { number: input.number } : {}),
      ...(input.issuer !== undefined ? { issuer: input.issuer } : {}),
      ...(input.issuedAt !== undefined ? { issuedAt: dateOrNull(input.issuedAt) } : {}),
      ...(input.expiresAt !== undefined ? { expiresAt: dateOrNull(input.expiresAt) } : {}),
    };
    // T1-09 carry-over: the legal block (SONB-03 / SUP-02) already created a `not_uploaded` row for this licence with
    // the typed number / issuer / expiry. The file goes onto that row instead of a second document of the kind.
    const placeholder = sameKind.filter((d) => d.status === "not_uploaded" && !d.fileObjectId).at(-1);
    let id: string;
    if (placeholder) {
      id = placeholder.id;
      await transition(tx, {
        entity: "document",
        entityId: id,
        from: "not_uploaded",
        to: "pending_review",
        action: "upload",
        actor,
        after: { kind: input.kind, uploadId: f.id },
        metadata: { supplierId: m.companyPublicId, caseId: vcase.id },
        meta,
      });
      const r = await tx.document.updateMany({
        where: { id, status: "not_uploaded", fileObjectId: null },
        data: { ...fileData, ...details, status: "pending_review" },
      });
      if (r.count !== 1) throw conflict("stale_version", "This document changed meanwhile. Reload to see the changes.");
    } else {
      id = randomUUID();
      await tx.document.create({
        data: {
          id,
          ownerType: "supplier_company",
          ownerId: m.companyId,
          kind: input.kind,
          status: "pending_review",
          visibility: "private",
          ...fileData,
          ...details,
        },
      });
      await audit(tx, {
        actor,
        action: "verification_document.uploaded",
        entityType: "Document",
        entityId: id,
        after: { status: "pending_review", kind: input.kind, uploadId: f.id },
        metadata: { supplierId: m.companyPublicId, caseId: vcase.id },
        meta,
      });
    }
    await attach(tx, f.id, id);
    return documentDto((await loadDoc(tx, id))!);
  });
}

export async function replaceVerificationDocument(ctx: SessionContext, documentId: string, input: ReplaceInput, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "verification"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierMembership(ctx);
  assertDates(input);
  const actor = actorOf(ctx, "supplier");
  const flags = await getFlags();
  return db().$transaction(async (tx) => {
    const d = await ownDoc(tx, m.companyId, documentId);
    const vcase = await latestCase(tx, m.companyId);
    // Security M-3: while a reviewer owns the document set, the file under review can't be swapped.
    if (vcase && (CASE_IN_REVIEW as readonly string[]).includes(vcase.status)) {
      throw conflict("case_in_review", "Documents can't be replaced while verification is in review.", {
        currentStatus: vcase.status,
        attemptedAction: "replace",
      });
    }
    const f = await usableUpload(tx, ctx, m.companyId, input.uploadId);
    // Review M1 S1 (BR-VER-26, proposed, FF_VERIFICATION_DOCUMENT_RENEWAL, B-57): renewing a document of an approved
    // case keeps the current one valid and sends the new file to a document-only review.
    if (flags.FF_VERIFICATION_DOCUMENT_RENEWAL && vcase?.status === "approved" && (RENEWABLE as readonly string[]).includes(d.status)) {
      return renewDocument(tx, ctx, m, vcase, d, f, input, meta);
    }
    const metadata = { supplierId: m.companyPublicId, caseId: vcase?.id ?? null, previousUploadId: d.fileObjectId };
    if (d.status === "pending_review") {
      // Not yet reviewed: a new file, no status change.
      await audit(tx, {
        actor,
        action: "verification_document.replaced",
        entityType: "Document",
        entityId: d.id,
        before: { status: d.status, uploadId: d.fileObjectId },
        after: { status: d.status, uploadId: f.id },
        metadata,
        meta,
      });
    } else {
      // Approved (not expiring/expired) → 409 invalid_state_transition from the document machine.
      await transition(tx, {
        entity: "document",
        entityId: d.id,
        from: d.status,
        to: "pending_review",
        action: "upload",
        auditAction: "verification_document.replaced",
        actor,
        before: { uploadId: d.fileObjectId },
        after: { uploadId: f.id },
        metadata,
        meta,
      });
    }
    const at = now();
    const r = await tx.document.updateMany({
      where: { id: d.id, status: d.status, fileObjectId: d.fileObjectId },
      data: {
        status: "pending_review",
        fileObjectId: f.id,
        fileName: f.originalName ?? null,
        sizeBytes: f.sizeBytes,
        reviewerId: null,
        reviewedAt: null,
        rejectReasonCode: null,
        comment: null,
        uploadedById: ctx.user.id,
        verificationCaseId: vcase?.id ?? d.verificationCaseId,
        reviewData: { supplierNote: input.note ?? null, uploadedAt: at.toISOString() },
        ...(input.number !== undefined ? { number: input.number } : {}),
        ...(input.issuer !== undefined ? { issuer: input.issuer } : {}),
        ...(input.issuedAt !== undefined ? { issuedAt: dateOrNull(input.issuedAt) } : {}),
        ...(input.expiresAt !== undefined ? { expiresAt: dateOrNull(input.expiresAt) } : {}),
      },
    });
    if (r.count !== 1) throw conflict("stale_version", "This document changed meanwhile. Reload to see the changes.");
    await detach(tx, d.fileObjectId);
    await attach(tx, f.id, d.id);
    return documentDto((await loadDoc(tx, d.id))!);
  });
}

/** Document statuses a renewal replaces (BR-VER-26). */
const RENEWABLE = ["approved", "expiring", "expired"] as const;

/** reviewData.renewalOf of a renewal document (BR-VER-26), else null. */
export function renewalOf(d: { reviewData: Prisma.JsonValue }): string | null {
  const v = (d.reviewData as { renewalOf?: unknown } | null)?.renewalOf;
  return typeof v === "string" ? v : null;
}

/**
 * BR-VER-26 (proposed, FF_VERIFICATION_DOCUMENT_RENEWAL): a renewal is a new `pending_review` document of the same kind
 * that points at the document it renews; the renewed one keeps its status (and keeps counting for BR-VER-04) until a
 * reviewer decides the renewal on the approved case (VCASE-05). Verification is notified (BR-NOT-10).
 */
async function renewDocument(
  tx: Prisma.TransactionClient,
  ctx: SessionContext,
  m: ReturnType<typeof supplierMembership>,
  vcase: CaseRow,
  d: DocRow,
  f: Prisma.FileObjectGetPayload<object>,
  input: ReplaceInput,
  meta: RequestMeta,
) {
  const open = await tx.document.findFirst({
    where: { ownerType: "supplier_company", ownerId: m.companyId, deletedAt: null, reviewData: { path: ["renewalOf"], equals: d.id } },
  });
  if (open) {
    throw conflict("renewal_pending", "A renewal of this document is already waiting for review. Replace that one instead.", {
      currentStatus: open.status,
      attemptedAction: "replace",
    });
  }
  const at = now();
  const id = randomUUID();
  await tx.document.create({
    data: {
      id,
      ownerType: "supplier_company",
      ownerId: m.companyId,
      verificationCaseId: vcase.id,
      kind: d.kind,
      status: "pending_review",
      visibility: "private",
      fileObjectId: f.id,
      fileName: f.originalName ?? null,
      sizeBytes: f.sizeBytes,
      uploadedById: ctx.user.id,
      number: input.number !== undefined ? input.number : d.number,
      issuer: input.issuer !== undefined ? input.issuer : d.issuer,
      issuedAt: input.issuedAt !== undefined ? dateOrNull(input.issuedAt) : d.issuedAt,
      expiresAt: input.expiresAt !== undefined ? dateOrNull(input.expiresAt) : d.expiresAt,
      reviewData: { supplierNote: input.note ?? null, uploadedAt: at.toISOString(), renewalOf: d.id },
    },
  });
  await audit(tx, {
    actor: actorOf(ctx, "supplier"),
    action: "verification_document.uploaded",
    entityType: "Document",
    entityId: id,
    after: { status: "pending_review", kind: d.kind, uploadId: f.id, renewalOf: d.id },
    metadata: { supplierId: m.companyPublicId, caseId: vcase.id, renewal: true },
    meta,
  });
  await attach(tx, f.id, id);
  await notifyStaff(
    tx,
    { roles: ["verification"] },
    {
      type: "verification.document_renewed",
      // Security review M2 L-2: public ID in the title; the company's own name only in the body, quoted.
      title: `${m.companyPublicId} renewed a verification document`,
      body: `Supplier: ${quotedUserText(m.companyName)}\n${DOCUMENT_KIND_LABELS[d.kind] ?? d.kind} is waiting for review.`,
      link: `/admin/verification/${vcase.id}`,
      data: { caseId: vcase.id, supplierId: m.companyPublicId, documentId: id, renewalOf: d.id },
    },
  );
  return documentDto((await loadDoc(tx, id))!);
}

export async function deleteVerificationDocument(ctx: SessionContext, documentId: string, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "verification"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierMembership(ctx);
  const actor = actorOf(ctx, "supplier");
  await db().$transaction(async (tx) => {
    const d = await ownDoc(tx, m.companyId, documentId);
    if (d.status === "approved" || d.status === "expiring") {
      throw conflict("invalid_state_transition", "An approved document can't be removed. Replace it when it expires.", {
        currentStatus: d.status,
        attemptedAction: "delete",
      });
    }
    const vcase = await latestCase(tx, m.companyId);
    if (vcase && (CASE_IN_REVIEW as readonly string[]).includes(vcase.status)) {
      throw conflict("case_in_review", "Documents can't be removed while verification is in review.", {
        currentStatus: vcase.status,
        attemptedAction: "delete",
      });
    }
    const r = await tx.document.updateMany({ where: { id: d.id, deletedAt: null }, data: { deletedAt: now() } });
    if (r.count !== 1) throw notFound("Document");
    await detach(tx, d.fileObjectId);
    // Keep the licence details the supplier typed in the legal block (number / issuer / expiry): they live on the
    // document row, so a fresh `not_uploaded` row carries them on.
    if ((LEGAL_KINDS as readonly string[]).includes(d.kind) && (d.number || d.issuer || d.expiresAt)) {
      await tx.document.create({
        data: {
          id: randomUUID(),
          ownerType: "supplier_company",
          ownerId: m.companyId,
          verificationCaseId: d.verificationCaseId,
          kind: d.kind,
          status: "not_uploaded",
          number: d.number,
          issuer: d.issuer,
          expiresAt: d.expiresAt,
          uploadedById: ctx.user.id,
        },
      });
    }
    await audit(tx, {
      actor,
      action: "verification_document.deleted",
      entityType: "Document",
      entityId: d.id,
      before: { status: d.status, kind: d.kind, uploadId: d.fileObjectId },
      metadata: { supplierId: m.companyPublicId, caseId: vcase?.id ?? null },
      meta,
    });
  });
}

// ---- VER-05 -------------------------------------------------------------------------------------------------------

export async function submitVerification(ctx: SessionContext, input: SubmitInput, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "verification"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierMembership(ctx);
  const flags = await getFlags();
  const actor = actorOf(ctx, "supplier");
  await db().$transaction(async (tx) => {
    let vcase = await latestCase(tx, m.companyId);
    if (!vcase) throw notFound("Verification case");
    const at = now();

    // BR-VER-20 (proposed, FF_VERIFICATION_NEW_CASE): after a decision a new case is opened and submitted. Off: the
    // machine refuses approved/rejected → submitted (409); a rejected case is final.
    if ((vcase.status === "approved" || vcase.status === "rejected") && flags.FF_VERIFICATION_NEW_CASE) {
      const open = await tx.verificationCase.count({ where: { supplierId: m.companyId, status: { in: [...CASE_OPEN, "not_started"] } } });
      if (open > 0) throw conflict("case_open", "A verification case is already open.");
      const created = await tx.verificationCase.create({
        data: { id: randomUUID(), supplierId: m.companyId, levelRequested: input.levelRequested, status: "not_started", createdAt: at },
      });
      await audit(tx, {
        actor,
        action: "verification_case.created",
        entityType: "VerificationCase",
        entityId: created.id,
        entityPublicId: created.publicId,
        after: { status: "not_started", supplierId: m.companyPublicId, previousCaseId: vcase.id },
        meta,
      });
      vcase = created;
    }

    const resubmit = vcase.status === "info_requested";
    if (resubmit && input.levelRequested !== vcase.levelRequested) {
      throw validationFailed([
        { path: "levelRequested", code: "level_locked", message: "The requested level can't change on a resubmission." },
      ]);
    }
    // BR-VER-19 (proposed, FF_VERIFICATION_SUBMIT_CHECK): every required document must be uploaded first.
    if (flags.FF_VERIFICATION_SUBMIT_CHECK) {
      const docs = await verificationDocs(tx, m.companyId);
      const missing = requiredDocumentKinds(input.levelRequested).filter(
        (k) => !docs.some((d) => d.kind === k && d.fileObjectId && d.status !== "not_uploaded" && d.status !== "rejected"),
      );
      if (missing.length) {
        throw validationFailed(
          missing.map((k) => ({ path: `documents.${k}`, code: "missing_document", message: `Upload the ${DOCUMENT_KIND_LABELS[k] ?? k}.` })),
          "Upload the required documents before submitting.",
        );
      }
    }

    const to = resubmit ? "resubmitted" : "submitted";
    await transition(tx, {
      entity: "verification_case",
      entityId: vcase.id,
      entityPublicId: vcase.publicId,
      from: vcase.status,
      to,
      action: resubmit ? "resubmit" : "submit",
      actor,
      after: { levelRequested: input.levelRequested, ...(input.note ? { comment: input.note } : {}) },
      metadata: { supplierId: m.companyPublicId },
      meta,
    });
    const r = await tx.verificationCase.updateMany({
      where: { id: vcase.id, status: vcase.status },
      data: resubmit
        ? { status: to, resubmittedAt: at, resubmissionNote: input.note ?? null }
        : { status: to, submittedAt: at, levelRequested: input.levelRequested, assignedToId: null },
    });
    if (r.count !== 1) throw conflict("stale_version", "Verification changed meanwhile. Reload to see the changes.");
    // BR-NOT-10: Verification hears about new and resubmitted cases.
    await notifyStaff(
      tx,
      { roles: ["verification"] },
      {
        type: resubmit ? "verification.case_resubmitted" : "verification.case_submitted",
        title: `${m.companyPublicId} ${resubmit ? "resubmitted" : "submitted"} verification`,
        body: `Supplier: ${quotedUserText(m.companyName)}\nLevel requested: ${input.levelRequested.replace("_", " ")}.`,
        link: `/admin/verification/${vcase.id}`,
        data: { caseId: vcase.id, supplierId: m.companyPublicId },
      },
    );
  });
  return verificationView(db(), m.companyId);
}
