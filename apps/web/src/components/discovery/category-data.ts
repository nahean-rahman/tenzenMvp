import { randomUUID } from "node:crypto";
import { cache } from "react";
import { assertPublicPageRead, loaderErrorRef } from "@/server/http/page-rate-limit";
import { catalogProductsQuerySchema, type CatalogProductsQuery } from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { getCurrentUser } from "@/server/guards";
import { ApiError } from "@/server/http/errors";
import { catalogDeps } from "@/server/services/catalog/deps";
import { findPublicCategory, type PublicCategory } from "@/server/services/catalog/categories";
import { searchProducts } from "@/server/services/catalog/product-search";
import { searchSuppliers } from "@/server/services/catalog/supplier-search";
import type { ProductCardDto, SupplierCardDto } from "./catalog-view";

// In-process reads for WF-002 `/c/:category/:sub?` (ADR-007 §1): CAT-02 (the public category tree with BR-DISC-05
// counts), CATL-02 (products, facets) and CATL-05 (suppliers of the category). The same services and visibility module
// as the /api/v1 handlers; a hidden or archived category is simply absent from the tree (404, BR-CAT-06 off-behaviour).

export type SearchParams = Record<string, string | string[] | undefined>;

/** CATL-02 parameters a category listing accepts from its URL (the category itself comes from the path). */
export const CATEGORY_FILTER_PARAMS = [
  "verification",
  "supplierType",
  "division",
  "district",
  "availability",
  "exportMarkets",
  "certifications",
  "leadTimeMax",
  "incoterms",
  "priceMin",
  "priceMax",
  "moqMin",
  "moqMax",
] as const;
const LISTING_PARAMS = [...CATEGORY_FILTER_PARAMS, "sort", "page", "pageSize", "currency"] as const;

export const CATEGORY_PAGE_SIZE = 24;

export interface FacetValue {
  value: string;
  label?: string;
  count: number;
  selected: boolean;
}
export interface ProductFacets {
  verification: FacetValue[];
  supplierType: FacetValue[];
  division: FacetValue[];
  district: FacetValue[];
  availability: FacetValue[];
  exportMarkets: FacetValue[];
  certifications: FacetValue[];
  leadTime: FacetValue[];
  incoterms: FacetValue[];
  priceRange: {
    min: { amountMinor: number; currency: string } | null;
    max: { amountMinor: number; currency: string } | null;
  };
}
/** components/schemas/CatalogProductPage (the fields this page reads). */
export interface ProductPage {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: ProductCardDto[];
  facets?: ProductFacets;
  suggestions?: { spellings: string[]; categories: { id: string; slug: string; name: string }[] };
}
interface SupplierPage {
  total: number;
  items: SupplierCardDto[];
}

const errorRef = () => `ERR-${randomUUID().slice(0, 8).toUpperCase()}`;

/** Per-request catalog context (visibility, category tree, FX, flags) in the viewer's display currency. */
export const loadCatalogContext = cache(async (currency?: string) => {
  // Security review M2 M-2: one `public-read` unit per page request, shared with /api/v1/catalog/*.
  await assertPublicPageRead();
  const ctx = await getCurrentUser();
  const deps = await catalogDeps(currency ?? ctx?.user.currency);
  return { session: ctx, deps };
});

export type CategoryResolution =
  | { kind: "ok"; root: PublicCategory; node: PublicCategory; canonicalPath: string }
  | { kind: "redirect"; to: string }
  | { kind: "not_found" }
  /** The tree could not be read (over the public-read budget, or a service failure): the page's error state. */
  | { kind: "error"; ref: string };

/**
 * `/c/:category/:sub?`: `category` must be a public top-level category and `sub` one of its public descendants. A
 * public category reached by another path (e.g. `/c/towels`) redirects to its canonical path (ADR-007 §4).
 */
