// CATL-05 supplier discovery (WF-008, `/search?type=suppliers`; ADR-006; spec 04 §4). Same shape as CATL-02: an
// items statement with `count(*) OVER ()` and ONE facet statement over a CTE whose WHERE applies the listable-supplier
// predicate (`listableSupplierSql`, BR-DISC-05: active, not deleted, above Unverified). Contact details are never part
// of this response (BR-ACC-10).
import { Prisma } from "@tenzen/db";
import { EMPLOYEE_RANGES, EXPORT_MARKETS, type CatalogSuppliersQuery } from "@tenzen/shared";
import { now } from "../../clock";
import { db } from "../../db";
import { validationFailed } from "../../http/errors";
import { listableSupplierSql, publicProductSql } from "../../catalog/visibility";
import { parseQuery, type ParsedQuery } from "../search/query";
import { rankBoost, rankSql, textMatchSql, tsQuerySql } from "../search/sql";
import { supplierCards } from "./cards";
import { resolveCategoryFilter, subtreeIds, type PublicCategory, type PublicCategoryTree } from "./categories";
import {
  VERIFICATION_LABELS,
  assertSupplierTypes,
  supplierTypeArms,
  timed,
  zeroResultSuggestions,
  type CategoryFacetNode,
  type ProductSearchDeps,
} from "./product-search";

type Group = "cat" | "ver" | "type" | "div" | "dist" | "mkt" | "cert" | "years" | "emp";
const GROUPS: readonly Group[] = ["cat", "ver", "type", "div", "dist", "mkt", "cert", "years", "emp"];
const MARKET_LABELS: Record<string, string> = Object.fromEntries(EXPORT_MARKETS.map((m) => [m.code, m.label]));

/** spec 04 §4 years in business from `established_year` (lower bound inclusive). */
export const YEARS_BUCKETS: readonly { value: string; min: number; max: number | null }[] = [
  { value: "1-3", min: 1, max: 3 },
  { value: "3-5", min: 3, max: 5 },
  { value: "5-10", min: 5, max: 10 },
  { value: "10+", min: 10, max: null },
];

export interface SupplierSearchInput extends Partial<CatalogSuppliersQuery> {
  page: number;
  pageSize: number;
  facets: boolean;
}

const textArray = (values: readonly string[]) => Prisma.sql`${[...values]}::text[]`;
const and = (parts: Prisma.Sql[]) => (parts.length ? Prisma.join(parts, " AND ") : Prisma.sql`TRUE`);
const num = (v: bigint | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));

function check(q: SupplierSearchInput, deps: ProductSearchDeps): PublicCategory | null {
  assertSupplierTypes(q.supplierType, deps.flags);
  const issues: { path: string; code: string; message: string }[] = [];
  if (!deps.flags.FF_SUPPLIER_METRICS) {
    if (q.sort === "response_rate_desc") issues.push({ path: "sort", code: "invalid_value", message: "Sorting by response rate is not available." });
    if (q.responseRateMin !== undefined) issues.push({ path: "responseRateMin", code: "invalid_value", message: "The response rate filter is not available." });
  }
  if (issues.length) throw validationFailed(issues);
  return resolveCategoryFilter(deps.tree, q.category);
}

interface Built {
  cte: Prisma.Sql;
  conds: Record<Group, Prisma.Sql>;
  parsed: ParsedQuery | null;
  typeCount: number;
}

