// PRD-01..11 supplier products (WF-038..041). Spec 08 §F / docs/reviews/M1/scope.md §3; BR-PRD-01..12, 15; BR-PRD-17
// (FF_UNVERIFIED_SUPPLIER_LISTING) and BR-PRD-20 (FF_PRODUCT_REVISION_REPLACE) behind their flags (off).
//
// Ownership: every query is keyed on the caller's supplier membership company (a user holds at most one supplier
// membership), so another tenant's product is a 404 by construction. Status changes go only through transition()
// (status machines in @tenzen/shared, 409 invalid_state_transition) and every write bumps the ADR-005 version.
//
// Storage notes:
// - `customSpecs` is products.custom_specs; products.moq / unit are NULL while a draft omits them (migration
//   20261130000000_m1_supply_fields, CHECK products_moq_unit_ck requires both outside draft / archived).
// - Editing an Approved product writes a ProductRevision (snapshot = the full API field set); approval applies it.
// - Moderation history (PRD-10, Product.moderation) is read from the audit log rows of the product, its revisions
//   and its appeals (all carry entity_public_id = the PRD- id).
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  assertTransition,
  can,
  productMachine,
  richTextPlain,
  sanitizeRichText,
  type PermissionKey,
  type ProductInput,
  type ProductUpdateInput,
  type ProductStatus,
  type ProductRevisionStatus,
  type listSupplierProductsQuerySchema,
  type productBulkSchema,
  type reasonRequestSchema,
  normalizeExportMarkets,
} from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { now } from "../clock";
import { bumpVersion, versionedUpdate } from "../concurrency";
import { dispatchRendered } from "../notify/registry";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError, conflict, forbidden, notFound, toApiError, validationFailed, type ValidationIssue } from "../http/errors";
import type { MembershipInfo, SessionContext } from "../session";
import { recordProductHits } from "./flag-rules";
import { servingUrls } from "./uploads";
import { offsetCursor, readOffset } from "./paging";
import { containsText } from "./like";
import { assertSuspendedSupplierMayWrite } from "./supplier-suspension";

// ---- types --------------------------------------------------------------------------------------------------------

export interface MoneyJ {
  amountMinor: number;
  currency: string;
}
export interface ProductState {
  name: string;
  categoryId: string;
  description: string | null;
  keywords: string[];
  hsCode: string | null;
  images: { uploadId: string; alt: string | null }[];
  videoUrl: string | null;
  documents: { uploadId: string; title: string; kind: string }[];
  attributes: Record<string, unknown>;
  customSpecs: { name: string; value: string }[];
  materials: string | null;
  certifications: string[];
  currency: string;
  priceType: string | null;
  priceMin: MoneyJ | null;
  priceMax: MoneyJ | null;
  priceTiers: { minQty: number; unitPrice: MoneyJ }[];
  moq: number | null;
  unit: string | null;
  availableQty: number | null;
  monthlyCapacity: number | null;
  leadTimeDays: number | null;
  leadTimeTiers: { minQty: number; days: number }[];
  packaging: string | null;
  exportMarkets: string[];
  portOfLoading: string | null;
  incoterms: string[];
  samplePolicy: string | null;
}
type FieldsInput = Omit<ProductUpdateInput, "version">;

export const productInclude = {
  category: { select: { id: true, name: true, parentId: true, status: true, visibility: true } },
  hsCode: { select: { code: true } },
  images: { orderBy: [{ position: "asc" }, { id: "asc" }] },
} satisfies Prisma.ProductInclude;
export type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;
type DocRow = Prisma.DocumentGetPayload<object>;
type RevisionRow = Prisma.ProductRevisionGetPayload<object>;

export const OPEN_REVISION_STATUSES = ["draft", "pending_review", "rejected", "changes_requested"] as const;
const DOC_KIND_TO_DB: Record<string, Prisma.DocumentCreateInput["kind"]> = {
  spec_sheet: "spec_sheet",
  test_report: "test_report",
  certificate: "certification",
  other: "other",
};
const DOC_KIND_TO_API: Record<string, string> = { spec_sheet: "spec_sheet", test_report: "test_report", certification: "certificate", other: "other" };
export const ATTACH_TYPE = "Product";
export const REVISION_ATTACH_TYPE = "ProductRevision";
const FILE_ROUTE = "/api/v1/files/";
const DAY_MS = 86_400_000;

// ---- context ------------------------------------------------------------------------------------------------------

export function supplierOf(ctx: SessionContext): MembershipInfo {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m) throw forbidden("missing_permission");
  return m;
}

const holds = (ctx: SessionContext, m: MembershipInfo, key: PermissionKey) =>
  can(ctx.principal, key, { supplierCompanyId: m.companyId });

export function productActor(ctx: SessionContext) {
  return actorOf(ctx, "supplier");
}

// ---- state <-> row ------------------------------------------------------------------------------------------------

const money = (amount: bigint | null, currency: string): MoneyJ | null =>
  amount === null ? null : { amountMinor: Number(amount), currency };

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

export function stateFromRow(p: ProductRow, docs: DocRow[]): ProductState {
  const raw = (p.attributes && typeof p.attributes === "object" && !Array.isArray(p.attributes) ? p.attributes : {}) as Record<string, unknown>;
  const attributes = Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith("$")));
  return {
    name: p.name,
    categoryId: p.categoryId,
    description: p.description,
    keywords: p.keywords,
    hsCode: p.hsCode?.code ?? null,
    images: p.images.flatMap((i) => (i.fileObjectId ? [{ uploadId: i.fileObjectId, alt: i.alt }] : [])),
    videoUrl: p.videoUrl,
    documents: docs
      .filter((d) => d.fileObjectId)
      .map((d) => ({ uploadId: d.fileObjectId!, title: d.fileName ?? "Document", kind: DOC_KIND_TO_API[d.kind] ?? "other" })),
    attributes,
    customSpecs: asArray<{ name: string; value: string }>(p.customSpecs),
    materials: p.materials,
    certifications: p.certifications,
    currency: p.currency,
    priceType: p.priceType,
    priceMin: money(p.priceMinMinor, p.currency),
    priceMax: money(p.priceMaxMinor, p.currency),
    priceTiers: asArray<{ minQty: number; unitPrice: MoneyJ }>(p.priceTiers),
    moq: p.moq,
    unit: p.unit || null,
    availableQty: p.availableQty,
    monthlyCapacity: p.monthlyCapacity,
    leadTimeDays: p.leadTimeDays,
    leadTimeTiers: asArray<{ minQty: number; days: number }>(p.leadTimeTiers),
    packaging: p.packaging,
    exportMarkets: p.exportMarkets,
    portOfLoading: p.portOfLoading,
    incoterms: p.incoterms,
    samplePolicy: p.samplePolicy,
  };
}

/** A revision snapshot is a ProductState; older or partial snapshots fall back to the live state. */
export function stateFromSnapshot(snapshot: unknown, live: ProductState): ProductState {
  const s = (snapshot && typeof snapshot === "object" ? snapshot : {}) as Partial<ProductState>;
  return { ...live, ...s };
}

const toMoneyJ = (m: { amountMinor: bigint; currency: string }): MoneyJ => ({ amountMinor: Number(m.amountMinor), currency: m.currency });

