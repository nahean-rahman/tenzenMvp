// UPL-01 … UPL-06 (D-25 J5, BR-FILE-01/02/05/06; ADR-009). Ownership: upload.owner = caller, or upload.company = the
// caller's active company for company-scoped purposes (personal ones such as ticket attachments are owner-only,
// security review M2 L-3; trade purposes need their view key, ADR-009 item 3). Anything else is 404 (no enumeration). Private files are only served through
// UPL-05 after that check, via a short-lived URL; access to audited purposes writes an audit row.
// Permissions (review M0 B3, ROLES_AND_PERMISSIONS "Upload purposes"): UPL-01 needs the purpose's key in the active
// workspace; UPL-02 / UPL-06 are for the uploader or a holder of that key in the upload's company (else 403).
import { createHash, randomUUID } from "node:crypto";
import { writeAudit, type DbOrTx, type Prisma } from "@tenzen/db";
import {
  AUDITED_DOWNLOAD_PURPOSES,
  OWNER_ONLY_PURPOSES,
  PURPOSE_RULES,
  bindFileExtension,
  can,
  checkUploadPolicy,
  isZip,
  productImageDimensionIssue,
  sniffContentType,
  type FlagKey,
  type PermissionKey,
  type UploadContentType,
  type UploadIntentInput,
  type UploadPurpose,
  type UploadWorkspaceKind,
  VIEW_KEYED_PURPOSES,
  uploadPermissionsFor,
  uploadViewPermissionFor,
} from "@tenzen/shared";
import {
  isCategoryIdPublic,
  isProductPublic,
  isSupplierListable,
  isSupplierProfileReachable,
  loadVisibility,
} from "../catalog/visibility";
import { getFlags } from "../flags";
import { now } from "../clock";
import { db } from "../db";
import { ApiError, conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { auditMetadata, requestActor } from "../audit";
import {
  canReadQuotation,
  canReadRfq,
  inquiryMessageReadVia,
  messageSideOf,
  quotationMessageReadVia,
  quotationMessageSideOf,
  rfqAccessSelect,
} from "./trade-access";
import { isOrderFilePurpose, orderFileReadVia } from "./order-access";
import { disputeFileReadVia } from "./dispute-access";
import { invoiceFileReadVia, paymentReceiptFileReadVia } from "./finance-access/files";
import { ticketFileReadVia } from "./ticket-state/access";
import { ImageDecodeError, REENCODABLE, imageSize, reencodeImage, type ReencodableImage } from "../images/reencode";
import { generateRenditions, hasRenditions, removeRenditions } from "../images/renditions";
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

/** Upload audit actor; the staff member during a "view as" overlay (BR-IMP-04, review M1 S5 / security M-2). */
const uploadActor = (ctx: SessionContext) => requestActor(ctx, { id: ctx.user.id, role: ctx.isStaff ? "staff" : "self" });

const EXT: Record<UploadContentType, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
  "text/csv": ".csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
};

/**
 * The name a file is shown and downloaded under (security review M2 M-1): the uploader's sanitised name with its
 * extension bound to the verified content type, for every purpose. Applied on read too, so rows stored before the fix
 * (e.g. `Quote.xlsm` holding an XLSX) download as `Quote.xlsx`.
 */
export function downloadFileName(f: Pick<FileRow, "originalName" | "mime">): string {
  return bindFileExtension(f.originalName ?? "file", f.mime);
}

