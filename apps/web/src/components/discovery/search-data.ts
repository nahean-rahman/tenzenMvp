import { getCurrentUser } from "@/server/guards";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { loaderErrorRef } from "@/server/http/page-rate-limit";
import {
  can,
  catalogProductsQuerySchema,
  catalogSuppliersQuerySchema,
  type CatalogProductsQuery,
  type CatalogSuppliersQuery,
} from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { ApiError } from "@/server/http/errors";
import { searchProducts } from "@/server/services/catalog/product-search";
import { searchSuppliers } from "@/server/services/catalog/supplier-search";
import { listRecentlyViewed } from "@/server/services/recently-viewed";
import { recordSearch } from "@/server/services/search-log";
import { loadCatalogContext, type FacetValue, type ProductPage } from "./category-data";
import type { ProductCardDto, SupplierCardDto } from "./catalog-view";
import { SEARCH_PAGE_SIZE, type SearchType } from "./search-url";

// In-process reads for WF-003 / WF-004 `/search` (ADR-007 §1): CATL-02 for `type=products` and CATL-05 for
// `type=suppliers`, with the same services, visibility predicate (BR-DISC-05) and validation as the /api/v1 handlers.
// The URL is the state: q, type, view, filters, sort, page and currency all live in the query string.

export {
  PRODUCT_SEARCH_FILTERS,
  Q_MAX,
  SEARCH_PAGE_SIZE,
  SUPPLIER_SEARCH_FILTERS,
  rawQ,
  searchCanonicalPath,
  searchQuery,
  searchType,
  searchView,
  type SearchType,
  type SearchView,
} from "./search-url";

export interface SupplierFacets {
  categories: CategoryFacetNode[];
  verification: FacetValue[];
  supplierType: FacetValue[];
  division: FacetValue[];
  district: FacetValue[];
  exportMarkets: FacetValue[];
  certifications: FacetValue[];
  yearsInBusiness: FacetValue[];
  employeeRange: FacetValue[];
}
export interface CategoryFacetNode {
  id: string;
  slug: string;
  name: string;
  count: number;
  selected: boolean;
  children?: CategoryFacetNode[];
}
export interface Suggestions {
  spellings: string[];
  categories: { id: string; slug: string; name: string }[];
}
interface QueryEcho {
  q: string | null;
  synonymsApplied: string[];
}
export type SearchProductPage = ProductPage & {
  facets?: ProductPage["facets"] & { categories: CategoryFacetNode[] };
  query: QueryEcho;
};
export interface SearchSupplierPage {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: SupplierCardDto[];
  facets?: SupplierFacets;
  suggestions?: Suggestions;
  query: QueryEcho;
}

export type SearchLoad =
  | {
      ok: true;
      type: "products";
      result: SearchProductPage;
      query: CatalogProductsQuery;
      /** The URL carried parameters the API rejected; they were dropped (validation state). */
      invalid: boolean;
    }
  | {
      ok: true;
      type: "suppliers";
      result: SearchSupplierPage;
      query: CatalogSuppliersQuery;
      invalid: boolean;
    }
  | { ok: false; ref: string };

const errorRef = () => `ERR-${randomUUID().slice(0, 8).toUpperCase()}`;

function parse(qs: string): Record<string, string | string[]> {
  const raw: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(qs)) {
    const prev = raw[k];
    raw[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
  }
  return raw;
}

/**
 * Runs CATL-02 or CATL-05 for the URL. Invalid parameters (schema 422, flag-dependent 422 such as a hidden category
 * or a response-rate sort) fall back to the same search words without them, flagged `invalid` for the inline notice.
 * Cached per request by (type, query string) so the header and the results share one read.
 */
