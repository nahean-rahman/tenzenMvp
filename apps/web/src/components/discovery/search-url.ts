// URL state of `/search` (WF-003 / WF-004, ADR-007 §4): which parameters belong to each result type, the normalised
// search words and the canonical URL. Pure; shared by the page, the loaders and unit tests.
import type { SearchParams } from "./category-data";

export type SearchType = "products" | "suppliers";
export type SearchView = "grid" | "list";

/** CATL-02 filter parameters on `/search?type=products` (the category is a filter here, not the path). */
export const PRODUCT_SEARCH_FILTERS = [
  "category",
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
/** CATL-05 filter parameters on `/search?type=suppliers` (responseRateMin needs FF_SUPPLIER_METRICS: not offered). */
export const SUPPLIER_SEARCH_FILTERS = [
  "category",
  "verification",
  "supplierType",
  "division",
  "district",
  "exportMarkets",
  "certifications",
  "yearsInBusiness",
  "employeeRange",
] as const;

const SHARED_PARAMS = ["q", "sort", "page", "pageSize"] as const;
const PRODUCT_PARAMS = [...SHARED_PARAMS, ...PRODUCT_SEARCH_FILTERS, "currency"] as const;
const SUPPLIER_PARAMS = [...SHARED_PARAMS, ...SUPPLIER_SEARCH_FILTERS] as const;

export const SEARCH_PAGE_SIZE = 24;
export const Q_MAX = 100;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function searchType(sp: SearchParams): SearchType {
  return first(sp.type) === "suppliers" ? "suppliers" : "products";
}

export function searchView(sp: SearchParams): SearchView {
  return first(sp.view) === "list" ? "list" : "grid";
}

/** The search words as typed (trimmed, inner whitespace collapsed); "" when absent. */
export function rawQ(sp: SearchParams): string {
  return (first(sp.q) ?? "").trim().replace(/\s+/g, " ");
}

/** ADR-007 §4: `/search?q=<normalised q>&type=<type>`, fixed order, empty parts dropped. */
export function searchCanonicalPath(q: string, type: SearchType): string {
  const p = new URLSearchParams();
  const norm = q.trim().toLowerCase().replace(/\s+/g, " ").slice(0, Q_MAX);
  if (norm) p.set("q", norm);
  p.set("type", type);
  return `/search?${p.toString()}`;
}

/** The parameters of the active type present in the URL (anything else is ignored, `q` is cut to 100 chars). */
export function searchQuery(sp: SearchParams, type: SearchType): Record<string, string | string[]> {
  const keys: readonly string[] = type === "products" ? PRODUCT_PARAMS : SUPPLIER_PARAMS;
  const out: Record<string, string | string[]> = {};
  for (const k of keys) {
    const v = sp[k];
    if (v === undefined || v === "") continue;
    if (k === "q") {
      const q = rawQ(sp).slice(0, Q_MAX);
      if (q) out.q = q;
      continue;
    }
    out[k] = v;
  }
  return out;
}
