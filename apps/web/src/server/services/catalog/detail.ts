// CATL-03 product detail, CATL-04 related lists, CATL-06 supplier profile, CATL-07 supplier catalogue
// (WF-006/007/009; spec 04 §3, §5; BR-DISC-04/05, BR-SUP-01/02, BR-VER-15, BR-ACC-10, BR-FILE-07/09, BR-PRD-03).
// Single-entity reads decide their state with the row checks of the visibility module, never a copy of the rule.
import { Prisma, type DbOrTx } from "@tenzen/db";
import type { FlagKey } from "@tenzen/shared";
import { db } from "../../db";
import { ApiError } from "../../http/errors";
import {
  isCategoryIdPublic,
  isProductApprovedLive,
  isProductPublic,
  isSupplierListable,
  isSupplierProfileReachable,
  publicProductSql,
  publicProductWhere,
  type ProductVisibilityRow,
  type SupplierVisibilityRow,
  type VisibilityContext,
} from "../../catalog/visibility";
import type { SessionContext } from "../../session";
import {
  displayPriceOf,
  keySpecsOf,
  productCards,
  publicMetrics,
  servedUrls,
  supplierCards,
  supplierRef,
  supplierRefSelect,
  uploadIdOfPath,
  yearsInBusiness,
} from "./cards";
import { categoryRef, subtreeIds } from "./categories";
import { supplierRatings } from "./ratings";
import { searchProducts, type ProductSearchDeps } from "./product-search";

type Flags = Record<FlagKey, boolean>;

/** BR-DISC-04: one body for every non-served product, so existence is not revealed. */
export const productUnavailable = () => new ApiError("NOT_FOUND", "Product not found.", { reason: "product_unavailable" });
/** BR-SUP-02: suspended, deleted or unknown supplier profile. */
export const supplierUnavailable = () => new ApiError("NOT_FOUND", "Supplier not found.", { reason: "supplier_unavailable" });

/** BR-DISC-11 (proposed, FF_PRODUCT_ORDER_COUNT, B-60): orders in Accepted … Completed. */
const COUNTED_ORDER_STATUSES = [
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
  "completed",
] as const;

// ---- actions (server-computed availability, not the caller's permission) ----------------------------------------
// Request quote (D3) and Request order (D-01) are unconditional since the M3 / M4 release switches were removed
// (T5-00, M5 scope §9 D1); only the page state decides.

export function productActions(available: boolean) {
  return { sendInquiry: available, requestQuote: available, requestOrder: available, save: available };
}

export function supplierActions(active: boolean) {
  return { sendInquiry: active, requestQuote: active, save: active };
}

// ---- CATL-03 ------------------------------------------------------------------------------------------------------

const detailInclude = {
  supplier: { select: { ...supplierRefSelect, status: true, deletedAt: true, area: true, exportMarkets: true } },
  category: { select: { id: true, slug: true, name: true } },
  hsCode: { select: { code: true } },
  images: { orderBy: [{ position: "asc" }, { id: "asc" }] },
} as const satisfies Prisma.ProductInclude;
type DetailRow = Prisma.ProductGetPayload<{ include: typeof detailInclude }>;

const asArray = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

async function orderCountForProduct(productId: string): Promise<number | null> {
  const rows = await db().$queryRaw<{ n: bigint }[]>`
    SELECT count(DISTINCT o.id) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE oi.product_id = ${productId}::uuid AND o.status::text = ANY(${[...COUNTED_ORDER_STATUSES]}::text[])`;
  const n = Number(rows[0]?.n ?? 0);
  return n > 0 ? n : null;
}

async function orderCountForSupplier(supplierId: string): Promise<number | null> {
  const n = await db().order.count({ where: { supplierId, status: { in: [...COUNTED_ORDER_STATUSES] } } });
  return n > 0 ? n : null;
}

