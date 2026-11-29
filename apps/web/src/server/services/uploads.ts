// UPL-01 … UPL-06 (D-25 J5, BR-FILE-01/02/05/06). Ownership: upload.owner = caller, or upload.company = the
// caller's active company. Anything else is 404 (no enumeration). Private files are only served through
// UPL-05 after that check, via a short-lived URL; access to audited purposes writes an audit row.
import { createHash, randomUUID } from "node:crypto";
import { writeAudit, type Prisma } from "@tenzen/db";
import {
  AUDITED_DOWNLOAD_PURPOSES,
  PURPOSE_RULES,
  checkUploadPolicy,
  sanitizeFileName,
  sniffContentType,
  type FlagKey,
  type UploadContentType,
  type UploadIntentInput,
  type UploadPurpose,
} from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { ApiError, conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import {
  DOWNLOAD_URL_TTL_MS,
  UPLOAD_TOKEN_TTL_MS,
  driverByName,
  selectStorage,
  type StoredObjectRef,
} from "../storage";

type FileRow = Prisma.FileObjectGetPayload<object>;
interface Meta {
  ip: string | null;
  userAgent: string | null;
}

const EXT: Record<UploadContentType, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
  "text/csv": ".csv",
};

export function uploadDto(f: FileRow) {
  return {
    id: f.id,
    purpose: f.purpose as UploadPurpose,
    fileName: f.originalName ?? "file",
    contentType: f.mime,
    sizeBytes: f.sizeBytes,
    status: f.deletedAt ? "deleted" : f.status,
    attachedTo: f.attachedType && f.attachedId ? { entityType: f.attachedType, entityId: f.attachedId } : null,
    contentUrl: `/api/v1/uploads/${f.id}/content`,
    createdAt: f.createdAt.toISOString(),
  };
}

export function refOf(f: FileRow): StoredObjectRef {
  return { id: f.id, storageKey: f.storageKey, access: f.visibility };
}

/** The company of the caller's active buyer/supplier workspace, if any. */
export function activeCompany(ctx: SessionContext): { kind: "buyer" | "supplier"; id: string } | null {
  const ws = ctx.activeWorkspace;
  if (!ws || (ws.kind !== "buyer" && ws.kind !== "supplier")) return null;
  const m = ctx.memberships.find((x) => x.companyKind === ws.kind && x.companyPublicId === ws.companyId);
  return m ? { kind: m.companyKind, id: m.companyId } : null;
}

function ownershipWhere(ctx: SessionContext): Prisma.FileObjectWhereInput {
  const company = activeCompany(ctx);
  return {
    deletedAt: null,
    OR: [
      { ownerId: ctx.user.id },
      ...(company ? [{ companyKind: company.kind, companyId: company.id }] : []),
    ],
  };
}

/** Loads an upload the caller owns (directly or through the active company); 404 otherwise. */
export async function findOwnedUpload(ctx: SessionContext, id: string): Promise<FileRow> {
  const f = await db().fileObject.findFirst({ where: { id, ...ownershipWhere(ctx) } });
  if (!f) throw notFound("Upload");
  return f;
}

/**
 * "Caller may read the entity the upload is attached to" (UPL-05). No entity type accepts attachments in M0;
 * each milestone that attaches files registers its read check here.
 */
export async function canReadAttachedEntity(_ctx: SessionContext, _f: FileRow): Promise<boolean> {
  return false;
}

