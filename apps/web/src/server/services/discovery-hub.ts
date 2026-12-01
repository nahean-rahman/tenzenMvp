// D-10 discovery hub: collections CATL-10 / CATL-08 (WF-010, FF_COLLECTIONS) and the featured and trending suppliers
// hub CATL-09 (WF-011, FF_FEATURED_SUPPLIERS_HUB). Proposed rules BR-DISC-15 / BR-DISC-16 (B-62); the routes answer
// 404 while their flag is off. Public reads, no audit. Every product and supplier passes the one BR-DISC-05 predicate
// (ADR-006 §9, catalog/visibility.ts); cards come from the shared catalog card builders.
// - BR-DISC-15: a collection is served while `published` and now is inside its optional start/end window; its items
//   are the products that pass BR-DISC-05 in `position` order (non-public items are skipped, not gaps). CATL-10 leaves
//   out collections with no public item. Collections are managed in seed until the M5 marketplace settings screen.
// - BR-DISC-16: featured = listable suppliers with `featured` (seed until M5), by featured position then newest
//   featured; trending = listable suppliers ranked by inquiries received in the last 30 days, with the change against
//   the previous 30 days (null when that period had none); suppliers without inquiries in the last 30 days are left
//   out. `category` narrows both lists to suppliers with a public product in that subtree.
import { Prisma } from "@tenzen/db";
import { loadFxTable } from "../catalog/fx";
import { listableSupplierSql, loadVisibility, publicProductSql, publicProductWhere, type VisibilityContext } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { notFound } from "../http/errors";
import { displayCurrency, productCards, servedUrls, supplierCards, uploadIdOfPath } from "./catalog/cards";
import { loadPublicCategoryTree, resolveCategoryFilter, subtreeIds } from "./catalog/categories";

/** CATL-10 returns at most this many collections (curated list, no pagination). */
export const MAX_COLLECTIONS = 50;
/** CATL-08 `more`: other served collections. */
export const MORE_COLLECTIONS = 4;
/** BR-DISC-16 trending window. */
export const TRENDING_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

type CollectionRow = Prisma.CollectionGetPayload<object>;

/** Published and inside the optional [startsAt, endsAt) window at `at`. */
function servedWhere(at: Date): Prisma.CollectionWhereInput {
  return {
    status: "published",
    AND: [
      { OR: [{ startsAt: null }, { startsAt: { lte: at } }] },
      { OR: [{ endsAt: null }, { endsAt: { gt: at } }] },
    ],
  };
}

/** Public item counts per collection (BR-DISC-05). */
async function publicItemCounts(ids: readonly string[], vis: VisibilityContext): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db().collectionItem.groupBy({
    by: ["collectionId"],
    where: { collectionId: { in: [...ids] }, product: publicProductWhere(vis) },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.collectionId, r._count._all]));
}

/** Banner: an uploaded file is shown only through UPL-09 when it serves it; other stored paths as stored. */
async function bannerUrls(rows: readonly CollectionRow[]): Promise<Map<string, string | null>> {
  const urls = await servedUrls(db(), rows.map((r) => uploadIdOfPath(r.bannerUrl)));
  return new Map(
    rows.map((r) => {
      const id = uploadIdOfPath(r.bannerUrl);
      return [r.id, id ? (urls.get(id) ?? null) : r.bannerUrl];
    }),
  );
}

function summary(c: CollectionRow, productCount: number, banner: string | null) {
  return {
    slug: c.slug,
    title: c.title,
    description: c.description,
    bannerUrl: banner,
    productCount,
    startsAt: c.startsAt?.toISOString() ?? null,
    endsAt: c.endsAt?.toISOString() ?? null,
  };
}

/** Served collections with at least one public item, CATL-10 order, at most `limit`, optionally excluding one. */
async function servedCollections(vis: VisibilityContext, limit: number, excludeId?: string) {
  const rows = await db().collection.findMany({
    where: { ...servedWhere(now()), ...(excludeId ? { id: { not: excludeId } } : {}) },
    orderBy: [{ position: "asc" }, { title: "asc" }, { id: "asc" }],
  });
  const counts = await publicItemCounts(rows.map((r) => r.id), vis);
  const withItems = rows.filter((r) => (counts.get(r.id) ?? 0) > 0).slice(0, limit);
  const banners = await bannerUrls(withItems);
  return withItems.map((r) => summary(r, counts.get(r.id)!, banners.get(r.id) ?? null));
}

// ---- CATL-10 ----------------------------------------------------------------------------------------------------------

export async function listCollections() {
  return { items: await servedCollections(await loadVisibility(), MAX_COLLECTIONS) };
}

/**
 * The sitemap's collections segment (ADR-007 §7, SEO-14): every served collection with a public item (the CATL-10
 * rule without its MAX_COLLECTIONS cap), with its last change for `<lastmod>`, in CATL-10 order.
 */