/** Product documents tab (BR-FILE-07 / BR-FILE-09): spec sheets and test reports downloadable; certificates badges. */
async function productDocuments(client: DbOrTx, productId: string, flags: Flags) {
  const docs = await client.document.findMany({
    where: { ownerType: "product", ownerId: productId, deletedAt: null, kind: { in: ["spec_sheet", "test_report", "certification"] } },
    select: { id: true, kind: true, fileName: true, sizeBytes: true, fileObjectId: true, issuer: true, expiresAt: true, visibility: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const urls = await servedUrls(client, docs.map((d) => d.fileObjectId));
  return docs.flatMap((d) => {
    const cert = d.kind === "certification";
    if (!cert && d.visibility !== "public") return [];
    const downloadable = d.visibility === "public" && (!cert || flags.FF_PUBLIC_CERTIFICATE_DOWNLOAD);
    const url = downloadable && d.fileObjectId ? (urls.get(d.fileObjectId) ?? null) : null;
    if (!cert && !url) return [];
    return [
      {
        id: d.id,
        kind: d.kind,
        title: d.fileName ?? d.kind,
        fileName: d.fileName,
        sizeBytes: d.sizeBytes,
        downloadUrl: url,
        badgeOnly: url === null,
        issuer: d.issuer,
        expiresAt: d.expiresAt ? d.expiresAt.toISOString().slice(0, 10) : null,
      },
    ];
  });
}

async function fullProduct(p: DetailRow, deps: ProductSearchDeps, client: DbOrTx) {
  const [defs, documents, urls] = await Promise.all([
    client.categoryAttribute.findMany({
      where: { categoryId: p.categoryId },
      select: { key: true, name: true, unit: true, showOnCard: true },
      orderBy: [{ position: "asc" }, { name: "asc" }],
    }),
    productDocuments(client, p.id, deps.flags),
    servedUrls(client, [...p.images.map((i) => i.fileObjectId), uploadIdOfPath(p.supplier.logoUrl)]),
  ]);
  const values = p.attributes && typeof p.attributes === "object" ? (p.attributes as Record<string, unknown>) : {};
  const stored = p.currency.trim();
  return {
    id: p.publicId,
    slug: p.slug,
    name: p.name,
    category: { id: p.category.id, slug: p.category.slug, name: p.category.name },
    thumbnailUrl: p.images[0]?.fileObjectId ? (urls.get(p.images[0].fileObjectId) ?? null) : null,
    priceType: p.priceType,
    priceMin: p.priceMinMinor === null ? null : { amountMinor: Number(p.priceMinMinor), currency: stored },
    priceMax: p.priceMaxMinor === null ? null : { amountMinor: Number(p.priceMaxMinor), currency: stored },
    displayPrice: displayPriceOf(deps.fx, p, deps.display),
    unit: p.unit,
    moq: p.moq,
    availability: p.stockType,
    leadTimeDays: p.leadTimeDays,
    featured: p.featured,
    certifications: p.certifications,
    exportMarkets: p.exportMarkets,
    incoterms: p.incoterms,
    keySpecs: keySpecsOf(p.attributes, defs.filter((d) => d.showOnCard)),
    supplier: supplierRef(p.supplier, urls, deps.flags),
    publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
    sku: p.sku,
    breadcrumbs: deps.tree.byId.get(p.categoryId)?.path ?? [categoryRef(p.category)],
    description: p.description,
    images: p.images.flatMap((im) => {
      const url = im.fileObjectId ? urls.get(im.fileObjectId) : undefined;
      return url ? [{ uploadId: im.fileObjectId!, url, alt: im.alt, position: im.position }] : [];
    }),
    videoUrl: p.videoUrl,
    specifications: defs.flatMap((d) => {
      const v = values[d.key];
      if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) return [];
      return [{ key: d.key, name: d.name, value: Array.isArray(v) ? v.map(String).join(", ") : String(v), unit: d.unit }];
    }),
    customSpecs: asArray<{ name: string; value: string }>(p.customSpecs).filter((c) => c && typeof c.name === "string"),
    materials: p.materials,
    hsCode: p.hsCode?.code ?? null,
    priceTiers: asArray<{ minQty: number; unitPrice: { amountMinor: number; currency: string } }>(p.priceTiers),
    availableQty: p.availableQty,
    monthlyCapacity: p.monthlyCapacity,
    leadTimeTiers: asArray<{ minQty: number; days: number }>(p.leadTimeTiers),
    packaging: p.packaging,
    portOfLoading: p.portOfLoading,
    samplePolicy: p.samplePolicy,
    documents,
  };
}

export type ProductPageState = "available" | "supplier_suspended" | "supplier_unverified";

/**
 * CATL-03's state decision for one product row (pure): which page `/p/:slug-:id` serves, or null for the BR-DISC-04
 * 404. `categoryPublic` is the category's BR-DISC-05 check. Shared by productDetail and the proxy's 404 probe
 * (server/seo/not-found-probe.ts, SEO-02), so both decide with the same rule.
 */
export function productPageState(
  p: ProductVisibilityRow,
  s: SupplierVisibilityRow,
  ctx: VisibilityContext,
  categoryPublic: boolean,
  flags: Pick<Flags, "FF_UNVERIFIED_PRODUCT_PAGE">,
): ProductPageState | null {
  const live = isProductApprovedLive(p);
  if (isProductPublic(p, s, ctx) && categoryPublic) return "available";
  // BR-SUP-01: suspended = not deleted but not reachable. BR-DISC-13: reachable, not listable, and active (a pending
  // supplier's product stays 404).
  if (live && categoryPublic && s.deletedAt === null && !isSupplierProfileReachable(s)) return "supplier_suspended";
  if (
    live &&
    categoryPublic &&
    flags.FF_UNVERIFIED_PRODUCT_PAGE &&
    isSupplierProfileReachable(s) &&
    !isSupplierListable(s) &&
    s.status === "active"
  ) {
    return "supplier_unverified";
  }
  return null;
}

/**
 * CATL-03 (CatalogProductDetail). States: `available` (BR-DISC-05), `supplier_suspended` (BR-SUP-01 notice: stub,
 * every action false, up to 8 public alternatives of the same category), `supplier_unverified` (BR-DISC-13, only
 * while FF_UNVERIFIED_PRODUCT_PAGE is on). Anything else is the same 404 `product_unavailable` (BR-DISC-04).
 * The live row is read, never a ProductRevision (BR-PRD-03). `product.slug` is the canonical slug: the page answers
 * 308 when the URL slug differs (ADR-007 §4).
 */
export async function productDetail(publicId: string, deps: ProductSearchDeps, client: DbOrTx = db()) {
  const p = await client.product.findUnique({ where: { publicId }, include: detailInclude });
  if (!p) throw productUnavailable();
  const flags = deps.flags;
  const categoryPublic = isCategoryIdPublic(p.categoryId, deps.ctx) && deps.tree.byId.has(p.categoryId);
  const s = p.supplier;

  const state = productPageState(p, s, deps.ctx, categoryPublic, flags);
  if (!state) throw productUnavailable();

  if (state === "supplier_suspended") {
    const cat = deps.tree.byId.get(p.categoryId)!;
    const altIds = await client.product.findMany({
      where: { ...publicProductWhere(deps.ctx), categoryId: p.categoryId, id: { not: p.id } },
      select: { id: true },
      orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
      take: 8,
    });
    return {
      state,
      notice: "supplier_suspended" as const,
      product: { id: p.publicId, slug: p.slug, name: p.name, category: categoryRef(cat) },
      supplier: null,
      actions: productActions(false),
      trust: { orderCount: null },
      faq: [],
      alternatives: await productCards(client, altIds.map((a) => a.id), deps.fx, deps.display, flags, deps.ctx),
    };
  }

  const available = state === "available";
  const [product, productOrders, supplierOrders, faq] = await Promise.all([
    fullProduct(p, deps, client),
    flags.FF_PRODUCT_ORDER_COUNT ? orderCountForProduct(p.id) : Promise.resolve(null),
    flags.FF_PRODUCT_ORDER_COUNT ? orderCountForSupplier(s.id) : Promise.resolve(null),
    flags.FF_PRODUCT_FAQ
      ? client.kbArticle.findMany({
          where: { status: "published", deletedAt: null, tags: { has: "product-faq" } },
          select: { publicId: true, slug: true, title: true },
          orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
          take: 10,
        })
      : Promise.resolve([]),
  ]);
  return {
    state,
    notice: available ? null : ("supplier_unverified" as const),
    product,
    supplier: { ...product.supplier, area: s.area, exportMarkets: s.exportMarkets, orderCount: supplierOrders },
    actions: productActions(available),
    trust: { orderCount: productOrders },
    faq: faq.map((a) => ({ id: a.publicId, slug: a.slug, title: a.title })),
    alternatives: [],
  };
}

// ---- CATL-04 ------------------------------------------------------------------------------------------------------

/** CATL-04: related products (leaf, then parent subtree; other suppliers first; newest) and similar suppliers. */
export async function relatedFor(publicId: string, deps: ProductSearchDeps, client: DbOrTx = db()) {
  const p = await client.product.findFirst({
    where: { publicId, ...publicProductWhere(deps.ctx) },
    select: { id: true, supplierId: true, categoryId: true },
  });
  if (!p) throw productUnavailable();
  const cat = deps.tree.byId.get(p.categoryId);
  if (!cat) throw productUnavailable();
  const pick = async (categoryIds: string[], exclude: string[], take: number) =>
    take <= 0
      ? []
      : client.$queryRaw<{ id: string }[]>`
          SELECT p.id::text AS id FROM products p
          WHERE ${publicProductSql(deps.ctx, "p")} AND p.category_id = ANY(${categoryIds}::uuid[])
            AND NOT (p.id = ANY(${exclude}::uuid[]))
          ORDER BY (p.supplier_id = ${p.supplierId}::uuid) ASC, p.published_at DESC NULLS LAST, p.id ASC
          LIMIT ${take}`;
  const first = await pick([cat.id], [p.id], 8);
  const parent = cat.parentId ? deps.tree.byId.get(cat.parentId) : undefined;
  const second = parent
    ? await pick(subtreeIds(parent).filter((id) => id !== cat.id), [p.id, ...first.map((r) => r.id)], 8 - first.length)
    : [];
  const subtree = subtreeIds(cat);
  const suppliers = await client.$queryRaw<{ id: string }[]>`
    SELECT s.id::text AS id FROM supplier_companies s
    JOIN LATERAL (SELECT count(*) AS n FROM products p WHERE p.supplier_id = s.id AND ${publicProductSql(deps.ctx, "p")}) pc ON TRUE
    WHERE s.id <> ${p.supplierId}::uuid
      AND EXISTS (SELECT 1 FROM products p WHERE p.supplier_id = s.id AND p.category_id = ANY(${subtree}::uuid[]) AND ${publicProductSql(deps.ctx, "p")})
    ORDER BY ${LEVEL_ORDER_SQL} DESC, pc.n DESC, s.id ASC
    LIMIT 4`;
  const [productsOut, suppliersOut] = await Promise.all([
    productCards(client, [...first, ...second].map((r) => r.id), deps.fx, deps.display, deps.flags, deps.ctx),
    supplierCards(client, suppliers.map((r) => r.id), deps.ctx, deps.tree, deps.flags),
  ]);
  return { products: productsOut, suppliers: suppliersOut };
}

/** Verification level rank (audited > verified_exporter > verified) for the "verified suppliers" orderings. */
export const LEVEL_ORDER_SQL = Prisma.sql`(CASE s.verification_level WHEN 'audited' THEN 3 WHEN 'verified_exporter' THEN 2 WHEN 'verified' THEN 1 ELSE 0 END)`;

// ---- CATL-06 ------------------------------------------------------------------------------------------------------

const COMPANY_DOCUMENT_LABELS: Record<string, string> = {
  trade_license: "Trade licence verified",
  tin_bin: "TIN / BIN verified",
  erc: "Export registration (ERC) verified",
  irc: "Import registration (IRC) verified",
  audit_report: "Factory audit report verified",
  factory_evidence: "Factory evidence verified",
};
const CERT_STATUS: Record<string, "valid" | "expiring" | "expired"> = { approved: "valid", expiring: "expiring", expired: "expired" };

/** BR-ACC-10: contact details only for a signed-in caller holding a buyer membership, when visibility is not hidden. */
export function contactBlock(
  s: { contactVisibility: string; contactName: string | null; contactDesignation: string | null; contactPhone: string | null; contactWhatsapp: string | null; contactEmail: string | null; website: string | null },
  active: boolean,
  session: SessionContext | null,
) {
  const buyer = !!session?.memberships.some((m) => m.companyKind === "buyer");
  if (!active || !buyer || s.contactVisibility === "hidden" || !s.contactName) {
    return { mode: "via_tenzen" as const, person: null, website: null };
  }
  return {
    mode: "shown" as const,
    person: {
      name: s.contactName,
      designation: s.contactDesignation,
      phone: s.contactPhone,
      whatsapp: s.contactWhatsapp,
      email: s.contactEmail,
    },
    website: s.website,
  };
}

/** Trust-panel timeline from decided (approved) verification cases only: submitted, approved, level changes. */
async function verificationTimeline(client: DbOrTx, supplierId: string) {
  const cases = await client.verificationCase.findMany({
    where: { supplierId, status: "approved", decidedAt: { not: null } },
    select: { submittedAt: true, decidedAt: true, levelGranted: true, levelRequested: true },
    orderBy: [{ decidedAt: "asc" }, { id: "asc" }],
  });
  const out: { at: string; event: "submitted" | "approved" | "level_changed"; level: string | null }[] = [];
  let previous: string | null = null;
  for (const c of cases) {
    const level = c.levelGranted ?? c.levelRequested;
    if (c.submittedAt) out.push({ at: c.submittedAt.toISOString(), event: "submitted", level: null });
    out.push({ at: c.decidedAt!.toISOString(), event: previous && previous !== level ? "level_changed" : "approved", level });
    previous = level;
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** CATL-06 (CatalogSupplierProfile). Suspended, deleted or unknown → 404 `supplier_unavailable` (BR-SUP-02). */
export async function supplierProfile(publicId: string, deps: ProductSearchDeps, session: SessionContext | null, client: DbOrTx = db()) {
  const s = await client.supplierCompany.findUnique({ where: { publicId } });
  if (!s || !isSupplierProfileReachable(s)) throw supplierUnavailable();
  const active = isSupplierListable(s);
  const flags = deps.flags;
  const [card] = active
    ? await supplierCards(client, [s.id], deps.ctx, deps.tree, flags)
    : [null];
  const photoIds = s.photoUrls.map(uploadIdOfPath);
  const [urls, docs, timeline, supplierOrders] = await Promise.all([
    servedUrls(client, [uploadIdOfPath(s.logoUrl), uploadIdOfPath(s.coverUrl), ...photoIds]),
    client.document.findMany({
      where: { ownerType: "supplier_company", ownerId: s.id, deletedAt: null },
      select: { id: true, kind: true, fileName: true, sizeBytes: true, fileObjectId: true, issuer: true, expiresAt: true, status: true, visibility: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    verificationTimeline(client, s.id),
    flags.FF_PRODUCT_ORDER_COUNT && active ? orderCountForSupplier(s.id) : Promise.resolve(null),
  ]);
  const docUrls = await servedUrls(client, docs.map((d) => d.fileObjectId));
  const details = new Map(
    (Array.isArray(s.photoDetails) ? (s.photoDetails as { uploadId?: string; caption?: string; kind?: string }[]) : [])
      .filter((d) => d && typeof d.uploadId === "string")
      .map((d) => [d.uploadId!, d]),
  );
  const fileUrl = (path: string | null) => {
    const id = uploadIdOfPath(path);
    return id ? (urls.get(id) ?? null) : null;
  };
  const base = card ?? {
    ...supplierRef(s, urls, flags),
    legalName: s.legalName,
    coverUrl: fileUrl(s.coverUrl),
    area: s.area,
    establishedYear: s.establishedYear,
    employeeRange: s.employeeRange,
    mainCategories: s.mainCategories.flatMap((id) => {
      const c = deps.tree.byId.get(id);
      return c ? [categoryRef(c)] : [];
    }),
    exportMarkets: s.exportMarkets,
    certifications: s.certifications,
    productThumbnails: [],
    publicProductCount: 0,
    // BR-ORD-26 (FF_SUPPLIER_REVIEWS): the same aggregate the card carries.
    rating: (await supplierRatings(client, [s.id], flags)).get(s.id) ?? null,
  };
  return {
    ...base,
    // Unverified profiles: media only while FF_UNVERIFIED_PROFILE_MEDIA is on (BR-DISC-14); `servedUrls` decides.
    logoUrl: fileUrl(s.logoUrl),
    coverUrl: fileUrl(s.coverUrl),
    yearsInBusiness: yearsInBusiness(s.establishedYear),
    metrics: publicMetrics(s, flags),
    state: active ? ("active" as const) : ("unverified" as const),
    notice: active ? null : ("supplier_unverified" as const),
    about: s.about,
    mainProducts: s.mainProducts,
    annualExportRange: s.annualExportRange,
    photos: photoIds.flatMap((id) => {
      const url = id ? urls.get(id) : undefined;
      if (!id || !url) return [];
      const d = details.get(id);
      return [{ url, caption: d?.caption ?? null, kind: (d?.kind as "factory" | "office" | "production" | "other" | undefined) ?? null }];
    }),
    factory: {
      factoryAreaSqft: s.factoryAreaSqft,
      productionLines: s.productionLines,
      machinery: s.machinery,
      qcProcess: s.qcProcess,
      monthlyCapacity: s.monthlyCapacity !== null && s.capacityUnit ? { quantity: s.monthlyCapacity, unit: s.capacityUnit } : null,
    },
    documents: docs.flatMap((d) => {
      if (d.kind !== "catalog" && d.kind !== "brochure") return [];
      const url = d.fileObjectId ? docUrls.get(d.fileObjectId) : undefined;
      if (d.visibility !== "public" || !url) return [];
      return [{ id: d.id, kind: d.kind, title: d.fileName ?? d.kind, fileName: d.fileName, sizeBytes: d.sizeBytes, downloadUrl: url, badgeOnly: false, issuer: null, expiresAt: null }];
    }),
    certificationBadges: docs.flatMap((d) => {
      const status = CERT_STATUS[d.status];
      if (d.kind !== "certification" || !status) return [];
      const url =
        flags.FF_PUBLIC_CERTIFICATE_DOWNLOAD && d.visibility === "public" && d.fileObjectId ? (docUrls.get(d.fileObjectId) ?? null) : null;
      return [{ name: d.fileName ?? "Certification", issuer: d.issuer, expiresAt: d.expiresAt ? d.expiresAt.toISOString().slice(0, 10) : null, status, downloadUrl: url }];
    }),
    companyDocumentBadges: [
      ...new Set(docs.filter((d) => d.status === "approved" && COMPANY_DOCUMENT_LABELS[d.kind]).map((d) => d.kind)),
    ].map((kind) => ({ kind, label: COMPANY_DOCUMENT_LABELS[kind]! })),
    verificationTimeline: timeline,
    contact: contactBlock(s, active, session),
    actions: supplierActions(active),
    trust: { orderCount: supplierOrders },
  };
}

// ---- CATL-07 ------------------------------------------------------------------------------------------------------

/** CATL-07: the supplier's public products; 404 like CATL-06; an unverified supplier answers an empty page. */
export async function supplierCatalog(
  publicId: string,
  q: { q?: string; category?: string; currency?: "USD" | "BDT"; sort?: "newest" | "price_asc" | "price_desc" | "moq_asc"; page: number; pageSize: number; facets: boolean },
  deps: ProductSearchDeps,
  client: DbOrTx = db(),
) {
  const s = await client.supplierCompany.findUnique({
    where: { publicId },
    select: { id: true, status: true, verificationLevel: true, deletedAt: true },
  });
  if (!s || !isSupplierProfileReachable(s)) throw supplierUnavailable();
  // Unverified: its products are not public (BR-VER-15); the shared search returns the empty page and facets.
  return searchProducts({ ...q, supplierId: s.id }, deps);
}
