// CATL-02 product search / category listing and CATL-07 supplier catalogue (ADR-006, BR-GEN-17, BR-DISC-01/05).
//
// Two statements run in parallel over the same CTE, each in a short transaction with `SET LOCAL statement_timeout`:
//   1. items: one page of the matching rows with `count(*) OVER ()` (the exact total),
//   2. facets: ONE statement, a UNION ALL of grouped counts over the CTE. For each filter group the CTE carries a
//      boolean "row passes this group"; a group's counts apply every OTHER group (disjunctive faceting, ADR-006 §7).
// Visibility is `publicProductSql` (the BR-DISC-05 module) in the CTE's WHERE, so items, totals and every facet count
// only see public products, showing the live row (never a revision, BR-PRD-03).
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  EXPORT_MARKETS,
  type CatalogProductsQuery,
  type Currency,
  type FlagKey,
  type FxTable,
} from "@tenzen/shared";
import { db } from "../../db";
import { now, nowMs } from "../../clock";
import { validationFailed } from "../../http/errors";
import { publicProductSql, type VisibilityContext } from "../../catalog/visibility";
import { convertedMaxPriceSql, convertedMinPriceSql, priceFilterSql } from "../../catalog/fx";
import { parseQuery, type ParsedQuery, type SynonymIndex } from "../search/query";
import { rankBoost, rankSql, textMatchSql, tsQuerySql } from "../search/sql";
import { productCards } from "./cards";
import { categoryRef, resolveCategoryFilter, subtreeIds, type PublicCategory, type PublicCategoryTree } from "./categories";
import { timed } from "./timed";

type Flags = Record<FlagKey, boolean>;

export { timed };

// ---- labels -----------------------------------------------------------------------------------------------------

export const VERIFICATION_LABELS: Record<string, string> = {
  verified: "Verified",
  verified_exporter: "Verified Exporter",
  audited: "Audited Factory",
};
const COMPANY_TYPE_LABELS: Record<string, string> = {
  manufacturer: "Manufacturer",
  trader: "Trader",
  manufacturer_exporter: "Manufacturer & Exporter",
  buying_house: "Buying House",
};
const BUCKET_LABELS: Record<string, string> = { manufacturer: "Manufacturer", trader: "Trader", exporter: "Exporter" };
const AVAILABILITY_LABELS: Record<string, string> = { in_stock: "In stock", made_to_order: "Made to order" };
const MARKET_LABELS: Record<string, string> = Object.fromEntries(EXPORT_MARKETS.map((m) => [m.code, m.label]));

// ---- supplier type (stored types, or BR-DISC-18 buckets behind FF_SUPPLIER_TYPE_BUCKETS) -------------------------

const STORED_TYPES = ["manufacturer", "trader", "manufacturer_exporter", "buying_house"] as const;
const BUCKETS = ["manufacturer", "trader", "exporter"] as const;

/** (value, condition on supplier alias `s`) arms; the filter ORs the selected arms, the facet counts each arm. */
export function supplierTypeArms(flags: Flags, s = "s"): { value: string; label: string; sql: Prisma.Sql }[] {
  const a = Prisma.raw(s);
  if (!flags.FF_SUPPLIER_TYPE_BUCKETS) {
    return STORED_TYPES.map((t) => ({ value: t, label: COMPANY_TYPE_LABELS[t]!, sql: Prisma.sql`${a}.company_type::text = ${t}` }));
  }
  return [
    { value: "manufacturer", label: BUCKET_LABELS.manufacturer!, sql: Prisma.sql`${a}.company_type::text IN ('manufacturer', 'manufacturer_exporter')` },
    { value: "trader", label: BUCKET_LABELS.trader!, sql: Prisma.sql`${a}.company_type::text IN ('trader', 'buying_house')` },
    {
      value: "exporter",
      label: BUCKET_LABELS.exporter!,
      sql: Prisma.sql`(${a}.company_type::text = 'manufacturer_exporter' OR ${a}.verification_level::text IN ('verified_exporter', 'audited'))`,
    },
  ];
}