/** Applies a partial ProductFields input to a state (undefined = unchanged). Description is sanitised (R2-02). */
export function applyInput(state: ProductState, input: FieldsInput): ProductState {
  const s: ProductState = { ...state };
  if (input.name !== undefined) s.name = input.name;
  if (input.categoryId !== undefined) s.categoryId = input.categoryId;
  if (input.description !== undefined) s.description = sanitizeRichText(input.description) || null;
  if (input.keywords !== undefined) s.keywords = [...new Set(input.keywords.filter((k) => k.length > 0))];
  if (input.hsCode !== undefined) s.hsCode = input.hsCode;
  if (input.images !== undefined) s.images = input.images.map((i) => ({ uploadId: i.uploadId, alt: i.alt ?? null }));
  if (input.videoUrl !== undefined) s.videoUrl = input.videoUrl;
  if (input.documents !== undefined) s.documents = input.documents.map((d) => ({ uploadId: d.uploadId, title: d.title, kind: d.kind }));
  if (input.attributes !== undefined) s.attributes = input.attributes;
  if (input.customSpecs !== undefined) s.customSpecs = input.customSpecs;
  if (input.materials !== undefined) s.materials = input.materials;
  if (input.certifications !== undefined) s.certifications = [...new Set(input.certifications)];
  if (input.currency !== undefined) s.currency = input.currency;
  if (input.priceType !== undefined) s.priceType = input.priceType;
  if (input.priceMin !== undefined) s.priceMin = toMoneyJ(input.priceMin);
  if (input.priceMax !== undefined) s.priceMax = toMoneyJ(input.priceMax);
  if (input.priceTiers !== undefined) s.priceTiers = input.priceTiers.map((t) => ({ minQty: t.minQty, unitPrice: toMoneyJ(t.unitPrice) }));
  if (input.moq !== undefined) s.moq = input.moq;
  if (input.unit !== undefined) s.unit = input.unit;
  if (input.availableQty !== undefined) s.availableQty = input.availableQty;
  if (input.monthlyCapacity !== undefined) s.monthlyCapacity = input.monthlyCapacity;
  if (input.leadTimeDays !== undefined) s.leadTimeDays = input.leadTimeDays;
  if (input.leadTimeTiers !== undefined) s.leadTimeTiers = input.leadTimeTiers;
  if (input.packaging !== undefined) s.packaging = input.packaging;
  if (input.exportMarkets !== undefined) s.exportMarkets = normalizeExportMarkets(input.exportMarkets); // D10 spec order
  if (input.portOfLoading !== undefined) s.portOfLoading = input.portOfLoading;
  if (input.incoterms !== undefined) s.incoterms = input.incoterms;
  if (input.samplePolicy !== undefined) s.samplePolicy = input.samplePolicy;
  return s;
}

export function emptyState(name: string, categoryId: string): ProductState {
  return {
    name,
    categoryId,
    description: null,
    keywords: [],
    hsCode: null,
    images: [],
    videoUrl: null,
    documents: [],
    attributes: {},
    customSpecs: [],
    materials: null,
    certifications: [],
    currency: "USD",
    priceType: null,
    priceMin: null,
    priceMax: null,
    priceTiers: [],
    moq: null,
    unit: null,
    availableQty: null,
    monthlyCapacity: null,
    leadTimeDays: null,
    leadTimeTiers: [],
    packaging: null,
    exportMarkets: [],
    portOfLoading: null,
    incoterms: [],
    samplePolicy: null,
  };
}

const normaliseHs = (code: string) => code.replace(/\./g, "");

