import { getCurrentUser } from "@/server/guards";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { loaderErrorRef } from "@/server/http/page-rate-limit";
import {
  can,
  catalogSuppliersQuerySchema,
  supplierCatalogQuerySchema,
  type CatalogSuppliersQuery,
} from "@tenzen/shared";
import { inquiryViewerOf, type ActionViewer } from "@/components/inquiry/viewer";
import { getFlags } from "@/server/flags";
import { ApiError } from "@/server/http/errors";
import { supplierCatalog, supplierProfile } from "@/server/services/catalog/detail";
import { searchSuppliers } from "@/server/services/catalog/supplier-search";
import {
  loadCatalogContext,
  queryString,
  type ProductPage,
  type SearchParams,
} from "./category-data";
import type { SupplierCardDto } from "./catalog-view";

// In-process reads for WF-008 `/suppliers` (CATL-05) and WF-009 `/s/:slug-:id` (CATL-06 profile, CATL-07 catalogue),
// ADR-007 §1: the same services and BR-DISC-05 visibility module as the /api/v1 handlers. The profile's contact block
// is decided by the service from the caller's session (BR-ACC-10); nothing here filters or reshapes visibility.

/** CATL-05 filter parameters a directory URL may carry (`q` is the search box, not a facet). */
export const SUPPLIER_FILTER_PARAMS = [
  "category",
  "verification",
  "supplierType",
  "division",
  "district",
  "exportMarkets",
  "certifications",
  "yearsInBusiness",
  "employeeRange",
  "responseRateMin",
] as const;
const DIRECTORY_PARAMS = [
  ...SUPPLIER_FILTER_PARAMS,
  "q",
  "sort",
  "page",
  "pageSize",
  "view",
] as const;

export const DIRECTORY_PAGE_SIZE = 24;
export const PROFILE_PRODUCTS_PAGE_SIZE = 12;

const errorRef = () => `ERR-${randomUUID().slice(0, 8).toUpperCase()}`;

/** The directory parameters present in the URL (anything else is ignored). */
export function directoryQuery(sp: SearchParams): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const k of DIRECTORY_PARAMS) {
    const v = sp[k];
    if (v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

export interface SupplierFacetValue {
  value: string;
  label?: string;
  count: number;
  selected: boolean;
}
export interface SupplierCategoryFacet {
  id: string;
  slug: string;
  name: string;
  count: number;
  selected: boolean;
  children?: SupplierCategoryFacet[];
}
/** components/schemas/CatalogSupplierPage (the fields the directory reads). */
export interface SupplierPage {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: SupplierCardDto[];
  facets?: {
    categories: SupplierCategoryFacet[];
    verification: SupplierFacetValue[];
    supplierType: SupplierFacetValue[];
    division: SupplierFacetValue[];
    district: SupplierFacetValue[];
    exportMarkets: SupplierFacetValue[];
    certifications: SupplierFacetValue[];
    yearsInBusiness: SupplierFacetValue[];
    employeeRange: SupplierFacetValue[];
  };
  suggestions?: { spellings: string[]; categories: { id: string; slug: string; name: string }[] };
}

export type DirectoryLoad =
  | {
      ok: true;
      suppliers: SupplierPage;
      query: CatalogSuppliersQuery;
      /** The URL carried parameters the API rejected (validation state); they were dropped. */
      invalidFilters: boolean;
      /** The selected category (from the public tree), for the category facet and the heading. */
      category: { slug: string; name: string } | null;
      /** Public root categories with at least one listed supplier, unfiltered (subtitle). */
      metrics: boolean;
      typeBuckets: boolean;
    }
  | { ok: false; ref: string };

function rawOf(qs: string): Record<string, string | string[]> {
  const raw: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(qs)) {
    const prev = raw[k];
    raw[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
  }
  return raw;
}

/**
 * CATL-05 for the directory: filters, sort, page and facets from the URL. A parameter the current flag state rejects
 * (supplier type buckets without FF_SUPPLIER_TYPE_BUCKETS, response rate without FF_SUPPLIER_METRICS, an unknown
 * category) is a 422: the directory then shows every supplier with a warning instead of an error page.
 * Cached per request by the directory query string.
 */
export const loadDirectory = cache(async (qs: string): Promise<DirectoryLoad> => {
  const raw = rawOf(qs);
  const apiRaw = Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "view"));
  const parsed = catalogSuppliersQuerySchema.safeParse({ ...apiRaw, facets: "true" });
  const base = catalogSuppliersQuerySchema.parse({ pageSize: String(DIRECTORY_PAGE_SIZE) });
  let query: CatalogSuppliersQuery = parsed.success
    ? { ...parsed.data, pageSize: raw.pageSize ? parsed.data.pageSize : DIRECTORY_PAGE_SIZE }
    : base;
  let invalidFilters = !parsed.success;
  try {
    const { deps } = await loadCatalogContext();
    const run = (q: CatalogSuppliersQuery) =>
      searchSuppliers(q, deps) as Promise<unknown> as Promise<SupplierPage>;
    let suppliers: SupplierPage;
    try {
      suppliers = await run(query);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 422) throw e;
      invalidFilters = true;
      query = { ...base, ...(query.q ? { q: query.q } : {}) };
      suppliers = await run(query);
    }
    const node = query.category
      ? (deps.tree.bySlug.get(query.category) ?? deps.tree.byId.get(query.category) ?? null)
      : null;
    return {
      ok: true,
      suppliers,
      query,
      invalidFilters,
      category: node ? { slug: node.slug, name: node.name } : null,
      metrics: deps.flags.FF_SUPPLIER_METRICS,
      typeBuckets: deps.flags.FF_SUPPLIER_TYPE_BUCKETS,
    };
  } catch (e) {
    const ref = loaderErrorRef("suppliers", e, errorRef);
    return { ok: false, ref };
  }
});

