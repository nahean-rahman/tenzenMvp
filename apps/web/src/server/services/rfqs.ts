// Buyer RFQs (T3-12): RFQ-01 create draft, RFQ-02 edit / autosave / extend, RFQ-03 publish, RFQ-04 list (tabs),
// RFQ-05 detail (timeline, actions), RFQ-08 close, RFQ-09 cancel, RFQ-10 delete draft. RFQ-06/07 (responses, compare)
// live in rfq-responses.ts.
//
// Access (buyer side) is plain ownership: the RFQ's `buyer_company_id` is the caller's buyer company and the route has
// checked `buyer.rfqs.view` / `buyer.rfqs.write`; anything else (foreign, soft-deleted, malformed id) is 404. Supplier
// visibility for the BR-NOT-03 `rfq.matching` audience comes from trade-access (ADR-009), never from here.
//
// Every status change (publish, close, cancel) runs through services/trade-state.ts (ADR-008 item 1): one trade
// transaction, the RFQ row locked first (then its quotations), `move()` writing the audit row and the status-guarded
// update. Edits change no status (ADR-008 item 2.2): they lock the row in the same kind of transaction, check the
// ADR-005 `version` and the effective status (a live RFQ past its deadline is expired, item 6) and bump `version`.
import { randomUUID } from "node:crypto";
import type { Prisma } from "@tenzen/db";
import {
  InvalidTransitionError,
  RFQ_LIVE,
  can,
  effectiveRfqStatus,
  rfqIdSchema,
  sanitizeRichText,
  type FlagKey,
  type RfqCreateInput,
  type RfqStatus,
  type RfqUpdateInput,
  type BUYER_RFQ_TABS,
  type RFQ_SORTS,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { now } from "../clock";
import { staleVersion } from "../concurrency";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, forbidden, notFound, validationFailed, type ValidationIssue } from "../http/errors";
import type { SessionContext } from "../session";
import { servedUrls, uploadIdOfPath } from "./catalog/cards";
import { isSupplierListable } from "../catalog/visibility";
import { recordRfqHits } from "./flag-rules";
import { rfqMatchCategoryIds } from "./rfq-matching";
import { offsetCursor, readOffset } from "./paging";
import { suppliersSeeingRfqWhere } from "./trade-access";
import { notifyTrade } from "./trade-notify";
import {
  TRADE_SIDE_EFFECTS,
  applySideEffect,
  lockQuotations,
  lockRfq,
  move,
  runTradeTransaction,
  type LockedRfq,
  type TradeContext,
} from "./trade-state";
import { uploadContentPath } from "./uploads";

/** FileObject.attached_type for RFQ attachments (ADR-009 item 2: `rfq_attachment` → `Rfq`). */
export const RFQ_ATTACH_TYPE = "Rfq";
const RFQ_PURPOSE = "rfq_attachment";
const DAY_MS = 86_400_000;
/** BR-RFQ-04: default quote deadline = publish + 30 days. */
export const RFQ_DEFAULT_DEADLINE_DAYS = 30;

type Flags = Record<FlagKey, boolean>;
type Tab = (typeof BUYER_RFQ_TABS)[number];
type Sort = (typeof RFQ_SORTS)[number];

/** RFQ-02 fields (API names) that FF_RFQ_LIMITS locks once a non-draft quotation exists (BR-RFQ-11, B-06). */
export const RFQ_LOCKABLE_FIELDS = [
  "title",
  "categoryId",
  "description",
  "attachmentUploadIds",
  "sampleRequired",
  "quantity",
  "unit",
  "targetUnitPrice",
  "frequency",
  "destinationCountry",
  "destinationPort",
  "incoterm",
  "requiredBy",
  "shippingMethod",
  "packaging",
  "paymentPreference",
  "visibility",
  "invitedSupplierIds",
  "certificationsRequired",
] as const;

// ---- Caller ---------------------------------------------------------------------------------------------------------

function buyerOf(ctx: SessionContext) {
  const m = ctx.memberships.find((x) => x.companyKind === "buyer");
  if (!m) throw forbidden("missing_permission");
  return m;
}

/** A public RFQ id from the path; anything malformed names no record (404). */
export function rfqParam(value: string | undefined): string {
  const r = rfqIdSchema.safeParse(value);
  if (!r.success) throw notFound("RFQ");
  return r.data;
}

/** The caller's own, non-deleted RFQ (404 otherwise). */
async function ownedRfqId(ctx: SessionContext, publicId: string): Promise<string> {
  const buyer = buyerOf(ctx);
  const row = await db().rfq.findFirst({
    where: { publicId, buyerCompanyId: buyer.companyId, deletedAt: null },
    select: { id: true },
  });
  if (!row) throw notFound("RFQ");
  return row.id;
}

/** Locks the caller's RFQ inside the trade transaction and re-checks ownership under the lock. */
async function lockOwned(t: TradeContext, ctx: SessionContext, rfqId: string): Promise<LockedRfq> {
  const row = await lockRfq(t, rfqId);
  if (row.deletedAt || row.buyerCompanyId !== buyerOf(ctx).companyId) throw notFound("RFQ");
  return row;
}

// ---- Field rules (RfqFields) -------------------------------------------------------------------------------------

/** The stored columns an RFQ input maps to (after validation). */
type RfqData = Prisma.RfqUncheckedUpdateInput;

const invalidUpload = (index: number): ValidationIssue => ({
  path: `attachmentUploadIds.${index}`,
  code: "invalid_upload",
  message: "Attach your own completed PDF, JPG, PNG or WEBP file.",
});
const uploadInUse = () => conflict("upload_in_use", "A file is already attached elsewhere.");

/**
 * RFQ-01/02 category rule (also INQ-08, which pre-fills the converted RFQ's category only while it passes): active; a
 * Hidden category is refused only with FF_CATEGORY_HIDDEN_RULES on (B-52). Returns the issue, or null when selectable.
 */