async function hsCodeIdOf(tx: DbOrTx, code: string | null): Promise<string | null> {
  if (!code) return null;
  const digits = normaliseHs(code);
  const rows = await tx.hsCode.findMany({ where: { code: { in: [code, digits] } }, select: { id: true, code: true } });
  if (rows.length) return rows[0]!.id;
  const all = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM hs_codes WHERE replace(code, '.', '') = ${digits} LIMIT 1`;
  return all[0]?.id ?? null;
}

/** Column data for a state (the product row itself; images and documents are written by writeChildren). */
async function columnsOf(tx: DbOrTx, s: ProductState): Promise<Prisma.ProductUncheckedUpdateInput> {
  let priceMin = s.priceMin?.amountMinor ?? null;
  let priceMax = s.priceMax?.amountMinor ?? null;
  if (s.priceType === "tiered" && s.priceTiers.length) {
    const prices = s.priceTiers.map((t) => t.unitPrice.amountMinor);
    priceMin = Math.min(...prices);
    priceMax = Math.max(...prices);
  }
  return {
    name: s.name,
    categoryId: s.categoryId,
    hsCodeId: await hsCodeIdOf(tx, s.hsCode),
    description: s.description,
    keywords: s.keywords,
    videoUrl: s.videoUrl,
    attributes: s.attributes as Prisma.InputJsonValue,
    customSpecs: s.customSpecs as unknown as Prisma.InputJsonValue,
    materials: s.materials,
    certifications: s.certifications,
    currency: s.currency,
    priceType: (s.priceType ?? "range") as Prisma.ProductUncheckedUpdateInput["priceType"],
    priceMinMinor: priceMin === null ? null : BigInt(priceMin),
    priceMaxMinor: priceMax === null ? null : BigInt(priceMax),
    priceTiers: s.priceTiers.length ? (s.priceTiers as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    moq: s.moq,
    unit: s.unit,
    availableQty: s.availableQty,
    monthlyCapacity: s.monthlyCapacity,
    leadTimeDays: s.leadTimeDays,
    leadTimeTiers: s.leadTimeTiers.length ? (s.leadTimeTiers as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    packaging: s.packaging,
    exportMarkets: s.exportMarkets,
    portOfLoading: s.portOfLoading,
    incoterms: s.incoterms,
    samplePolicy: s.samplePolicy,
    stockType: s.availableQty !== null && s.availableQty > 0 ? "in_stock" : "made_to_order",
  };
}

/** Replaces the product's images and documents with the state's, and keeps file attachments in step. */
async function writeChildren(tx: DbOrTx, productId: string, s: ProductState, userId: string): Promise<void> {
  await tx.productImage.deleteMany({ where: { productId } });
  if (s.images.length) {
    await tx.productImage.createMany({
      data: s.images.map((im, i) => ({ productId, fileObjectId: im.uploadId, url: `${FILE_ROUTE}${im.uploadId}`, position: i, alt: im.alt })),
    });
  }
  await tx.document.updateMany({ where: { ownerType: "product", ownerId: productId, deletedAt: null }, data: { deletedAt: now() } });
  for (const d of s.documents) {
    await tx.document.create({
      data: {
        ownerType: "product",
        ownerId: productId,
        kind: DOC_KIND_TO_DB[d.kind] ?? "other",
        fileObjectId: d.uploadId,
        fileName: d.title,
        status: "approved",
        visibility: "public",
        uploadedById: userId,
      },
    });
  }
  const used = [...s.images.map((i) => i.uploadId), ...s.documents.map((d) => d.uploadId)];
  await attachFiles(tx, productId, used);
  // Review M1 NF-3: a file the state no longer uses is released, so UPL-09 stops serving it with the live product.
  await tx.fileObject.updateMany({
    where: { attachedType: ATTACH_TYPE, attachedId: productId, ...(used.length ? { id: { notIn: [...new Set(used)] } } : {}) },
    data: { attachedType: null, attachedId: null, status: "ready" },
  });
}

/** Writes a full state onto the live product (revision approval, MOD-03). */
export async function writeState(tx: DbOrTx, productId: string, s: ProductState, userId: string): Promise<void> {
  await tx.product.update({ where: { id: productId }, data: await columnsOf(tx, s) });
  await writeChildren(tx, productId, s, userId);
}

/**
 * Files of the live product state are attached to the product (UPL-09 serves them while the product is public).
 * Files that an approved revision brought in move from the revision to the product here (security M-1).
 */
export async function attachFiles(tx: DbOrTx, productId: string, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const revIds = (await tx.productRevision.findMany({ where: { productId }, select: { id: true } })).map((r) => r.id);
  await tx.fileObject.updateMany({
    where: {
      id: { in: unique },
      OR: [{ attachedId: null }, ...(revIds.length ? [{ attachedType: REVISION_ATTACH_TYPE, attachedId: { in: revIds } }] : [])],
    },
    data: { attachedType: ATTACH_TYPE, attachedId: productId, status: "attached" },
  });
}

/**
 * Security M-1: files added in a revision of an approved product attach to the ProductRevision, which is never public,
 * so UPL-09 does not serve unmoderated files. Files the revision no longer uses are released.
 */
export async function attachRevisionFiles(tx: DbOrTx, revisionId: string, ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  await tx.fileObject.updateMany({
    where: { attachedType: REVISION_ATTACH_TYPE, attachedId: revisionId, ...(unique.length ? { id: { notIn: unique } } : {}) },
    data: { attachedType: null, attachedId: null, status: "ready" },
  });
  if (unique.length === 0) return;
  await tx.fileObject.updateMany({
    where: { id: { in: unique }, attachedId: null },
    data: { attachedType: REVISION_ATTACH_TYPE, attachedId: revisionId, status: "attached" },
  });
}

/** Releases the files still attached to a decided revision (rejected, or left over after approval). */
export async function releaseRevisionFiles(tx: DbOrTx, revisionId: string): Promise<void> {
  await tx.fileObject.updateMany({
    where: { attachedType: REVISION_ATTACH_TYPE, attachedId: revisionId },
    data: { attachedType: null, attachedId: null, status: "ready" },
  });
}

export async function productDocs(tx: DbOrTx, productId: string): Promise<DocRow[]> {
  return tx.document.findMany({
    where: { ownerType: "product", ownerId: productId, deletedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

// ---- validation ---------------------------------------------------------------------------------------------------

export interface ValidationContext {
  supplierId: string;
  userId: string;
  productId: string | null;
  /** Fields the request actually sent (only those are checked at draft time). */
  touched: Set<string>;
}

/**
 * Draft-time checks on the fields a request touches (422): active category (visible too with
 * FF_CATEGORY_HIDDEN_RULES), known HS code, attributes against the category definition, one currency for all money,
 * price range order, certifications from the company's list (BR-PRD-07) and usable uploads.
 */
export async function validateDraft(tx: DbOrTx, s: ProductState, v: ValidationContext): Promise<void> {
  const issues: ValidationIssue[] = [];
  const t = (k: string) => v.touched.has(k);
  const flags = await getFlags();
  if (t("categoryId")) {
    const c = await tx.category.findUnique({ where: { id: s.categoryId }, select: { status: true, visibility: true } });
    if (!c || c.status !== "active" || (flags.FF_CATEGORY_HIDDEN_RULES && c.visibility !== "public")) {
      issues.push({ path: "categoryId", code: "invalid_category", message: "Pick an active category." });
    }
  }
  if (t("hsCode") && s.hsCode && !(await hsCodeIdOf(tx, s.hsCode))) {
    issues.push({ path: "hsCode", code: "unknown_hs_code", message: "Pick an HS code from the list." });
  }
  if (t("attributes") || t("categoryId")) issues.push(...(await attributeIssues(tx, s)));
  for (const [path, m] of [
    ["priceMin", s.priceMin],
    ["priceMax", s.priceMax],
    ...s.priceTiers.map((tier, i) => [`priceTiers.${i}.unitPrice`, tier.unitPrice] as const),
  ] as const) {
    if (m && m.currency !== s.currency && (t(path.split(".")[0]!) || t("currency"))) {
      issues.push({ path: `${path}.currency`, code: "currency_mismatch", message: `Use ${s.currency} for every price.` });
    }
  }
  if (s.priceMin && s.priceMax && s.priceMin.amountMinor > s.priceMax.amountMinor && (t("priceMin") || t("priceMax"))) {
    issues.push({ path: "priceMax", code: "invalid_range", message: "Maximum price must be at least the minimum." });
  }
  if (t("certifications") && s.certifications.length) {
    const company = await tx.supplierCompany.findUnique({ where: { id: v.supplierId }, select: { certifications: true } });
    const own = new Set((company?.certifications ?? []).map((c) => c.toLowerCase()));
    s.certifications.forEach((c, i) => {
      if (!own.has(c.toLowerCase()))
        issues.push({ path: `certifications.${i}`, code: "not_company_certification", message: "Add this certification to your company profile first." });
    });
  }
  if (t("images")) issues.push(...(await uploadIssues(tx, v, "images", "product_image", s.images.map((i) => i.uploadId))));
  if (t("documents")) issues.push(...(await uploadIssues(tx, v, "documents", "product_document", s.documents.map((d) => d.uploadId))));
  if (issues.length) throw validationFailed(issues);
}

async function attributeIssues(tx: DbOrTx, s: ProductState, requireRequired = false): Promise<ValidationIssue[]> {
  const defs = await tx.categoryAttribute.findMany({ where: { categoryId: s.categoryId } });
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const issues: ValidationIssue[] = [];
  for (const [key, value] of Object.entries(s.attributes)) {
    const d = byKey.get(key);
    const path = `attributes.${key}`;
    if (!d) {
      issues.push({ path, code: "unknown_attribute", message: "This category has no such attribute." });
      continue;
    }
    const bad = () => issues.push({ path, code: "invalid_attribute", message: `Enter a valid ${d.name}.` });
    switch (d.type) {
      case "number":
      case "unit":
        if (typeof value !== "number") bad();
        break;
      case "select":
        if (typeof value !== "string" || (d.options.length > 0 && !d.options.includes(value))) bad();
        break;
      case "multiselect":
        if (!Array.isArray(value) || (d.options.length > 0 && value.some((x) => typeof x !== "string" || !d.options.includes(x)))) bad();
        break;
      case "text":
        if (typeof value !== "string") bad();
        break;
    }
  }
  if (requireRequired) {
    for (const d of defs) {
      const v = s.attributes[d.key];
      if (d.required && (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0))) {
        issues.push({ path: `attributes.${d.key}`, code: "required", message: `${d.name} is required.` });
      }
    }
  }
  return issues;
}

/**
 * Uploads a product may use: completed, of the purpose, owned by the caller or the company, and either unattached or
 * attached to one of this supplier's products (duplicates share files). No enumeration of other tenants' files.
 */
async function uploadIssues(tx: DbOrTx, v: ValidationContext, field: string, purpose: string, ids: string[]): Promise<ValidationIssue[]> {
  const unique = [...new Set(ids)];
  if (unique.length !== ids.length) return [{ path: field, code: "duplicate_upload", message: "Each file can be used once." }];
  if (unique.length === 0) return [];
  const rows = await tx.fileObject.findMany({
    where: {
      id: { in: unique },
      deletedAt: null,
      status: { in: ["ready", "attached"] },
      purpose,
      OR: [{ ownerId: v.userId }, { companyKind: "supplier", companyId: v.supplierId }],
    },
    select: { id: true, attachedType: true, attachedId: true },
  });
  const attachedTo = [...new Set(rows.flatMap((r) => (r.attachedId ? [r.attachedId] : [])))];
  const ownProducts = attachedTo.length
    ? new Set(
        (await tx.product.findMany({ where: { id: { in: attachedTo }, supplierId: v.supplierId }, select: { id: true } })).map((p) => p.id),
      )
    : new Set<string>();
  const ownRevisions = attachedTo.length
    ? new Set(
        (
          await tx.productRevision.findMany({ where: { id: { in: attachedTo }, product: { supplierId: v.supplierId } }, select: { id: true } })
        ).map((r) => r.id),
      )
    : new Set<string>();
  const ok = rows.filter(
    (r) =>
      !r.attachedId ||
      (r.attachedType === ATTACH_TYPE && ownProducts.has(r.attachedId)) ||
      (r.attachedType === REVISION_ATTACH_TYPE && ownRevisions.has(r.attachedId)),
  );
  return ok.length === unique.length
    ? []
    : [{ path: field, code: "invalid_upload", message: "Upload the file again and use the new upload." }];
}

/** Full submit validation (ProductFields description; BR-PRD-04/05/06). */
export async function validateForSubmit(tx: DbOrTx, s: ProductState): Promise<void> {
  const issues: ValidationIssue[] = [];
  const need = (ok: unknown, path: string, message: string) => {
    if (!ok) issues.push({ path, code: "required", message });
  };
  need(s.name && s.name.trim().length >= 3, "name", "Enter a product name.");
  const c = await tx.category.findUnique({ where: { id: s.categoryId }, select: { status: true } });
  if (!c || c.status !== "active") issues.push({ path: "categoryId", code: "invalid_category", message: "Pick an active category." });
  need(richTextPlain(s.description).trim().length > 0, "description", "Add a description.");
  if (s.images.length < 3) issues.push({ path: "images", code: "too_small", message: "Add at least 3 images." });
  issues.push(...(await attributeIssues(tx, s, true)));
  need(s.currency, "currency", "Pick a currency.");
  need(s.priceType, "priceType", "Pick a price type.");
  if (s.priceType === "fixed") need(s.priceMin, "priceMin", "Enter the price.");
  if (s.priceType === "range") {
    need(s.priceMin, "priceMin", "Enter the minimum price.");
    need(s.priceMax, "priceMax", "Enter the maximum price.");
    if (s.priceMin && s.priceMax && s.priceMin.amountMinor > s.priceMax.amountMinor)
      issues.push({ path: "priceMax", code: "invalid_range", message: "Maximum price must be at least the minimum." });
  }
  if (s.priceType === "tiered") {
    if (s.priceTiers.length === 0) issues.push({ path: "priceTiers", code: "required", message: "Add at least one price tier." });
    for (let i = 1; i < s.priceTiers.length; i++) {
      if (s.priceTiers[i]!.minQty <= s.priceTiers[i - 1]!.minQty)
        issues.push({ path: `priceTiers.${i}.minQty`, code: "not_ascending", message: "Tiers must go up by minimum quantity." });
    }
  }
  for (const [path, m] of [["priceMin", s.priceMin], ["priceMax", s.priceMax], ...s.priceTiers.map((t, i) => [`priceTiers.${i}.unitPrice`, t.unitPrice] as const)] as const) {
    if (m && m.currency !== s.currency) issues.push({ path: `${path}.currency`, code: "currency_mismatch", message: `Use ${s.currency} for every price.` });
  }
  need(s.moq, "moq", "Enter the minimum order quantity.");
  need(s.unit, "unit", "Enter the unit.");
  need(s.leadTimeDays, "leadTimeDays", "Enter the lead time.");
  if (issues.length) throw validationFailed(issues, "Complete the highlighted fields before submitting.");
}

/** The flat facts flag rules evaluate (FlagRuleConfig fields; money in major units). */
export function factsOf(s: ProductState, sku: string | null = null): Record<string, unknown> {
  return {
    name: s.name,
    description: richTextPlain(s.description),
    keywords: s.keywords,
    materials: s.materials,
    packaging: s.packaging,
    samplePolicy: s.samplePolicy,
    sku,
    hsCode: s.hsCode,
    images: s.images,
    videoUrl: s.videoUrl,
    documents: s.documents,
    certifications: s.certifications,
    priceMin: s.priceMin ? s.priceMin.amountMinor / 100 : null,
    priceMax: s.priceMax ? s.priceMax.amountMinor / 100 : null,
    moq: s.moq,
    unit: s.unit,
    leadTimeDays: s.leadTimeDays,
    availableQty: s.availableQty,
    monthlyCapacity: s.monthlyCapacity,
    exportMarkets: s.exportMarkets,
    portOfLoading: s.portOfLoading,
    incoterms: s.incoterms,
  };
}

/** FLAG-05 dry run: products created or updated since `since` (at most 5000, newest first) as rule facts. */
export async function dryRunFacts(since: Date) {
  const tx = db();
  const rows = await tx.product.findMany({
    where: { deletedAt: null, updatedAt: { gte: since } },
    include: productInclude,
    orderBy: { updatedAt: "desc" },
    take: 5000,
  });
  const docs = await tx.document.findMany({
    where: { ownerType: "product", ownerId: { in: rows.map((r) => r.id) }, deletedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map((r) => ({
    publicId: r.publicId,
    name: r.name,
    supplierId: r.supplierId,
    facts: factsOf(stateFromRow(r, docs.filter((d) => d.ownerId === r.id)), r.sku),
  }));
}

// ---- DTOs ---------------------------------------------------------------------------------------------------------

/**
 * Display URLs for product files (review M1 R2): public UPL-09 URL only while the file is publicly servable, else the
 * authorised UPL-05 path (drafts, pending / rejected / archived products, open revisions, suspended suppliers).
 */
export async function productFileUrls(tx: DbOrTx, ids: readonly string[]): Promise<Map<string, string>> {
  return servingUrls(tx, ids);
}

export async function categoryPath(tx: DbOrTx, categoryId: string): Promise<{ id: string; name: string; path: string[] }> {
  const names: string[] = [];
  let id: string | null = categoryId;
  let first: { id: string; name: string } | null = null;
  for (let depth = 0; id && depth < 10; depth++) {
    const c: { id: string; name: string; parentId: string | null } | null = await tx.category.findUnique({
      where: { id },
      select: { id: true, name: true, parentId: true },
    });
    if (!c) break;
    if (!first) first = { id: c.id, name: c.name };
    names.unshift(c.name);
    id = c.parentId;
  }
  return { id: first?.id ?? categoryId, name: first?.name ?? "", path: names };
}

export interface ModerationOutcome {
  decision: "approved" | "rejected" | "changes_requested";
  reasonCode: string | null;
  note: string | null;
  fieldComments?: Record<string, string>;
  decidedAt: string;
}

const DECISION_ACTIONS: Record<string, ModerationOutcome["decision"]> = {
  "product.approved": "approved",
  "product.rejected": "rejected",
  "product.changes_requested": "changes_requested",
  "product_revision.approved": "approved",
  "product_revision.rejected": "rejected",
  "product_revision.changes_requested": "changes_requested",
};

/** Latest moderation decision on the product or one of its revisions. */
export async function latestDecision(tx: DbOrTx, publicId: string): Promise<ModerationOutcome | null> {
  const row = await tx.auditLog.findFirst({
    where: { entityPublicId: publicId, action: { in: Object.keys(DECISION_ACTIONS) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!row) return null;
  const a = (row.after ?? {}) as { reasonCode?: string | null; note?: string | null; fieldComments?: Record<string, string> };
  return {
    decision: DECISION_ACTIONS[row.action]!,
    reasonCode: a.reasonCode ?? null,
    note: a.note ?? null,
    ...(a.fieldComments ? { fieldComments: a.fieldComments } : {}),
    decidedAt: row.createdAt.toISOString(),
  };
}

export async function openRevision(tx: DbOrTx, productId: string): Promise<RevisionRow | null> {
  return tx.productRevision.findFirst({
    where: { productId, status: { in: [...OPEN_REVISION_STATUSES] } },
    orderBy: { revisionNo: "desc" },
  });
}

async function openAppealExists(tx: DbOrTx, productId: string): Promise<boolean> {
  return (await tx.moderationAppeal.count({ where: { productId, status: "submitted" } })) > 0;
}

async function stats30d(tx: DbOrTx, productIds: string[]) {
  const since = new Date(now().getTime() - 30 * DAY_MS);
  const [views, inquiries] = await Promise.all([
    tx.recentView.groupBy({ by: ["productId"], where: { productId: { in: productIds }, viewedAt: { gte: since } }, _count: { _all: true } }),
    tx.inquiry.groupBy({ by: ["productId"], where: { productId: { in: productIds }, createdAt: { gte: since } }, _count: { _all: true } }),
  ]);
  const v = new Map(views.map((x) => [x.productId, x._count._all]));
  const q = new Map(inquiries.map((x) => [x.productId as string, x._count._all]));
  return (id: string) => ({ views30d: v.get(id) ?? 0, inquiries30d: q.get(id) ?? 0 });
}

type AllowedAction = "edit" | "submit" | "archive" | "unarchive" | "delete" | "duplicate" | "appeal";

export function allowedActionsFor(
  p: { status: ProductStatus },
  rev: RevisionRow | null,
  o: { write: boolean; manage: boolean; appealsOn: boolean; appealOpen: boolean; replaceOn: boolean },
): AllowedAction[] {
  const a: AllowedAction[] = [];
  if (o.write) {
    const editable = ["draft", "rejected", "changes_requested"].includes(p.status) ||
      (p.status === "approved" && (rev?.status !== "pending_review" || o.replaceOn));
    if (editable) a.push("edit");
    if (["draft", "rejected", "changes_requested"].includes(p.status) || (p.status === "approved" && rev && rev.status !== "pending_review")) a.push("submit");
    a.push("duplicate");
    if (p.status === "rejected" && o.appealsOn && !o.appealOpen) a.push("appeal");
  }
  if (o.manage) {
    if (["draft", "approved", "rejected", "changes_requested"].includes(p.status) && rev?.status !== "pending_review") a.push("archive");
    if (p.status === "archived") a.push("unarchive");
    if (p.status === "draft") a.push("delete");
  }
  return a;
}

/** Product DTO for `state` (the live state, or a revision snapshot for the moderation "submitted" view). */
export async function productDto(
  tx: DbOrTx,
  p: ProductRow,
  state: ProductState,
  opts: { ctx?: SessionContext; revision?: RevisionRow | null; includeRevision?: boolean } = {},
) {
  const urls = await productFileUrls(tx, [...state.images.map((i) => i.uploadId), ...state.documents.map((d) => d.uploadId)]);
  const [category, decision, statFor, rev, appealOpen, flags] = await Promise.all([
    categoryPath(tx, state.categoryId),
    latestDecision(tx, p.publicId),
    stats30d(tx, [p.id]),
    opts.revision !== undefined ? Promise.resolve(opts.revision) : openRevision(tx, p.id),
    openAppealExists(tx, p.id),
    getFlags(),
  ]);
  const m = opts.ctx?.memberships.find((x) => x.companyKind === "supplier");
  const write = !!(opts.ctx && m && holds(opts.ctx, m, "supplier.products.write"));
  const manage = !!(opts.ctx && m && holds(opts.ctx, m, "supplier.products.manage"));
  const shownRev = p.status === "approved" ? rev : null;
  return {
    id: p.publicId,
    version: p.version,
    slug: p.slug,
    status: p.status,
    supplierId: (await tx.supplierCompany.findUniqueOrThrow({ where: { id: p.supplierId }, select: { publicId: true } })).publicId,
    name: state.name,
    sku: p.sku,
    category,
    description: state.description,
    keywords: state.keywords,
    hsCode: state.hsCode,
    images: state.images.map((im, i) => ({ uploadId: im.uploadId, url: urls.get(im.uploadId)!, alt: im.alt, position: i })),
    videoUrl: state.videoUrl,
    documents: state.documents.map((d) => ({ ...d, contentUrl: urls.get(d.uploadId)! })),
    attributes: state.attributes,
    customSpecs: state.customSpecs,
    materials: state.materials,
    certifications: state.certifications,
    currency: state.currency,
    priceType: state.priceType,
    priceMin: state.priceMin,
    priceMax: state.priceMax,
    priceTiers: state.priceTiers,
    moq: state.moq,
    unit: state.unit,
    availableQty: state.availableQty,
    monthlyCapacity: state.monthlyCapacity,
    leadTimeDays: state.leadTimeDays,
    leadTimeTiers: state.leadTimeTiers,
    packaging: state.packaging,
    exportMarkets: state.exportMarkets,
    portOfLoading: state.portOfLoading,
    incoterms: state.incoterms,
    samplePolicy: state.samplePolicy,
    featured: p.featured,
    publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
    pendingRevision:
      shownRev && opts.includeRevision !== false
        ? {
            id: shownRev.id,
            status: shownRev.status,
            submittedAt: shownRev.submittedAt ? shownRev.submittedAt.toISOString() : null,
            snapshot: shownRev.snapshot as Record<string, unknown>,
          }
        : null,
    moderation: decision,
    stats: statFor(p.id),
    allowedActions: opts.ctx
      ? allowedActionsFor(p, shownRev, {
          write,
          manage,
          appealsOn: flags.FF_MODERATION_APPEALS,
          appealOpen,
          replaceOn: flags.FF_PRODUCT_REVISION_REPLACE,
        })
      : [],
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export async function liveDto(tx: DbOrTx, p: ProductRow, ctx?: SessionContext) {
  return productDto(tx, p, stateFromRow(p, await productDocs(tx, p.id)), { ctx });
}

// ---- loaders ------------------------------------------------------------------------------------------------------

export async function loadOwned(tx: DbOrTx, ctx: SessionContext, publicId: string): Promise<ProductRow> {
  const m = supplierOf(ctx);
  const p = await tx.product.findFirst({
    where: { publicId, supplierId: m.companyId, deletedAt: null },
    include: productInclude,
  });
  if (!p) throw notFound("Product");
  return p;
}

export async function reload(tx: DbOrTx, id: string): Promise<ProductRow> {
  return tx.product.findUniqueOrThrow({ where: { id }, include: productInclude });
}

/** Conditional status write (guards a concurrent transition): `from` must still hold, the version bumps. */
export async function setStatus(
  tx: DbOrTx,
  p: { id: string; status: ProductStatus },
  data: Prisma.ProductUncheckedUpdateManyInput,
): Promise<void> {
  const r = await tx.product.updateMany({ where: { id: p.id, status: p.status, deletedAt: null }, data: { ...data, ...bumpVersion } });
  if (r.count !== 1) {
    const cur = await tx.product.findUnique({ where: { id: p.id }, select: { status: true } });
    throw conflict("invalid_state_transition", "This product changed while you were working. Reload and try again.", {
      currentStatus: cur?.status ?? "deleted",
    });
  }
}

function slugify(name: string): string {
  const s = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return s || "product";
}

async function uniqueSlug(tx: DbOrTx, supplierId: string, name: string): Promise<string> {
  const base = slugify(name);
  const taken = new Set(
    (await tx.product.findMany({ where: { supplierId, slug: { startsWith: base } }, select: { slug: true } })).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let i = 2; i < 10_000; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  return `${base}-${Date.now()}`;
}

/** Creates a draft from a state (PRD-02, PRD-09, PRD-14) and writes `product.created`. */
export async function createDraft(
  tx: DbOrTx,
  ctx: SessionContext,
  supplierId: string,
  s: ProductState,
  meta: RequestMeta,
  extra: { productImportId?: string; sku?: string | null; metadata?: Record<string, unknown> } = {},
): Promise<ProductRow> {
  const cols = await columnsOf(tx, s);
  const created = await tx.product.create({
    data: {
      ...(cols as Prisma.ProductUncheckedCreateInput),
      supplierId,
      slug: await uniqueSlug(tx, supplierId, s.name),
      status: "draft",
      sku: extra.sku ?? null,
      productImportId: extra.productImportId ?? null,
    },
    select: { id: true, publicId: true },
  });
  await writeChildren(tx, created.id, s, ctx.user.id);
  await audit(tx, {
    actor: productActor(ctx),
    action: "product.created",
    entityType: "Product",
    entityId: created.id,
    entityPublicId: created.publicId,
    after: { status: "draft", name: s.name, categoryId: s.categoryId },
    metadata: extra.metadata,
    meta,
  });
  return reload(tx, created.id);
}

const touchedOf = (input: object) => new Set(Object.keys(input).filter((k) => k !== "version"));

// ---- PRD-01 -------------------------------------------------------------------------------------------------------

export async function listSupplierProducts(ctx: SessionContext, q: z.infer<typeof listSupplierProductsQuerySchema>) {
  const m = supplierOf(ctx);
  const offset = readOffset(q.cursor);
  const base: Prisma.ProductWhereInput = { supplierId: m.companyId, deletedAt: null };
  const where: Prisma.ProductWhereInput = {
    ...base,
    ...(q.status ? { status: q.status } : {}),
    ...(q.categoryId ? { categoryId: q.categoryId } : {}),
    ...(q.certification ? { certifications: { has: q.certification } } : {}),
    ...(q.q
      ? { OR: [{ name: containsText(q.q) }, { sku: containsText(q.q) }, { publicId: { equals: q.q.toUpperCase() } }] }
      : {}),
  };
  const orderBy: Prisma.ProductOrderByWithRelationInput[] =
    q.sort === "name_asc" ? [{ name: "asc" }, { id: "asc" }] : q.sort === "created_desc" ? [{ createdAt: "desc" }, { id: "desc" }] : [{ updatedAt: "desc" }, { id: "desc" }];
  const tx = db();
  const [rows, grouped] = await Promise.all([
    tx.product.findMany({
      where,
      orderBy,
      skip: offset,
      take: q.limit + 1,
      include: { category: { select: { id: true, name: true } }, images: { orderBy: { position: "asc" }, take: 1 } },
    }),
    tx.product.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
  ]);
  const page = rows.slice(0, q.limit);
  const ids = page.map((p) => p.id);
  const [openRevs, statFor, rejections] = await Promise.all([
    tx.productRevision.findMany({ where: { productId: { in: ids }, status: { in: [...OPEN_REVISION_STATUSES] } }, select: { productId: true } }),
    stats30d(tx, ids),
    Promise.all(page.filter((p) => p.status === "rejected").map(async (p) => [p.id, (await latestDecision(tx, p.publicId))?.reasonCode ?? null] as const)),
  ]);
  const hasRev = new Set(openRevs.map((r) => r.productId));
  const rejection = new Map(rejections);
  const thumbs = await productFileUrls(tx, page.flatMap((p) => (p.images[0]?.fileObjectId ? [p.images[0].fileObjectId] : [])));
  const counts = { all: 0, draft: 0, pending_review: 0, approved: 0, rejected: 0, changes_requested: 0, archived: 0 };
  for (const g of grouped) {
    counts[g.status] = g._count._all;
    counts.all += g._count._all;
  }
  return {
    items: page.map((p) => {
      const st = statFor(p.id);
      return {
        id: p.publicId,
        name: p.name,
        sku: p.sku,
        status: p.status,
        category: { id: p.category.id, name: p.category.name },
        thumbnailUrl: p.images[0]?.fileObjectId ? (thumbs.get(p.images[0].fileObjectId) ?? null) : null,
        priceMin: money(p.priceMinMinor, p.currency),
        priceMax: money(p.priceMaxMinor, p.currency),
        moq: p.moq,
        unit: p.unit || null,
        hasPendingRevision: p.status === "approved" && hasRev.has(p.id),
        rejectionReason: rejection.get(p.id) ?? null,
        views30d: st.views30d,
        inquiries30d: st.inquiries30d,
        updatedAt: p.updatedAt.toISOString(),
      };
    }),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    counts,
  };
}

// ---- PRD-02 -------------------------------------------------------------------------------------------------------

export async function createSupplierProduct(ctx: SessionContext, input: ProductInput, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierOf(ctx);
  return db().$transaction(async (tx) => {
    const s = applyInput(emptyState(input.name!, input.categoryId!), input);
    await validateDraft(tx, s, { supplierId: m.companyId, userId: ctx.user.id, productId: null, touched: touchedOf(input) });
    const p = await createDraft(tx, ctx, m.companyId, s, meta);
    return liveDto(tx, p, ctx);
  });
}

// ---- PRD-03 -------------------------------------------------------------------------------------------------------

export async function getSupplierProduct(ctx: SessionContext, publicId: string) {
  const tx = db();
  return liveDto(tx, await loadOwned(tx, ctx, publicId), ctx);
}

// ---- PRD-04 -------------------------------------------------------------------------------------------------------

export async function updateSupplierProduct(ctx: SessionContext, publicId: string, input: ProductUpdateInput, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierOf(ctx);
  const { version, ...fields } = input;
  const touched = touchedOf(input);
  const flags = await getFlags();
  return db().$transaction(async (tx) => {
    const p = await loadOwned(tx, ctx, publicId);
    if (p.version !== version) {
      throw conflict("stale_version", "This product was updated by someone else. Reload to see the changes.", { currentVersion: p.version });
    }
    if (p.status === "pending_review" || p.status === "archived") {
      throw conflict("locked", p.status === "archived" ? "Unarchive this product to edit it." : "This product is waiting for review and can't be edited.", {
        currentStatus: p.status,
      });
    }
    const live = stateFromRow(p, await productDocs(tx, p.id));
    const vctx: ValidationContext = { supplierId: m.companyId, userId: ctx.user.id, productId: p.id, touched };
    const bump = () =>
      versionedUpdate({
        what: "product",
        expected: version,
        update: () => tx.product.updateMany({ where: { id: p.id, version }, data: bumpVersion }),
        current: async () => (await tx.product.findUnique({ where: { id: p.id }, select: { version: true } }))?.version ?? null,
      });

    if (p.status !== "approved") {
      const next = applyInput(live, fields);
      await validateDraft(tx, next, vctx);
      await versionedUpdate({
        what: "product",
        expected: version,
        update: async () => tx.product.updateMany({ where: { id: p.id, version }, data: { ...(await columnsOf(tx, next)), ...bumpVersion } }),
        current: async () => (await tx.product.findUnique({ where: { id: p.id }, select: { version: true } }))?.version ?? null,
      });
      await writeChildren(tx, p.id, next, ctx.user.id);
      await audit(tx, {
        actor: productActor(ctx),
        action: "product.updated",
        entityType: "Product",
        entityId: p.id,
        entityPublicId: p.publicId,
        after: { fields: [...touched] },
        meta,
      });
      return liveDto(tx, await reload(tx, p.id), ctx);
    }

    // Approved: edit the single open revision; the live version stays visible (BR-PRD-03).
    const rev = await openRevision(tx, p.id);
    if (rev?.status === "pending_review" && !flags.FF_PRODUCT_REVISION_REPLACE) {
      throw conflict("revision_pending", "Your earlier changes are waiting for review. Edit again once they are decided.", {
        currentStatus: "pending_review",
      });
    }
    const base = rev ? stateFromSnapshot(rev.snapshot, live) : live;
    const next = applyInput(base, fields);
    await validateDraft(tx, next, vctx);
    await bump();
    const snapshot = next as unknown as Prisma.InputJsonValue;
    let revisionId = rev?.id ?? null;
    if (!rev) {
      const last = await tx.productRevision.aggregate({ where: { productId: p.id }, _max: { revisionNo: true } });
      const created = await tx.productRevision.create({
        data: { productId: p.id, revisionNo: (last._max.revisionNo ?? 0) + 1, snapshot, status: "draft", submittedById: ctx.user.id },
      });
      revisionId = created.id;
      await audit(tx, {
        actor: productActor(ctx),
        action: "product_revision.updated",
        entityType: "ProductRevision",
        entityId: created.id,
        entityPublicId: p.publicId,
        after: { status: "draft", revisionNo: created.revisionNo, fields: [...touched] },
        metadata: { created: true },
        meta,
      });
    } else {
      const data: Prisma.ProductRevisionUpdateInput = { snapshot };
      if (rev.status === "rejected" || rev.status === "changes_requested") {
        await transition(tx, {
          entity: "product_revision",
          entityId: rev.id,
          entityPublicId: p.publicId,
          from: rev.status,
          to: "draft",
          action: "edit",
          actor: productActor(ctx),
          after: { fields: [...touched] },
          meta,
        });
        data.status = "draft";
      } else {
        // draft, or pending_review with FF_PRODUCT_REVISION_REPLACE on (BR-PRD-20: queue age restarts).
        if (rev.status === "pending_review") data.submittedAt = now();
        await audit(tx, {
          actor: productActor(ctx),
          action: "product_revision.updated",
          entityType: "ProductRevision",
          entityId: rev.id,
          entityPublicId: p.publicId,
          before: { status: rev.status },
          after: { status: rev.status, fields: [...touched] },
          meta,
        });
      }
      await tx.productRevision.update({ where: { id: rev.id }, data });
    }
    await attachRevisionFiles(tx, revisionId!, [...next.images.map((i) => i.uploadId), ...next.documents.map((d) => d.uploadId)]);
    return liveDto(tx, await reload(tx, p.id), ctx);
  });
}

// ---- PRD-05 -------------------------------------------------------------------------------------------------------

/** BR-PRD-17 (FF_UNVERIFIED_SUPPLIER_LISTING off): the supplier must be at least Verified; never while suspended. */
export async function assertSupplierMaySubmit(tx: DbOrTx, supplierId: string): Promise<void> {
  const s = await tx.supplierCompany.findUniqueOrThrow({ where: { id: supplierId }, select: { status: true, verificationLevel: true } });
  if (s.status === "suspended") throw forbidden("supplier_suspended", "Your company is suspended, so products can't be submitted.");
  const flags = await getFlags();
  if (!flags.FF_UNVERIFIED_SUPPLIER_LISTING && (s.verificationLevel === "unverified" || s.status !== "active")) {
    throw forbidden("supplier_not_verified", "Get your company verified before submitting products for review.");
  }
}

/** PRD-05 submit inside a transaction (also PRD-14 CSV import, BR-PRD-18): transition + audit, flag-rule hits, queue entry. */
export async function submitInTx(tx: DbOrTx, ctx: SessionContext, p: ProductRow, meta: RequestMeta): Promise<void> {
  const live = stateFromRow(p, await productDocs(tx, p.id));
  if (p.status === "approved") {
    const rev = await openRevision(tx, p.id);
    // BR-PRD-20 (FF_PRODUCT_REVISION_REPLACE, B-50): an edit of the queued revision already updated it in place and
    // restarted its queue age (PRD-04), so submitting it again is a no-op, not a transition (WF-041 "Submit Changes").
    if (rev?.status === "pending_review" && (await getFlags()).FF_PRODUCT_REVISION_REPLACE) return;
    if (!rev || rev.status === "pending_review") {
      // No working revision to send, or it is already in the queue: approved → pending_review is not a move.
      await transition(tx, { entity: "product", entityId: p.id, entityPublicId: p.publicId, from: "approved", to: "pending_review", action: "submit", actor: productActor(ctx), meta });
      return;
    }
    const s = stateFromSnapshot(rev.snapshot, live);
    await assertSupplierMaySubmit(tx, p.supplierId);
    await validateForSubmit(tx, s);
    const hits = await recordProductHits(tx, { id: p.id, supplierId: p.supplierId, revisionId: rev.id, facts: factsOf(s, p.sku) });
    await transition(tx, {
      entity: "product_revision",
      entityId: rev.id,
      entityPublicId: p.publicId,
      from: rev.status as ProductRevisionStatus,
      to: "pending_review",
      action: "submit",
      actor: productActor(ctx),
      after: { revisionNo: rev.revisionNo },
      metadata: { flagHits: hits.map((h) => h.ruleId) },
      meta,
    });
    const r = await tx.productRevision.updateMany({
      where: { id: rev.id, status: rev.status },
      data: { status: "pending_review", submittedAt: now(), submittedById: ctx.user.id, reviewedAt: null, reviewedById: null, reasonCode: null, comments: Prisma.DbNull },
    });
    if (r.count !== 1) throw conflict("invalid_state_transition", "This revision changed while you were working. Reload and try again.");
    await tx.product.update({ where: { id: p.id }, data: bumpVersion });
    await warnSender(tx, ctx, p, hits);
    return;
  }
  // Check the move first (409 before 422), then the content; transition() writes the audit row with the hits.
  assertTransition(productMachine, p.status, "pending_review", "submit");
  await assertSupplierMaySubmit(tx, p.supplierId);
  await validateForSubmit(tx, live);
  const hits = await recordProductHits(tx, { id: p.id, supplierId: p.supplierId, revisionId: null, facts: factsOf(live, p.sku) });
  await transition(tx, {
    entity: "product",
    entityId: p.id,
    entityPublicId: p.publicId,
    from: p.status,
    to: "pending_review",
    action: "submit",
    actor: productActor(ctx),
    metadata: { flagHits: hits.map((h) => h.ruleId) },
    meta,
  });
  await setStatus(tx, p, { status: "pending_review" });
  await warnSender(tx, ctx, p, hits);
}

/** BR-PRD-22 "Warn sender" (FF_FLAG_RULE_EXTRAS): an in-app notice to the submitter; the item is still reviewed. */
async function warnSender(tx: DbOrTx, ctx: SessionContext, p: ProductRow, hits: { action: string }[]): Promise<void> {
  if (!hits.some((h) => h.action === "warn")) return;
  // In-app only (as before); the submitter's product.moderation in-app switch applies (BR-NOT-17).
  await dispatchRendered(
    tx,
    {
      type: "product.flag_warning",
      title: "Your listing matched a review rule",
      body: `${p.name} (${p.publicId}) will get a closer look from our moderators.`,
      link: `/supplier/products/${p.publicId}`,
      workspace: "supplier",
      category: "products",
    },
    [{ userId: ctx.user.id, email: ctx.user.email }],
    { productId: p.publicId },
  );
}

export async function submitSupplierProduct(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    const p = await loadOwned(tx, ctx, publicId);
    await submitInTx(tx, ctx, p, meta);
    return liveDto(tx, await reload(tx, p.id), ctx);
  });
}

// ---- PRD-06 / PRD-07 -----------------------------------------------------------------------------------------------

async function archiveInTx(tx: DbOrTx, ctx: SessionContext, p: ProductRow, reason: string | null, meta: RequestMeta): Promise<void> {
  const rev = p.status === "approved" ? await openRevision(tx, p.id) : null;
  if (rev?.status === "pending_review") {
    throw conflict("revision_pending", "Changes to this product are waiting for review. Archive it once they are decided.", { currentStatus: p.status });
  }
  await transition(tx, {
    entity: "product",
    entityId: p.id,
    entityPublicId: p.publicId,
    from: p.status,
    to: "archived",
    action: "archive",
    actor: productActor(ctx),
    after: { reason },
    metadata: rev ? { discardedRevisionId: rev.id, discardedRevisionNo: rev.revisionNo } : undefined,
    meta,
  });
  // An unsubmitted (or sent-back) working copy of a live product is discarded with the archive.
  if (rev) {
    // Review M1 NF-3: files only the discarded working copy used become free again instead of staying attached to a
    // deleted revision.
    await releaseRevisionFiles(tx, rev.id);
    await tx.productRevision.delete({ where: { id: rev.id } });
  }
  await setStatus(tx, p, { status: "archived", archivedFromStatus: p.status, archivedAt: now(), featured: false });
}

export async function archiveSupplierProduct(
  ctx: SessionContext,
  publicId: string,
  body: Partial<z.infer<typeof reasonRequestSchema>>,
  meta: RequestMeta,
) {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  return db().$transaction(async (tx) => {
    const p = await loadOwned(tx, ctx, publicId);
    await archiveInTx(tx, ctx, p, body.reason ?? null, meta);
    return liveDto(tx, await reload(tx, p.id), ctx);
  });
}

export async function unarchiveSupplierProduct(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const flags = await getFlags();
  return db().$transaction(async (tx) => {
    const p = await loadOwned(tx, ctx, publicId);
    // BR-PRD-14 (FF_PRODUCT_LIFECYCLE_EXT, B-39): back to Approved when archived from Approved and the category is
    // still active; otherwise (and always with the flag off) back to Draft for re-moderation.
    const live = flags.FF_PRODUCT_LIFECYCLE_EXT && p.status === "archived" && p.archivedFromStatus === "approved" && p.category.status === "active";
    const to = live ? "approved" : "draft";
    await transition(tx, {
      entity: "product",
      entityId: p.id,
      entityPublicId: p.publicId,
      from: p.status,
      to,
      action: live ? "unarchive_live" : "unarchive",
      actor: productActor(ctx),
      meta,
    });
    await setStatus(tx, p, { status: to, archivedFromStatus: null, archivedAt: null, ...(live ? {} : { publishedAt: null }) });
    return liveDto(tx, await reload(tx, p.id), ctx);
  });
}

// ---- PRD-08 -------------------------------------------------------------------------------------------------------

export async function deleteSupplierProduct(ctx: SessionContext, publicId: string, meta: RequestMeta): Promise<void> {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  await db().$transaction(async (tx) => {
    const p = await loadOwned(tx, ctx, publicId);
    if (p.status !== "draft") {
      throw conflict("invalid_state_transition", "Only draft products can be deleted. Archive it instead.", {
        currentStatus: p.status,
        attemptedAction: "delete",
      });
    }
    const r = await tx.product.updateMany({ where: { id: p.id, status: "draft", deletedAt: null }, data: { deletedAt: now(), ...bumpVersion } });
    if (r.count !== 1) throw notFound("Product");
    // Files only this draft used become free again (other products of the supplier may share them).
    await tx.fileObject.updateMany({ where: { attachedType: ATTACH_TYPE, attachedId: p.id }, data: { attachedType: null, attachedId: null, status: "ready" } });
    await audit(tx, {
      actor: productActor(ctx),
      action: "product.deleted",
      entityType: "Product",
      entityId: p.id,
      entityPublicId: p.publicId,
      before: { status: "draft", name: p.name },
      meta,
    });
  });
}

// ---- PRD-09 -------------------------------------------------------------------------------------------------------

export async function duplicateSupplierProduct(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierOf(ctx);
  return db().$transaction(async (tx) => {
    const p = await loadOwned(tx, ctx, publicId);
    const s = stateFromRow(p, await productDocs(tx, p.id));
    const copy = { ...s, name: `${s.name} (copy)`.slice(0, 160) };
    const created = await createDraft(tx, ctx, m.companyId, copy, meta, { sku: null, metadata: { duplicatedFrom: p.publicId } });
    return liveDto(tx, created, ctx);
  });
}

// ---- PRD-10 -------------------------------------------------------------------------------------------------------

const HISTORY_TYPES: Record<string, string> = {
  "product.created": "created",
  "product.submitted": "submitted",
  "product_revision.submitted": "revision_submitted",
  "product.approved": "approved",
  "product_revision.approved": "approved",
  "product.rejected": "rejected",
  "product_revision.rejected": "rejected",
  "product.changes_requested": "changes_requested",
  "product_revision.changes_requested": "changes_requested",
  "product.archived": "archived",
  "product.unarchived": "unarchived",
  "product.category_reassigned": "category_reassigned",
  "moderation_appeal.created": "appeal_opened",
  "moderation_appeal.decided": "appeal_decided",
};

/** Approval history from the audit log. `staffNames`: real staff names (admin views); suppliers see "Tenzen moderation". */
export async function productHistory(
  tx: DbOrTx,
  publicId: string,
  o: { staffNames: boolean; cursor?: string; limit: number },
) {
  const offset = readOffset(o.cursor);
  const rows = await tx.auditLog.findMany({
    where: { entityPublicId: publicId, action: { in: Object.keys(HISTORY_TYPES) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: o.limit + 1,
  });
  const page = rows.slice(0, o.limit);
  const userIds = [...new Set(page.flatMap((r) => (r.actorId ? [r.actorId] : [])))];
  const users = new Map((await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return {
    items: page.map((r) => {
      const after = (r.after ?? {}) as { reasonCode?: string | null; note?: string | null; reason?: string | null; fieldComments?: Record<string, string> };
      const staff = r.actorRole?.startsWith("staff:") ?? false;
      const system = !r.actorId || r.actorRole === "system";
      const actor = system
        ? { id: null, name: "System", kind: "system" as const, role: null }
        : staff
          ? o.staffNames
            ? { id: r.actorId, name: users.get(r.actorId!) ?? "Staff", kind: "staff" as const, role: r.actorRole }
            : { id: null, name: "Tenzen moderation", kind: "staff" as const, role: null }
          : { id: r.actorId, name: users.get(r.actorId!) ?? "User", kind: "user" as const, role: r.actorRole };
      return {
        at: r.createdAt.toISOString(),
        type: HISTORY_TYPES[r.action]!,
        actor,
        reasonCode: after.reasonCode ?? null,
        note: after.note ?? after.reason ?? null,
        fieldComments: after.fieldComments ?? null,
      };
    }),
    nextCursor: rows.length > o.limit ? offsetCursor(offset + o.limit) : null,
  };
}

export async function getSupplierProductHistory(ctx: SessionContext, publicId: string, q: { cursor?: string; limit: number }) {
  const tx = db();
  const p = await loadOwned(tx, ctx, publicId);
  return productHistory(tx, p.publicId, { staffNames: false, ...q });
}

// ---- PRD-11 -------------------------------------------------------------------------------------------------------

export async function bulkSupplierProducts(ctx: SessionContext, body: z.infer<typeof productBulkSchema>, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const results: { id: string; ok: boolean; error: { code: string; message: string } | null }[] = [];
  for (const id of body.productIds) {
    try {
      await db().$transaction(async (tx) => {
        const p = await loadOwned(tx, ctx, id);
        if (body.action === "archive") await archiveInTx(tx, ctx, p, null, meta);
        else await submitInTx(tx, ctx, p, meta);
      });
      results.push({ id, ok: true, error: null });
    } catch (e) {
      const err = e instanceof ApiError ? e : toApiError(e);
      if (err.code === "INTERNAL_ERROR") console.error("[bulk products]", e);
      results.push({ id, ok: false, error: { code: err.code, message: err.message } });
    }
  }
  return { results };
}
