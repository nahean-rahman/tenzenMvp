// MOD-01..09 (WF-063 queue, WF-064 detail, WF-043 appeals) and PRD-16 (supplier appeal). Spec 06 §6, 08 §F;
// BR-PRD-01, 03, 09, 11, 12, 16; BR-NOT-11 (decisions notify the supplier: in-app + e-mail); BR-PRD-19 appeals
// (FF_MODERATION_APPEALS, D-10) and BR-PRD-21 queue priority (FF_MODERATION_PRIORITY, off).
// Staff endpoints are cross-tenant (role check only); every decision goes through transition() on the product, the
// revision or the appeal, so a repeated or stale decision is 409 invalid_state_transition.
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  can,
  type ProductStatus,
  type appealCreateSchema,
  type appealDecisionSchema,
  type featuredRequestSchema,
  type moderationApproveSchema,
  type moderationChangesSchema,
  type moderationQueueQuerySchema,
  type moderationRejectSchema,
  type reassignCategorySchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { now } from "../clock";
import { bumpVersion } from "../concurrency";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, notFound, validationFailed } from "../http/errors";
import { canonicalJson } from "../http/idempotency";
import type { SessionContext } from "../session";
import { flagHitDto, hitsForProduct } from "./flag-rules";
import { offsetCursor, readOffset } from "./paging";
import {
  assertSupplierMaySubmit,
  categoryPath,
  productFileUrls,
  releaseRevisionFiles,
  loadOwned,
  openRevision,
  productActor,
  productDocs,
  productDto,
  productHistory,
  productInclude,
  reload,
  setStatus,
  stateFromRow,
  stateFromSnapshot,
  supplierOf,
  writeState,
  type ProductRow,
  type ProductState,
} from "./products";
import { flushEmails, notifySupplier, type PendingEmail } from "./supplier-notify";
import { servingUrls } from "./uploads";
import { containsText } from "./like";

const HOUR_MS = 3_600_000;
const APPEAL_ATTACH_TYPE = "ModerationAppeal";
const REASON_LABELS: Record<string, string> = {
  prohibited_item: "Prohibited item",
  misleading_claims: "Misleading claims",
  insufficient_images: "Insufficient images",
  wrong_category: "Wrong category",
  missing_specs: "Missing specs",
  price_unrealistic: "Price unrealistic",
  duplicate: "Duplicate",
  ip_concern: "IP concern",
};
const APPEAL_STATUS_API = { submitted: "open", approved: "overturned", rejected: "upheld" } as const;
const APPEAL_STATUS_DB = { open: "submitted", overturned: "approved", upheld: "rejected" } as const;

const supplierLink = (publicId: string) => `/supplier/products/${publicId}`;

async function loadAny(tx: DbOrTx, publicId: string): Promise<ProductRow> {
  const p = await tx.product.findFirst({ where: { publicId, deletedAt: null }, include: productInclude });
  if (!p) throw notFound("Product");
  return p;
}

async function openAppeal(tx: DbOrTx, productId: string) {
  return tx.moderationAppeal.findFirst({ where: { productId, status: "submitted" }, orderBy: { submittedAt: "desc" } });
}

function supplierName(s: { legalName: string; brandName: string | null }) {
  return s.brandName ?? s.legalName;
}

// ---- MOD-01 -------------------------------------------------------------------------------------------------------

interface QueueEntry {
  p: Prisma.ProductGetPayload<{ include: typeof queueInclude }>;
  kind: "new" | "edit" | "appeal";
  submittedAt: Date;
}
const queueInclude = {
  supplier: { select: { publicId: true, legalName: true, brandName: true, verificationLevel: true } },
  category: { select: { id: true, name: true } },
  images: { orderBy: { position: "asc" as const }, take: 1 },
};