/** 422 for a supplier type value the current flag state does not offer (BR-DISC-18, B-63). */
export function assertSupplierTypes(values: readonly string[] | undefined, flags: Flags): void {
  if (!values) return;
  const allowed: readonly string[] = flags.FF_SUPPLIER_TYPE_BUCKETS ? BUCKETS : STORED_TYPES;
  const bad = values.filter((v) => !allowed.includes(v));
  if (bad.length) {
    throw validationFailed([
      { path: "supplierType", code: "invalid_value", message: `Not available: ${bad.join(", ")}. Use ${allowed.join(", ")}.` },
    ]);
  }
}

const textArray = (values: readonly string[]) => Prisma.sql`${[...values]}::text[]`;
const and = (parts: Prisma.Sql[]) => (parts.length ? Prisma.join(parts, " AND ") : Prisma.sql`TRUE`);

// ---- the request ------------------------------------------------------------------------------------------------

export interface ProductSearchInput extends Partial<CatalogProductsQuery> {
  page: number;
  pageSize: number;
  facets: boolean;
  /** CATL-07: restrict to one supplier (uuid). */
  supplierId?: string;
}

type FacetGroup = "cat" | "ver" | "type" | "div" | "dist" | "avail" | "mkt" | "cert" | "lead" | "inco" | "price";
const FACET_GROUPS: readonly FacetGroup[] = ["cat", "ver", "type", "div", "dist", "avail", "mkt", "cert", "lead", "inco", "price"];

export interface ProductSearchDeps {
  ctx: VisibilityContext;
  tree: PublicCategoryTree;
  fx: FxTable;
  flags: Flags;
  synonyms: SynonymIndex;
  display: Currency;
}

/** Validates the flag-dependent and cross-field parameters (422), then resolves the category. */
export function checkProductQuery(q: ProductSearchInput, deps: ProductSearchDeps): PublicCategory | null {
  assertSupplierTypes(q.supplierType, deps.flags);
  const issues: { path: string; code: string; message: string }[] = [];
  if (q.sort === "response_rate_desc" && !deps.flags.FF_SUPPLIER_METRICS) {
    issues.push({ path: "sort", code: "invalid_value", message: "Sorting by response rate is not available." });
  }
  if (q.moqMin !== undefined && q.moqMax !== undefined && q.moqMin > q.moqMax) {
    issues.push({ path: "moqMax", code: "invalid_range", message: "Maximum MOQ must be at least the minimum." });
  }
  if (q.priceMin !== undefined && q.priceMax !== undefined && q.priceMin > q.priceMax) {
    issues.push({ path: "priceMax", code: "invalid_range", message: "Maximum price must be at least the minimum." });
  }
  if (issues.length) throw validationFailed(issues);
  return resolveCategoryFilter(deps.tree, q.category);
}

interface Built {
  cte: Prisma.Sql;
  conds: Record<FacetGroup, Prisma.Sql>;
  parsed: ParsedQuery | null;
  /** Browse-all: no text, no category, no filter of any kind (only the visibility predicate applies). */
  unfiltered: boolean;
}