export async function checkCategory(categoryId: string, flags: Flags): Promise<ValidationIssue | null> {
  const c = await db().category.findUnique({ where: { id: categoryId }, select: { status: true, visibility: true } });
  if (!c || c.status !== "active") {
    return { path: "categoryId", code: "unknown_category", message: "Choose an active category." };
  }
  // BR-CAT-06 (proposed, B-52): a Hidden category is refused only with FF_CATEGORY_HIDDEN_RULES on.
  if (flags.FF_CATEGORY_HIDDEN_RULES && c.visibility === "hidden") {
    return { path: "categoryId", code: "unknown_category", message: "This category is not available for new RFQs." };
  }
  return null;
}

/**
 * Attach-time rules (ADR-009 item 4): every id is already this RFQ's file, or the caller's own `rfq_attachment`
 * upload in `ready`, not attached and not deleted. Returns the ids that still have to be attached.
 */
async function checkUploads(
  ctx: SessionContext,
  ids: readonly string[],
  rfqId: string | null,
  issues: ValidationIssue[],
): Promise<string[]> {
  if (!ids.length) return [];
  const files = await db().fileObject.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, ownerId: true, purpose: true, status: true, deletedAt: true, attachedId: true, attachedType: true },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  const fresh: string[] = [];
  let inUse = false;
  ids.forEach((id, i) => {
    const f = byId.get(id);
    if (!f || f.deletedAt || f.purpose !== RFQ_PURPOSE) return void issues.push(invalidUpload(i));
    if (rfqId && f.attachedType === RFQ_ATTACH_TYPE && f.attachedId === rfqId) return; // already this RFQ's file
    if (f.ownerId !== ctx.user.id) return void issues.push(invalidUpload(i));
    if (f.status === "attached" || f.attachedId) return void (inUse = true);
    if (f.status !== "ready") return void issues.push(invalidUpload(i));
    fresh.push(id);
  });
  if (inUse && !issues.length) throw uploadInUse();
  return fresh;
}

/** Invites (BR-RFQ-03): each a listable supplier (BR-DISC-05, the CATL-05 picker). Returns supplier uuids in order. */
async function checkInvites(publicIds: readonly string[], issues: ValidationIssue[]): Promise<string[]> {
  if (!publicIds.length) return [];
  const rows = await db().supplierCompany.findMany({
    where: { publicId: { in: [...publicIds] } },
    select: { id: true, publicId: true, status: true, verificationLevel: true, deletedAt: true },
  });
  const byPublic = new Map(rows.map((r) => [r.publicId, r]));
  const out: string[] = [];
  publicIds.forEach((pid, i) => {
    const s = byPublic.get(pid);
    if (!s || !isSupplierListable(s)) {
      issues.push({ path: `invitedSupplierIds.${i}`, code: "unavailable", message: "This supplier can't be invited." });
    } else out.push(s.id);
  });
  return out;
}

interface Prepared {
  data: RfqData;
  /** Uploads to attach in the write transaction. */
  attach: string[];
  /** Replacement invite list (supplier uuids), when invites change. */
  invites: string[] | null;
}

type RfqInput = Partial<Omit<RfqUpdateInput, "version">>;

/**
 * Validates the RfqFields of a create / update body against the stored row (`current`, null on create) and maps them
 * to columns. 422 with every field issue at once; 409 `upload_in_use`.
 */
async function prepare(
  ctx: SessionContext,
  input: RfqInput,
  current: { id: string; visibility: string; status: string; deadline: Date | null } | null,
  flags: Flags,
  at: Date,
): Promise<Prepared> {
  const issues: ValidationIssue[] = [];
  const data: RfqData = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = sanitizeRichText(input.description) || null;
  if (input.categoryId !== undefined) {
    if (input.categoryId !== null) {
      const issue = await checkCategory(input.categoryId, flags);
      if (issue) issues.push(issue);
    }
    data.categoryId = input.categoryId;
  }
  if (input.sampleRequired !== undefined) data.sampleRequired = input.sampleRequired;
  if (input.quantity !== undefined) data.quantity = input.quantity;
  if (input.unit !== undefined) data.unit = input.unit;
  if (input.targetUnitPrice !== undefined) {
    if (input.targetUnitPrice === null) data.targetPriceMinor = null;
    else if (input.targetUnitPrice.amountMinor < 0n) {
      issues.push({ path: "targetUnitPrice.amountMinor", code: "too_small", message: "Enter a price of 0 or more." });
    } else {
      data.targetPriceMinor = input.targetUnitPrice.amountMinor;
      data.currency = input.targetUnitPrice.currency;
    }
  }
  if (input.frequency !== undefined) data.frequency = input.frequency;
  if (input.destinationCountry !== undefined) data.destinationCountry = input.destinationCountry;
  if (input.destinationPort !== undefined) data.destinationPort = input.destinationPort || null;
  if (input.incoterm !== undefined) data.incoterm = input.incoterm;
  if (input.requiredBy !== undefined) data.requiredBy = input.requiredBy === null ? null : new Date(`${input.requiredBy}T00:00:00Z`);
  if (input.shippingMethod !== undefined) data.shippingMethod = input.shippingMethod;
  if (input.packaging !== undefined) data.packaging = input.packaging || null;
  if (input.paymentPreference !== undefined) data.paymentPreference = input.paymentPreference;
  if (input.certificationsRequired !== undefined) data.certificationsRequired = input.certificationsRequired;
  if (input.deadline !== undefined) {
    const d = input.deadline === null ? null : new Date(input.deadline);
    const live = current !== null && current.status !== "draft";
    if (d && d.getTime() <= at.getTime()) {
      issues.push({ path: "deadline", code: "in_past", message: "Choose a deadline in the future." });
    } else if (live && d === null) {
      issues.push({ path: "deadline", code: "required", message: "A published RFQ keeps a deadline." });
    } else if (live && d && current.deadline && d.getTime() <= current.deadline.getTime()) {
      // BR-RFQ-10 after publish: the deadline can only be extended.
      issues.push({ path: "deadline", code: "not_extended", message: "Choose a date after the current deadline." });
    }
    data.deadline = d;
  }
  const visibility = input.visibility ?? current?.visibility ?? "all_verified";
  if (input.visibility !== undefined) data.visibility = input.visibility;
  let invites: string[] | null = null;
  if (input.invitedSupplierIds !== undefined) {
    if (visibility !== "invited" && input.invitedSupplierIds.length) {
      issues.push({
        path: "invitedSupplierIds",
        code: "not_invited_visibility",
        message: "Invite suppliers only with “Invite specific suppliers”.",
      });
    } else invites = await checkInvites(input.invitedSupplierIds, issues);
  } else if (input.visibility !== undefined && input.visibility !== "invited" && current?.visibility === "invited") {
    invites = []; // invites only mean something with `invited` (BR-RFQ-03)
  }
  let attach: string[] = [];
  if (input.attachmentUploadIds !== undefined) {
    attach = await checkUploads(ctx, input.attachmentUploadIds, current?.id ?? null, issues);
    data.attachmentFileIds = input.attachmentUploadIds;
  }
  if (issues.length) throw validationFailed(issues);
  return { data, attach, invites };
}

