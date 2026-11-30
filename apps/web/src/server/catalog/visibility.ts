// The ONE public-visibility predicate (BR-DISC-05, ADR-006 §9). Every public surface imports this module: homepage,
// category pages, search, suggest, collections, featured hub, related lists, supplier catalogue, saved and recent
// lists, sitemap, JSON-LD and UPL-09. Reviewers treat an inline copy of these rules as blocking.
//
// Three forms of the same rule (a test checks they agree over a fixture matrix and the seed):
//   1. Prisma `where` fragments  publicProductWhere, listableSupplierWhere, reachableSupplierWhere, publicCategoryWhere
//   2. Prisma.sql fragments      publicProductSql, listableSupplierSql, reachableSupplierSql, publicCategorySql
//   3. row checks                isProductPublic, isSupplierListable, isSupplierProfileReachable, isCategoryPublic
//
// Rules:
// - Category public: `status = active` and `visibility = public`, and the same for EVERY ancestor (BR-CAT-06
//   off-behaviour: hidden or archived categories hide their subtree; CAT-01 already applied this to the tree). Archived
//   or hidden categories are rare and the table is small, so the forms take the set of non-public category ids from
//   `loadVisibility()` (one query per request) instead of recursing per row.
// - Supplier listable (lists, search, facets, sitemap, catalogue): `status = active`, not deleted, verification level
//   not `unverified` (BR-SUP-01, BR-VER-15).
// - Supplier profile reachable (CATL-06 direct URL): not deleted and not suspended (BR-SUP-02 → 404). Reachable but
//   not listable profiles show the grey Unverified notice (BR-VER-15).
// - Product public: `status = approved`, not archived, not deleted, supplier listable, category public
//   (BR-PRD-02, BR-SUP-01, BR-VER-15, D11e). Public reads take the live `products` row, never a ProductRevision
//   (BR-PRD-03), so a pending revision never changes what the public sees.
import { cache } from "react";
import { Prisma, type DbOrTx } from "@tenzen/db";
import { db } from "../db";

// ---- inputs -------------------------------------------------------------------------------------------------------

export interface CategoryVisibilityRow {
  id: string;
  parentId: string | null;
  status: string;
  visibility: string;
}

export interface SupplierVisibilityRow {
  status: string;
  verificationLevel: string;
  deletedAt: Date | null;
}

export interface ProductVisibilityRow {
  status: string;
  archivedAt: Date | null;
  deletedAt: Date | null;
  categoryId: string;
}

/** Per-request visibility facts shared by the three forms. */
export interface VisibilityContext {
  /** Ids of categories that are not public themselves or have a non-public ancestor (sorted). */
  readonly nonPublicCategoryIds: readonly string[];
}

const MAX_CATEGORY_DEPTH = 32;

// ---- 3. row checks --------------------------------------------------------------------------------------------------

const categorySelfPublic = (c: CategoryVisibilityRow) =>
  c.status === "active" && c.visibility === "public";

/** A category and all its ancestors are active + public. Unknown ids, cycles and over-deep chains are not public. */
export function isCategoryPublic(
  id: string,
  byId: ReadonlyMap<string, CategoryVisibilityRow>,
): boolean {
  let cur = byId.get(id);
  for (let depth = 0; cur; depth++) {
    if (depth >= MAX_CATEGORY_DEPTH || !categorySelfPublic(cur)) return false;
    if (cur.parentId === null) return true;
    cur = byId.get(cur.parentId);
  }
  return false;
}

/** The non-public category set for a full category table (pure; used by loadVisibility and tests). */
export function visibilityContextOf(
  categories: readonly CategoryVisibilityRow[],
): VisibilityContext {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const nonPublic = categories.filter((c) => !isCategoryPublic(c.id, byId)).map((c) => c.id);
  return { nonPublicCategoryIds: nonPublic.sort() };
}

export function isCategoryIdPublic(categoryId: string, ctx: VisibilityContext): boolean {
  return !ctx.nonPublicCategoryIds.includes(categoryId);
}

export function isSupplierListable(s: SupplierVisibilityRow): boolean {
  return s.status === "active" && s.deletedAt === null && s.verificationLevel !== "unverified";
}

export function isSupplierProfileReachable(
  s: Pick<SupplierVisibilityRow, "status" | "deletedAt">,
): boolean {
  return s.deletedAt === null && s.status !== "suspended";
}

/**
 * The product's own part of the rule: approved, not archived, not deleted (BR-PRD-02). CATL-03 uses it with the
 * supplier and category checks to tell the BR-SUP-01 notice state from the BR-DISC-04 404.
 */
export function isProductApprovedLive(p: Pick<ProductVisibilityRow, "status" | "archivedAt" | "deletedAt">): boolean {
  return p.status === "approved" && p.archivedAt === null && p.deletedAt === null;
}

export function isProductPublic(
  p: ProductVisibilityRow,
  supplier: SupplierVisibilityRow,
  ctx: VisibilityContext,
): boolean {
  return isProductApprovedLive(p) && isSupplierListable(supplier) && isCategoryIdPublic(p.categoryId, ctx);
}