function build(q: ProductSearchInput, category: PublicCategory | null, deps: ProductSearchDeps): Built {
  const parsed = q.q ? parseQuery(q.q, deps.synonyms) : null;
  const tsq = parsed ? tsQuerySql(parsed) : null;
  const hasText = !!parsed && parsed.q.length > 0;
  const typeArms = supplierTypeArms(deps.flags);
  const selectedTypes = typeArms.filter((a) => q.supplierType?.includes(a.value as never));

  // Row-level filters that are not facet groups apply to every count.
  const always: Prisma.Sql[] = [publicProductSql(deps.ctx, "p")];
  if (q.supplierId) always.push(Prisma.sql`p.supplier_id = ${q.supplierId}::uuid`);
  if (hasText) always.push(textMatchSql(parsed!, "p", "search_vector", ["name"]));
  if (q.area) always.push(Prisma.sql`s.area = ANY(${textArray(q.area)})`);
  if (q.supplierCountry) always.push(Prisma.sql`s.country = ANY(${textArray(q.supplierCountry)})`);
  if (q.moqMin !== undefined) always.push(Prisma.sql`p.moq >= ${q.moqMin}`);
  if (q.moqMax !== undefined) always.push(Prisma.sql`p.moq <= ${q.moqMax}`);
  if (q.featured !== undefined) always.push(Prisma.sql`p.featured = ${q.featured}`);
  // Performance review M2 S2: the category facet only ever shows the selected category's subtree
  // (`categoryFacet`), so counts outside it are never used; filtering it in `always` keeps the scan to the subtree.
  if (category) always.push(Prisma.sql`p.category_id = ANY(${subtreeIds(category)}::uuid[])`);

  const cond = (sql: Prisma.Sql | null) => sql ?? Prisma.sql`TRUE`;
  const filters: Record<FacetGroup, Prisma.Sql> = {
    cat: Prisma.sql`TRUE`,
    ver: cond(q.verification ? Prisma.sql`s.verification_level::text = ANY(${textArray(q.verification)})` : null),
    type: cond(selectedTypes.length ? Prisma.sql`(${Prisma.join(selectedTypes.map((a) => a.sql), " OR ")})` : null),
    div: cond(q.division ? Prisma.sql`s.division = ANY(${textArray(q.division)})` : null),
    dist: cond(q.district ? Prisma.sql`s.district = ANY(${textArray(q.district)})` : null),
    avail: cond(q.availability ? Prisma.sql`p.stock_type::text = ANY(${textArray(q.availability)})` : null),
    mkt: cond(q.exportMarkets ? Prisma.sql`p.export_markets && ${textArray(q.exportMarkets)}` : null),
    cert: cond(q.certifications ? Prisma.sql`p.certifications && ${textArray(q.certifications)}` : null),
    lead: cond(q.leadTimeMax !== undefined ? Prisma.sql`p.lead_time_days <= ${q.leadTimeMax}` : null),
    inco: cond(q.incoterms ? Prisma.sql`p.incoterms && ${textArray(q.incoterms)}` : null),
    price: priceFilterSql(deps.fx, { min: q.priceMin ?? null, max: q.priceMax ?? null }, deps.display, "p"),
  };

  const typeFlags = typeArms.map((a, i) => Prisma.sql`(${a.sql}) AS t${Prisma.raw(String(i))}`);
  const rank = hasText ? rankSql(parsed!, "p", "search_vector", ["name"], "sq.tsq", rankBoost(deps.flags, "s", { row: "p", column: "published_at" }, now())) : Prisma.sql`0::real`;
  const cte = Prisma.sql`
    sq AS (SELECT ${tsq ?? Prisma.sql`NULL::tsquery`} AS tsq),
    base AS (
      SELECT p.id, p.category_id, p.published_at, p.moq, p.lead_time_days,
        s.verification_level::text AS ver, s.division AS div, s.district AS dist,
        p.stock_type::text AS avail, p.export_markets AS mkt, p.certifications AS cert, p.incoterms AS inco,
        s.response_rate AS rr,
        ${convertedMinPriceSql(deps.fx, deps.display, "p")} AS conv_min,
        ${convertedMaxPriceSql(deps.fx, deps.display, "p")} AS conv_max,
        ${rank} AS rank,
        ${Prisma.join(typeFlags, ", ")},
        ${Prisma.join(FACET_GROUPS.map((g) => Prisma.sql`(${filters[g]}) AS c_${Prisma.raw(g)}`), ", ")}
      FROM products p JOIN supplier_companies s ON s.id = p.supplier_id CROSS JOIN sq
      WHERE ${and(always)}
    )`;
  const conds = Object.fromEntries(FACET_GROUPS.map((g) => [g, Prisma.raw(`c_${g}`)])) as Record<FacetGroup, Prisma.Sql>;
  // `always` holds only the visibility predicate when there is no text, supplier, category, area, country, MOQ or
  // featured filter; the facet-group filters must be absent too.
  const facetFilters: unknown[] = [q.verification, q.supplierType, q.division, q.district, q.availability];
  const unfiltered =
    always.length === 1 &&
    [...facetFilters, q.exportMarkets, q.certifications, q.incoterms, q.leadTimeMax, q.priceMin, q.priceMax].every(
      (v) => v === undefined,
    );
  return { cte, conds, parsed, unfiltered };
}

