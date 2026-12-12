// Public catalog DTOs (OpenAPI CatalogProductCard, CatalogSupplierRef, CatalogSupplierCard, DisplayPrice). Built only
// for records that already passed the BR-DISC-05 predicate (callers select ids through the visibility module); file
// URLs are the UPL-09 URL only when UPL-09 serves the file (`publicFileIds`, the same decision), else null.
// Batched: a page of cards costs a fixed number of queries whatever its size.
import type { DbOrTx, Prisma } from "@tenzen/db";
import { CURRENCIES, type Currency, type FlagKey, type FxTable } from "@tenzen/shared";
import { now } from "../../clock";
import { publicProductSql, publicProductWhere, type VisibilityContext } from "../../catalog/visibility";
import { PUBLIC_FILE_SELECT, publicFileIds, publicFileUrl } from "../uploads";
import { categoryRef, type PublicCategoryTree } from "./categories";
import { supplierRatings } from "./ratings";

type Flags = Record<FlagKey, boolean>;

export interface MoneyJ {
  amountMinor: number;
  currency: string;
}

const money = (amount: bigint | null, currency: string): MoneyJ | null =>
  amount === null ? null : { amountMinor: Number(amount), currency };

export const isCurrency = (c: string): c is Currency => (CURRENCIES as readonly string[]).includes(c);

/** components/schemas/DisplayPrice (BR-DISC-01): stored range converted to the display currency with FX-01. */
export function displayPriceOf(
  fx: FxTable,
  p: { currency: string; priceMinMinor: bigint | null; priceMaxMinor: bigint | null },
  display: Currency,
) {
  const stored = p.currency.trim();
  if (!isCurrency(stored)) {
    return { currency: stored, min: money(p.priceMinMinor, stored), max: money(p.priceMaxMinor, stored), converted: false, fxRate: null, fxEffectiveAt: null };
  }
  const d = fx.displayPrice({ currency: stored, minMinor: p.priceMinMinor, maxMinor: p.priceMaxMinor ?? p.priceMinMinor }, display);
  return {
    currency: d.currency,
    min: d.min ? { amountMinor: Number(d.min.amountMinor), currency: d.min.currency } : null,
    max: d.max ? { amountMinor: Number(d.max.amountMinor), currency: d.max.currency } : null,
    converted: d.converted,
    fxRate: d.fxRate,
    fxEffectiveAt: d.fxEffectiveAt,
  };
}

/** `/api/v1/files/<uuid>` stored paths (supplier logo / cover / photos) → upload id. */
export function uploadIdOfPath(path: string | null): string | null {
  if (!path) return null;
  const m = /\/api\/v1\/files\/([0-9a-f-]{36})$/i.exec(path);
  return m ? m[1]!.toLowerCase() : null;
}

/** The (root-relative) UPL-09 URL for each upload id that UPL-09 serves right now (one batch decision). */
export async function servedUrls(client: DbOrTx, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  const rows = await client.fileObject.findMany({ where: { id: { in: unique } }, select: PUBLIC_FILE_SELECT });
  for (const id of await publicFileIds(client, rows)) out.set(id, publicFileUrl(id));
  return out;
}

// ---- supplier ref / card --------------------------------------------------------------------------------------------

export const supplierRefSelect = {
  id: true,
  publicId: true,
  slug: true,
  legalName: true,
  brandName: true,
  logoUrl: true,
  companyType: true,
  verificationLevel: true,
  division: true,
  district: true,
  establishedYear: true,
  responseRate: true,
  avgResponseHours: true,
  onTimeRate: true,
} as const satisfies Prisma.SupplierCompanySelect;
export type SupplierRefRow = Prisma.SupplierCompanyGetPayload<{ select: typeof supplierRefSelect }>;

const decimal = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));

/** BR-ADM-08 metrics are null while FF_SUPPLIER_METRICS is off (B-23); the UI shows "—". */
export function publicMetrics(s: Pick<SupplierRefRow, "responseRate" | "avgResponseHours" | "onTimeRate">, flags: Flags) {
  if (!flags.FF_SUPPLIER_METRICS) return null;
  return { responseRate: decimal(s.responseRate), avgResponseHours: decimal(s.avgResponseHours), onTimeRate: decimal(s.onTimeRate) };
}

