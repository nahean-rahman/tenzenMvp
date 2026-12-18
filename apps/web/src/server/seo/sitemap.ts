// Sitemap (ADR-007 §7, BR-MKT-06): `/sitemap.xml` is a <sitemapindex> over the segments below, each served by
// app/sitemaps/[file]/route.ts as a <urlset>:
//   static.xml           home, info pages, help centre, supplier directory, legal pages (+ the featured hub while
//                        FF_FEATURED_SUPPLIERS_HUB is on)
//   categories.xml       public categories with a public product (sitemapEntries "category", SEO-05)
//   products-<n>.xml     public products, 10,000 per file by id keyset (sitemapEntries "product")
//   suppliers-<n>.xml    listable suppliers, 10,000 per file by id keyset (sitemapEntries "supplier")
//   help.xml             published help articles (HELP-01, published-only)
//   collections.xml      every served collection with a public item, with lastmod, while FF_COLLECTIONS is on
// Every catalogue URL comes from the backend's sitemapEntries(), which applies the ONE BR-DISC-05 predicate
// (server/catalog/visibility.ts); nothing here re-implements visibility. URLs are absolute on primaryBaseUrl(), never
// the Host header. The segments are route handlers rather than Next `sitemap.ts` metadata files so that the
// `Cache-Control: public, s-maxage=3600` of ADR-007 §1 is ours to set. On staging the sitemap is generated (so it can be
// tested) but robots.txt does not reference it and proxy.ts marks it `noindex, nofollow` (BR-MKT-04).
import { LEGAL_PATHS } from "@/components/content/legal-docs";
import { categoryHref } from "@/components/discovery/category-href";
import { Prisma } from "@tenzen/db";
import {
  listableSupplierSql,
  loadVisibility,
  publicProductSql,
  type VisibilityContext,
} from "../catalog/visibility";
import { nowMs } from "../clock";
import { getFlags } from "../flags";
import { legalTextApproved } from "../legal";
import { sitemapCollections } from "../services/discovery-hub";
import { listHelpArticles } from "../services/help";
import { loadPublicCategoryTree, type PublicCategoryTree } from "../services/catalog/categories";
import { timed } from "../services/catalog/timed";
import { sitemapEntries, type SitemapEntry } from "../services/catalog/home";
import { absoluteUrl } from "./metadata";

/** URLs per products / suppliers file (ADR-007 §7; the protocol limit is 50,000). */
export const SITEMAP_CHUNK = 10_000;
/** sitemapEntries() returns at most this many rows per keyset call. */
const PAGE = 5_000;
/** `s-maxage` for every sitemap response (ADR-007 §1: a stale entry only leads to a 404 or a notice page). */
export const SITEMAP_CACHE_CONTROL = "public, s-maxage=3600";
/** A missing segment (unknown file, chunk past the end, flag off) is cached briefly too (security review M2 M-3). */
export const SITEMAP_404_CACHE_CONTROL = "public, s-maxage=300";

export interface SitemapUrl {
  loc: string;
  lastmod?: string;
}

export type Segment =
  | { kind: "static" }
  | { kind: "categories" }
  | { kind: "help" }
  | { kind: "collections" }
  | { kind: "products"; chunk: number }
  | { kind: "suppliers"; chunk: number };

// ---- pure XML ------------------------------------------------------------------------------------------------------

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

export function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]!);
}

const NS = "http://www.sitemaps.org/schemas/sitemap/0.9";

function entry(tag: "url" | "sitemap", u: SitemapUrl): string {
  const lastmod = u.lastmod ? `<lastmod>${xmlEscape(u.lastmod)}</lastmod>` : "";
  return `<${tag}><loc>${xmlEscape(u.loc)}</loc>${lastmod}</${tag}>`;
}