/**
 * Performance review M2 S2: the browse-all facet response (no q, no category, no filter) scans every public product
 * and exceeded the ADR-006 300 ms budget at 50k products, so it is reused in process for BROWSE_FACETS_TTL_MS per
 * visibility state, display currency, FX table and supplier-type arms. Items and totals stay live.
 */
export const BROWSE_FACETS_TTL_MS = 60_000;
let browseFacets: { at: number; key: string; fx: FxTable; rows: FacetRow[] } | undefined;

/** Drops the browse-all facet cache (tests). */
export function resetBrowseFacetCache(): void {
  browseFacets = undefined;
}

async function facetRowsFor(built: Built, deps: ProductSearchDeps, typeCount: number): Promise<{ rows: FacetRow[]; cached: boolean }> {
  if (!built.unfiltered) return { rows: await timed<FacetRow[]>(facetSql(built, typeCount)), cached: false };
  const key = [deps.display, deps.ctx.nonPublicCategoryIds.join(","), supplierTypeArms(deps.flags).map((a) => a.value).join(",")].join("|");
  const t = nowMs();
  if (browseFacets && browseFacets.key === key && browseFacets.fx === deps.fx && t - browseFacets.at < BROWSE_FACETS_TTL_MS) {
    return { rows: browseFacets.rows, cached: true };
  }
  const rows = await timed<FacetRow[]>(facetSql(built, typeCount));
  browseFacets = { at: t, key, fx: deps.fx, rows };
  return { rows, cached: false };
}

const allBut = (conds: Record<FacetGroup, Prisma.Sql>, except: FacetGroup | null) =>
  and(FACET_GROUPS.filter((g) => g !== except).map((g) => conds[g]));

function orderBy(q: ProductSearchInput, parsed: ParsedQuery | null): Prisma.Sql {
  const sort = q.sort ?? (q.supplierId ? "newest" : "relevance");
  switch (sort) {
    case "relevance":
      return parsed && parsed.q
        ? Prisma.sql`b.rank DESC, b.published_at DESC NULLS LAST, b.id ASC`
        : Prisma.sql`b.published_at DESC NULLS LAST, b.id ASC`;
    case "price_asc":
      return Prisma.sql`b.conv_min ASC NULLS LAST, b.id ASC`;
    case "price_desc":
      return Prisma.sql`b.conv_min DESC NULLS LAST, b.id ASC`;
    case "moq_asc":
      return Prisma.sql`b.moq ASC NULLS LAST, b.id ASC`;
    case "response_rate_desc":
      return Prisma.sql`b.rr DESC NULLS LAST, b.id ASC`;
    case "newest":
    default:
      return Prisma.sql`b.published_at DESC NULLS LAST, b.id ASC`;
  }
}

interface FacetRow {
  g: string;
  v: string | null;
  n: bigint | number | null;
  x: bigint | number | null;
}