export function uploadDto(f: FileRow) {
  return {
    id: f.id,
    purpose: f.purpose as UploadPurpose,
    fileName: downloadFileName(f),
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
  const keys = kind && f.purpose ? uploadPermissionsFor(f.purpose as UploadPurpose, kind).filter((k) => k !== "support.tickets.own") : [];
  const company = kind && f.companyId ? { kind: kind as "buyer" | "supplier", id: f.companyId } : null;
  if (!company || !keys.some((k) => holdsUploadKey(ctx, k, company))) {
    throw forbidden("missing_permission");
  }
}

/**
 * Purposes the caller may NOT read through the active company (ADR-009 item 3, security M1/M2 L-3): the owner-only
 * ones, and every purpose with a view key the caller does not hold for that company.
 */
function companyBlockedPurposes(ctx: SessionContext, company: { kind: "buyer" | "supplier"; id: string }): UploadPurpose[] {
  const keyed = VIEW_KEYED_PURPOSES.filter((p) => {
    const key = uploadViewPermissionFor(p, company.kind);
    return !key || !holdsUploadKey(ctx, key, company);
  });
  return [...OWNER_ONLY_PURPOSES, ...keyed];
}

/**
 * The uploader, or a member of the upload's company for company-scoped purposes only: personal purposes
 * (`ticket_attachment`, BR-TKT-13; security review M2 L-3) are never reachable through a shared company membership, and
 * a purpose with a view key (ADR-009 item 3: `rfq_attachment`, `quotation_attachment`, `inquiry_attachment`; the five
 * M4 order purposes as amended by T4-07) only while the caller holds that key for the company.
 */
function ownershipWhere(ctx: SessionContext): Prisma.FileObjectWhereInput {
  const company = activeCompany(ctx);
  return {
    deletedAt: null,
    OR: [
      { ownerId: ctx.user.id },
      ...(company
        ? [
            {
              companyKind: company.kind,
              companyId: company.id,
              OR: [{ purpose: null }, { purpose: { notIn: companyBlockedPurposes(ctx, company) } }],
            },
          ]
        : []),
    ],
  };
}

/** Loads an upload the caller owns (directly or through the active company); 404 otherwise. */
export async function findOwnedUpload(ctx: SessionContext, id: string): Promise<FileRow> {
  const f = await db().fileObject.findFirst({ where: { id, ...ownershipWhere(ctx) } });
  if (!f) throw notFound("Upload");
  return f;
}

/** How a UPL-05 read is granted (ADR-009 item 6 `metadata.via`). */
export type UploadReadVia = "owner" | "company" | "entity" | "staff";

/**
 * ADR-009 item 2: the purposes a file attached to each entity type may have. A file whose purpose does not match its
 * `attached_type` never passes the attached-entity path (404).
 */
const ATTACHED_PURPOSES: Readonly<Record<string, readonly UploadPurpose[]>> = {
  Document: ["verification_document", "certification", "order_document", "shipment_document"],
  Product: ["product_image", "product_document"],
  ProductRevision: ["product_image", "product_document"],
  ModerationAppeal: ["product_image", "product_document"],
  SupplierCompany: ["company_logo", "company_cover", "company_photo", "company_catalog", "certification"],
  Rfq: ["rfq_attachment"],
  Quotation: ["quotation_attachment"],
  Message: ["inquiry_attachment", "order_message_attachment", "dispute_evidence"],
  // M4 order purposes (ADR-010 item 9): decided only by order-access/files.ts.
  Order: ["delivery_photo"],
  Shipment: ["delivery_evidence"],
  // M5 purposes (ADR-009 item 3 as amended by T5-06; ADR-011 item 1): decided only by dispute-access, finance-access and
  // ticket-state access (closes T2-16, the missing `Ticket` read case).
  Dispute: ["dispute_evidence"],
  Evidence: ["dispute_evidence"],
  Invoice: ["invoice_document"],
  // D-31 B-19 (BR-FIN-09): buyer payment receipts, decided only by finance-access.
  PaymentReceipt: ["payment_receipt"],
  Ticket: ["ticket_attachment"],
  TicketMessage: ["ticket_attachment"],
};

const viaOf = (party: string | null): "entity" | "staff" | null => (party === null ? null : party === "staff" ? "staff" : "entity");

/**
 * "Caller may read the entity the upload is attached to" (UPL-05): `entity` (a party of the entity), `staff` (granted by
 * a staff key) or null. Each milestone that attaches files registers its read check here; the trade cases decide only
 * through trade-access (ADR-009 item 1). Staff keys never hold during a "view as" overlay (the principal has no staff
 * roles), so an impersonating staff member reads exactly what the viewed user may read.
 */
export async function attachedEntityReadVia(ctx: SessionContext, f: FileRow): Promise<"entity" | "staff" | null> {
  if (!f.attachedId || !f.attachedType) return null;
  if (!f.purpose || !(ATTACHED_PURPOSES[f.attachedType] ?? []).includes(f.purpose as UploadPurpose)) return null;
  const p = ctx.principal;
  // ADR-010 item 9: the five M4 order purposes (order and shipment documents, delivery photos, order message files,
  // delivery evidence) are decided only by order-access (purpose ↔ type binding, file listed on the entity, readers of
  // the order; delivery evidence staff-only). They never reach the M1–M3 cases below.
  if (isOrderFilePurpose(f.purpose)) return orderFileReadVia(db(), ctx, f);
  // M5 (D15): dispute evidence (both parties with their dispute key, staff `admin.disputes.view`), invoice PDFs (buyer /
  // supplier of the order with the finance view key, staff `admin.finance.view`) and ticket attachments (the requester,
  // staff `support.tickets.view` in scope; internal-note files staff-only) are decided only by their access modules.
  if (f.purpose === "dispute_evidence") return disputeFileReadVia(db(), ctx, f);
  if (f.purpose === "invoice_document") return invoiceFileReadVia(db(), ctx, f);
  if (f.purpose === "payment_receipt") return paymentReceiptFileReadVia(db(), ctx, f);
  if (f.purpose === "ticket_attachment") return ticketFileReadVia(db(), ctx, f);
  const productReader = (supplierId: string) =>
    can(p, "supplier.products.view", { supplierCompanyId: supplierId }) ? "entity" : can(p, "admin.moderation.view") ? "staff" : null;
  switch (f.attachedType) {
    // M1 verification documents (VER-02/03, WF-062/086 viewer): staff holding admin.verification.view, or a member of
    // the owning supplier company holding supplier.verification.view.
    case "Document": {
      const d = await db().document.findFirst({
        where: { id: f.attachedId, fileObjectId: f.id, ownerType: "supplier_company", deletedAt: null },
        select: { ownerId: true },
      });
      if (!d) return null;
      if (can(p, "supplier.verification.view", { supplierCompanyId: d.ownerId })) return "entity";
      return can(p, "admin.verification.view") ? "staff" : null;
    }
    // Review M1 R2: product images / documents of a draft, pending, rejected or archived product (WF-039/041, WF-064)
    // and files of an open revision (security M-1): the owning company's product viewers and moderators.
    case "Product": {
      const pr = await db().product.findFirst({ where: { id: f.attachedId, deletedAt: null }, select: { supplierId: true } });
      return pr ? productReader(pr.supplierId) : null;
    }
    case "ProductRevision": {
      const rev = await db().productRevision.findFirst({
        where: { id: f.attachedId, product: { deletedAt: null } },
        select: { product: { select: { supplierId: true } } },
      });
      return rev ? productReader(rev.product.supplierId) : null;
    }
    // Review M1 S3: appeal attachments (WF-043): the appealing company's product viewers and moderators.
    case "ModerationAppeal": {
      const a = await db().moderationAppeal.findFirst({ where: { id: f.attachedId }, select: { supplierId: true } });
      return a ? productReader(a.supplierId) : null;
    }
    // Review M1 R2: logo, cover, photos, catalogs and certifications of a company that is not public (pending,
    // suspended): its members, and staff reviewing suppliers or verification.
    case "SupplierCompany": {
      const c = await db().supplierCompany.findFirst({ where: { id: f.attachedId, deletedAt: null }, select: { id: true } });
      if (!c) return null;
      if (can(p, "supplier.company.view", { supplierCompanyId: c.id })) return "entity";
      return can(p, "admin.suppliers.view") || can(p, "admin.verification.view") ? "staff" : null;
    }
    // ADR-009 item 2 `rfq_attachment`: the file must be listed on the live RFQ; trade-access canReadRfq decides (buyer
    // company any status, supplier RFQ_VISIBLE and not held, staff admin.trade.view).
    case "Rfq": {
      const rfq = await db().rfq.findFirst({
        where: { id: f.attachedId, deletedAt: null, attachmentFileIds: { has: f.id } },
        select: rfqAccessSelect,
      });
      return rfq ? viaOf(await canReadRfq(db(), ctx, rfq)) : null;
    }
    // ADR-009 item 2 `quotation_attachment`: attached to the head row and listed on the head or one of its revision
    // snapshots (ADR-008 item 7); trade-access canReadQuotation decides (supplier, buyer never on a draft, staff).
    case "Quotation": {
      const head = await db().quotation.findFirst({
        where: { id: f.attachedId, parentQuotationId: null },
        select: { id: true, supplierId: true, buyerCompanyId: true, status: true, attachmentFileIds: true },
      });
      if (!head) return null;
      const listed =
        head.attachmentFileIds.includes(f.id) ||
        (await db().quotation.count({ where: { parentQuotationId: head.id, attachmentFileIds: { has: f.id } } })) > 0;
      return listed ? viaOf(canReadQuotation(ctx, head)) : null;
    }
    // M2 INQ-01 inquiry attachments (BR-FILE-03), ADR-009 item 2: the file must be listed on that inquiry message, and
    // who may read it is decided only by trade-access (both parties for normal messages, staff with admin.trade.view;
    // internal notes (BR-INQ-09) only the supplier team; held messages the sender's side and staff). Quotation-thread
    // messages (B-71, BR-RFQ-18; ADR-009 amendment, D-31) are decided by trade-access quotationMessageReadVia. Other
    // thread types stay unreadable until an amendment covers them.
    case "Message": {
      const m = await db().message.findFirst({
        where: { id: f.attachedId, threadType: { in: ["inquiry", "quotation"] }, deletedAt: null, attachmentFileIds: { has: f.id } },
        select: { threadType: true, threadId: true, isInternal: true, heldAt: true, deletedAt: true },
      });
      if (!m) return null;
      if (m.threadType === "quotation") {
        const q = await db().quotation.findFirst({
          where: { id: m.threadId, parentQuotationId: null },
          select: { supplierId: true, buyerCompanyId: true, status: true, rfqId: true, parentQuotationId: true },
        });
        const qSide = q ? await quotationMessageSideOf(db(), f.attachedId) : null;
        if (!q || !qSide) return null;
        return viaOf(quotationMessageReadVia(ctx, q, { ...m, side: qSide }));
      }
      const inq = await db().inquiry.findFirst({
        where: { id: m.threadId, deletedAt: null },
        select: { buyerCompanyId: true, supplierId: true, heldAt: true, deletedAt: true },
      });
      if (!inq) return null;
      const side = await messageSideOf(db(), f.attachedId);
      if (!side) return null;
      return viaOf(inquiryMessageReadVia(ctx, inq, { ...m, side }));
    }
    default:
      return null;
  }
}

/** Boolean form of attachedEntityReadVia. */
export async function canReadAttachedEntity(ctx: SessionContext, f: FileRow): Promise<boolean> {
  return (await attachedEntityReadVia(ctx, f)) !== null;
}

/** UPL-05 path (authorised, session cookie; relative so it stays on the caller's origin). */
export const uploadContentPath = (id: string) => `/api/v1/uploads/${id}/content`;
/**
 * UPL-09 URL (public, cacheable), root-relative so a rendered `<img>` loads from the page's own origin (T6-10: an
 * absolute URL on the branch alias host cost every image a second connection on the staging URL). Places that need
 * an absolute URL (og:image, JSON-LD, sitemap, emails, feeds) make it absolute themselves (seo/metadata absoluteUrl).
 */
export const publicFileUrl = (id: string) => `/api/v1/files/${id}`;

/**
 * The URL each upload should be shown with (review M1 R2): the public UPL-09 URL only while that route would serve it
 * (public file, attached, owner public); otherwise the authorised UPL-05 path, so drafts, pending / rejected products,
 * open revisions and non-public companies still render for the people allowed to see them.
 */
export async function servingUrls(tx: DbOrTx, ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, string>(unique.map((id) => [id, uploadContentPath(id)]));
  if (unique.length === 0) return out;
  const rows = await tx.fileObject.findMany({ where: { id: { in: unique } }, select: PUBLIC_FILE_SELECT });
  for (const id of await publicFileIds(tx, rows)) out.set(id, publicFileUrl(id));
  return out;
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
    const keys = uploadPermissionsFor(input.purpose, ws.kind);
    if (!keys.length) throw forbidden("purpose_not_allowed", "This upload type isn't available in your current workspace.");
    if (!keys.some((k) => holdsUploadKey(ctx, k, company))) throw forbidden("missing_permission");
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
      // The declared type is what UPL-02 verifies the bytes against (a mismatch is rejected), so binding to it here
      // binds the stored name to the sniffed type (security review M2 M-1).
      originalName: bindFileExtension(input.fileName, input.contentType),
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
  // An XLSX workbook is recognised by its ZIP entry names, including the central directory at the end (whole file).
  const sniffed = sniffContentType(isZip(bytes) ? bytes : bytes.subarray(0, 4096));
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
  // BR-PRD-04 (spec 05 §6): product images are 1:1 or 4:3 and at least 800 px on the shortest side.
  if (issues.length === 0 && reencoded && f.purpose === "product_image") {
    let size: { width: number; height: number };
    try {
      size = await imageSize(bytes);
    } catch (e) {
      if (!(e instanceof ImageDecodeError)) throw e;
      size = { width: 0, height: 0 };
    }
    const issue = productImageDimensionIssue(size.width, size.height);
    if (issue) issues.push({ path: "file", ...issue });
  }
  const actor = uploadActor(ctx);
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
  // T4-F7: WebP renditions (320/640/1200) of public images for UPL-09 `?w=`. Only the request that made the file
  // `ready` writes them; a failure is logged and leaves the original as the served file (never fails the upload).
  if (reencoded && hasRenditions(updated)) await generateRenditions(storage, refOf(updated), bytes);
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

/**
 * UPL-05: authorization, audit for private purposes, then a redirect to a short-lived URL. Every failed check is 404
 * (ADR-009 item 8). The audit row carries how the read was granted (`via`) and the attached entity type (item 6).
 */
export async function uploadContentLocation(ctx: SessionContext, id: string, meta: Meta): Promise<string> {
  let f = await db().fileObject.findFirst({ where: { id, ...ownershipWhere(ctx) } });
  let via: UploadReadVia | null = f ? (f.ownerId === ctx.user.id ? "owner" : "company") : null;
  if (!f) {
    const candidate = await db().fileObject.findFirst({ where: { id, deletedAt: null, attachedId: { not: null } } });
    const entityVia = candidate ? await attachedEntityReadVia(ctx, candidate) : null;
    if (candidate && entityVia) {
      f = candidate;
      via = entityVia;
    }
  }
  if (!f || !via) throw notFound("Upload");
  if (f.status === "pending") throw notFound("Upload");
  if (AUDITED_DOWNLOAD_PURPOSES.includes(f.purpose as UploadPurpose) || f.visibility === "private") {
    const actor = uploadActor(ctx);
    await writeAudit(db(), {
      actor,
      action: "upload.accessed",
      entityType: "Upload",
      entityId: f.id,
      metadata: auditMetadata(actor, { purpose: f.purpose, via, attachedType: f.attachedType }),
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }
  return driverByName(f.driver).downloadUrl(refOf(f), DOWNLOAD_URL_TTL_MS, downloadFileName(f), dispositionFor(f.mime));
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
      actor: uploadActor(ctx),
      action: "upload.deleted",
      entityType: "Upload",
      entityId: f.id,
      before: { status: f.status, purpose: f.purpose },
      after: { deleted: true },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  });
  const storage = driverByName(f.driver);
  await storage.remove(refOf(f)).catch((e: unknown) => console.error("upload storage delete failed", f.id, e));
  // T4-F7: the renditions go with the original (UPL-06 delete; a replaced image is detached, then deleted here).
  if (hasRenditions(f)) await removeRenditions(storage, refOf(f));
}

/**
 * Public-file route (UPL-09): only attached files whose owner is itself public (review M0 S5, L-1, security L-2
 * follow-up). The owner test is the single BR-DISC-05 predicate (ADR-006 §9, CTO decision D11a). `publicFileIds` is
 * the one decision, shared by UPL-09 and by every DTO that chooses between the public URL and the authorised UPL-05
 * path (`servingUrls`), so a URL shown publicly is always one UPL-09 serves.
 */
export async function findPublicFile(id: string): Promise<FileRow | null> {
  const f = await db().fileObject.findFirst({ where: { id, deletedAt: null, status: "attached" } });
  if (!f) return null;
  return (await publicFileIds(db(), [f])).has(f.id) ? f : null;
}

export const PUBLIC_FILE_SELECT = {
  id: true,
  visibility: true,
  status: true,
  deletedAt: true,
  purpose: true,
  attachedType: true,
  attachedId: true,
} as const satisfies Prisma.FileObjectSelect;
export type PublicFileCandidate = Prisma.FileObjectGetPayload<{ select: typeof PUBLIC_FILE_SELECT }>;

/** Supplier profile media (BR-DISC-14): shown for a reachable but not listable profile only with the flag on. */
const PROFILE_MEDIA_PURPOSES: readonly string[] = ["company_logo", "company_cover", "company_photo"];
/** Document kinds UPL-09 may serve per owner (BR-FILE-07; `certification` additionally needs BR-FILE-09's flag). */
const PUBLIC_DOCUMENT_KINDS: Record<string, readonly string[]> = {
  supplier_company: ["catalog", "brochure", "certification"],
  product: ["spec_sheet", "test_report", "certification"],
};
const OWNER_ATTACH_TYPE: Record<string, string> = { supplier_company: "SupplierCompany", product: "Product" };

/**
 * Which of `files` UPL-09 serves (ADR-004; BR-DISC-05; scope §5 C6; BR-FILE-07/09; BR-DISC-14). A file must be
 * attached and not deleted, then:
 * - a file referenced by `documents` rows (catalogs, brochures, spec sheets, test reports, certificates, and every
 *   private kind) is served only through a live row with `visibility = public` of a public kind for its owner type,
 *   attached to that same owner, whose owner is public (product: BR-DISC-05; supplier: listable). `certification`
 *   only while FF_PUBLIC_CERTIFICATE_DOWNLOAD is on. Private kinds (trade licence, TIN/BIN, ERC, IRC, ownership,
 *   factory evidence, audit report, bank certificate, order and shipment documents) never match.
 * - any other file needs `visibility = public` and a public owner: Product (BR-DISC-05), SupplierCompany (listable;
 *   logo / cover / photos of a reachable but not listable profile only while FF_UNVERIFIED_PROFILE_MEDIA is on) or
 *   Category (active + public with every ancestor). Open revisions, appeals, messages and other owners never.
 * Batched: one query per owner type plus the category facts, whatever the number of files.
 */
export async function publicFileIds(client: DbOrTx, files: readonly PublicFileCandidate[]): Promise<Set<string>> {
  const out = new Set<string>();
  const live = files.filter((f) => f.deletedAt === null && f.status === "attached" && f.attachedId !== null);
  if (live.length === 0) return out;
  const docs = await client.document.findMany({
    where: { fileObjectId: { in: live.map((f) => f.id) } },
    select: { fileObjectId: true, ownerType: true, ownerId: true, kind: true, visibility: true, deletedAt: true },
  });
  const docsByFile = new Map<string, typeof docs>();
  for (const d of docs) {
    const list = docsByFile.get(d.fileObjectId!) ?? [];
    list.push(d);
    docsByFile.set(d.fileObjectId!, list);
  }
  const productIds = new Set<string>();
  const supplierIds = new Set<string>();
  const categoryIds = new Set<string>();
  for (const f of live) {
    if (f.attachedType === "Product") productIds.add(f.attachedId!);
    if (f.attachedType === "SupplierCompany") supplierIds.add(f.attachedId!);
    if (f.attachedType === "Category") categoryIds.add(f.attachedId!);
  }
  const [flags, ctx, products, suppliers, categories] = await Promise.all([
    getFlags(),
    loadVisibility(client),
    productIds.size
      ? client.product.findMany({
          where: { id: { in: [...productIds] } },
          select: {
            id: true,
            status: true,
            archivedAt: true,
            deletedAt: true,
            categoryId: true,
            supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
          },
        })
      : [],
    supplierIds.size
      ? client.supplierCompany.findMany({
          where: { id: { in: [...supplierIds] } },
          select: { id: true, status: true, verificationLevel: true, deletedAt: true },
        })
      : [],
    categoryIds.size ? client.category.findMany({ where: { id: { in: [...categoryIds] } }, select: { id: true } }) : [],
  ]);
  const knownCategories = new Set(categories.map((c) => c.id));
  const productPublic = new Map(products.map((p) => [p.id, isProductPublic(p, p.supplier, ctx)]));
  const supplierById = new Map(suppliers.map((s) => [s.id, s]));
  const ownerPublic = (type: string, id: string) =>
    type === "Product"
      ? productPublic.get(id) === true
      : type === "SupplierCompany"
        ? !!supplierById.get(id) && isSupplierListable(supplierById.get(id)!)
        : type === "Category"
          ? knownCategories.has(id) && isCategoryIdPublic(id, ctx)
          : false;

  for (const f of live) {
    const type = f.attachedType ?? "";
    const owner = f.attachedId!;
    const fileDocs = docsByFile.get(f.id);
    if (fileDocs) {
      const served = fileDocs.some(
        (d) =>
          d.deletedAt === null &&
          d.visibility === "public" &&
          OWNER_ATTACH_TYPE[d.ownerType] === type &&
          d.ownerId === owner &&
          (PUBLIC_DOCUMENT_KINDS[d.ownerType] ?? []).includes(d.kind) &&
          (d.kind !== "certification" || flags.FF_PUBLIC_CERTIFICATE_DOWNLOAD) &&
          ownerPublic(type, owner),
      );
      if (served) out.add(f.id);
      continue;
    }
    if (f.visibility !== "public") continue;
    if (ownerPublic(type, owner)) {
      out.add(f.id);
      continue;
    }
    if (
      type === "SupplierCompany" &&
      flags.FF_UNVERIFIED_PROFILE_MEDIA &&
      PROFILE_MEDIA_PURPOSES.includes(f.purpose ?? "") &&
      supplierById.has(owner) &&
      isSupplierProfileReachable(supplierById.get(owner)!)
    ) {
      out.add(f.id);
    }
  }
  return out;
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