export const yearsInBusiness = (established: number | null) =>
  established === null ? null : Math.max(0, now().getUTCFullYear() - established);

export function supplierRef(s: SupplierRefRow, urls: ReadonlyMap<string, string>, flags: Flags) {
  const logoId = uploadIdOfPath(s.logoUrl);
  return {
    id: s.publicId,
    slug: s.slug,
    name: s.brandName?.trim() || s.legalName,
    logoUrl: logoId ? (urls.get(logoId) ?? null) : null,
    companyType: s.companyType,
    verificationLevel: s.verificationLevel,
    division: s.division,
    district: s.district,
    yearsInBusiness: yearsInBusiness(s.establishedYear),
    metrics: publicMetrics(s, flags),
  };
}

export const supplierCardSelect = {
  ...supplierRefSelect,
  coverUrl: true,
  area: true,
  employeeRange: true,
  mainCategories: true,
  exportMarkets: true,
  certifications: true,
} as const satisfies Prisma.SupplierCompanySelect;
export type SupplierCardRow = Prisma.SupplierCompanyGetPayload<{ select: typeof supplierCardSelect }>;

/**
 * CatalogSupplierCard for listable suppliers, in the given order. `productThumbnails` (≤ 3, newest) and
 * `publicProductCount` count only BR-DISC-05 public products. Never carries contact details (BR-ACC-10).
 */
export async function supplierCards(
  client: DbOrTx,
  ids: readonly string[],
  ctx: VisibilityContext,
  tree: PublicCategoryTree,
  flags: Flags,
) {
  if (ids.length === 0) return [];
  const [rows, counts, thumbs, ratings] = await Promise.all([
    client.supplierCompany.findMany({ where: { id: { in: [...ids] } }, select: supplierCardSelect }),
    client.product.groupBy({ by: ["supplierId"], where: { ...publicProductWhere(ctx), supplierId: { in: [...ids] } }, _count: { _all: true } }),
    publicThumbnails(client, ids, ctx),
    supplierRatings(client, ids, flags),
  ]);
  const thumbImageIds = [...thumbs.values()].flat().map((t) => t.imageId);
  const urls = await servedUrls(client, [
    ...rows.flatMap((r) => [uploadIdOfPath(r.logoUrl), uploadIdOfPath(r.coverUrl)]),
    ...thumbImageIds,
  ]);
  const countBy = new Map(counts.map((c) => [c.supplierId, c._count._all]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const s = byId.get(id);
    if (!s) return [];
    const coverId = uploadIdOfPath(s.coverUrl);
    return [
      {
        ...supplierRef(s, urls, flags),
        legalName: s.legalName,
        coverUrl: coverId ? (urls.get(coverId) ?? null) : null,
        area: s.area,
        establishedYear: s.establishedYear,
        employeeRange: s.employeeRange,
        mainCategories: s.mainCategories.flatMap((cid) => {
          const c = tree.byId.get(cid);
          return c ? [categoryRef(c)] : [];
        }),
        exportMarkets: s.exportMarkets,
        certifications: s.certifications,
        productThumbnails: (thumbs.get(id) ?? []).map((t) => ({
          id: t.publicId,
          slug: t.slug,
          name: t.name,
          thumbnailUrl: t.imageId ? (urls.get(t.imageId) ?? null) : null,
        })),
        publicProductCount: countBy.get(id) ?? 0,
        // BR-ORD-26 (FF_SUPPLIER_REVIEWS): null while off or without reviews.
        rating: ratings.get(id) ?? null,
      },
    ];
  });
}

/** Up to 3 newest public products per supplier with their first image (one statement). */
async function publicThumbnails(client: DbOrTx, supplierIds: readonly string[], ctx: VisibilityContext) {
  const rows = await client.$queryRaw<
    { supplier_id: string; public_id: string; slug: string; name: string; image_id: string | null }[]
  >`
    SELECT t.supplier_id, t.public_id, t.slug, t.name,
      (SELECT pi.file_object_id FROM product_images pi WHERE pi.product_id = t.id ORDER BY pi.position, pi.id LIMIT 1)::text AS image_id
    FROM (
      SELECT p.id, p.supplier_id, p.public_id, p.slug, p.name,
        row_number() OVER (PARTITION BY p.supplier_id ORDER BY p.published_at DESC NULLS LAST, p.id) AS rn
      FROM products p
      WHERE p.supplier_id = ANY(${[...supplierIds]}::uuid[]) AND ${publicProductSql(ctx, "p")}
    ) t
    WHERE t.rn <= 3
    ORDER BY t.supplier_id, t.rn`;
  const out = new Map<string, { publicId: string; slug: string; name: string; imageId: string | null }[]>();
  for (const r of rows) {
    const list = out.get(r.supplier_id) ?? [];
    list.push({ publicId: r.public_id, slug: r.slug, name: r.name, imageId: r.image_id });
    out.set(r.supplier_id, list);
  }
  return out;
}