export function urlsetXml(urls: readonly SitemapUrl[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="${NS}">\n${urls.map((u) => entry("url", u)).join("\n")}${urls.length ? "\n" : ""}</urlset>\n`;
}

export function sitemapIndexXml(sitemaps: readonly SitemapUrl[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="${NS}">\n${sitemaps.map((u) => entry("sitemap", u)).join("\n")}${sitemaps.length ? "\n" : ""}</sitemapindex>\n`;
}

// ---- segment names -------------------------------------------------------------------------------------------------

export function segmentFile(s: Segment): string {
  return s.kind === "products" || s.kind === "suppliers"
    ? `${s.kind}-${s.chunk}.xml`
    : `${s.kind}.xml`;
}

/** `products-3.xml` → `{ kind: "products", chunk: 3 }`; null for anything else (a 404). */
export function parseSegmentFile(file: string): Segment | null {
  const fixed = /^(static|categories|help|collections)\.xml$/.exec(file);
  if (fixed) return { kind: fixed[1] as "static" | "categories" | "help" | "collections" };
  const chunked = /^(products|suppliers)-(0|[1-9]\d{0,5})\.xml$/.exec(file);
  if (chunked) return { kind: chunked[1] as "products" | "suppliers", chunk: Number(chunked[2]) };
  return null;
}

/** Number of files for `total` URLs; an empty segment still has file 0 (an empty, valid urlset). */
export function chunkCount(total: number): number {
  return Math.max(1, Math.ceil(total / SITEMAP_CHUNK));
}

// ---- URL builders (pure) -------------------------------------------------------------------------------------------

/** The public URL path of a sitemapEntries() row (the same shapes the pages treat as canonical, ADR-007 §4). */
export function entryPath(e: SitemapEntry): string {
  if (e.kind === "category") return categoryHref((e.path ?? [e.slug]).map((slug) => ({ slug })));
  if (e.kind === "product") return `/p/${e.slug}-${e.id}`;
  return `/s/${e.slug}-${e.id}`;
}

/**
 * Info and listing pages that are always public (ADR-007 §7 `static`). The /legal/* pages are listed only once the
 * founder has approved their texts (SEO-17, LEGAL_TEXT_APPROVED); until then they are drafts and `noindex`.
 */
export function staticPaths(flags: { featuredHub: boolean; legalApproved: boolean }): string[] {
  return [
    "/",
    "/about",
    "/contact",
    "/how-it-works",
    "/trade-assurance",
    "/sell",
    "/help",
    "/suppliers",
    ...(flags.featuredHub ? ["/suppliers/featured"] : []),
    ...(flags.legalApproved ? LEGAL_PATHS : []),
  ];
}

// ---- data ----------------------------------------------------------------------------------------------------------

async function hubFlags() {
  const f = await getFlags();
  return { collections: f.FF_COLLECTIONS, featuredHub: f.FF_FEATURED_SUPPLIERS_HUB };
}

// Security review M2 M-3: the products / suppliers segments never walk the table. Counts are one `count(*)` under the
// ADR-006 §10 statement timeout (`timed`), memoised briefly; a chunk past the end is a 404 before any row is read; a
// chunk seeks its start with one timed `OFFSET` over the id-ordered predicate (bounded by the count) and then reads at
// most two 5,000-row keyset pages.

/** How long the products / suppliers counts are reused within one server instance. */
export const SITEMAP_COUNT_TTL_MS = 60_000;

const EMPTY_TREE: PublicCategoryTree = { roots: [], byId: new Map(), bySlug: new Map() };

function predicateSql(kind: "product" | "supplier", vis: VisibilityContext): { table: Prisma.Sql; where: Prisma.Sql } {
  return kind === "product"
    ? { table: Prisma.sql`products p`, where: publicProductSql(vis, "p") }
    : { table: Prisma.sql`supplier_companies p`, where: listableSupplierSql("p") };
}

let countMemo: { at: number; product: number; supplier: number } | null = null;

/** Test hook: forget the memoised counts. */
export function resetSitemapCounts(): void {
  countMemo = null;
}

/** Public products and listable suppliers right now (one timed count each; memoised for SITEMAP_COUNT_TTL_MS). */
export async function sitemapCounts(): Promise<{ product: number; supplier: number }> {
  const t = nowMs();
  if (countMemo && t - countMemo.at < SITEMAP_COUNT_TTL_MS) return countMemo;
  const vis = await loadVisibility();
  const count = async (kind: "product" | "supplier") => {
    const { table, where } = predicateSql(kind, vis);
    const rows = await timed<{ n: bigint | number }[]>(Prisma.sql`SELECT count(*) AS n FROM ${table} WHERE ${where}`);
    return Number(rows[0]?.n ?? 0);
  };
  const [product, supplier] = await Promise.all([count("product"), count("supplier")]);
  countMemo = { at: t, product, supplier };
  return countMemo;
}

/** The id the chunk starts after (the last id of the previous chunk), or null for chunk 0. One timed statement. */
async function chunkStart(
  kind: "product" | "supplier",
  chunk: number,
  size: number,
  vis: VisibilityContext,
): Promise<string | null> {
  if (chunk === 0) return null;
  const { table, where } = predicateSql(kind, vis);
  const rows = await timed<{ id: string }[]>(
    Prisma.sql`SELECT p.id FROM ${table} WHERE ${where} ORDER BY p.id OFFSET ${chunk * size - 1} LIMIT 1`,
  );
  return rows[0]?.id ?? null;
}

/**
 * File `chunk` of a keyset kind: rows [chunk × 10,000, (chunk + 1) × 10,000) in id order, or null when the chunk is
 * past the end (checked against the count before any row is read). Chunk 0 always exists (possibly empty).
 */
export async function chunkOf(
  kind: "product" | "supplier",
  chunk: number,
  /** URLs per file; only tests pass a smaller size. */
  size: number = SITEMAP_CHUNK,
): Promise<SitemapEntry[] | null> {
  const total = (await sitemapCounts())[kind];
  if (chunk > 0 && chunk * size >= total) return null;
  const vis = await loadVisibility();
  let after = await chunkStart(kind, chunk, size, vis);
  if (chunk > 0 && after === null) return null; // rows went away since the count
  const out: SitemapEntry[] = [];
  while (out.length < size) {
    const want = Math.min(PAGE, size - out.length);
    const rows = await sitemapEntries(vis, EMPTY_TREE, kind, after, want);
    out.push(...rows);
    if (rows.length < want) break;
    after = rows[rows.length - 1]!.cursor;
  }
  return out;
}

/**
 * SEO-05: a public category without a public product is a thin page (it is `noindex, follow`), so it is left out of
 * the categories segment. The count is the subtree's BR-DISC-05 count the tree already holds.
 */
export function withPublicProducts(rows: readonly SitemapEntry[], tree: PublicCategoryTree): SitemapEntry[] {
  return rows.filter((e) => (tree.byId.get(e.cursor)?.count ?? 0) > 0);
}

const toUrl = (e: SitemapEntry): SitemapUrl => ({
  loc: absoluteUrl(entryPath(e)),
  lastmod: e.lastModified,
});

/** The sitemap index: every segment that exists right now. */
export async function sitemapIndex(): Promise<SitemapUrl[]> {
  const [flags, counts] = await Promise.all([hubFlags(), sitemapCounts()]);
  const products = counts.product;
  const suppliers = counts.supplier;
  const segments: Segment[] = [
    { kind: "static" },
    { kind: "categories" },
    ...Array.from({ length: chunkCount(products) }, (_, chunk) => ({
      kind: "products" as const,
      chunk,
    })),
    ...Array.from({ length: chunkCount(suppliers) }, (_, chunk) => ({
      kind: "suppliers" as const,
      chunk,
    })),
    { kind: "help" },
    ...(flags.collections ? [{ kind: "collections" as const }] : []),
  ];
  return segments.map((s) => ({ loc: absoluteUrl(`/sitemaps/${segmentFile(s)}`) }));
}

/** The URLs of one segment, or null when it does not exist (unknown file, chunk past the end, flag off). */
export async function segmentUrls(s: Segment): Promise<SitemapUrl[] | null> {
  switch (s.kind) {
    case "static": {
      const flags = await hubFlags();
      return staticPaths({ ...flags, legalApproved: legalTextApproved() }).map((p) => ({ loc: absoluteUrl(p) }));
    }
    case "categories": {
      const vis = await loadVisibility();
      const tree = await loadPublicCategoryTree(vis);
      const out: SitemapEntry[] = [];
      let after: string | null = null;
      for (;;) {
        const rows = await sitemapEntries(vis, tree, "category", after, PAGE);
        out.push(...withPublicProducts(rows, tree));
        if (rows.length < PAGE) break;
        after = rows[rows.length - 1]!.cursor;
      }
      return out.map(toUrl);
    }
    case "products":
    case "suppliers": {
      const kind = s.kind === "products" ? "product" : "supplier";
      const rows = await chunkOf(kind, s.chunk);
      return rows ? rows.map(toUrl) : null;
    }
    case "help": {
      const out: SitemapUrl[] = [];
      let cursor: string | undefined;
      for (let guard = 0; guard < 1000; guard++) {
        const page = await listHelpArticles({ limit: 100, ...(cursor ? { cursor } : {}) });
        out.push(
          ...page.items.map((a) => ({ loc: absoluteUrl(`/help/${a.slug}`), lastmod: a.updatedAt })),
        );
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      return out;
    }
    case "collections": {
      if (!(await hubFlags()).collections) return null;
      const items = await sitemapCollections();
      return items.map((c) => ({ loc: absoluteUrl(`/collections/${c.slug}`), lastmod: c.updatedAt }));
    }
  }
}