export async function resolveCategory(
  category: string,
  sub: readonly string[] | undefined,
): Promise<CategoryResolution> {
  if ((sub?.length ?? 0) > 1) return { kind: "not_found" };
  let deps: Awaited<ReturnType<typeof loadCatalogContext>>["deps"];
  try {
    ({ deps } = await loadCatalogContext());
  } catch (e) {
    return {
      kind: "error",
      ref: loaderErrorRef("category", e, () => `ERR-${randomUUID().slice(0, 8).toUpperCase()}`),
    };
  }
  const first = findPublicCategory(deps.tree, category);
  if (!first) return { kind: "not_found" };
  const leaf = sub?.[0] ? findPublicCategory(deps.tree, sub[0]) : first;
  if (!leaf) return { kind: "not_found" };
  const rootRef = leaf.path[0];
  const root = rootRef ? deps.tree.byId.get(rootRef.id) : undefined;
  if (!root) return { kind: "not_found" };
  if (sub?.[0] && first.id !== root.id) return { kind: "not_found" };
  const canonicalPath = leaf.id === root.id ? `/c/${root.slug}` : `/c/${root.slug}/${leaf.slug}`;
  const asked = sub?.[0] ? `/c/${category}/${sub[0]}` : `/c/${category}`;
  if (asked !== canonicalPath) return { kind: "redirect", to: canonicalPath };
  return { kind: "ok", root, node: leaf, canonicalPath };
}

/** The listing parameters present in the URL (anything else is ignored). */
export function listingQuery(sp: SearchParams): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const k of LISTING_PARAMS) {
    const v = sp[k];
    if (v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

export function queryString(q: Record<string, string | string[]>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q))
    for (const item of Array.isArray(v) ? v : [v]) p.append(k, item);
  return p.toString();
}

export type ListingLoad =
  | {
      ok: true;
      products: ProductPage;
      suppliers: SupplierPage | null;
      query: CatalogProductsQuery;
      /** The URL carried filters the API rejected; they were dropped (validation state). */
      invalidFilters: boolean;
    }
  | { ok: false; ref: string };

/** CATL-02 for the category (filters, sort, page and facets) plus up to 3 CATL-05 suppliers for the rail. */
async function categoryListing(
  node: PublicCategory,
  raw: Record<string, string | string[]>,
): Promise<ListingLoad> {
  const parsed = catalogProductsQuerySchema.safeParse({
    ...raw,
    category: node.id,
    facets: "true",
  });
  const base = catalogProductsQuerySchema.parse({
    category: node.id,
    pageSize: String(CATEGORY_PAGE_SIZE),
  });
  let query: CatalogProductsQuery = parsed.success
    ? { ...parsed.data, pageSize: raw.pageSize ? parsed.data.pageSize : CATEGORY_PAGE_SIZE }
    : base;
  let invalidFilters = !parsed.success;
  try {
    const { deps } = await loadCatalogContext(
      typeof raw.currency === "string" ? raw.currency : undefined,
    );
    const run = (q: CatalogProductsQuery) =>
      searchProducts(q, deps) as Promise<unknown> as Promise<ProductPage>;
    let products: ProductPage;
    try {
      products = await run(query);
    } catch (e) {
      // A filter the current flag state does not offer (e.g. supplier type buckets, response-rate sort) is a 422:
      // show the category without the rejected parameters instead of an error page.
      if (!(e instanceof ApiError) || e.status !== 422) throw e;
      invalidFilters = true;
      query = base;
      products = await run(query);
    }
    const suppliers = (await searchSuppliers(
      { category: node.id, page: 1, pageSize: 3, facets: false },
      deps,
    ).catch((e: unknown) => {
      console.error("[category] supplier rail failed", e);
      return null;
    })) as SupplierPage | null;
    return { ok: true, products, suppliers, query, invalidFilters };
  } catch (e) {
    const ref = loaderErrorRef("category", e, errorRef);
    return { ok: false, ref };
  }
}

/**
 * Cached per request by (category id, listing query string), so the header's supplier count, the results and the
 * supplier rail share one CATL-02 + CATL-05 read.
 */
export const loadCategoryListing = cache(
  async (nodeId: string, qs: string): Promise<ListingLoad> => {
    const { deps } = await loadCatalogContext();
    const node = deps.tree.byId.get(nodeId);
    if (!node) return { ok: false, ref: errorRef() };
    const raw: Record<string, string | string[]> = {};
    for (const [k, v] of new URLSearchParams(qs)) {
      const prev = raw[k];
      raw[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
    }
    return categoryListing(node, raw);
  },
);

/** FF_RELEASE_M3_QUOTING (D2, "Post RFQ in …") and FF_SUPPLIER_METRICS (response-rate sort); off on failure. */
export const loadListingFlags = cache(async () => {
  try {
    const f = await getFlags();
    return {
      rfq: f.FF_RELEASE_M3_QUOTING,
      metrics: f.FF_SUPPLIER_METRICS,
      quoteRequest: f.FF_PDP_REQUEST_QUOTE,
    };
  } catch {
    return { rfq: false, metrics: false, quoteRequest: false };
  }
});
