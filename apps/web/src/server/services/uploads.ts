// UPL-01 … UPL-06 (D-25 J5, BR-FILE-01/02/05/06). Ownership: upload.owner = caller, or upload.company = the
// caller's active company. Anything else is 404 (no enumeration). Private files are only served through
// UPL-05 after that check, via a short-lived URL; access to audited purposes writes an audit row.
// Permissions (review M0 B3, ROLES_AND_PERMISSIONS "Upload purposes"): UPL-01 needs the purpose's key in the active
// workspace; UPL-02 / UPL-06 are for the uploader or a holder of that key in the upload's company (else 403).
import { createHash, randomUUID } from "node:crypto";
import { writeAudit, type Prisma } from "@tenzen/db";
import {
  AUDITED_DOWNLOAD_PURPOSES,
  PURPOSE_RULES,
  can,
  checkUploadPolicy,
  sanitizeFileName,
  sniffContentType,
  type FlagKey,
  type PermissionKey,
  type UploadContentType,
  type UploadIntentInput,
  type UploadPurpose,
  type UploadWorkspaceKind,
  uploadPermissionFor,
} from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { ApiError, conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { ImageDecodeError, REENCODABLE, reencodeImage, type ReencodableImage } from "../images/reencode";
import {
  DOWNLOAD_URL_TTL_MS,
  dispositionFor,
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

/** The caller holds `key` for this company (OWN_BUYER / OWN_SUPPLIER), for themselves (SELF) or as staff. */
function holdsUploadKey(
  ctx: SessionContext,
  key: PermissionKey,
  company: { kind: "buyer" | "supplier"; id: string } | null,
): boolean {
  return can(ctx.principal, key, {
    userId: ctx.user.id,
    buyerCompanyId: company?.kind === "buyer" ? company.id : undefined,
    supplierCompanyId: company?.kind === "supplier" ? company.id : undefined,
  });
}

/**
 * UPL-02 / UPL-06 (B3): the uploader, or a member of the upload's company holding the purpose's key for that
 * company kind. Callers reach this only after findOwnedUpload, so anyone else already got 404.
 */
function assertMayChange(ctx: SessionContext, f: FileRow): void {
  if (f.ownerId === ctx.user.id) return;
  const kind = f.companyKind as UploadWorkspaceKind | null;
  const key = kind && f.purpose ? uploadPermissionFor(f.purpose as UploadPurpose, kind) : null;
  const company = kind && f.companyId ? { kind: kind as "buyer" | "supplier", id: f.companyId } : null;
  if (!key || !company || key === "support.tickets.own" || !holdsUploadKey(ctx, key, company)) {
    throw forbidden("missing_permission");
  }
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
export async function canReadAttachedEntity(ctx: SessionContext, f: FileRow): Promise<boolean> {
  // M1 verification documents (VER-02/03, WF-062/086 viewer): staff holding admin.verification.view, or a member of
  // the owning supplier company holding supplier.verification.view.
  if (f.attachedType === "Document" && f.attachedId) {
    const d = await db().document.findFirst({
      where: { id: f.attachedId, fileObjectId: f.id, ownerType: "supplier_company", deletedAt: null },
      select: { ownerId: true },
    });
    if (!d) return false;
    return (
      can(ctx.principal, "admin.verification.view") ||
      can(ctx.principal, "supplier.verification.view", { supplierCompanyId: d.ownerId })
    );
  }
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
  // "purpose must be allowed for caller workspace", then the purpose's permission key there (B3).
  const ws = ctx.activeWorkspace;
  const company = activeCompany(ctx);
  if (!ws) {
    if (rule.allowWithoutWorkspace !== true) {
      throw forbidden("purpose_not_allowed", "This upload type isn't available in your current workspace.");
    }
  } else {
    const key = uploadPermissionFor(input.purpose, ws.kind);
    if (!key) throw forbidden("purpose_not_allowed", "This upload type isn't available in your current workspace.");
    if (!holdsUploadKey(ctx, key, company)) throw forbidden("missing_permission");
  }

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
  assertMayChange(ctx, f);
  const alreadyDone = () =>
    conflict("invalid_state_transition", "This upload is already complete.", {
      currentStatus: f.status === "pending" ? "ready" : f.status,
      attemptedAction: "complete",
    });
  if (f.status !== "pending") throw alreadyDone();
  const storage = driverByName(f.driver);
  const stored = await storage.read(refOf(f));
  let bytes = stored;
  if (!bytes) {
    throw validationFailed([{ path: "", code: "not_uploaded", message: "The file has not been uploaded yet." }]);
  }
  const sniffed = sniffContentType(bytes.subarray(0, 4096));
  const issues: { path: string; code: string; message: string }[] = [];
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
  // Security L-2: images are re-encoded (metadata and polyglot payloads removed) before they become `ready`.
  let reencoded = false;
  if (issues.length === 0 && REENCODABLE.has(f.mime)) {
    try {
      bytes = await reencodeImage(bytes, f.mime as ReencodableImage);
      reencoded = true;
    } catch (e) {
      if (!(e instanceof ImageDecodeError)) throw e;
      issues.push({ path: "contentType", code: "content_mismatch", message: "The image could not be read. Upload a real JPG, PNG or WEBP file." });
    }
  }
  const actor = { id: ctx.user.id, role: ctx.isStaff ? "staff" : "self" } as const;
  if (issues.length > 0) {
    // Reject and delete (OpenAPI UPL-02: "rejects (422, blob deleted)"). Conditional on `pending` (S9), audited.
    // The row stays `pending` + soft-deleted (file_objects_status_ck allows pending/ready/attached only).
    const rejected = await db().$transaction(async (tx) => {
      const r = await tx.fileObject.updateMany({
        where: { id: f.id, status: "pending", deletedAt: null },
        data: { deletedAt: now() },
      });
      if (r.count !== 1) return false;
      await writeAudit(tx, {
        actor,
        action: "upload.rejected",
        entityType: "Upload",
        entityId: f.id,
        before: { status: "pending" },
        after: { status: "rejected", purpose: f.purpose, issues: issues.map((i) => i.code) },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return true;
    });
    if (!rejected) throw alreadyDone();
    await storage.remove(refOf(f)).catch(() => undefined);
    throw validationFailed(issues, "The uploaded file was rejected.");
  }
  if (reencoded) await storage.overwrite(refOf(f), bytes, f.mime);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  // S9: only the request that moves the row out of `pending` wins; the others get 409 and write no audit row.
  const updated = await db().$transaction(async (tx) => {
    const r = await tx.fileObject.updateMany({
      where: { id: f.id, status: "pending", deletedAt: null },
      data: { status: "ready", sha256, sizeBytes: bytes.byteLength },
    });
    if (r.count !== 1) return null;
    await writeAudit(tx, {
      actor,
      action: "upload.completed",
      entityType: "Upload",
      entityId: f.id,
      before: { status: "pending" },
      after: { status: "ready", purpose: f.purpose, contentType: f.mime, sizeBytes: bytes.byteLength, sha256, reencoded },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return tx.fileObject.findUniqueOrThrow({ where: { id: f.id } });
  });
  if (!updated) throw alreadyDone();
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
  return driverByName(f.driver).downloadUrl(refOf(f), DOWNLOAD_URL_TTL_MS, f.originalName ?? "file", dispositionFor(f.mime));
}

/** UPL-06: only while not attached; soft delete + storage delete + audit. */
export async function deleteUpload(ctx: SessionContext, id: string, meta: Meta): Promise<void> {
  const f = await findOwnedUpload(ctx, id);
  assertMayChange(ctx, f);
  if (f.attachedId) throw conflict("in_use", "This file is attached and can't be deleted.");
  await db().$transaction(async (tx) => {
    const r = await tx.fileObject.updateMany({
      where: { id: f.id, deletedAt: null, attachedId: null },
      data: { deletedAt: now() },
    });
    if (r.count !== 1) throw notFound("Upload");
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

/**
 * Public-file route (UPL-09): only files with visibility=public that an entity has attached (review M0 S5, L-1), and
 * only while that entity is itself public (security L-2 follow-up): a product image needs an approved, not archived,
 * not deleted product of an active supplier; a company asset an active supplier company; a category image an active,
 * visible category. Any other owner type, or a draft / pending / rejected / archived owner, is 404.
 */
export async function findPublicFile(id: string): Promise<FileRow | null> {
  const f = await db().fileObject.findFirst({
    where: { id, deletedAt: null, visibility: "public", status: "attached", attachedId: { not: null } },
  });
  if (!f || !f.attachedId) return null;
  return (await isPubliclyVisible(f.attachedType, f.attachedId)) ? f : null;
}

const activeSupplier = { status: "active", deletedAt: null } as const;

async function isPubliclyVisible(type: string | null, entityId: string): Promise<boolean> {
  switch (type) {
    case "Product":
      return (
        (await db().product.count({
          where: { id: entityId, status: "approved", archivedAt: null, deletedAt: null, supplier: activeSupplier },
        })) === 1
      );
    case "SupplierCompany":
      return (await db().supplierCompany.count({ where: { id: entityId, ...activeSupplier } })) === 1;
    case "Category":
      return (await db().category.count({ where: { id: entityId, status: "active", visibility: "public" } })) === 1;
    default:
      return false;
  }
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