function build(q: SupplierSearchInput, category: PublicCategory | null, deps: ProductSearchDeps): Built {
  const parsed = q.q ? parseQuery(q.q, deps.synonyms) : null;
  const hasText = !!parsed && parsed.q.length > 0;
  const tsq = parsed ? tsQuerySql(parsed) : null;
  const year = now().getUTCFullYear();
  const typeArms = supplierTypeArms(deps.flags);
  const selectedTypes = typeArms.filter((a) => q.supplierType?.includes(a.value as never));
  const yearsArms = YEARS_BUCKETS.map((b) =>
    b.max === null
      ? Prisma.sql`(${year} - s.established_year) >= ${b.min}`
      : Prisma.sql`((${year} - s.established_year) >= ${b.min} AND (${year} - s.established_year) < ${b.max})`,
  );
  const selectedYears = YEARS_BUCKETS.flatMap((b, i) => (q.yearsInBusiness?.includes(b.value as never) ? [yearsArms[i]!] : []));

  const always: Prisma.Sql[] = [listableSupplierSql("s")];
  if (hasText) always.push(textMatchSql(parsed!, "s", "search_vector", ["legal_name", "brand_name"]));
  if (q.area) always.push(Prisma.sql`s.area = ANY(${textArray(q.area)})`);
  if (q.responseRateMin !== undefined) always.push(Prisma.sql`s.response_rate >= ${q.responseRateMin}`);

  // Category: the supplier lists it as a main category, or has a public product in the subtree.
  const sub = category ? subtreeIds(category) : [];
  const cond = (sql: Prisma.Sql | null) => sql ?? Prisma.sql`TRUE`;
  const filters: Record<Group, Prisma.Sql> = {
    cat: cond(
      category
        ? Prisma.sql`(s.main_categories && ${textArray(sub)} OR EXISTS (SELECT 1 FROM products p WHERE p.supplier_id = s.id
            AND p.category_id = ANY(${sub}::uuid[]) AND ${publicProductSql(deps.ctx, "p")}))`
        : null,
    ),
    ver: cond(q.verification ? Prisma.sql`s.verification_level::text = ANY(${textArray(q.verification)})` : null),
    type: cond(selectedTypes.length ? Prisma.sql`(${Prisma.join(selectedTypes.map((a) => a.sql), " OR ")})` : null),
    div: cond(q.division ? Prisma.sql`s.division = ANY(${textArray(q.division)})` : null),
    dist: cond(q.district ? Prisma.sql`s.district = ANY(${textArray(q.district)})` : null),
    mkt: cond(q.exportMarkets ? Prisma.sql`s.export_markets && ${textArray(q.exportMarkets)}` : null),
    cert: cond(q.certifications ? Prisma.sql`s.certifications && ${textArray(q.certifications)}` : null),
    years: cond(selectedYears.length ? Prisma.sql`(${Prisma.join(selectedYears, " OR ")})` : null),
    emp: cond(q.employeeRange ? Prisma.sql`s.employee_range = ANY(${textArray(q.employeeRange)})` : null),
  };
  const rank = hasText ? rankSql(parsed!, "s", "search_vector", ["legal_name", "brand_name"], "sq.tsq", rankBoost(deps.flags, "s", undefined, now())) : Prisma.sql`0::real`;
  const cte = Prisma.sql`
    sq AS (SELECT ${tsq ?? Prisma.sql`NULL::tsquery`} AS tsq),
    base AS (
      SELECT s.id, lower(COALESCE(NULLIF(btrim(s.brand_name), ''), s.legal_name)) AS sort_name, s.established_year,
        s.verification_level::text AS ver, s.division AS div, s.district AS dist, s.export_markets AS mkt,
        s.certifications AS cert, s.employee_range AS emp, s.response_rate AS rr,
        (SELECT max(vc.decided_at) FROM verification_cases vc WHERE vc.supplier_id = s.id AND vc.status = 'approved') AS verified_at,
        ARRAY(SELECT x FROM unnest(s.main_categories) x
              UNION SELECT p.category_id::text FROM products p WHERE p.supplier_id = s.id AND ${publicProductSql(deps.ctx, "p")}) AS cats,
        ${rank} AS rank,
        ${Prisma.join(typeArms.map((a, i) => Prisma.sql`(${a.sql}) AS t${Prisma.raw(String(i))}`), ", ")},
        ${Prisma.join(yearsArms.map((a, i) => Prisma.sql`COALESCE(${a}, FALSE) AS y${Prisma.raw(String(i))}`), ", ")},
        ${Prisma.join(GROUPS.map((g) => Prisma.sql`COALESCE(${filters[g]}, FALSE) AS c_${Prisma.raw(g)}`), ", ")}
      FROM supplier_companies s CROSS JOIN sq
      WHERE ${and(always)}
    )`;
  const conds = Object.fromEntries(GROUPS.map((g) => [g, Prisma.raw(`c_${g}`)])) as Record<Group, Prisma.Sql>;
  return { cte, conds, parsed, typeCount: typeArms.length };
}

const allBut = (conds: Record<Group, Prisma.Sql>, except: Group | null) => and(GROUPS.filter((g) => g !== except).map((g) => conds[g]));