export async function createUploadIntent(ctx: SessionContext, input: UploadIntentInput, flags: Record<FlagKey, boolean>) {
  const rule = PURPOSE_RULES[input.purpose];
  if (rule.flag && !flags[rule.flag as FlagKey]) {
    throw validationFailed([
      { path: "purpose", code: "feature_disabled", message: "This upload type is not available." },
    ]);
  }
  const policy = checkUploadPolicy(input.purpose, input.contentType, input.sizeBytes);
  if (policy) {
    throw validationFailed([
      {
        path: policy.path,
        code: policy.code,
        message: policy.message,
        ...(policy.code === "too_big" ? { maxBytes: policy.maxBytes } : {}),
      },
    ]);
  }
  // "purpose must be allowed for caller workspace"
  const ws = ctx.activeWorkspace;
  const allowed = ws ? rule.workspaces.includes(ws.kind) : rule.allowWithoutWorkspace === true;
  if (!allowed) throw forbidden("purpose_not_allowed", "This upload type isn't available in your current workspace.");

  const company = activeCompany(ctx);
  const storage = selectStorage();
  const id = randomUUID();
  const storageKey = `${rule.visibility}/${input.purpose}/${id}${EXT[input.contentType]}`;
  const ref: StoredObjectRef = { id, storageKey, access: rule.visibility };
  const target = await storage.createUploadTarget(ref, input.contentType, input.sizeBytes, UPLOAD_TOKEN_TTL_MS);

  await db().fileObject.create({
    data: {
      id,
      storageKey,
      driver: storage.name,
      visibility: rule.visibility,
      mime: input.contentType,
      sizeBytes: input.sizeBytes,
      sha256: null,
      originalName: sanitizeFileName(input.fileName),
      purpose: input.purpose,
      status: "pending",
      ownerId: ctx.user.id,
      companyKind: company?.kind ?? null,
      companyId: company?.id ?? null,
    },
  });

  return {
    uploadId: id,
    method: target.method,
    pathname: target.pathname,
    clientToken: target.clientToken,
    maxBytes: input.sizeBytes,
    contentType: input.contentType,
    expiresAt: target.expiresAt.toISOString(),
    access: target.access,
    visibility: rule.visibility,
    ...(target.uploadUrl ? { uploadUrl: target.uploadUrl } : {}),
  };
}