// ---- product card -------------------------------------------------------------------------------------------------

export const productCardInclude = {
  supplier: { select: supplierRefSelect },
  category: { select: { id: true, slug: true, name: true } },
  images: { orderBy: [{ position: "asc" }, { id: "asc" }], take: 1 },
} as const satisfies Prisma.ProductInclude;
export type ProductCardRow = Prisma.ProductGetPayload<{ include: typeof productCardInclude }>;

/** List view key specs: category attributes marked showOnCard, in definition order, with the product's values. */
export function keySpecsOf(
  attributes: unknown,
  defs: readonly { key: string; name: string; unit: string | null }[],
): { name: string; value: string }[] {
  const values = attributes && typeof attributes === "object" ? (attributes as Record<string, unknown>) : {};
  return defs
    .flatMap((d) => {
      const v = values[d.key];
      if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) return [];
      const text = Array.isArray(v) ? v.map(String).join(", ") : String(v);
      return [{ name: d.name, value: d.unit ? `${text} ${d.unit}` : text }];
    })
    .slice(0, 6);
}

export function productCard(
  p: ProductCardRow,
  urls: ReadonlyMap<string, string>,
  fx: FxTable,
  display: Currency,
  flags: Flags,
  cardDefs: ReadonlyMap<string, { key: string; name: string; unit: string | null }[]>,
) {
  const img = p.images[0];
  const stored = p.currency.trim();
  return {
    id: p.publicId,
    slug: p.slug,
    name: p.name,
    category: { id: p.category.id, slug: p.category.slug, name: p.category.name },
    thumbnailUrl: img?.fileObjectId ? (urls.get(img.fileObjectId) ?? null) : null,
    priceType: p.priceType,
    priceMin: money(p.priceMinMinor, stored),
    priceMax: money(p.priceMaxMinor, stored),
    displayPrice: displayPriceOf(fx, p, display),
    unit: p.unit,
    moq: p.moq,
    availability: p.stockType,
    leadTimeDays: p.leadTimeDays,
    featured: p.featured,
    certifications: p.certifications,
    exportMarkets: p.exportMarkets,
    incoterms: p.incoterms,
    keySpecs: keySpecsOf(p.attributes, cardDefs.get(p.categoryId) ?? []),
    supplier: supplierRef(p.supplier, urls, flags),
    publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
  };
}

/** Cards for public product ids in the given order (callers selected the ids with the visibility predicate). */
export async function productCards(
  client: DbOrTx,
  ids: readonly string[],
  fx: FxTable,
  display: Currency,
  flags: Flags,
  ctx: VisibilityContext,
) {
  if (ids.length === 0) return [];
  const rows = await client.product.findMany({
    // Re-applying the predicate keeps a row that changed between the id query and this read out of the page.
    where: { id: { in: [...ids] }, ...publicProductWhere(ctx) },
    include: productCardInclude,
  });
  const defs = await client.categoryAttribute.findMany({
    where: { categoryId: { in: [...new Set(rows.map((r) => r.categoryId))] }, showOnCard: true },
    select: { categoryId: true, key: true, name: true, unit: true },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  const cardDefs = new Map<string, { key: string; name: string; unit: string | null }[]>();
  for (const d of defs) cardDefs.set(d.categoryId, [...(cardDefs.get(d.categoryId) ?? []), d]);
  const urls = await servedUrls(client, rows.flatMap((r) => [r.images[0]?.fileObjectId, uploadIdOfPath(r.supplier.logoUrl)]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [productCard(r, urls, fx, display, flags, cardDefs)] : [];
  });
}

/** The caller's display currency: the query value, else USD (DEFAULT_CURRENCY). */
export const displayCurrency = (c: string | undefined): Currency => (c && isCurrency(c) ? c : "USD");