function orderBy(q: SupplierSearchInput, parsed: ParsedQuery | null): Prisma.Sql {
  switch (q.sort ?? "best_match") {
    case "years_desc":
      return Prisma.sql`b.established_year ASC NULLS LAST, b.id ASC`;
    case "newest_verified":
      return Prisma.sql`b.verified_at DESC NULLS LAST, b.id ASC`;
    case "response_rate_desc":
      return Prisma.sql`b.rr DESC NULLS LAST, b.id ASC`;
    case "best_match":
    default:
      return parsed && parsed.q ? Prisma.sql`b.rank DESC, b.id ASC` : Prisma.sql`b.sort_name ASC, b.id ASC`;
  }
}

interface FacetRow {
  g: string;
  v: string | null;
  n: bigint | number | null;
  ids: string[] | null;
}

function facetSql(built: Built): Prisma.Sql {
  const { conds } = built;
  const typeValues = Array.from({ length: built.typeCount }, (_, i) => Prisma.sql`(${String(i)}::text, b.t${Prisma.raw(String(i))})`);
  const yearValues = YEARS_BUCKETS.map((_, i) => Prisma.sql`(${String(i)}::text, b.y${Prisma.raw(String(i))})`);
  return Prisma.sql`
    WITH ${built.cte}
    SELECT 'total' AS g, NULL::text AS v, count(*) AS n, NULL::text[] AS ids FROM base b WHERE ${allBut(conds, null)}
    UNION ALL SELECT 'cat', c.v, count(*), array_agg(b.id::text) FROM base b CROSS JOIN LATERAL unnest(b.cats) c(v)
      WHERE ${allBut(conds, "cat")} GROUP BY c.v
    UNION ALL SELECT 'ver', b.ver, count(*), NULL FROM base b WHERE ${allBut(conds, "ver")} GROUP BY b.ver
    UNION ALL SELECT 'type', tv.i, count(*), NULL FROM base b CROSS JOIN LATERAL (VALUES ${Prisma.join(typeValues, ", ")}) tv(i, ok)
      WHERE tv.ok AND ${allBut(conds, "type")} GROUP BY tv.i
    UNION ALL SELECT 'div', b.div, count(*), NULL FROM base b WHERE b.div IS NOT NULL AND ${allBut(conds, "div")} GROUP BY b.div
    UNION ALL SELECT 'dist', b.dist, count(*), NULL FROM base b WHERE b.dist IS NOT NULL AND ${allBut(conds, "dist")} GROUP BY b.dist
    UNION ALL SELECT 'mkt', m.v, count(*), NULL FROM base b CROSS JOIN LATERAL unnest(b.mkt) m(v) WHERE ${allBut(conds, "mkt")} GROUP BY m.v
    UNION ALL SELECT 'cert', c.v, count(*), NULL FROM base b CROSS JOIN LATERAL unnest(b.cert) c(v) WHERE ${allBut(conds, "cert")} GROUP BY c.v
    UNION ALL SELECT 'years', yv.i, count(*), NULL FROM base b CROSS JOIN LATERAL (VALUES ${Prisma.join(yearValues, ", ")}) yv(i, ok)
      WHERE yv.ok AND ${allBut(conds, "years")} GROUP BY yv.i
    UNION ALL SELECT 'emp', b.emp, count(*), NULL FROM base b WHERE b.emp IS NOT NULL AND ${allBut(conds, "emp")} GROUP BY b.emp`;
}

function facetList(
  counts: ReadonlyMap<string, number>,
  selected: readonly string[] | undefined,
  label: (v: string) => string | undefined,
  order?: readonly string[],
) {
  const sel = new Set(selected ?? []);
  return [...new Set([...counts.keys(), ...sel])]
    .filter((k) => (counts.get(k) ?? 0) > 0 || sel.has(k))
    .sort(order ? (a, b) => order.indexOf(a) - order.indexOf(b) : (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b))
    .map((k) => {
      const l = label(k);
      return { value: k, ...(l !== undefined ? { label: l } : {}), count: counts.get(k) ?? 0, selected: sel.has(k) };
    });
}