export async function sitemapCollections(): Promise<{ slug: string; updatedAt: string }[]> {
  const vis = await loadVisibility();
  const rows = await db().collection.findMany({
    where: servedWhere(now()),
    select: { id: true, slug: true, updatedAt: true },
    orderBy: [{ position: "asc" }, { title: "asc" }, { id: "asc" }],
  });
  const counts = await publicItemCounts(rows.map((r) => r.id), vis);
  return rows.filter((r) => (counts.get(r.id) ?? 0) > 0).map((r) => ({ slug: r.slug, updatedAt: r.updatedAt.toISOString() }));
}

// ---- CATL-08 ----------------------------------------------------------------------------------------------------------

/** Whether CATL-08 serves this slug right now (BR-DISC-15 published + window): the same filter as getCollection. */
export async function isCollectionServed(slug: string): Promise<boolean> {
  return (await db().collection.findFirst({ where: { slug, ...servedWhere(now()) }, select: { id: true } })) !== null;
}

export async function getCollection(slug: string, q: { currency?: string; page: number; pageSize: number }) {
  const vis = await loadVisibility();
  const c = await db().collection.findFirst({ where: { slug, ...servedWhere(now()) } });
  if (!c) throw notFound("Collection");
  const where: Prisma.CollectionItemWhereInput = { collectionId: c.id, product: publicProductWhere(vis) };
  const [total, items] = await Promise.all([
    db().collectionItem.count({ where }),
    db().collectionItem.findMany({
      where,
      orderBy: [{ position: "asc" }, { id: "asc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: { productId: true },
    }),
  ]);
  const [cards, more, banners] = await Promise.all([
    productCards(db(), items.map((i) => i.productId), await loadFxTable(), displayCurrency(q.currency), await getFlags(), vis),
    servedCollections(vis, MORE_COLLECTIONS, c.id),
    bannerUrls([c]),
  ]);
  return {
    ...summary(c, total, banners.get(c.id) ?? null),
    page: q.page,
    pageSize: q.pageSize,
    total,
    totalPages: Math.ceil(total / q.pageSize),
    items: cards,
    more,
  };
}

// ---- CATL-09 ----------------------------------------------------------------------------------------------------------

/** One decimal place, e.g. +34.2 (%). */
const percent = (cur: number, prev: number) => (prev === 0 ? null : Math.round(((cur - prev) / prev) * 1000) / 10);

export async function featuredSuppliersHub(q: { category?: string; limit: number }) {
  const vis = await loadVisibility();
  const [tree, flags] = await Promise.all([loadPublicCategoryTree(vis), getFlags()]);
  const category = resolveCategoryFilter(tree, q.category);
  // Suppliers with a public product in the category subtree (BR-DISC-05), when a category is given.
  const inCategory = category
    ? Prisma.sql`AND EXISTS (SELECT 1 FROM products p WHERE p.supplier_id = s.id AND ${publicProductSql(vis, "p")}
        AND p.category_id = ANY(${subtreeIds(category)}::uuid[]))`
    : Prisma.empty;

  const featured = await db().$queryRaw<{ id: string }[]>`
    SELECT s.id::text AS id FROM supplier_companies s
    WHERE s.featured AND ${listableSupplierSql("s")} ${inCategory}
    ORDER BY s.featured_position ASC NULLS LAST, s.featured_at DESC NULLS LAST, s.id ASC
    LIMIT ${q.limit}`;

  const at = now();
  const from = new Date(at.getTime() - TRENDING_WINDOW_DAYS * DAY_MS);
  const prevFrom = new Date(at.getTime() - 2 * TRENDING_WINDOW_DAYS * DAY_MS);
  const trending = await db().$queryRaw<{ id: string; cur: number; prev: number }[]>`
    SELECT s.id::text AS id, t.cur, t.prev FROM (
      SELECT i.supplier_id,
        count(*) FILTER (WHERE i.created_at > ${from} AND i.created_at <= ${at})::int AS cur,
        count(*) FILTER (WHERE i.created_at > ${prevFrom} AND i.created_at <= ${from})::int AS prev
      FROM inquiries i
      WHERE i.deleted_at IS NULL AND i.created_at > ${prevFrom} AND i.created_at <= ${at}
      GROUP BY i.supplier_id
    ) t JOIN supplier_companies s ON s.id = t.supplier_id
    WHERE t.cur > 0 AND ${listableSupplierSql("s")} ${inCategory}
    ORDER BY t.cur DESC, s.id ASC
    LIMIT ${q.limit}`;

  const ids = [...new Set([...featured.map((r) => r.id), ...trending.map((r) => r.id)])];
  const cards = await supplierCards(db(), ids, vis, tree, flags);
  const uuidOf = await db().supplierCompany.findMany({ where: { id: { in: ids } }, select: { id: true, publicId: true } });
  const cardByUuid = new Map(
    uuidOf.flatMap((r) => {
      const card = cards.find((c) => c.id === r.publicId);
      return card ? [[r.id, card] as const] : [];
    }),
  );
  return {
    featured: featured.flatMap((r) => {
      const card = cardByUuid.get(r.id);
      return card ? [card] : [];
    }),
    trending: trending.flatMap((r) => {
      const card = cardByUuid.get(r.id);
      return card
        ? [{ supplier: card, inquiries30d: r.cur, inquiriesPrevious30d: r.prev, trendPercent: percent(r.cur, r.prev) }]
        : [];
    }),
  };
}