export async function listModerationQueue(q: z.infer<typeof moderationQueueQuerySchema>) {
  const flags = await getFlags();
  if (q.sort === "priority" && !flags.FF_MODERATION_PRIORITY) {
    throw validationFailed([{ path: "sort", code: "not_available", message: "Priority sort is not available." }]);
  }
  const sort = q.sort ?? (flags.FF_MODERATION_PRIORITY ? "priority" : "oldest");
  const tx = db();
  const filters: Prisma.ProductWhereInput = {
    deletedAt: null,
    ...(q.categoryId ? { categoryId: q.categoryId } : {}),
    ...(q.supplierId ? { supplier: { publicId: q.supplierId } } : {}),
    ...(q.q ? { OR: [{ name: containsText(q.q) }, { publicId: q.q.toUpperCase() }] } : {}),
    ...(q.flagged === true ? { flagHits: { some: { status: "open" } } } : q.flagged === false ? { flagHits: { none: { status: "open" } } } : {}),
  };
  const [pending, edits] = await Promise.all([
    q.kind === "edit" ? Promise.resolve([]) : tx.product.findMany({ where: { ...filters, status: "pending_review" }, include: queueInclude }),
    q.kind === "new"
      ? Promise.resolve([])
      : tx.product.findMany({ where: { ...filters, status: "approved", revisions: { some: { status: "pending_review" } } }, include: queueInclude }),
  ]);
  const [submits, appeals, revs] = await Promise.all([
    tx.auditLog.groupBy({
      by: ["entityId"],
      where: { entityType: "Product", action: "product.submitted", entityId: { in: pending.map((p) => p.id) } },
      _max: { createdAt: true },
    }),
    tx.moderationAppeal.findMany({ where: { productId: { in: pending.map((p) => p.id) }, status: "submitted" }, select: { productId: true, submittedAt: true } }),
    tx.productRevision.findMany({ where: { productId: { in: edits.map((p) => p.id) }, status: "pending_review" }, select: { productId: true, submittedAt: true, createdAt: true } }),
  ]);
  const submittedAt = new Map(submits.map((s) => [s.entityId, s._max.createdAt]));
  const appealAt = new Map(appeals.map((a) => [a.productId, a.submittedAt]));
  const revAt = new Map(revs.map((r) => [r.productId, r.submittedAt ?? r.createdAt]));
  const entries: QueueEntry[] = [
    ...pending.map((p) => {
      const appeal = appealAt.get(p.id);
      return {
        p,
        kind: appeal && flags.FF_MODERATION_APPEALS ? ("appeal" as const) : ("new" as const),
        submittedAt: appeal ?? submittedAt.get(p.id) ?? p.updatedAt,
      };
    }),
    ...edits.map((p) => ({ p, kind: "edit" as const, submittedAt: revAt.get(p.id) ?? p.updatedAt })),
  ];
  const hits = await tx.flagHit.findMany({
    where: { productId: { in: entries.map((e) => e.p.id) }, status: "open" },
    include: { product: { select: { publicId: true } }, supplier: { select: { publicId: true } }, resolvedBy: { select: { id: true, name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const hitsBy = new Map<string, typeof hits>();
  for (const h of hits) hitsBy.set(h.productId!, [...(hitsBy.get(h.productId!) ?? []), h]);
  const priorityOf = (id: string) => ((hitsBy.get(id) ?? []).some((h) => h.severity === "high") ? "high" : "normal");
  entries.sort((a, b) => {
    if (sort === "priority") {
      const pa = priorityOf(a.p.id) === "high" ? 0 : 1;
      const pb = priorityOf(b.p.id) === "high" ? 0 : 1;
      if (pa !== pb) return pa - pb;
    }
    const d = a.submittedAt.getTime() - b.submittedAt.getTime();
    return (sort === "newest" ? -d : d) || a.p.id.localeCompare(b.p.id);
  });
  const offset = readOffset(q.cursor);
  const page = entries.slice(offset, offset + q.limit);
  const t = now().getTime();
  const thumbs = await productFileUrls(db(), page.flatMap((e) => (e.p.images[0]?.fileObjectId ? [e.p.images[0].fileObjectId] : [])));
  return {
    items: page.map((e) => ({
      productId: e.p.publicId,
      name: e.p.name,
      supplier: { id: e.p.supplier.publicId, name: supplierName(e.p.supplier), verificationLevel: e.p.supplier.verificationLevel },
      category: { id: e.p.category.id, name: e.p.category.name },
      kind: e.kind,
      ...(flags.FF_MODERATION_PRIORITY ? { priority: priorityOf(e.p.id) } : {}),
      submittedAt: e.submittedAt.toISOString(),
      ageHours: Math.max(0, Math.floor((t - e.submittedAt.getTime()) / HOUR_MS)),
      thumbnailUrl: e.p.images[0]?.fileObjectId ? (thumbs.get(e.p.images[0].fileObjectId) ?? null) : null,
      flags: (hitsBy.get(e.p.id) ?? []).map(flagHitDto),
    })),
    nextCursor: offset + q.limit < entries.length ? offsetCursor(offset + q.limit) : null,
  };
}

// ---- MOD-02 -------------------------------------------------------------------------------------------------------

const DIFF_FIELDS: (keyof ProductState)[] = [
  "name",
  "categoryId",
  "description",
  "keywords",
  "hsCode",
  "images",
  "videoUrl",
  "documents",
  "attributes",
  "customSpecs",
  "materials",
  "certifications",
  "currency",
  "priceType",
  "priceMin",
  "priceMax",
  "priceTiers",
  "moq",
  "unit",
  "availableQty",
  "monthlyCapacity",
  "leadTimeDays",
  "leadTimeTiers",
  "packaging",
  "exportMarkets",
  "portOfLoading",
  "incoterms",
  "samplePolicy",
];

function diffOf(before: ProductState, after: ProductState) {
  // Canonical JSON: jsonb snapshots come back with their object keys reordered.
  return DIFF_FIELDS.filter((f) => canonicalJson(before[f]) !== canonicalJson(after[f])).map((f) => ({
    field: f,
    before: before[f],
    after: after[f],
  }));
}

export async function moderationDetail(tx: DbOrTx, ctx: SessionContext, publicId: string) {
  const p = await loadAny(tx, publicId);
  const live = stateFromRow(p, await productDocs(tx, p.id));
  const rev = p.status === "approved" ? await openRevision(tx, p.id) : null;
  const edit = rev?.status === "pending_review";
  const appeal = p.status === "pending_review" ? await openAppeal(tx, p.id) : null;
  const submittedState = edit ? stateFromSnapshot(rev!.snapshot, live) : live;
  const [liveDto, submitted, flags, history, supplier] = await Promise.all([
    edit ? productDto(tx, p, live, { revision: rev }) : Promise.resolve(null),
    productDto(tx, p, submittedState, { revision: rev }),
    hitsForProduct(tx, p.id),
    productHistory(tx, p.publicId, { staffNames: true, limit: 50 }),
    tx.supplierCompany.findUniqueOrThrow({
      where: { id: p.supplierId },
      select: { publicId: true, legalName: true, brandName: true, verificationLevel: true, status: true },
    }),
  ]);
  const decide = can(ctx.principal, "admin.moderation.decide");
  const reviewable = (p.status === "pending_review" && !appeal) || edit;
  const allowedActions: string[] = [];
  if (decide) {
    if (reviewable) allowedActions.push("approve", "reject", "request_changes");
    if (p.status !== "archived") allowedActions.push("reassign_category");
    if (p.status === "approved") allowedActions.push("feature");
  }
  return {
    kind: edit ? ("edit" as const) : ("new" as const),
    live: liveDto,
    submitted,
    diff: edit ? diffOf(live, submittedState) : [],
    flags,
    history: history.items,
    supplier: { id: supplier.publicId, name: supplierName(supplier), verificationLevel: supplier.verificationLevel, status: supplier.status },
    allowedActions,
  };
}

export async function getModerationItem(ctx: SessionContext, publicId: string) {
  return moderationDetail(db(), ctx, publicId);
}

// ---- MOD-03..05 ---------------------------------------------------------------------------------------------------

type Decision =
  | { kind: "approve"; note?: string }
  | { kind: "reject"; reasonCode: string; note: string }
  | { kind: "request_changes"; fieldComments: Record<string, string>; note?: string };

const DECISION_TO: Record<Decision["kind"], "approved" | "rejected" | "changes_requested"> = {
  approve: "approved",
  reject: "rejected",
  request_changes: "changes_requested",
};

function decisionAfter(d: Decision) {
  return d.kind === "approve"
    ? { note: d.note ?? null }
    : d.kind === "reject"
      ? { reasonCode: d.reasonCode, note: d.note }
      : { fieldComments: d.fieldComments, note: d.note ?? null };
}

function noticeFor(d: Decision, p: { name: string; publicId: string }, edit: boolean) {
  if (d.kind === "approve") {
    return {
      type: edit ? "product.revision_approved" : "product.approved",
      title: edit ? `Changes approved: ${p.name}` : `Product approved: ${p.name}`,
      body: edit ? `Your changes to ${p.publicId} are now live.` : `${p.publicId} is now live on Tenzen.shop.`,
    };
  }
  if (d.kind === "reject") {
    return {
      type: edit ? "product.revision_rejected" : "product.rejected",
      title: edit ? `Changes not approved: ${p.name}` : `Product rejected: ${p.name}`,
      body: `${REASON_LABELS[d.reasonCode] ?? d.reasonCode}: ${d.note}`,
    };
  }
  return {
    type: edit ? "product.revision_changes_requested" : "product.changes_requested",
    title: `Changes requested: ${p.name}`,
    body: `Our moderators asked for changes to ${Object.keys(d.fieldComments).length} field(s) of ${p.publicId}.`,
  };
}

/** Applies an approved revision snapshot to the live product (images, documents and columns). */
async function applySnapshot(tx: DbOrTx, p: ProductRow, s: ProductState, userId: string): Promise<void> {
  await writeState(tx, p.id, s, userId);
}

async function decide(ctx: SessionContext, publicId: string, d: Decision, meta: RequestMeta) {
  const emails: PendingEmail[] = [];
  const result = await db().$transaction(async (tx) => {
    const p = await loadAny(tx, publicId);
    const actor = actorOf(ctx);
    const to = DECISION_TO[d.kind];
    const rev = p.status === "approved" ? await openRevision(tx, p.id) : null;
    const edit = rev?.status === "pending_review";
    if (edit) {
      await transition(tx, {
        entity: "product_revision",
        entityId: rev!.id,
        entityPublicId: p.publicId,
        from: "pending_review",
        to,
        action: d.kind,
        actor,
        after: { revisionNo: rev!.revisionNo, ...decisionAfter(d) },
        meta,
      });
      const r = await tx.productRevision.updateMany({
        where: { id: rev!.id, status: "pending_review" },
        data: {
          status: to,
          reviewedAt: now(),
          reviewedById: ctx.user.id,
          reasonCode: d.kind === "reject" ? d.reasonCode : null,
          comments: d.kind === "request_changes" ? d.fieldComments : d.kind === "reject" ? { note: d.note } : Prisma.DbNull,
        },
      });
      if (r.count !== 1) throw conflict("invalid_state_transition", "This revision was already decided.", { currentStatus: "decided" });
      if (d.kind === "approve") {
        const live = stateFromRow(p, await productDocs(tx, p.id));
        await applySnapshot(tx, p, stateFromSnapshot(rev!.snapshot, live), ctx.user.id);
      }
      // Security M-1: approval moved the revision's files onto the product (applySnapshot → attachFiles); a rejection
      // releases them. Files of a "changes requested" revision stay on it for the supplier's next edit.
      if (d.kind !== "request_changes") await releaseRevisionFiles(tx, rev!.id);
      await tx.product.update({ where: { id: p.id }, data: bumpVersion });
    } else {
      if (p.status === "pending_review" && (await openAppeal(tx, p.id))) {
        throw conflict("appeal_pending", "This product has an open appeal. Decide the appeal instead.", {
          currentStatus: p.status,
          attemptedAction: d.kind,
        });
      }
      await transition(tx, {
        entity: "product",
        entityId: p.id,
        entityPublicId: p.publicId,
        from: p.status,
        to,
        action: d.kind,
        actor,
        after: decisionAfter(d),
        meta,
      });
      await setStatus(tx, p, { status: to, ...(to === "approved" ? { publishedAt: p.publishedAt ?? now() } : {}) });
    }
    emails.push(
      ...(await notifySupplier(tx, {
        supplierId: p.supplierId,
        ...noticeFor(d, p, edit),
        link: supplierLink(p.publicId),
        data: { productId: p.publicId, decision: to },
        alsoUserId: edit ? rev!.submittedById : null,
      })),
    );
    return moderationDetail(tx, ctx, p.publicId);
  });
  await flushEmails(emails);
  return result;
}

export const approveProduct = (ctx: SessionContext, id: string, b: z.infer<typeof moderationApproveSchema>, meta: RequestMeta) =>
  decide(ctx, id, { kind: "approve", note: b.note }, meta);
export const rejectProduct = (ctx: SessionContext, id: string, b: z.infer<typeof moderationRejectSchema>, meta: RequestMeta) =>
  decide(ctx, id, { kind: "reject", reasonCode: b.reasonCode, note: b.note }, meta);
export const requestProductChanges = (ctx: SessionContext, id: string, b: z.infer<typeof moderationChangesSchema>, meta: RequestMeta) =>
  decide(ctx, id, { kind: "request_changes", fieldComments: b.fieldComments, note: b.note }, meta);

// ---- MOD-06 / MOD-07 ----------------------------------------------------------------------------------------------

export async function reassignProductCategory(ctx: SessionContext, publicId: string, b: z.infer<typeof reassignCategorySchema>, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    const p = await loadAny(tx, publicId);
    if (p.version !== b.version) {
      throw conflict("stale_version", "This product was updated by someone else. Reload to see the changes.", { currentVersion: p.version });
    }
    const c = await tx.category.findUnique({ where: { id: b.categoryId }, select: { id: true, status: true } });
    if (!c) throw validationFailed([{ path: "categoryId", code: "invalid_category", message: "Pick an existing category." }]);
    if (c.status !== "active") {
      throw conflict("invalid_state_transition", "Archived categories can't take products.", { currentStatus: c.status, attemptedAction: "reassign_category" });
    }
    const r = await tx.product.updateMany({ where: { id: p.id, version: b.version }, data: { categoryId: c.id, ...bumpVersion } });
    if (r.count !== 1) {
      const cur = await tx.product.findUniqueOrThrow({ where: { id: p.id }, select: { version: true } });
      throw conflict("stale_version", "This product was updated by someone else. Reload to see the changes.", { currentVersion: cur.version });
    }
    // A pending revision follows the moderator's category so approving it does not undo the reassignment.
    const rev = p.status === "approved" ? await openRevision(tx, p.id) : null;
    if (rev) {
      const snap = { ...((rev.snapshot ?? {}) as Record<string, unknown>), categoryId: c.id };
      await tx.productRevision.update({ where: { id: rev.id }, data: { snapshot: snap as Prisma.InputJsonValue } });
    }
    const [before, after] = await Promise.all([categoryPath(tx, p.categoryId), categoryPath(tx, c.id)]);
    await audit(tx, {
      actor: actorOf(ctx),
      action: "product.category_reassigned",
      entityType: "Product",
      entityId: p.id,
      entityPublicId: p.publicId,
      before: { categoryId: p.categoryId, category: before.path.join(" > ") },
      after: { categoryId: c.id, category: after.path.join(" > "), note: b.note ?? null },
      meta,
    });
    return moderationDetail(tx, ctx, p.publicId);
  });
}

export async function setProductFeatured(ctx: SessionContext, publicId: string, b: z.infer<typeof featuredRequestSchema>, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    const p = await loadAny(tx, publicId);
    if (p.status !== "approved") {
      throw conflict("invalid_state_transition", "Only live products can be featured.", { currentStatus: p.status, attemptedAction: "feature" });
    }
    if (p.featured !== b.featured) {
      const r = await tx.product.updateMany({ where: { id: p.id, status: "approved" }, data: { featured: b.featured, ...bumpVersion } });
      if (r.count !== 1) throw conflict("invalid_state_transition", "This product changed. Reload and try again.");
      await audit(tx, {
        actor: actorOf(ctx),
        action: "product.featured_changed",
        entityType: "Product",
        entityId: p.id,
        entityPublicId: p.publicId,
        before: { featured: p.featured },
        after: { featured: b.featured },
        meta,
      });
    }
    return moderationDetail(tx, ctx, p.publicId);
  });
}

// ---- appeals (PRD-16, MOD-08, MOD-09; FF_MODERATION_APPEALS) -------------------------------------------------------

type AppealRow = Prisma.ModerationAppealGetPayload<{
  include: { product: { select: { publicId: true; name: true } }; supplier: { select: { publicId: true; legalName: true; brandName: true } } };
}>;
const appealInclude = {
  product: { select: { publicId: true, name: true } },
  supplier: { select: { publicId: true, legalName: true, brandName: true } },
} as const;

async function originalReason(tx: DbOrTx, a: AppealRow): Promise<string | null> {
  const row = await tx.auditLog.findFirst({
    where: { entityPublicId: a.product.publicId, action: "product.rejected", createdAt: { lte: a.submittedAt } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return ((row?.after ?? {}) as { reasonCode?: string }).reasonCode ?? null;
}

/** Review M1 S3: the files sent with an appeal (authorised UPL-05 URLs; moderators and the supplier may read them). */
async function appealAttachments(tx: DbOrTx, a: AppealRow) {
  if (!a.attachmentFileIds.length) return [];
  const [rows, urls] = await Promise.all([
    tx.fileObject.findMany({
      where: { id: { in: a.attachmentFileIds }, deletedAt: null },
      select: { id: true, originalName: true, mime: true, sizeBytes: true },
    }),
    servingUrls(tx, a.attachmentFileIds),
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return a.attachmentFileIds.flatMap((id) => {
    const f = byId.get(id);
    return f ? [{ uploadId: f.id, fileName: f.originalName ?? "file", contentType: f.mime, sizeBytes: f.sizeBytes, url: urls.get(f.id)! }] : [];
  });
}

async function appealDto(tx: DbOrTx, a: AppealRow) {
  return {
    id: a.id,
    product: { id: a.product.publicId, name: a.product.name },
    supplier: { id: a.supplier.publicId, name: supplierName(a.supplier) },
    status: APPEAL_STATUS_API[a.status],
    message: a.reason,
    originalReason: await originalReason(tx, a),
    attachments: await appealAttachments(tx, a),
    decisionNote: a.decisionNote,
    createdAt: a.createdAt.toISOString(),
    decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
  };
}

/** "Within 2 business days" (BR-PRD-19, proposed): skips Saturday and Sunday. */
function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(from.getTime());
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}

export async function createAppeal(ctx: SessionContext, publicId: string, b: z.infer<typeof appealCreateSchema>, meta: RequestMeta) {
  const m = supplierOf(ctx);
  return db().$transaction(async (tx) => {
    const p = await loadOwned(tx, ctx, publicId);
    // Review M1 S4: a suspended (or, with FF_UNVERIFIED_SUPPLIER_LISTING off, unverified) supplier can't appeal, as it
    // can't submit: an overturn would otherwise publish its product.
    await assertSupplierMaySubmit(tx, p.supplierId);
    if (await openAppeal(tx, p.id)) {
      throw conflict("appeal_open", "An appeal for this product is already open.", { currentStatus: p.status, attemptedAction: "appeal" });
    }
    const ids = [...new Set(b.uploadIds ?? [])];
    if (ids.length) {
      const n = await tx.fileObject.count({
        where: {
          id: { in: ids },
          deletedAt: null,
          status: { in: ["ready", "attached"] },
          purpose: { in: ["product_document", "product_image"] },
          OR: [{ ownerId: ctx.user.id }, { companyKind: "supplier", companyId: m.companyId }],
        },
      });
      if (n !== ids.length) {
        throw validationFailed([{ path: "uploadIds", code: "invalid_upload", message: "Upload the file again and use the new upload." }]);
      }
    }
    const actor = productActor(ctx);
    // Rejected → Pending Review "Appeal submitted" (D-10); anything else is 409 invalid_state_transition.
    await transition(tx, {
      entity: "product",
      entityId: p.id,
      entityPublicId: p.publicId,
      from: p.status,
      to: "pending_review",
      action: "appeal",
      actor,
      metadata: { appeal: true },
      meta,
    });
    await setStatus(tx, p, { status: "pending_review" });
    const at = now();
    const a = await tx.moderationAppeal.create({
      data: {
        productId: p.id,
        supplierId: p.supplierId,
        reason: b.message,
        attachmentFileIds: ids,
        submittedById: ctx.user.id,
        submittedAt: at,
        decisionDueAt: addBusinessDays(at, 2),
      },
      include: appealInclude,
    });
    // Review M1 S3: unattached files belong to the appeal from now on (UPL-05 for moderators and the supplier); files
    // already on one of the supplier's products stay there and are readable through the product.
    if (ids.length) {
      await tx.fileObject.updateMany({
        where: { id: { in: ids }, attachedId: null },
        data: { attachedType: APPEAL_ATTACH_TYPE, attachedId: a.id, status: "attached" },
      });
    }
    await audit(tx, {
      actor,
      action: "moderation_appeal.created",
      entityType: "ModerationAppeal",
      entityId: a.id,
      entityPublicId: p.publicId,
      after: { status: "submitted", attachments: ids.length },
      meta,
    });
    return appealDto(tx, a);
  });
}

export async function listAppeals(q: { status?: "open" | "upheld" | "overturned"; cursor?: string; limit: number }) {
  const offset = readOffset(q.cursor);
  const tx = db();
  const rows = await tx.moderationAppeal.findMany({
    where: q.status ? { status: APPEAL_STATUS_DB[q.status] } : {},
    include: appealInclude,
    orderBy: [{ submittedAt: q.status === "open" ? "asc" : "desc" }, { id: "asc" }],
    skip: offset,
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  return {
    items: await Promise.all(page.map((a) => appealDto(tx, a))),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

export async function decideAppeal(ctx: SessionContext, appealId: string, b: z.infer<typeof appealDecisionSchema>, meta: RequestMeta) {
  const emails: PendingEmail[] = [];
  const result = await db().$transaction(async (tx) => {
    const a = await tx.moderationAppeal.findUnique({ where: { id: appealId }, include: appealInclude });
    if (!a) throw notFound("Appeal");
    const p = await reload(tx, a.productId);
    const actor = actorOf(ctx);
    const overturn = b.decision === "overturn";
    await transition(tx, {
      entity: "moderation_appeal",
      entityId: a.id,
      entityPublicId: a.product.publicId,
      from: a.status,
      to: overturn ? "approved" : "rejected",
      action: b.decision,
      actor,
      after: { decision: b.decision, note: b.note },
      meta,
    });
    const reason = await originalReason(tx, a);
    // Overturn puts the product live; uphold keeps the original rejection (same reason code).
    const to: ProductStatus = overturn ? "approved" : "rejected";
    await transition(tx, {
      entity: "product",
      entityId: p.id,
      entityPublicId: p.publicId,
      from: p.status,
      to,
      action: overturn ? "approve" : "reject",
      actor,
      after: overturn ? { note: b.note } : { reasonCode: reason, note: b.note },
      metadata: { appealId: a.id },
      meta,
    });
    const r = await tx.moderationAppeal.updateMany({
      where: { id: a.id, status: "submitted" },
      data: { status: overturn ? "approved" : "rejected", decidedAt: now(), decidedById: ctx.user.id, decisionNote: b.note, decisionReasonCode: overturn ? null : reason },
    });
    if (r.count !== 1) throw conflict("invalid_state_transition", "This appeal was already decided.", { currentStatus: "decided" });
    await setStatus(tx, p, { status: to, ...(overturn ? { publishedAt: p.publishedAt ?? now() } : {}) });
    emails.push(
      ...(await notifySupplier(tx, {
        supplierId: p.supplierId,
        type: overturn ? "product.appeal_overturned" : "product.appeal_upheld",
        title: overturn ? `Appeal accepted: ${p.name}` : `Appeal not accepted: ${p.name}`,
        body: overturn ? `${p.publicId} is now live on Tenzen.shop.` : b.note,
        link: supplierLink(p.publicId),
        data: { productId: p.publicId, appealId: a.id, decision: b.decision },
        alsoUserId: a.submittedById,
      })),
    );
    return appealDto(tx, await tx.moderationAppeal.findUniqueOrThrow({ where: { id: a.id }, include: appealInclude }));
  });
  await flushEmails(emails);
  return result;
}
