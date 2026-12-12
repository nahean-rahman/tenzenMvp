// SRCH-01 type-ahead for the global search overlay (WF-113, D-27) and the homepage hero. Same matching as CATL-02 /
// CATL-05 (ADR-006: FTS + pg_trgm + synonyms) plus a prefix match on the last token, and the same BR-DISC-05
// predicate. `totals` equal the CATL-02 / CATL-05 totals for the same q without filters ("See all N results").
import { Prisma } from "@tenzen/db";
import { db } from "../../db";
import { listableSupplierSql, publicProductSql } from "../../catalog/visibility";
import { parseQuery, synonymVocabulary } from "../search/query";
import { rankBoost, rankSql, textMatchSql, tsQuerySql, trigramApplies } from "../search/sql";
import { now } from "../../clock";
import { servedUrls, supplierRef, supplierRefSelect, uploadIdOfPath } from "./cards";
import { categoryRef } from "./categories";
import { productTotalFor, timed, type ProductSearchDeps } from "./product-search";
import { supplierTotalFor } from "./supplier-search";

export interface SuggestInput {
  q: string;
  scope: "all" | "products" | "suppliers" | "categories";
  limit: number;
}

export async function searchSuggest(input: SuggestInput, deps: ProductSearchDeps) {
  const parsed = parseQuery(input.q, deps.synonyms);
  const empty = { q: parsed.q, products: [], suppliers: [], categories: [], terms: [], totals: { products: 0, suppliers: 0 } };
  if (!parsed.q) return empty;
  const tsq = tsQuerySql(parsed, { prefix: true })!;
  const want = (s: SuggestInput["scope"]) => input.scope === "all" || input.scope === s;
  const like = `${parsed.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const prefixLike = parsed.prefix ? `${parsed.prefix}%` : like;
  const at = now();

  const productRows = want("products")
    ? timed<{ id: string }[]>(Prisma.sql`
        WITH sq AS (SELECT ${tsq} AS tsq)
        SELECT p.id::text AS id FROM products p JOIN supplier_companies s ON s.id = p.supplier_id CROSS JOIN sq
        WHERE ${publicProductSql(deps.ctx, "p")} AND ${textMatchSql(parsed, "p", "search_vector", ["name"], { prefix: true })}
        ORDER BY ${rankSql(parsed, "p", "search_vector", ["name"], "sq.tsq", rankBoost(deps.flags, "s", { row: "p", column: "published_at" }, at))} DESC, p.published_at DESC NULLS LAST, p.id
        LIMIT ${input.limit}`)
    : Promise.resolve([]);
  const supplierRows = want("suppliers")
    ? timed<{ id: string }[]>(Prisma.sql`
        WITH sq AS (SELECT ${tsq} AS tsq)
        SELECT s.id::text AS id FROM supplier_companies s CROSS JOIN sq
        WHERE ${listableSupplierSql("s")} AND ${textMatchSql(parsed, "s", "search_vector", ["legal_name", "brand_name"], { prefix: true })}
        ORDER BY ${rankSql(parsed, "s", "search_vector", ["legal_name", "brand_name"], "sq.tsq", rankBoost(deps.flags, "s", undefined, at))} DESC, s.id
        LIMIT ${input.limit}`)
    : Promise.resolve([]);
  const termRows = timed<{ w: string }[]>(Prisma.sql`
    SELECT w FROM (
      SELECT DISTINCT lower(k) AS w FROM products p CROSS JOIN LATERAL unnest(p.keywords) k
      WHERE ${publicProductSql(deps.ctx, "p")} AND lower(k) LIKE ${prefixLike}
      UNION SELECT lower(p.name) FROM products p WHERE ${publicProductSql(deps.ctx, "p")} AND lower(p.name) LIKE ${like}
    ) t ORDER BY length(w), w LIMIT 10`);
  const [pIds, sIds, terms, productTotal, supplierTotal] = await Promise.all([
    productRows,
    supplierRows,
    termRows,
    productTotalFor(input.q, deps),
    supplierTotalFor(input.q, deps),
  ]);

  const [products, suppliers] = await Promise.all([
    pIds.length
      ? db().product.findMany({
          where: { id: { in: pIds.map((r) => r.id) } },
          select: {
            id: true,
            publicId: true,
            slug: true,
            name: true,
            categoryId: true,
            supplier: { select: { legalName: true, brandName: true } },
            images: { orderBy: [{ position: "asc" }, { id: "asc" }], take: 1, select: { fileObjectId: true } },
          },
        })
      : [],
    sIds.length ? db().supplierCompany.findMany({ where: { id: { in: sIds.map((r) => r.id) } }, select: supplierRefSelect }) : [],
  ]);
  const urls = await servedUrls(db(), [
    ...products.map((p) => p.images[0]?.fileObjectId),
    ...suppliers.map((s) => uploadIdOfPath(s.logoUrl)),
  ]);
  const pById = new Map(products.map((p) => [p.id, p]));
  const sById = new Map(suppliers.map((s) => [s.id, s]));

  // Categories: public categories whose name matches (prefix, substring or trigram), with BR-DISC-05 counts.
  const q = parsed.q;
  const categories = want("categories")
    ? [...deps.tree.byId.values()]
        .map((c) => {
          const name = c.name.toLowerCase();
          const score = name.startsWith(q) ? 3 : name.includes(q) ? 2 : trigramApplies(parsed) && trigramClose(name, q) ? 1 : 0;
          return { c, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || b.c.count - a.c.count || a.c.name.localeCompare(b.c.name))
        .slice(0, input.limit)
        .map(({ c }) => ({ ...categoryRef(c), path: c.path.map((p) => p.name), productCount: c.count }))
    : [];

  const vocab = synonymVocabulary(deps.synonyms).filter((w) => w.startsWith(parsed.prefix ?? q) && w !== q);
  const termList = [...new Set([...terms.map((t) => t.w), ...vocab])].filter((w) => w !== q).slice(0, 10);

  return {
    q: parsed.q,
    products: pIds.flatMap(({ id }) => {
      const p = pById.get(id);
      if (!p) return [];
      const cat = deps.tree.byId.get(p.categoryId);
      if (!cat) return [];
      const img = p.images[0]?.fileObjectId;
      return [
        {
          id: p.publicId,
          slug: p.slug,
          name: p.name,
          thumbnailUrl: img ? (urls.get(img) ?? null) : null,
          category: categoryRef(cat),
          supplierName: p.supplier.brandName?.trim() || p.supplier.legalName,
        },
      ];
    }),
    suppliers: sIds.flatMap(({ id }) => {
      const s = sById.get(id);
      return s ? [supplierRef(s, urls, deps.flags)] : [];
    }),
    categories,
    terms: termList,
    totals: { products: productTotal, suppliers: supplierTotal },
  };
}

/** Trigram similarity ≥ 0.3 (pg_trgm's default `similarity_threshold`) on lower-case words, in process. */
function trigramClose(a: string, b: string): boolean {
  const grams = (s: string) => {
    const out = new Set<string>();
    for (const w of s.split(/[^a-z0-9]+/).filter(Boolean)) {
      const padded = `  ${w} `;
      for (let i = 0; i < padded.length - 2; i++) out.add(padded.slice(i, i + 3));
    }
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (!ga.size || !gb.size) return false;
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return shared / (ga.size + gb.size - shared) >= 0.3;
}