function facetSql(built: Built, typeCount: number): Prisma.Sql {
  const { conds } = built;
  const typeValues = Array.from({ length: typeCount }, (_, i) => Prisma.sql`(${String(i)}::text, b.t${Prisma.raw(String(i))})`);
  return Prisma.sql`
    WITH ${built.cte}
    SELECT 'total' AS g, NULL::text AS v, count(*) AS n, NULL::bigint AS x FROM base b WHERE ${allBut(conds, null)}
    UNION ALL SELECT 'cat', b.category_id::text, count(*), NULL FROM base b WHERE ${allBut(conds, "cat")} GROUP BY b.category_id
    UNION ALL SELECT 'ver', b.ver, count(*), NULL FROM base b WHERE ${allBut(conds, "ver")} GROUP BY b.ver
    UNION ALL SELECT 'type', tv.i, count(*), NULL FROM base b CROSS JOIN LATERAL (VALUES ${Prisma.join(typeValues, ", ")}) tv(i, ok)
      WHERE tv.ok AND ${allBut(conds, "type")} GROUP BY tv.i
    UNION ALL SELECT 'div', b.div, count(*), NULL FROM base b WHERE b.div IS NOT NULL AND ${allBut(conds, "div")} GROUP BY b.div
    UNION ALL SELECT 'dist', b.dist, count(*), NULL FROM base b WHERE b.dist IS NOT NULL AND ${allBut(conds, "dist")} GROUP BY b.dist
    UNION ALL SELECT 'avail', b.avail, count(*), NULL FROM base b WHERE ${allBut(conds, "avail")} GROUP BY b.avail
    UNION ALL SELECT 'mkt', m.v, count(*), NULL FROM base b CROSS JOIN LATERAL unnest(b.mkt) m(v) WHERE ${allBut(conds, "mkt")} GROUP BY m.v
    UNION ALL SELECT 'cert', c.v, count(*), NULL FROM base b CROSS JOIN LATERAL unnest(b.cert) c(v) WHERE ${allBut(conds, "cert")} GROUP BY c.v
    UNION ALL SELECT 'lead', l.d::text, count(*), NULL FROM base b CROSS JOIN (VALUES (15), (30), (60)) l(d)
      WHERE b.lead_time_days <= l.d AND ${allBut(conds, "lead")} GROUP BY l.d
    UNION ALL SELECT 'inco', i.v, count(*), NULL FROM base b CROSS JOIN LATERAL unnest(b.inco) i(v) WHERE ${allBut(conds, "inco")} GROUP BY i.v
    UNION ALL SELECT 'price', min(b.conv_min)::text, NULL, max(b.conv_max) FROM base b WHERE ${allBut(conds, "price")}`;
}

function itemsSql(built: Built, q: ProductSearchInput): Prisma.Sql {
  return Prisma.sql`
    WITH ${built.cte}
    SELECT b.id::text AS id, count(*) OVER () AS total FROM base b WHERE ${allBut(built.conds, null)}
    ORDER BY ${orderBy(q, built.parsed)}
    LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`;
}

function totalSql(built: Built): Prisma.Sql {
  return Prisma.sql`WITH ${built.cte} SELECT count(*) AS n FROM base b WHERE ${allBut(built.conds, null)}`;
}

const facetValue = (value: string, count: number, selected: boolean, label?: string) => ({
  value,
  ...(label !== undefined ? { label } : {}),
  count,
  selected,
});

/** Values with count 0 are left out unless selected (selected ones are listed with their count, possibly 0). */
function facetList(
  counts: ReadonlyMap<string, number>,
  selected: readonly (string | number)[] | undefined,
  label: (v: string) => string | undefined,
  order: (a: string, b: string) => number = (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b),
) {
  const sel = new Set((selected ?? []).map(String));
  const keys = new Set([...counts.keys(), ...sel]);
  return [...keys]
    .filter((k) => (counts.get(k) ?? 0) > 0 || sel.has(k))
    .sort(order)
    .map((k) => facetValue(k, counts.get(k) ?? 0, sel.has(k), label(k)));
}

export interface CategoryFacetNode {
  id: string;
  slug: string;
  name: string;
  count: number;
  selected: boolean;
  children?: CategoryFacetNode[];
}