export const loadSearch = cache(async (type: SearchType, qs: string): Promise<SearchLoad> => {
  const raw = parse(qs);
  const q = typeof raw.q === "string" ? raw.q : undefined;
  const currency = typeof raw.currency === "string" ? raw.currency : undefined;
  try {
    const { deps } = await loadCatalogContext(
      currency === "USD" || currency === "BDT" ? currency : undefined,
    );
    if (type === "products") {
      const parsed = catalogProductsQuerySchema.safeParse({ ...raw, facets: "true" });
      const base = catalogProductsQuerySchema.parse({
        ...(q ? { q } : {}),
        pageSize: String(SEARCH_PAGE_SIZE),
      });
      let query: CatalogProductsQuery = parsed.success
        ? { ...parsed.data, pageSize: raw.pageSize ? parsed.data.pageSize : SEARCH_PAGE_SIZE }
        : base;
      let invalid = !parsed.success;
      const run = (x: CatalogProductsQuery) =>
        searchProducts(x, deps) as Promise<unknown> as Promise<SearchProductPage>;
      let result: SearchProductPage;
      try {
        result = await run(query);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 422) throw e;
        invalid = true;
        query = base;
        result = await run(query);
      }
      await recordSearch({ q: query.q, page: query.page, scope: "products", total: result.total });
      return { ok: true, type, result, query, invalid };
    }
    const parsed = catalogSuppliersQuerySchema.safeParse({ ...raw, facets: "true" });
    const base = catalogSuppliersQuerySchema.parse({
      ...(q ? { q } : {}),
      pageSize: String(SEARCH_PAGE_SIZE),
    });
    let query: CatalogSuppliersQuery = parsed.success
      ? { ...parsed.data, pageSize: raw.pageSize ? parsed.data.pageSize : SEARCH_PAGE_SIZE }
      : base;
    let invalid = !parsed.success;
    const run = (x: CatalogSuppliersQuery) =>
      searchSuppliers(x, deps) as Promise<unknown> as Promise<SearchSupplierPage>;
    let result: SearchSupplierPage;
    try {
      result = await run(query);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 422) throw e;
      invalid = true;
      query = base;
      result = await run(query);
    }
    await recordSearch({ q: query.q, page: query.page, scope: "suppliers", total: result.total });
    return { ok: true, type, result, query, invalid };
  } catch (e) {
    const ref = loaderErrorRef("search", e, errorRef);
    return { ok: false, ref };
  }
});

export interface SearchViewer {
  signedIn: boolean;
  /** Holds `account.saved.manage` (buyer owner, manager, viewer): save hearts, Save This Search, recently viewed. */
  canSave: boolean;
  /** Read-only impersonation overlay: writes are refused, so save actions are shown as unavailable. */
  readOnly: boolean;
}

/** The viewer's relation to the save actions (the server re-checks on every call). */
export const loadSearchViewer = cache(async (): Promise<SearchViewer> => {
  // Session only (see loadDiscoveryViewers): an over-budget request keeps the page's own error state.
  const session = await getCurrentUser();
  if (!session) return { signedIn: false, canSave: false, readOnly: false };
  const readOnly = !!session.principal.impersonation;
  return {
    signedIn: true,
    canSave: can(session.principal, "account.saved.manage") && !readOnly,
    readOnly,
  };
});

/** D-10 / B-23 flags the search screen reads; off when the flag read fails. */
export const loadSearchFlags = cache(async () => {
  try {
    const f = await getFlags();
    return {
      metrics: f.FF_SUPPLIER_METRICS,
      savedSearches: f.FF_SAVED_SEARCHES,
      // BR-DISC-19 (B-63): the guest "Recently viewed" strip from browser storage.
      guestRecent: f.FF_GUEST_RECENTLY_VIEWED,
    };
  } catch {
    return { metrics: false, savedSearches: false, guestRecent: false };
  }
});

export interface RecentItem {
  productId: string;
  viewedAt: string;
  product: ProductCardDto;
}

/** RECV-01 for the signed-in buyer (F-DISC-15 strip); null for everyone else or on failure (the strip is optional). */
export async function loadRecentlyViewed(currency?: string): Promise<RecentItem[] | null> {
  const viewer = await loadSearchViewer();
  if (!viewer.canSave) return null;
  const session = await getCurrentUser();
  if (!session) return null;
  try {
    const r = (await listRecentlyViewed(session, {
      limit: 12,
      ...(currency ? { currency } : {}),
    })) as unknown as { items: RecentItem[] };
    return r.items;
  } catch (e) {
    console.error("[search] recently viewed failed", e);
    return null;
  }
}