// ---- 1. Prisma where fragments --------------------------------------------------------------------------------------

export const listableSupplierWhere = {
  status: "active",
  deletedAt: null,
  verificationLevel: { not: "unverified" },
} as const satisfies Prisma.SupplierCompanyWhereInput;

export const reachableSupplierWhere = {
  deletedAt: null,
  status: { not: "suspended" },
} as const satisfies Prisma.SupplierCompanyWhereInput;

export function publicCategoryWhere(ctx: VisibilityContext): Prisma.CategoryWhereInput {
  return { status: "active", visibility: "public", id: { notIn: [...ctx.nonPublicCategoryIds] } };
}

export function publicProductWhere(ctx: VisibilityContext): Prisma.ProductWhereInput {
  return {
    status: "approved",
    archivedAt: null,
    deletedAt: null,
    supplier: listableSupplierWhere,
    categoryId: { notIn: [...ctx.nonPublicCategoryIds] },
  };
}

// ---- 2. SQL fragments (for $queryRaw FTS / facet statements) --------------------------------------------------------

const ALIAS_RE = /^[a-z_][a-z0-9_]{0,30}$/;

/** A table alias as raw SQL. Only short lower-case identifiers are accepted; never pass user input. */
function alias(a: string): Prisma.Sql {
  if (!ALIAS_RE.test(a)) throw new Error(`Invalid SQL alias: ${a}`);
  return Prisma.raw(a);
}

const uuidArray = (ids: readonly string[]) => Prisma.sql`${[...ids]}::uuid[]`;

/** `<s>` is a listable supplier (row alias of supplier_companies). */
export function listableSupplierSql(s = "s"): Prisma.Sql {
  const a = alias(s);
  return Prisma.sql`(${a}.status = 'active' AND ${a}.deleted_at IS NULL AND ${a}.verification_level <> 'unverified')`;
}

/** `<s>` is a reachable supplier profile. */
export function reachableSupplierSql(s = "s"): Prisma.Sql {
  const a = alias(s);
  return Prisma.sql`(${a}.deleted_at IS NULL AND ${a}.status <> 'suspended')`;
}

/** `<c>` is a public category (itself and every ancestor). */
export function publicCategorySql(ctx: VisibilityContext, c = "c"): Prisma.Sql {
  const a = alias(c);
  return Prisma.sql`(${a}.status = 'active' AND ${a}.visibility = 'public' AND NOT (${a}.id = ANY(${uuidArray(ctx.nonPublicCategoryIds)})))`;
}

/**
 * `<p>` is a public product. Self-contained: the supplier test is an EXISTS on supplier_companies, so the fragment
 * works whether or not the caller also joins suppliers (the planner turns it into a semi-join).
 */
export function publicProductSql(ctx: VisibilityContext, p = "p"): Prisma.Sql {
  const a = alias(p);
  return Prisma.sql`(${a}.status = 'approved' AND ${a}.archived_at IS NULL AND ${a}.deleted_at IS NULL
    AND NOT (${a}.category_id = ANY(${uuidArray(ctx.nonPublicCategoryIds)}))
    AND EXISTS (SELECT 1 FROM supplier_companies vis_s WHERE vis_s.id = ${a}.supplier_id AND ${listableSupplierSql("vis_s")}))`;
}

// ---- loader ---------------------------------------------------------------------------------------------------------

/**
 * Reads the facts the forms need (the category table; small). Not cached across requests: visibility changes such
 * as hiding a category must apply on the next request (ADR-007 §1). Within one Server Component render it is loaded
 * once (React `cache()`, performance review M2 S3); route handlers, jobs and tests get a fresh read on every call.
 */
export const loadVisibility = cache(
  async (client: DbOrTx = db()): Promise<VisibilityContext> => visibilityContextOf(await categoryRows(client)),
);

function categoryRows(client: DbOrTx): Promise<CategoryVisibilityRow[]> {
  return client.category.findMany({
    select: { id: true, parentId: true, status: true, visibility: true },
  });
}

/** Single-product check for UPL-09, PDP states and other single-entity reads (one query plus the category facts). */
export async function isProductIdPublic(
  productId: string,
  client: DbOrTx = db(),
): Promise<boolean> {
  const p = await client.product.findUnique({
    where: { id: productId },
    select: {
      status: true,
      archivedAt: true,
      deletedAt: true,
      categoryId: true,
      supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
    },
  });
  if (!p) return false;
  return isProductPublic(p, p.supplier, await loadVisibility(client));
}

export async function isSupplierIdListable(
  supplierId: string,
  client: DbOrTx = db(),
): Promise<boolean> {
  const s = await client.supplierCompany.findUnique({
    where: { id: supplierId },
    select: { status: true, verificationLevel: true, deletedAt: true },
  });
  return s !== null && isSupplierListable(s);
}

export async function isCategoryIdPublicNow(
  categoryId: string,
  client: DbOrTx = db(),
): Promise<boolean> {
  const rows = await categoryRows(client);
  return isCategoryPublic(categoryId, new Map(rows.map((r) => [r.id, r])));
}