/** UPL-02: verify the stored bytes against the intent (size, sniffed type), hash them, mark ready. */
export async function completeUpload(ctx: SessionContext, id: string, meta: Meta) {
  const f = await findOwnedUpload(ctx, id);
  if (f.status !== "pending") {
    throw conflict("invalid_state_transition", "This upload is already complete.", {
      currentStatus: f.status,
      attemptedAction: "complete",
    });
  }
  const storage = driverByName(f.driver);
  const bytes = await storage.read(refOf(f));
  if (!bytes) {
    throw validationFailed([{ path: "", code: "not_uploaded", message: "The file has not been uploaded yet." }]);
  }
  const sniffed = sniffContentType(bytes.subarray(0, 4096));
  const issues = [];
  if (bytes.byteLength !== f.sizeBytes) {
    issues.push({
      path: "sizeBytes",
      code: "size_mismatch",
      message: `The uploaded file is ${bytes.byteLength} bytes, not ${f.sizeBytes}.`,
    });
  }
  if (sniffed !== f.mime) {
    issues.push({
      path: "contentType",
      code: "content_mismatch",
      message: "The file content doesn't match its type. Upload a real JPG, PNG, WEBP or PDF file.",
    });
  }
  if (issues.length > 0) {
    // Reject and delete (OpenAPI UPL-02: "rejects (422, blob deleted)").
    await storage.remove(refOf(f)).catch(() => undefined);
    await db().fileObject.update({ where: { id: f.id }, data: { deletedAt: now() } });
    throw validationFailed(issues, "The uploaded file was rejected.");
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const updated = await db().$transaction(async (tx) => {
    const row = await tx.fileObject.update({
      where: { id: f.id },
      data: { status: "ready", sha256, sizeBytes: bytes.byteLength },
    });
    await writeAudit(tx, {
      actor: { id: ctx.user.id, role: ctx.isStaff ? "staff" : "self" },
      action: "upload.completed",
      entityType: "Upload",
      entityId: f.id,
      before: { status: "pending" },
      after: { status: "ready", purpose: f.purpose, contentType: f.mime, sizeBytes: bytes.byteLength, sha256 },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return row;
  });
  return uploadDto(updated);
}

export async function listUploads(
  ctx: SessionContext,
  q: { purpose?: UploadPurpose; attached?: boolean; cursor?: string; limit: number },
) {
  const where: Prisma.FileObjectWhereInput = {
    ...ownershipWhere(ctx),
    purpose: { not: null, ...(q.purpose ? { equals: q.purpose } : {}) },
    ...(q.attached === undefined ? {} : q.attached ? { attachedId: { not: null } } : { attachedId: null }),
  };
  const cursor = decodeCursor(q.cursor);
  if (cursor) {
    where.AND = [
      {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      },
    ];
  }
  const rows = await db().fileObject.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(uploadDto),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}

/** UPL-05: authorization, audit for private purposes, then a redirect to a short-lived URL. */
export async function uploadContentLocation(ctx: SessionContext, id: string, meta: Meta): Promise<string> {
  let f = await db().fileObject.findFirst({ where: { id, ...ownershipWhere(ctx) } });
  if (!f) {
    const candidate = await db().fileObject.findFirst({ where: { id, deletedAt: null, attachedId: { not: null } } });
    if (candidate && (await canReadAttachedEntity(ctx, candidate))) f = candidate;
  }
  if (!f) throw notFound("Upload");
  if (f.status === "pending") throw notFound("Upload");
  if (AUDITED_DOWNLOAD_PURPOSES.includes(f.purpose as UploadPurpose) || f.visibility === "private") {
    await writeAudit(db(), {
      actor: { id: ctx.user.id, role: ctx.isStaff ? "staff" : "self" },
      action: "upload.accessed",
      entityType: "Upload",
      entityId: f.id,
      metadata: { purpose: f.purpose },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }
  return driverByName(f.driver).downloadUrl(refOf(f), DOWNLOAD_URL_TTL_MS, f.originalName ?? "file");
}

/** UPL-06: only while not attached; soft delete + storage delete + audit. */
export async function deleteUpload(ctx: SessionContext, id: string, meta: Meta): Promise<void> {
  const f = await findOwnedUpload(ctx, id);
  if (f.attachedId) throw conflict("in_use", "This file is attached and can't be deleted.");
  await db().$transaction(async (tx) => {
    await tx.fileObject.update({ where: { id: f.id }, data: { deletedAt: now() } });
    await writeAudit(tx, {
      actor: { id: ctx.user.id, role: ctx.isStaff ? "staff" : "self" },
      action: "upload.deleted",
      entityType: "Upload",
      entityId: f.id,
      before: { status: f.status, purpose: f.purpose },
      after: { deleted: true },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  });
  await driverByName(f.driver)
    .remove(refOf(f))
    .catch((e: unknown) => console.error("upload storage delete failed", f.id, e));
}

/** Public-image route: only ready/attached files with visibility=public (product/company/category images). */
export async function findPublicFile(id: string): Promise<FileRow | null> {
  return db().fileObject.findFirst({
    where: { id, deletedAt: null, visibility: "public", status: { in: ["ready", "attached"] } },
  });
}

// ---- local driver upload endpoint ----------------------------------------------------------------------

export class PayloadTooLargeError extends ApiError {
  constructor(max: number) {
    super("VALIDATION_FAILED", "The file is larger than declared.", {
      issues: [{ path: "sizeBytes", code: "too_big", message: `Upload at most ${max} bytes.` }],
    });
  }
}

// ---- cursors --------------------------------------------------------------------------------------------

export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString("base64url");
}

export function decodeCursor(cursor: string | undefined): { createdAt: Date; id: string } | null {
  if (!cursor) return null;
  const [ts, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const createdAt = new Date(ts ?? "");
  if (!id || Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw validationFailed([{ path: "cursor", code: "invalid_cursor", message: "Invalid cursor." }]);
  }
  return { createdAt, id };
}