async function attachUploads(tx: Prisma.TransactionClient, ctx: SessionContext, ids: string[], rfqId: string) {
  if (!ids.length) return;
  const r = await tx.fileObject.updateMany({
    where: { id: { in: ids }, ownerId: ctx.user.id, purpose: RFQ_PURPOSE, status: "ready", attachedId: null, deletedAt: null },
    data: { attachedType: RFQ_ATTACH_TYPE, attachedId: rfqId, status: "attached" },
  });
  if (r.count !== ids.length) throw uploadInUse();
}

async function replaceInvites(tx: Prisma.TransactionClient, rfqId: string, supplierIds: string[]) {
  await tx.rfqInvite.deleteMany({ where: { rfqId, supplierId: { notIn: supplierIds } } });
  if (supplierIds.length) {
    await tx.rfqInvite.createMany({
      data: supplierIds.map((supplierId) => ({ id: randomUUID(), rfqId, supplierId })),
      skipDuplicates: true,
    });
  }
}

// ---- DTO --------------------------------------------------------------------------------------------------------

const rfqSelect = {
  id: true,
  publicId: true,
  buyerCompanyId: true,
  status: true,
  title: true,
  description: true,
  categoryId: true,
  category: { select: { id: true, slug: true, name: true } },
  attachmentFileIds: true,
  sampleRequired: true,
  quantity: true,
  unit: true,
  targetPriceMinor: true,
  currency: true,
  frequency: true,
  destinationCountry: true,
  destinationPort: true,
  incoterm: true,
  requiredBy: true,
  shippingMethod: true,
  packaging: true,
  paymentPreference: true,
  certificationsRequired: true,
  visibility: true,
  deadline: true,
  publishedAt: true,
  closedAt: true,
  cancelReason: true,
  removedReason: true,
  sourceInquiry: { select: { publicId: true } },
  awardedQuotationId: true,
  awardedQuotation: { select: { publicId: true } },
  version: true,
  heldAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true } },
  invites: {
    select: {
      supplier: {
        select: {
          publicId: true,
          slug: true,
          legalName: true,
          brandName: true,
          logoUrl: true,
          verificationLevel: true,
          country: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  },
  _count: { select: { quotations: { where: { parentQuotationId: null, status: { not: "draft" } } } } },
} as const satisfies Prisma.RfqSelect;
type RfqRow = Prisma.RfqGetPayload<{ select: typeof rfqSelect }>;

const summarySelect = {
  id: true,
  publicId: true,
  status: true,
  title: true,
  category: { select: { id: true, slug: true, name: true } },
  quantity: true,
  unit: true,
  destinationCountry: true,
  deadline: true,
  visibility: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { quotations: { where: { parentQuotationId: null, status: { not: "draft" } } } } },
} as const satisfies Prisma.RfqSelect;
type SummaryRow = Prisma.RfqGetPayload<{ select: typeof summarySelect }>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function summaryDto(r: SummaryRow, at: Date) {
  return {
    id: r.publicId,
    status: effectiveRfqStatus(r.status as RfqStatus, r.deadline, at),
    title: r.title,
    category: r.category,
    quantity: r.quantity,
    unit: r.unit,
    destinationCountry: r.destinationCountry,
    deadline: iso(r.deadline),
    visibility: r.visibility,
    quoteCount: r._count.quotations,
    publishedAt: iso(r.publishedAt),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

const LIVE = RFQ_LIVE as readonly string[];

/** RfqActions (BR-GEN-10) for the caller, from the effective status. */
export function rfqActions(status: RfqStatus, quoteCount: number, canWrite: boolean, flags: Flags) {
  const live = LIVE.includes(status);
  return {
    edit: canWrite && (status === "draft" || live),
    extendDeadline: canWrite && live,
    publish: canWrite && status === "draft",
    delete: canWrite && status === "draft",
    close: canWrite && (status === "awarded" || (live && flags.FF_RFQ_CLOSE_RULES === true)),
    cancel: canWrite && live,
    compare: quoteCount >= 2,
  };
}

function lockedFieldsOf(status: RfqStatus, quoteCount: number, flags: Flags): string[] {
  return flags.FF_RFQ_LIMITS && status !== "draft" && quoteCount > 0 ? [...RFQ_LOCKABLE_FIELDS] : [];
}

const TIMELINE_STATUS: Record<string, string> = {
  "rfq.created": "draft",
  "rfq.published": "published",
  "rfq.quotes_received": "quotes_received",
  "rfq.shortlisted": "shortlisted",
  "rfq.unshortlisted": "quotes_received",
  "rfq.awarded": "awarded",
  "rfq.closed": "closed",
  "rfq.cancelled": "cancelled",
  "rfq.expired": "expired",
  "rfq.removed": "removed",
};

type ActorRef = { id: string | null; name: string; kind: "user" | "staff" | "system"; role: string | null } | null;

/**
 * Status timeline (RFQ-05) from the RFQ's audit rows. Buyer-company members are named; staff show as Tenzen.shop;
 * the system as Tenzen.shop; anyone else (a supplier whose quote moved the RFQ) is not identified (actor null).
 */
async function timelineOf(r: RfqRow, status: RfqStatus) {
  const rows = await db().auditLog.findMany({
    where: { entityType: "Rfq", entityId: r.id, action: { in: Object.keys(TIMELINE_STATUS) } },
    select: { action: true, actorId: true, actorRole: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const actorIds = [...new Set(rows.map((x) => x.actorId).filter((x): x is string => !!x))];
  const members = actorIds.length
    ? await db().membership.findMany({
        where: { userId: { in: actorIds }, companyKind: "buyer", buyerCompanyId: r.buyerCompanyId },
        select: { userId: true, user: { select: { name: true } } },
      })
    : [];
  const names = new Map(members.map((m) => [m.userId, m.user.name]));
  const actor = (id: string | null, role: string | null): ActorRef => {
    if (role?.startsWith("staff")) return { id: null, name: "Tenzen.shop", kind: "staff", role: null };
    if (!id) return { id: null, name: "Tenzen.shop", kind: "system", role: null };
    const name = names.get(id);
    return name !== undefined ? { id, name, kind: "user", role } : null;
  };
  const out: { status: string; at: string; actor: ActorRef }[] = rows.map((x) => ({
    status: TIMELINE_STATUS[x.action]!,
    at: x.createdAt.toISOString(),
    actor: actor(x.actorId, x.actorRole),
  }));
  // A live RFQ past its deadline already reads `expired` (ADR-008 item 6) before CRON-03 writes the row.
  if (status === "expired" && r.status !== "expired" && r.deadline) {
    out.push({ status: "expired", at: r.deadline.toISOString(), actor: actor(null, null) });
  }
  return out;
}

async function orderOf(r: RfqRow) {
  if (!r.awardedQuotationId) return null;
  return db().order.findFirst({
    where: { quotationId: r.awardedQuotationId },
    select: { publicId: true, status: true, createdAt: true, createdById: true },
    orderBy: { createdAt: "asc" },
  });
}

async function attachmentsOf(ids: readonly string[]) {
  if (!ids.length) return [];
  const files = await db().fileObject.findMany({
    where: { id: { in: [...ids] }, deletedAt: null },
    select: { id: true, originalName: true, mime: true, sizeBytes: true },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  return ids
    .map((id) => byId.get(id))
    .filter((f): f is NonNullable<typeof f> => !!f)
    .map((f) => ({
      uploadId: f.id,
      fileName: f.originalName ?? "file",
      contentType: f.mime,
      sizeBytes: f.sizeBytes,
      contentUrl: uploadContentPath(f.id),
    }));
}

/** The full Rfq schema for the caller. */
async function rfqDto(ctx: SessionContext, r: RfqRow, flags: Flags, at: Date) {
  const status = effectiveRfqStatus(r.status as RfqStatus, r.deadline, at);
  const quoteCount = r._count.quotations;
  const canWrite = can(ctx.principal, "buyer.rfqs.write", { buyerCompanyId: r.buyerCompanyId });
  const [attachments, logos, timeline, order] = await Promise.all([
    attachmentsOf(r.attachmentFileIds),
    servedUrls(db(), r.invites.map((i) => uploadIdOfPath(i.supplier.logoUrl))),
    timelineOf(r, status),
    orderOf(r),
  ]);
  const entries = timeline;
  if (order) {
    const idx = entries.findIndex((e) => e.status === "awarded");
    const awardedActor = idx >= 0 ? entries[idx]!.actor : null;
    entries.splice(idx >= 0 ? idx + 1 : entries.length, 0, {
      status: "order_created",
      at: order.createdAt.toISOString(),
      actor: awardedActor,
    });
  }
  return {
    ...summaryDto(r, at),
    version: r.version,
    description: r.description ?? "",
    attachments,
    sampleRequired: r.sampleRequired,
    targetUnitPrice: r.targetPriceMinor === null ? null : { amountMinor: Number(r.targetPriceMinor), currency: r.currency },
    currency: r.currency,
    frequency: r.frequency,
    destinationPort: r.destinationPort,
    incoterm: r.incoterm,
    requiredBy: r.requiredBy ? r.requiredBy.toISOString().slice(0, 10) : null,
    shippingMethod: r.shippingMethod,
    packaging: r.packaging,
    paymentPreference: r.paymentPreference,
    invitedSuppliers: r.invites.map(({ supplier: s }) => {
      const logoId = uploadIdOfPath(s.logoUrl);
      return {
        id: s.publicId,
        slug: s.slug,
        name: s.brandName?.trim() || s.legalName,
        logoUrl: logoId ? (logos.get(logoId) ?? null) : null,
        verificationLevel: s.verificationLevel,
        country: s.country,
      };
    }),
    certificationsRequired: r.certificationsRequired,
    sourceInquiryId: r.sourceInquiry?.publicId ?? null,
    closedAt: iso(r.closedAt),
    cancelReason: r.cancelReason,
    removedReason: r.removedReason,
    awardedQuotationId: r.awardedQuotation?.publicId ?? null,
    order: order ? { id: order.publicId, status: order.status } : null,
    createdBy: r.createdBy ? { id: r.createdBy.id, name: r.createdBy.name } : null,
    timeline: entries,
    actions: rfqActions(status, quoteCount, canWrite, flags),
    lockedFields: lockedFieldsOf(status, quoteCount, flags),
  };
}

async function loadDto(ctx: SessionContext, id: string, flags: Flags, at = now()) {
  const r = await db().rfq.findUniqueOrThrow({ where: { id }, select: rfqSelect });
  return rfqDto(ctx, r, flags, at);
}

// ---- RFQ-01 create draft -----------------------------------------------------------------------------------------

export async function createRfq(ctx: SessionContext, input: RfqCreateInput, meta: RequestMeta) {
  const buyer = buyerOf(ctx);
  const flags = await getFlags();
  const at = now();
  const p = await prepare(ctx, input, null, flags, at);
  const id = randomUUID();
  await db().$transaction(async (tx) => {
    const created = await tx.rfq.create({
      data: {
        ...(p.data as Prisma.RfqUncheckedCreateInput),
        id,
        title: input.title,
        buyerCompanyId: buyer.companyId,
        createdById: ctx.user.id,
        status: "draft",
        version: 1,
      },
      select: { publicId: true },
    });
    await attachUploads(tx, ctx, p.attach, id);
    if (p.invites?.length) await replaceInvites(tx, id, p.invites);
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "rfq.created",
      entityType: "Rfq",
      entityId: id,
      entityPublicId: created.publicId,
      after: { status: "draft", ...auditFields(input) },
      meta,
    });
  });
  return loadDto(ctx, id, flags, at);
}

/** Audit-friendly copy of the input fields (money as strings, ids as sent). */
function auditFields(input: RfqInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    if (k === "description") out[k] = typeof v === "string" ? `${v.length} chars` : v;
    else if (k === "targetUnitPrice" && v) {
      const m = v as { amountMinor: bigint; currency: string };
      out[k] = { amountMinor: m.amountMinor.toString(), currency: m.currency };
    } else out[k] = v;
  }
  return out;
}

// ---- RFQ-02 edit / autosave / extend -----------------------------------------------------------------------------

/** Current API-shaped values for the changed-field diff. */
async function currentFields(t: TradeContext, rfqId: string): Promise<Record<string, unknown>> {
  const r = await t.tx.rfq.findUniqueOrThrow({
    where: { id: rfqId },
    select: {
      title: true,
      description: true,
      categoryId: true,
      attachmentFileIds: true,
      sampleRequired: true,
      quantity: true,
      unit: true,
      targetPriceMinor: true,
      currency: true,
      frequency: true,
      destinationCountry: true,
      destinationPort: true,
      incoterm: true,
      requiredBy: true,
      shippingMethod: true,
      packaging: true,
      paymentPreference: true,
      deadline: true,
      visibility: true,
      certificationsRequired: true,
      version: true,
      invites: { select: { supplier: { select: { publicId: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  return {
    title: r.title,
    description: r.description ?? "",
    categoryId: r.categoryId,
    attachmentUploadIds: r.attachmentFileIds,
    sampleRequired: r.sampleRequired,
    quantity: r.quantity,
    unit: r.unit,
    targetUnitPrice: r.targetPriceMinor === null ? null : { amountMinor: r.targetPriceMinor.toString(), currency: r.currency },
    frequency: r.frequency,
    destinationCountry: r.destinationCountry,
    destinationPort: r.destinationPort,
    incoterm: r.incoterm,
    requiredBy: r.requiredBy ? r.requiredBy.toISOString().slice(0, 10) : null,
    shippingMethod: r.shippingMethod,
    packaging: r.packaging,
    paymentPreference: r.paymentPreference,
    deadline: r.deadline ? r.deadline.toISOString() : null,
    visibility: r.visibility,
    invitedSupplierIds: r.invites.map((i) => i.supplier.publicId),
    certificationsRequired: r.certificationsRequired,
    version: r.version,
  };
}

function normalised(k: string, v: unknown): unknown {
  if (v === undefined) return undefined;
  if (k === "deadline" && typeof v === "string") return new Date(v).toISOString();
  if (k === "description" && typeof v === "string") return sanitizeRichText(v);
  if (k === "targetUnitPrice" && v && typeof v === "object") {
    const m = v as { amountMinor: bigint | string; currency: string };
    return { amountMinor: m.amountMinor.toString(), currency: m.currency };
  }
  if ((k === "destinationPort" || k === "packaging") && v === "") return null;
  return v;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function updateRfq(ctx: SessionContext, publicId: string, input: RfqUpdateInput, meta: RequestMeta) {
  const rfqId = await ownedRfqId(ctx, publicId);
  const flags = await getFlags();
  const { version, ...fields } = input;
  await runTradeTransaction(
    async (t) => {
      const row = await lockOwned(t, ctx, rfqId);
      const before = await currentFields(t, rfqId);
      if (before.version !== version) throw staleVersion(before.version as number, "RFQ");
      const effective = effectiveRfqStatus(row.status, row.deadline, t.at);
      if (effective !== "draft" && !LIVE.includes(effective)) {
        throw new InvalidTransitionError("rfq", row.status, row.status, "edit", effective !== row.status ? effective : undefined);
      }
      const changed = Object.keys(fields).filter(
        (k) => (fields as Record<string, unknown>)[k] !== undefined && !same(normalised(k, (fields as Record<string, unknown>)[k]), before[k]),
      );
      // FF_RFQ_LIMITS (BR-RFQ-11 proposed, B-06): only `deadline` may change once a non-draft quotation exists.
      if (flags.FF_RFQ_LIMITS && row.status !== "draft") {
        const quotes = await t.tx.quotation.count({ where: { rfqId, parentQuotationId: null, status: { not: "draft" } } });
        const locked = changed.filter((k) => k !== "deadline");
        if (quotes > 0 && locked.length) {
          throw conflict("locked", "These fields can't change after the first quotation.", { fields: locked });
        }
      }
      const p = await prepare(
        ctx,
        fields,
        { id: rfqId, visibility: before.visibility as string, status: row.status, deadline: row.deadline },
        flags,
        t.at,
      );
      if (row.status !== "draft") assertComplete({ ...before, ...normalisedInput(fields) }, p.invites ?? (before.invitedSupplierIds as string[]));
      const updated = await t.tx.rfq.updateMany({
        where: { id: rfqId, version, status: row.status },
        data: { ...p.data, version: { increment: 1 } },
      });
      if (updated.count !== 1) throw staleVersion(version + 1, "RFQ");
      await attachUploads(t.tx, ctx, p.attach, rfqId);
      if (p.invites) await replaceInvites(t.tx, rfqId, p.invites);
      const actor = actorOf(ctx, "buyer");
      const nonDeadline = changed.filter((k) => !(k === "deadline" && row.status !== "draft"));
      if (nonDeadline.length) {
        await audit(t.tx, {
          actor,
          action: "rfq.updated",
          entityType: "Rfq",
          entityId: rfqId,
          entityPublicId: row.publicId,
          before: Object.fromEntries(nonDeadline.map((k) => [k, auditValue(k, before[k])])),
          after: Object.fromEntries(nonDeadline.map((k) => [k, auditValue(k, normalised(k, (fields as Record<string, unknown>)[k]))])),
          metadata: { version: version + 1 },
          meta,
        });
      }
      if (row.status !== "draft" && changed.includes("deadline")) {
        await audit(t.tx, {
          actor,
          action: "rfq.deadline_extended",
          entityType: "Rfq",
          entityId: rfqId,
          entityPublicId: row.publicId,
          before: { deadline: before.deadline },
          after: { deadline: normalised("deadline", fields.deadline) },
          metadata: { version: version + 1 },
          meta,
        });
      }
    },
    { flags },
  );
  return loadDto(ctx, rfqId, flags);
}

function auditValue(k: string, v: unknown): unknown {
  if (k === "description" && typeof v === "string") return `${v.length} chars`;
  return v;
}

function normalisedInput(fields: RfqInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) out[k] = normalised(k, v);
  return out;
}

/** RFQ-03 completeness (also kept by edits after publish, the DB CHECK rfqs_draft_fields_ck). */
function assertComplete(f: Record<string, unknown>, invites: readonly unknown[]) {
  const issues: ValidationIssue[] = [];
  const required = (path: string, ok: boolean, message: string) => {
    if (!ok) issues.push({ path, code: "required", message });
  };
  required("title", typeof f.title === "string" && f.title.trim().length >= 3, "Add a product name.");
  required("categoryId", !!f.categoryId, "Choose a category.");
  required("description", typeof f.description === "string" && f.description.trim().length > 0, "Describe the product and specifications.");
  required("quantity", typeof f.quantity === "number" && f.quantity >= 1, "Enter a quantity of 1 or more.");
  required("unit", typeof f.unit === "string" && f.unit.trim().length > 0, "Choose a unit.");
  if (f.visibility === "invited") required("invitedSupplierIds", invites.length > 0, "Invite at least one supplier.");
  if (issues.length) throw validationFailed(issues);
}

// ---- RFQ-03 publish ----------------------------------------------------------------------------------------------

/** BR-NOT-03 audience: eligible supplier companies (RFQ_VISIBLE from trade-access, narrowed by category). */
async function matchingSupplierIds(
  t: TradeContext,
  rfq: { id: string; status: string; visibility: string; heldAt: Date | null; deletedAt: Date | null; categoryId: string | null },
): Promise<string[]> {
  const visible = suppliersSeeingRfqWhere({
    id: rfq.id,
    status: rfq.status,
    visibility: rfq.visibility as "all_verified" | "exporters_only" | "invited",
    heldAt: rfq.heldAt,
    deletedAt: rfq.deletedAt,
  });
  // Active suppliers only on every visibility: a suspended supplier cannot quote (BR-SUP-01), so it is not told about
  // an RFQ, invited or matching (reviewer M3 R-2).
  let narrow: Prisma.SupplierCompanyWhereInput = { status: "active" };
  if (rfq.visibility !== "invited") {
    if (!rfq.categoryId) return [];
    // BR-RFQ-02 (one rule, services/rfq-matching.ts; shared with the SRFQ-01 feed): the supplier's main categories
    // contain the RFQ category (FF_RFQ_FEED_RULES off: exact; on: the category or any ancestor, B-72). Active only.
    const cats = await rfqMatchCategoryIds(t.tx, rfq.categoryId, t.flags.FF_RFQ_FEED_RULES === true);
    narrow = { status: "active", mainCategories: { hasSome: cats } };
  }
  const rows = await t.tx.supplierCompany.findMany({
    where: { AND: [visible, narrow] },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return rows.map((r) => r.id);
}

export async function publishRfq(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const rfqId = await ownedRfqId(ctx, publicId);
  if (!ctx.user.emailVerified) throw forbidden("email_not_verified", "Verify your email address to submit an RFQ.");
  const flags = await getFlags();
  const notified = await runTradeTransaction(
    async (t) => {
      const row = await lockOwned(t, ctx, rfqId);
      if (row.status !== "draft") throw new InvalidTransitionError("rfq", row.status, "published", "publish");
      const f = await currentFields(t, rfqId);
      assertComplete(f, f.invitedSupplierIds as string[]);
      // Re-check the RfqFields rules that time can break (an archived category, a file no longer usable).
      const issues: ValidationIssue[] = [];
      const catIssue = await checkCategory(f.categoryId as string, flags);
      if (catIssue) issues.push(catIssue);
      const fileIds = f.attachmentUploadIds as string[];
      if (fileIds.length) {
        const files = await t.tx.fileObject.findMany({
          where: { id: { in: fileIds } },
          select: { id: true, deletedAt: true, attachedId: true, attachedType: true },
        });
        const ok = new Set(files.filter((x) => !x.deletedAt && x.attachedType === RFQ_ATTACH_TYPE && x.attachedId === rfqId).map((x) => x.id));
        fileIds.forEach((id, i) => void (ok.has(id) || issues.push(invalidUpload(i))));
      }
      if (f.visibility === "invited") {
        const invited = await t.tx.supplierCompany.findMany({
          where: { rfqInvites: { some: { rfqId } } },
          select: { publicId: true, status: true, verificationLevel: true, deletedAt: true },
        });
        const bad = new Set(invited.filter((s) => !isSupplierListable(s)).map((s) => s.publicId));
        (f.invitedSupplierIds as string[]).forEach((pid, i) => {
          if (bad.has(pid)) issues.push({ path: `invitedSupplierIds.${i}`, code: "unavailable", message: "This supplier can't be invited." });
        });
      }
      if (issues.length) throw validationFailed(issues);

      const stored = f.deadline ? new Date(f.deadline as string) : null;
      if (stored && stored.getTime() <= t.at.getTime()) {
        throw validationFailed([{ path: "deadline", code: "in_past", message: "Choose a deadline in the future." }]);
      }
      const deadline = stored ?? new Date(t.at.getTime() + RFQ_DEFAULT_DEADLINE_DAYS * DAY_MS);
      await move(t, "rfq", row, {
        to: "published",
        action: "publish",
        actor: actorOf(ctx, "buyer"),
        data: { publishedAt: t.at, deadline },
        after: { deadline: deadline.toISOString(), visibility: f.visibility },
        meta,
      });
      row.deadline = deadline;

      // D-09 rules with target `rfq` (flag for review; hold only with FF_TRADE_HOLD on, CTO D3 / B-70).
      const hits = await recordRfqHits(
        t.tx,
        {
          id: rfqId,
          publicId: row.publicId,
          facts: {
            title: f.title,
            description: sanitizeRichText(f.description as string).replace(/<[^>]+>/g, " "),
            unit: f.unit,
            packaging: f.packaging,
            destinationPort: f.destinationPort,
            categoryId: f.categoryId,
            quantity: f.quantity,
            targetUnitPrice:
              f.targetUnitPrice === null ? null : Number((f.targetUnitPrice as { amountMinor: string }).amountMinor) / 100,
            destinationCountry: f.destinationCountry,
            attachments: fileIds.length,
            requiredBy: f.requiredBy,
          },
        },
        { tradeHold: flags.FF_TRADE_HOLD },
      );
      const hold = hits.find((h) => h.action === "hold");
      if (hold) {
        await t.tx.rfq.update({ where: { id: rfqId }, data: { heldAt: t.at, holdFlagHitId: hold.id } });
        row.heldAt = t.at;
      }

      // BR-NOT-03 / BR-RFQ-02: `rfq.matching` to each eligible supplier company (held RFQs: nobody, ADR-008 item 8).
      const audience = await matchingSupplierIds(t, {
        id: rfqId,
        status: "published",
        visibility: f.visibility as string,
        heldAt: row.heldAt,
        deletedAt: null,
        categoryId: f.categoryId as string,
      });
      let count = 0;
      for (const companyId of audience) {
        const n = await notifyTrade(
          t,
          "rfq.matching",
          { kind: "supplier", companyId, permission: "supplier.rfqs.view" },
          { rfqPublicId: row.publicId, rfqTitle: f.title as string, invited: f.visibility === "invited" },
          { held: !!row.heldAt, data: { rfqId: row.publicId } },
        );
        if (n > 0) count += 1;
      }
      return count;
    },
    { flags },
  );
  return { rfq: await loadDto(ctx, rfqId, flags), notifiedSupplierCount: notified };
}

// ---- RFQ-08 close / RFQ-09 cancel --------------------------------------------------------------------------------

/**
 * Ends a live RFQ (cancel, or close before award with FF_RFQ_CLOSE_RULES on): FF_RFQ_CLOSE_RULES on → every open head
 * quotation → `not_selected` (`rfq_ended`, ADR-008 item 3); off they stay open. BR-NOT-20 notices to quoting suppliers
 * only with FF_NOTIFY_TRADE_EVENTS on (notifyTrade gates it).
 */
async function endLiveRfq(
  t: TradeContext,
  ctx: SessionContext,
  row: LockedRfq,
  action: "cancel" | "close_before_award",
  data: Record<string, unknown>,
  meta: RequestMeta,
) {
  const actor = actorOf(ctx, "buyer");
  await move(t, "rfq", row, { to: "cancelled", action, actor, data, after: data.cancelReason ? { cancelReason: data.cancelReason } : undefined, meta });
  if (t.flags.FF_RFQ_CLOSE_RULES) {
    const open = await t.tx.quotation.findMany({
      where: { rfqId: row.id, parentQuotationId: null, status: { in: ["submitted", "revision_requested", "revised"] } },
      select: { id: true },
      orderBy: { id: "asc" },
    });
    const locked = await lockQuotations(t, open.map((q) => q.id));
    for (const q of locked) {
      await applySideEffect(t, TRADE_SIDE_EFFECTS.quotationOnRfqEnded, q, {
        actor: { id: null, role: "system" },
        metadata: { triggeredBy: ctx.user.id, rfqId: row.publicId },
        data: { decidedAt: t.at },
        meta,
      });
    }
  }
  const title = (await t.tx.rfq.findUniqueOrThrow({ where: { id: row.id }, select: { title: true } })).title;
  const quoting = await t.tx.quotation.findMany({
    where: { rfqId: row.id, parentQuotationId: null, status: { not: "draft" } },
    select: { supplierId: true },
    distinct: ["supplierId"],
    orderBy: { supplierId: "asc" },
  });
  for (const q of quoting) {
    await notifyTrade(
      t,
      "rfq.cancelled",
      { kind: "supplier", companyId: q.supplierId, permission: "supplier.rfqs.view" },
      { rfqPublicId: row.publicId, rfqTitle: title },
      { data: { rfqId: row.publicId } },
    );
  }
}

export async function closeRfq(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const rfqId = await ownedRfqId(ctx, publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const row = await lockOwned(t, ctx, rfqId);
      if (row.status === "awarded") {
        await move(t, "rfq", row, { to: "closed", action: "close", actor: actorOf(ctx, "buyer"), data: { closedAt: t.at }, meta });
        return;
      }
      if (LIVE.includes(row.status) && flags.FF_RFQ_CLOSE_RULES) {
        // BR-RFQ-12 (proposed, B-07): close before award = Cancelled.
        await endLiveRfq(t, ctx, row, "close_before_award", {}, meta);
        return;
      }
      // ADR-008 item 3: close before award is not a transition while FF_RFQ_CLOSE_RULES is off (the buyer cancels).
      const effective = effectiveRfqStatus(row.status, row.deadline, t.at);
      throw new InvalidTransitionError("rfq", row.status, "closed", "close", effective !== row.status ? effective : undefined);
    },
    { flags },
  );
  return loadDto(ctx, rfqId, flags);
}

export async function cancelRfq(ctx: SessionContext, publicId: string, reason: string | undefined, meta: RequestMeta) {
  const rfqId = await ownedRfqId(ctx, publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const row = await lockOwned(t, ctx, rfqId);
      if (!LIVE.includes(row.status)) throw new InvalidTransitionError("rfq", row.status, "cancelled", "cancel");
      await endLiveRfq(t, ctx, row, "cancel", { cancelReason: reason ?? null }, meta);
    },
    { flags },
  );
  return loadDto(ctx, rfqId, flags);
}

// ---- RFQ-10 delete draft ----------------------------------------------------------------------------------------

export async function deleteRfqDraft(ctx: SessionContext, publicId: string, version: number, meta: RequestMeta) {
  const rfqId = await ownedRfqId(ctx, publicId);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const row = await lockOwned(t, ctx, rfqId);
      const current = (await t.tx.rfq.findUniqueOrThrow({ where: { id: rfqId }, select: { version: true } })).version;
      if (current !== version) throw staleVersion(current, "RFQ");
      if (row.status !== "draft") throw new InvalidTransitionError("rfq", row.status, row.status, "delete");
      const r = await t.tx.rfq.updateMany({
        where: { id: rfqId, status: "draft", version, deletedAt: null },
        data: { deletedAt: t.at, version: { increment: 1 } },
      });
      if (r.count !== 1) throw staleVersion(version + 1, "RFQ");
      await audit(t.tx, {
        actor: actorOf(ctx, "buyer"),
        action: "rfq.deleted",
        entityType: "Rfq",
        entityId: rfqId,
        entityPublicId: row.publicId,
        before: { status: "draft", deletedAt: null },
        after: { status: "draft", deletedAt: t.at.toISOString() },
        meta,
      });
    },
    { flags },
  );
}

// ---- RFQ-05 detail -----------------------------------------------------------------------------------------------

export async function getBuyerRfq(ctx: SessionContext, publicId: string) {
  const rfqId = await ownedRfqId(ctx, publicId);
  return loadDto(ctx, rfqId, await getFlags());
}

// ---- RFQ-04 list -------------------------------------------------------------------------------------------------

/** `where` for one effective status (ADR-008 item 6: a live RFQ past its deadline is `expired`). */
function effectiveStatusWhere(status: RfqStatus, at: Date): Prisma.RfqWhereInput {
  if (LIVE.includes(status)) return { status, OR: [{ deadline: null }, { deadline: { gt: at } }] };
  if (status === "expired") return { OR: [{ status: "expired" }, { status: { in: [...RFQ_LIVE] }, deadline: { lte: at } }] };
  return { status };
}

const TAB_STATUSES: Record<Tab, RfqStatus[]> = {
  draft: ["draft"],
  open: ["published"],
  quoting: ["quotes_received", "shortlisted"],
  awarded: ["awarded"],
  closed: ["closed", "cancelled", "removed"],
  expired: ["expired"],
};

const anyOf = (statuses: readonly RfqStatus[], at: Date): Prisma.RfqWhereInput => ({
  OR: statuses.map((s) => effectiveStatusWhere(s, at)),
});

const ORDER: Record<Sort, Prisma.RfqOrderByWithRelationInput[]> = {
  updated_desc: [{ updatedAt: "desc" }, { id: "desc" }],
  deadline_asc: [{ deadline: { sort: "asc", nulls: "last" } }, { id: "asc" }],
  created_desc: [{ createdAt: "desc" }, { id: "desc" }],
};

export async function listBuyerRfqs(
  ctx: SessionContext,
  q: { tab?: Tab; status?: RfqStatus[]; q?: string; sort: Sort; cursor?: string; limit: number },
) {
  const buyer = buyerOf(ctx);
  const at = now();
  const offset = readOffset(q.cursor);
  const base: Prisma.RfqWhereInput = { buyerCompanyId: buyer.companyId, deletedAt: null };
  const text = q.q?.trim();
  const search: Prisma.RfqWhereInput = text
    ? { OR: [{ publicId: { equals: text.toUpperCase() } }, { title: { contains: text, mode: "insensitive" } }] }
    : {};
  const filters: Prisma.RfqWhereInput[] = [base, search];
  if (q.tab) filters.push(anyOf(TAB_STATUSES[q.tab], at));
  if (q.status?.length) filters.push(anyOf(q.status, at));
  const [rows, ...counts] = await Promise.all([
    db().rfq.findMany({ where: { AND: filters }, select: summarySelect, orderBy: ORDER[q.sort], skip: offset, take: q.limit + 1 }),
    ...(Object.keys(TAB_STATUSES) as Tab[]).map((tab) => db().rfq.count({ where: { AND: [base, search, anyOf(TAB_STATUSES[tab], at)] } })),
  ]);
  const tabs = Object.keys(TAB_STATUSES) as Tab[];
  return {
    items: rows.slice(0, q.limit).map((r) => summaryDto(r, at)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    counts: Object.fromEntries(tabs.map((tab, i) => [tab, counts[i]!])) as Record<Tab, number>,
  };
}

// Shared with rfq-responses.ts.
export { buyerOf, ownedRfqId };
// Shared with supplier-rfqs.ts (SRFQ-02 attachments, same TradeAttachment shape and UPL-05 path).
export { attachmentsOf };
// Shared with admin-trade*.ts (ATRD-04 detail reuses the RFQ fields and timeline; ATRD-13 Release sends the BR-NOT-03
// notices a held publish suppressed to the same audience).
export { loadDto as loadRfqDto, matchingSupplierIds };