/** CategoryFacetNode list: children of the selected category (or the top level), counts rolled up from leaves. */
export function categoryFacet(
  tree: PublicCategoryTree,
  selected: PublicCategory | null,
  leafCount: (categoryId: string) => number,
) {
  const subtree = (c: PublicCategory): number => leafCount(c.id) + c.children.reduce((s, ch) => s + subtree(ch), 0);
  const node = (c: PublicCategory, withChildren: boolean): CategoryFacetNode => ({
    ...categoryRef(c),
    count: subtree(c),
    selected: selected?.id === c.id,
    ...(withChildren ? { children: c.children.map((ch) => node(ch, false)).filter((n) => n.count > 0) } : {}),
  });
  const level = selected ? selected.children : tree.roots;
  return level.map((c) => node(c, true)).filter((n) => n.count > 0);
}

const num = (v: bigint | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));

/** CATL-02 / CATL-07 (CatalogProductPage). */
export async function searchProducts(q: ProductSearchInput, deps: ProductSearchDeps, client: DbOrTx = db()) {
  const category = checkProductQuery(q, deps);
  const built = build(q, category, deps);
  const typeArms = supplierTypeArms(deps.flags);
  const [items, facetResult] = await Promise.all([
    timed<{ id: string; total: bigint }[]>(itemsSql(built, q)),
    q.facets ? facetRowsFor(built, deps, typeArms.length) : Promise.resolve(null),
  ]);
  const facetRows = facetResult?.rows ?? null;
  let total: number;
  // A cached browse-all facet response may be up to a minute old: the page's total comes from the live items.
  if (facetResult?.cached && items.length) total = num(items[0]!.total);
  else if (facetRows) total = num(facetRows.find((r) => r.g === "total")?.n);
  else if (items.length) total = num(items[0]!.total);
  else total = q.page > 1 ? num((await timed<{ n: bigint }[]>(totalSql(built)))[0]?.n) : 0;

  const cards = await productCards(client, items.map((i) => i.id), deps.fx, deps.display, deps.flags, deps.ctx);
  const result: Record<string, unknown> = {
    page: q.page,
    pageSize: q.pageSize,
    total,
    totalPages: Math.ceil(total / q.pageSize),
    items: cards,
    query: { q: built.parsed?.q || null, synonymsApplied: built.parsed?.synonymsApplied ?? [] },
  };
  if (facetRows) result.facets = productFacets(facetRows, q, category, deps, typeArms);
  if (total === 0) result.suggestions = await zeroResultSuggestions(built.parsed, deps);
  return result;
}

function productFacets(
  rows: readonly FacetRow[],
  q: ProductSearchInput,
  category: PublicCategory | null,
  deps: ProductSearchDeps,
  typeArms: ReturnType<typeof supplierTypeArms>,
) {
  const group = (g: string) => new Map(rows.filter((r) => r.g === g && r.v !== null).map((r) => [r.v!, num(r.n)]));
  const typeCounts = new Map([...group("type")].map(([i, n]) => [typeArms[Number(i)]!.value, n]));
  const price = rows.find((r) => r.g === "price");
  const minPrice = price?.v ? BigInt(price.v) : null;
  const maxPrice = price?.x !== null && price?.x !== undefined ? BigInt(price.x) : null;
  const cats = group("cat");
  const typeOrder = typeArms.map((a) => a.value);
  const levelOrder = ["verified", "verified_exporter", "audited"];
  const marketOrder = EXPORT_MARKETS.map((m) => m.code as string);
  const byOrder = (order: readonly string[]) => (a: string, b: string) => order.indexOf(a) - order.indexOf(b);
  return {
    categories: categoryFacet(deps.tree, category, (id) => cats.get(id) ?? 0),
    verification: facetList(group("ver"), q.verification, (v) => VERIFICATION_LABELS[v], byOrder(levelOrder)),
    supplierType: facetList(typeCounts, q.supplierType, (v) => typeArms.find((a) => a.value === v)?.label, byOrder(typeOrder)),
    division: facetList(group("div"), q.division, () => undefined),
    district: facetList(group("dist"), q.district, () => undefined),
    availability: facetList(group("avail"), q.availability, (v) => AVAILABILITY_LABELS[v], byOrder(["in_stock", "made_to_order"])),
    exportMarkets: facetList(group("mkt"), q.exportMarkets, (v) => MARKET_LABELS[v] ?? v, byOrder(marketOrder)),
    certifications: facetList(group("cert"), q.certifications, () => undefined),
    leadTime: facetList(
      group("lead"),
      q.leadTimeMax !== undefined ? [q.leadTimeMax] : undefined,
      (v) => `Up to ${v} days`,
      byOrder(["15", "30", "60"]),
    ),
    incoterms: facetList(group("inco"), q.incoterms, () => undefined),
    priceRange: {
      min: minPrice === null ? null : { amountMinor: Number(minPrice), currency: deps.display },
      max: maxPrice === null ? null : { amountMinor: Number(maxPrice), currency: deps.display },
    },
  };
}

