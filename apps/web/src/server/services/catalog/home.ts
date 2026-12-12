// CATL-01 homepage sections (WF-001; spec 04 §1, CTO decision D7) and the sitemap source (BR-MKT-06, ADR-007 §7).
// Every list goes through the BR-DISC-05 visibility module.
import { Prisma } from "@tenzen/db";
import { now } from "../../clock";
import { db } from "../../db";
import { listableSupplierSql, listableSupplierWhere, publicProductSql, publicProductWhere, type VisibilityContext } from "../../catalog/visibility";
import type { SessionContext } from "../../session";
import { productCards, supplierCards } from "./cards";
import { categoryNode, categoryRef, type PublicCategory, type PublicCategoryTree } from "./categories";
import { LEVEL_ORDER_SQL } from "./detail";
import type { ProductSearchDeps } from "./product-search";
import { popularSearches } from "../search-log";

/** spec 04 §1 "Popular sourcing destinations" with the CATL-02 filter each tile applies. */
export const SOURCING_HUBS = [
  { key: "dhaka", label: "Dhaka", filter: { district: "Dhaka" } },
  { key: "gazipur", label: "Gazipur", filter: { district: "Gazipur" } },
  { key: "narayanganj", label: "Narayanganj", filter: { district: "Narayanganj" } },
  { key: "chattogram", label: "Chattogram", filter: { district: "Chattogram" } },
  { key: "khulna", label: "Khulna", filter: { district: "Khulna" } },
  { key: "savar", label: "Savar EPZ", filter: { district: "Savar" } },
] as const;

const DAY_MS = 86_400_000;