// ---- WF-009 ---------------------------------------------------------------------------------------------------------

export type SupplierProfileDto = Awaited<ReturnType<typeof supplierProfile>>;

export type ProfileLoad =
  | { kind: "ok"; profile: SupplierProfileDto }
  | { kind: "not_found" }
  | { kind: "error"; ref: string };

/** CATL-06 for the caller's session (BR-ACC-10 contact block). Suspended, deleted or unknown → not found (BR-SUP-02). */
export const loadSupplierProfile = cache(async (id: string): Promise<ProfileLoad> => {
  try {
    const { deps, session } = await loadCatalogContext();
    return { kind: "ok", profile: await supplierProfile(id, deps, session) };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return { kind: "not_found" };
    const ref = loaderErrorRef("supplier-profile", e, errorRef);
    return { kind: "error", ref };
  }
});

export type CatalogLoad =
  { ok: true; products: ProductPage; invalidFilters: boolean } | { ok: false; ref: string };

/** CATL-07 products tab: `pq` (search), `pcategory`, `psort`, `ppage` in the profile URL. */
export const PROFILE_PRODUCT_PARAMS = ["pq", "pcategory", "psort", "ppage"] as const;

export const loadSupplierCatalog = cache(async (id: string, qs: string): Promise<CatalogLoad> => {
  const raw = rawOf(qs);
  const one = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : undefined);
  const input = {
    ...(one("pq") ? { q: one("pq") } : {}),
    ...(one("pcategory") ? { category: one("pcategory") } : {}),
    ...(one("psort") ? { sort: one("psort") } : {}),
    ...(one("ppage") ? { page: one("ppage") } : {}),
    pageSize: String(PROFILE_PRODUCTS_PAGE_SIZE),
    facets: "true",
  };
  const parsed = supplierCatalogQuerySchema.safeParse(input);
  const base = supplierCatalogQuerySchema.parse({
    pageSize: String(PROFILE_PRODUCTS_PAGE_SIZE),
    facets: "true",
  });
  let invalidFilters = !parsed.success;
  try {
    const { deps } = await loadCatalogContext();
    const run = (q: typeof base) =>
      supplierCatalog(id, q, deps) as Promise<unknown> as Promise<ProductPage>;
    let products: ProductPage;
    try {
      products = await run(parsed.success ? parsed.data : base);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 422) throw e;
      invalidFilters = true;
      products = await run(base);
    }
    return { ok: true, products, invalidFilters };
  } catch (e) {
    const ref = loaderErrorRef("supplier-catalog", e, errorRef);
    return { ok: false, ref };
  }
});

/** SavedItemsProvider viewer (SAVE-01..03 `account.saved.manage`; "view as" is read-only). */
export interface SaveViewer {
  signedIn: boolean;
  canSave: boolean;
  readOnly: boolean;
}

/** Who is looking: the inquiry viewer (INQ-01) and the save viewer (SAVE-*), decided from the session on the server. */
export const loadDiscoveryViewers = cache(
  async (): Promise<{
    inquiry: ActionViewer;
    save: SaveViewer;
    buyer: boolean;
    signedIn: boolean;
  }> => {
    // Only the session: never the rate-limited catalog context, so an over-budget request still renders the
    // page's own error state instead of failing here (M-2 follow-up).
    const session = await getCurrentUser();
    if (!session) {
      return {
        inquiry: inquiryViewerOf(null),
        save: { signedIn: false, canSave: false, readOnly: false },
        buyer: false,
        signedIn: false,
      };
    }
    const readOnly = !!session.principal.impersonation;
    return {
      inquiry: inquiryViewerOf(session),
      save: {
        signedIn: true,
        canSave: can(session.principal, "account.saved.manage") && !readOnly,
        readOnly,
      },
      buyer: session.memberships.some((m) => m.companyKind === "buyer"),
      signedIn: true,
    };
  },
);

/** Flags the supplier screens read (D2 release switch, D-10, B-23, B-04); off when the flag read fails. */
export const loadSupplierFlags = cache(async () => {
  try {
    const f = await getFlags();
    return {
      rfq: f.FF_RELEASE_M3_QUOTING,
      metrics: f.FF_SUPPLIER_METRICS,
      featuredHub: f.FF_FEATURED_SUPPLIERS_HUB,
      collections: f.FF_COLLECTIONS,
      quoteRequest: f.FF_PDP_REQUEST_QUOTE,
    };
  } catch {
    return {
      rfq: false,
      metrics: false,
      featuredHub: false,
      collections: false,
      quoteRequest: false,
    };
  }
});

export { queryString };
