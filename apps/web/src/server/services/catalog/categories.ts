// The public category tree with BR-DISC-05 product counts (ADR-006 §7, §9). One source for CAT-01 / CAT-02 counts and
// children, the CATL-02 / CATL-05 category filter and facet, CATL-01 launch categories and SRCH-01 category
// suggestions. Hidden or archived categories (and their subtrees) are absent (BR-CAT-06 off-behaviour, scope C8).
import { cache } from "react";
import { Prisma, type DbOrTx } from "@tenzen/db";
import { db } from "../../db";
import { validationFailed } from "../../http/errors";
import { publicCategoryWhere, publicProductSql, type VisibilityContext } from "../../catalog/visibility";
import { timed } from "./timed";

export interface PublicCategory {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  imageUploadId: string | null;
  parentId: string | null;
  position: number;
  updatedAt: Date;
  /** Public products whose category is this one. */
  ownCount: number;
  /** Public products of the subtree (this category and every descendant). */
  count: number;
  children: PublicCategory[];
  /** Root → this category. */
  path: { id: string; slug: string; name: string }[];
}

export interface PublicCategoryTree {
  roots: PublicCategory[];
  byId: ReadonlyMap<string, PublicCategory>;
  bySlug: ReadonlyMap<string, PublicCategory>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CategoryCountRow = { category_id: string; n: number };

/** Count reads in flight, by visibility state: concurrent requests share one statement (security review M2 L-1). */
const countsInFlight = new Map<string, Promise<CategoryCountRow[]>>();

/**
 * Public products per category (BR-DISC-05). Security review M2 L-1: on the shared client the aggregate runs under the
 * 2 s statement timeout (`timed`), and requests arriving while it runs share it instead of starting their own. Nothing
 * is kept once it settles, so a visibility change still shows on the next request (ADR-007 §1).
 */
function publicCountsByCategory(ctx: VisibilityContext, client: DbOrTx): Promise<CategoryCountRow[]> {
  const sql = Prisma.sql`SELECT p.category_id, count(*)::int AS n FROM products p WHERE ${publicProductSql(ctx, "p")} GROUP BY p.category_id`;
  if (client !== db()) return client.$queryRaw<CategoryCountRow[]>(sql);
  const key = ctx.nonPublicCategoryIds.join(",");
  const pending = countsInFlight.get(key);
  if (pending) return pending;
  const run = timed<CategoryCountRow[]>(sql).finally(() => countsInFlight.delete(key));
  countsInFlight.set(key, run);
  return run;
}

/**
 * Public categories (each with every ancestor active + public) with subtree counts of public products. Performance
 * review M2 S3: wrapped in React `cache()`, so the shell and the page of one Server Component render share one load
 * (same `ctx` object from the cached `loadVisibility`); outside a render (route handlers, jobs, tests) it is a plain call.
 */
export const loadPublicCategoryTree = cache(
  (ctx: VisibilityContext, client: DbOrTx = db()): Promise<PublicCategoryTree> => buildTree(ctx, client, true),
);

/**
 * The same tree without product counts (every `ownCount` / `count` is 0): for callers that only resolve paths or
 * slugs, such as the proxy's 404 probe (performance review M2 S3), so they skip the full-catalogue count.
 */
export const loadPublicCategoryTreeWithoutCounts = cache(
  (ctx: VisibilityContext, client: DbOrTx = db()): Promise<PublicCategoryTree> => buildTree(ctx, client, false),
);

async function buildTree(ctx: VisibilityContext, client: DbOrTx, withCounts: boolean): Promise<PublicCategoryTree> {
  const [cats, counts] = await Promise.all([
    client.category.findMany({
      where: publicCategoryWhere(ctx),
      select: { id: true, slug: true, name: true, icon: true, imageUploadId: true, parentId: true, position: true, updatedAt: true },
      orderBy: [{ position: "asc" }, { name: "asc" }, { id: "asc" }],
    }),
    withCounts ? publicCountsByCategory(ctx, client) : Promise.resolve([] as CategoryCountRow[]),
  ]);
  const own = new Map(counts.map((c) => [c.category_id, c.n]));
  const byId = new Map<string, PublicCategory>();
  for (const c of cats) {
    byId.set(c.id, { ...c, ownCount: own.get(c.id) ?? 0, count: 0, children: [], path: [] });
  }
  const roots: PublicCategory[] = [];
  for (const c of cats) {
    const node = byId.get(c.id)!;
    if (c.parentId === null) roots.push(node);
    else byId.get(c.parentId)?.children.push(node); // a public category's parent is public (or it would be excluded)
  }
  const fill = (n: PublicCategory, path: PublicCategory["path"]): number => {
    n.path = [...path, { id: n.id, slug: n.slug, name: n.name }];
    n.count = n.ownCount + n.children.reduce((sum, ch) => sum + fill(ch, n.path), 0);
    return n.count;
  };
  for (const r of roots) fill(r, []);
  const bySlug = new Map([...byId.values()].map((n) => [n.slug, n]));
  return { roots, byId, bySlug };
}

/** The category for a UUID or slug key, or null (unknown, hidden or archived). */
export function findPublicCategory(tree: PublicCategoryTree, key: string): PublicCategory | null {
  const k = key.trim().toLowerCase();
  return (UUID_RE.test(k) ? tree.byId.get(k) : tree.bySlug.get(k)) ?? null;
}

export type CategoryPathResolution =
  | { kind: "ok"; root: PublicCategory; node: PublicCategory; canonicalPath: string }
  | { kind: "redirect"; to: string }
  | { kind: "not_found" };

/**
 * `/c/:category/:sub?` against the public tree (pure): `category` must be a public top-level category and `sub` one of
 * its public descendants; a public category reached by another path (e.g. `/c/towels`) redirects to its canonical
 * path (ADR-007 §4). The same rule as the page's resolveCategory (components/discovery/category-data.ts), which can
 * delegate here; the proxy's 404 probe (SEO-02) uses it directly.
 */
export function resolveCategoryPath(
  tree: PublicCategoryTree,
  category: string,
  sub: readonly string[] | undefined,
): CategoryPathResolution {
  if ((sub?.length ?? 0) > 1) return { kind: "not_found" };
  const first = findPublicCategory(tree, category);
  if (!first) return { kind: "not_found" };
  const leaf = sub?.[0] ? findPublicCategory(tree, sub[0]) : first;
  if (!leaf) return { kind: "not_found" };
  const rootRef = leaf.path[0];
  const root = rootRef ? tree.byId.get(rootRef.id) : undefined;
  if (!root) return { kind: "not_found" };
  if (sub?.[0] && first.id !== root.id) return { kind: "not_found" };
  const canonicalPath = leaf.id === root.id ? `/c/${root.slug}` : `/c/${root.slug}/${leaf.slug}`;
  const asked = sub?.[0] ? `/c/${category}/${sub[0]}` : `/c/${category}`;
  if (asked !== canonicalPath) return { kind: "redirect", to: canonicalPath };
  return { kind: "ok", root, node: leaf, canonicalPath };
}

/** CATL-02 / CATL-05 / CATL-07 `category` filter: unknown, hidden or archived → 422 `unknown_category`. */
export function resolveCategoryFilter(tree: PublicCategoryTree, key: string | undefined): PublicCategory | null {
  if (key === undefined) return null;
  const c = findPublicCategory(tree, key);
  if (!c) {
    throw validationFailed([{ path: "category", code: "unknown_category", message: "This category is not available." }]);
  }
  return c;
}

/** Ids of a category and all its public descendants. */
export function subtreeIds(c: PublicCategory): string[] {
  const out: string[] = [];
  const walk = (n: PublicCategory) => {
    out.push(n.id);
    n.children.forEach(walk);
  };
  walk(c);
  return out;
}

export const categoryRef = (c: Pick<PublicCategory, "id" | "slug" | "name">) => ({ id: c.id, slug: c.slug, name: c.name });

/** Public file route (UPL-09) for a category image; UPL-09 serves it only while the category is public. */
export const categoryImageUrl = (uploadId: string | null) => (uploadId ? `/api/v1/files/${uploadId}` : null);

/** components/schemas/CategoryNode to `depth` levels (CAT-01, CATL-01). */
export function categoryNode(c: PublicCategory, depth: number, level = 1): {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  imageUrl: string | null;
  productCount: number;
  children: ReturnType<typeof categoryNode>[];
} {
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    icon: c.icon,
    imageUrl: categoryImageUrl(c.imageUploadId),
    productCount: c.count,
    children: level < depth ? c.children.map((ch) => categoryNode(ch, depth, level + 1)) : [],
  };
}