/** Up to `limit` listable suppliers: level (audited, verified_exporter, verified), then public product count, then id. */
export async function topVerifiedSupplierIds(ctx: VisibilityContext, limit: number, extra: Prisma.Sql = Prisma.sql`TRUE`): Promise<string[]> {
  const rows = await db().$queryRaw<{ id: string }[]>`
    SELECT s.id::text AS id FROM supplier_companies s
    JOIN LATERAL (SELECT count(*) AS n FROM products p WHERE p.supplier_id = s.id AND ${publicProductSql(ctx, "p")}) pc ON TRUE
    WHERE ${listableSupplierSql("s")} AND ${extra}
    ORDER BY ${LEVEL_ORDER_SQL} DESC, pc.n DESC, s.id ASC
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}

/**
 * BR-DISC-09 (approved D-31, FF_DISCOVERY_PERSONALIZATION, B-60). Off: the launch categories in their stored (spec 01)
 * order. On, for a signed-in buyer: the company's sourcing categories, then categories of products viewed in the last
 * 30 days, then the launch order.
 */
async function recommendedCategories(deps: ProductSearchDeps, session: SessionContext | null): Promise<PublicCategory[]> {
  const launch = deps.tree.roots;
  const buyer = session?.memberships.find((m) => m.companyKind === "buyer");
  if (!deps.flags.FF_DISCOVERY_PERSONALIZATION || !buyer || !session) return launch;
  const [company, views] = await Promise.all([
    db().buyerCompany.findUnique({ where: { id: buyer.companyId }, select: { sourcingCategories: true } }),
    db().recentView.findMany({
      where: { userId: session.user.id, viewedAt: { gte: new Date(now().getTime() - 30 * DAY_MS) } },
      select: { product: { select: { categoryId: true } } },
      orderBy: { viewedAt: "desc" },
      take: 50,
    }),
  ]);
  const rootOf = (id: string) => {
    const c = deps.tree.byId.get(id);
    return c ? deps.tree.byId.get(c.path[0]!.id) : undefined;
  };
  const ordered: PublicCategory[] = [];
  const push = (c: PublicCategory | undefined) => {
    if (c && !ordered.includes(c)) ordered.push(c);
  };
  for (const id of company?.sourcingCategories ?? []) push(rootOf(id));
  for (const v of views) push(rootOf(v.product.categoryId));
  for (const c of launch) push(c);
  return ordered;
}

/** CATL-01 `featuredProducts` ids: public featured products (BR-DISC-05), newest published first. */
function featuredProductIds(ctx: VisibilityContext, limit: number) {
  return db().product.findMany({
    where: { ...publicProductWhere(ctx), featured: true },
    select: { id: true },
    orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
    take: limit,
  });
}

/**
 * CATL-01 `featuredProducts` on their own: the public alternatives the "Product unavailable" page shows (BR-DISC-04,
 * CATL-03 404). Same query, visibility module and cards as the homepage section; an empty list when nothing is featured.
 * Page Server Components call it in-process with `catalogDeps(currency)` (ADR-007 §1).
 */
export async function featuredProducts(deps: ProductSearchDeps, limit = 8) {
  const ids = await featuredProductIds(deps.ctx, Math.min(Math.max(limit, 1), 8));
  return productCards(db(), ids.map((p) => p.id), deps.fx, deps.display, deps.flags, deps.ctx);
}

/** CATL-01 (CatalogHome). */
export async function catalogHome(deps: ProductSearchDeps, session: SessionContext | null) {
  const { ctx, tree } = deps;
  const hubCounts = SOURCING_HUBS.map((h) =>
    db().product.count({ where: { ...publicProductWhere(ctx), supplier: { ...listableSupplierWhere, district: h.filter.district } } }),
  );
  const [featuredIds, supplierIds, recommended, popular, liveProducts, verifiedSuppliers, buyerCountries, ...hubs] = await Promise.all([
    featuredProductIds(ctx, 8),
    topVerifiedSupplierIds(ctx, 6),
    recommendedCategories(deps, session),
    popularSearches(deps.flags),
    db().product.count({ where: publicProductWhere(ctx) }),
    db().supplierCompany.count({ where: listableSupplierWhere }),
    db().$queryRaw<{ n: bigint }[]>`SELECT count(DISTINCT country) AS n FROM buyer_companies WHERE deleted_at IS NULL`,
    ...hubCounts,
  ]);
  const [featuredProducts, suppliers] = await Promise.all([
    productCards(db(), featuredIds.map((p) => p.id), deps.fx, deps.display, deps.flags, ctx),
    supplierCards(db(), supplierIds, ctx, tree, deps.flags),
  ]);
  return {
    categories: tree.roots.map((c) => categoryNode(c, 2)),
    recommendedCategories: recommended.map(categoryRef),
    // BR-DISC-09 / B-60 (FF_DISCOVERY_PERSONALIZATION): the most frequent searches of the last 30 days; [] while off.
    popularSearches: popular as string[],
    featuredProducts,
    verifiedSuppliers: suppliers,
    sourcingHubs: SOURCING_HUBS.map((h, i) => ({ key: h.key, label: h.label, filter: { ...h.filter }, productCount: hubs[i] as number })),
    stats: { verifiedSuppliers, liveProducts, buyerCountries: Number(buyerCountries[0]?.n ?? 0) },
  };
}

// ---- sitemap source (ADR-007 §7; consumed by app/sitemap.ts, T2-26) --------------------------------------------------

export interface SitemapEntry {
  kind: "category" | "product" | "supplier";
  /** Public id (PRD- / SUP-) or category slug. */
  id: string;
  slug: string;
  /** Root → leaf slugs for categories (`/c/:category/:sub?`). */
  path?: string[];
  lastModified: string;
  /** Keyset cursor (internal id) for the next chunk. */
  cursor: string;
}

/**
 * The URLs a sitemap may list (BR-MKT-06): public categories, public products and listable suppliers only (BR-DISC-05).
 * Keyset-chunked by id (`after`, `limit` ≤ 5000) as ADR-006 §8 requires for the sitemap.
 */
export async function sitemapEntries(
  ctx: VisibilityContext,
  tree: PublicCategoryTree,
  kind: SitemapEntry["kind"],
  after: string | null = null,
  limit = 5000,
): Promise<SitemapEntry[]> {
  const take = Math.min(Math.max(limit, 1), 5000);
  if (kind === "category") {
    return [...tree.byId.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .filter((c) => after === null || c.id > after)
      .slice(0, take)
      .map((c) => ({ kind, id: c.slug, slug: c.slug, path: c.path.map((p) => p.slug), lastModified: c.updatedAt.toISOString(), cursor: c.id }));
  }
  if (kind === "product") {
    const rows = await db().product.findMany({
      where: { ...publicProductWhere(ctx), ...(after ? { id: { gt: after } } : {}) },
      select: { id: true, publicId: true, slug: true, updatedAt: true },
      orderBy: { id: "asc" },
      take,
    });
    return rows.map((r) => ({ kind, id: r.publicId, slug: r.slug, lastModified: r.updatedAt.toISOString(), cursor: r.id }));
  }
  const rows = await db().supplierCompany.findMany({
    where: { ...listableSupplierWhere, ...(after ? { id: { gt: after } } : {}) },
    select: { id: true, publicId: true, slug: true, updatedAt: true },
    orderBy: { id: "asc" },
    take,
  });
  return rows.map((r) => ({ kind, id: r.publicId, slug: r.slug, lastModified: r.updatedAt.toISOString(), cursor: r.id }));
}