/** How long the public keyword vocabulary for zero-result spellings is reused (security review M2 L-1). */
export const SPELLING_VOCABULARY_TTL_MS = 60_000;
/** At most this many distinct public keywords are considered for spellings. */
const SPELLING_VOCABULARY_MAX = 20_000;

let spellingVocabulary: { at: number; key: string; words: string[] } | undefined;

/** Drops the spelling vocabulary cache (tests). */
export function resetSpellingVocabulary(): void {
  spellingVocabulary = undefined;
}

/**
 * Distinct lower-cased keywords of public products (BR-DISC-05), cached for SPELLING_VOCABULARY_TTL_MS per visibility
 * state (the set of non-public categories), read under the statement timeout.
 */
async function publicKeywordVocabulary(ctx: VisibilityContext): Promise<string[]> {
  const key = ctx.nonPublicCategoryIds.join(",");
  const t = nowMs();
  if (spellingVocabulary && spellingVocabulary.key === key && t - spellingVocabulary.at < SPELLING_VOCABULARY_TTL_MS) {
    return spellingVocabulary.words;
  }
  const rows = await timed<{ w: string }[]>(Prisma.sql`
    SELECT DISTINCT lower(k) AS w FROM products p CROSS JOIN LATERAL unnest(p.keywords) k
    WHERE ${publicProductSql(ctx, "p")} LIMIT ${SPELLING_VOCABULARY_MAX}`);
  const words = rows.map((r) => r.w);
  spellingVocabulary = { at: t, key, words };
  return words;
}

/**
 * Zero results: up to 3 closest spellings (trigram similarity against public product keywords, public category names
 * and the synonym list) and up to 4 top-level categories with public products. Security review M2 L-1: the keyword
 * vocabulary is cached briefly and the similarity statement runs under the 2 s statement timeout (`timed`).
 */
export async function zeroResultSuggestions(parsed: ParsedQuery | null, deps: ProductSearchDeps) {
  const categories = [...deps.tree.roots]
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count || a.position - b.position)
    .slice(0, 4)
    .map(categoryRef);
  if (!parsed || !parsed.q) return { spellings: [], categories };
  const words = [
    ...new Set([
      ...(await publicKeywordVocabulary(deps.ctx)),
      ...deps.synonyms.keys(),
      ...[...deps.tree.byId.values()].map((c) => c.name.toLowerCase()),
    ]),
  ];
  if (words.length === 0) return { spellings: [], categories };
  const rows = await timed<{ w: string }[]>(Prisma.sql`
    SELECT w FROM unnest(${words}::text[]) AS w
    WHERE w <> ${parsed.q} AND similarity(w, ${parsed.q}) >= 0.3
    ORDER BY similarity(w, ${parsed.q}) DESC, w LIMIT 3`);
  return { spellings: rows.map((r) => r.w), categories };
}

/** `totals.products` of SRCH-01: the CATL-02 total for the same q without filters. */
export async function productTotalFor(q: string, deps: ProductSearchDeps): Promise<number> {
  const built = build({ q, page: 1, pageSize: 1, facets: false }, null, deps);
  return num((await timed<{ n: bigint }[]>(totalSql(built)))[0]?.n);
}