/** Category facet for suppliers: a supplier counts once in a node when any of its categories is in the subtree. */
function supplierCategoryFacet(tree: PublicCategoryTree, selected: PublicCategory | null, idsByCategory: ReadonlyMap<string, readonly string[]>) {
  const set = (c: PublicCategory): Set<string> => {
    const s = new Set(idsByCategory.get(c.id) ?? []);
    for (const ch of c.children) for (const id of set(ch)) s.add(id);
    return s;
  };
  const node = (c: PublicCategory, withChildren: boolean): CategoryFacetNode => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    count: set(c).size,
    selected: selected?.id === c.id,
    ...(withChildren ? { children: c.children.map((ch) => node(ch, false)).filter((n) => n.count > 0) } : {}),
  });
  return (selected ? selected.children : tree.roots).map((c) => node(c, true)).filter((n) => n.count > 0);
}

/** CATL-05 (CatalogSupplierPage). */
export async function searchSuppliers(q: SupplierSearchInput, deps: ProductSearchDeps) {
  const category = check(q, deps);
  const built = build(q, category, deps);
  const [items, facetRows] = await Promise.all([
    timed<{ id: string; total: bigint }[]>(Prisma.sql`
      WITH ${built.cte}
      SELECT b.id::text AS id, count(*) OVER () AS total FROM base b WHERE ${allBut(built.conds, null)}
      ORDER BY ${orderBy(q, built.parsed)} LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
    q.facets ? timed<FacetRow[]>(facetSql(built)) : Promise.resolve(null),
  ]);
  let total: number;
  if (facetRows) total = num(facetRows.find((r) => r.g === "total")?.n);
  else if (items.length) total = num(items[0]!.total);
  else if (q.page > 1) {
    total = num((await timed<{ n: bigint }[]>(Prisma.sql`WITH ${built.cte} SELECT count(*) AS n FROM base b WHERE ${allBut(built.conds, null)}`))[0]?.n);
  } else total = 0;
  const cards = await supplierCards(db(), items.map((i) => i.id), deps.ctx, deps.tree, deps.flags);
  const result: Record<string, unknown> = {
    page: q.page,
    pageSize: q.pageSize,
    total,
    totalPages: Math.ceil(total / q.pageSize),
    items: cards,
    query: { q: built.parsed?.q || null, synonymsApplied: built.parsed?.synonymsApplied ?? [] },
  };
  if (facetRows) {
    const group = (g: string) => new Map(facetRows.filter((r) => r.g === g && r.v !== null).map((r) => [r.v!, num(r.n)]));
    const typeArms = supplierTypeArms(deps.flags);
    const idsByCategory = new Map(facetRows.filter((r) => r.g === "cat" && r.v).map((r) => [r.v!, r.ids ?? []]));
    result.facets = {
      categories: supplierCategoryFacet(deps.tree, category, idsByCategory),
      verification: facetList(group("ver"), q.verification, (v) => VERIFICATION_LABELS[v], ["verified", "verified_exporter", "audited"]),
      supplierType: facetList(
        new Map([...group("type")].map(([i, n]) => [typeArms[Number(i)]!.value, n])),
        q.supplierType,
        (v) => typeArms.find((a) => a.value === v)?.label,
        typeArms.map((a) => a.value),
      ),
      division: facetList(group("div"), q.division, () => undefined),
      district: facetList(group("dist"), q.district, () => undefined),
      exportMarkets: facetList(group("mkt"), q.exportMarkets, (v) => MARKET_LABELS[v] ?? v, EXPORT_MARKETS.map((m) => m.code)),
      certifications: facetList(group("cert"), q.certifications, () => undefined),
      yearsInBusiness: facetList(
        new Map([...group("years")].map(([i, n]) => [YEARS_BUCKETS[Number(i)]!.value, n])),
        q.yearsInBusiness,
        (v) => `${v} years`,
        YEARS_BUCKETS.map((b) => b.value),
      ),
      employeeRange: facetList(group("emp"), q.employeeRange, () => undefined, EMPLOYEE_RANGES),
    };
  }
  if (total === 0) result.suggestions = await zeroResultSuggestions(built.parsed, deps);
  return result;
}

/** `totals.suppliers` of SRCH-01: the CATL-05 total for the same q without filters. */
export async function supplierTotalFor(q: string, deps: ProductSearchDeps): Promise<number> {
  const built = build({ q, page: 1, pageSize: 1, facets: false }, null, deps);
  return num((await timed<{ n: bigint }[]>(Prisma.sql`WITH ${built.cte} SELECT count(*) AS n FROM base b`))[0]?.n);
}
