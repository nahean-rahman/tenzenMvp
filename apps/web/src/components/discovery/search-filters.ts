// Facet groups, chip labels, sorts and the stored query for `/search` (WF-003 / WF-004). Pure functions over the
// CATL-02 / CATL-05 responses (spec 04 §2 product filters, §4 supplier filters); safe on the server and in tests.
import {
  formatMoney,
  type CatalogProductsQuery,
  type CatalogSuppliersQuery,
  type Currency,
  type SearchQueryInput,
} from "@tenzen/shared";
import { formatCount } from "@tenzen/ui";
import type { FacetValue, ProductFacets } from "./category-data";
import type { FilterGroupSpec } from "./product-filters";
import type { CategoryFacetNode, SupplierFacets } from "./search-data";

export const CURRENCY_PREFIX: Record<string, string> = { USD: "$", BDT: "BDT" };

const options = (values: readonly FacetValue[]) =>
  values.map((v) => ({ value: v.value, label: v.label ?? v.value, count: v.count }));

function box(
  id: string,
  label: string,
  values: readonly FacetValue[] | undefined,
  defaultOpen = false,
): FilterGroupSpec[] {
  return values?.length
    ? [
        {
          kind: "checkbox",
          id,
          param: id,
          label,
          options: options(values),
          selected: [],
          ...(defaultOpen ? { defaultOpen: true } : {}),
        },
      ]
    : [];
}

/**
 * Category as a single choice (CATL-02 / CATL-05 take one `category`): the selected category itself, then the facet's
 * children of it (or the top level) with their own children indented. Values are slugs (readable URLs).
 */
export function categoryGroup(
  nodes: readonly CategoryFacetNode[],
  selected: { slug: string; name: string } | null,
  noun: string,
): FilterGroupSpec[] {
  const opts: { value: string; label: string; count?: number; depth?: number }[] = [];
  if (selected) opts.push({ value: selected.slug, label: selected.name });
  for (const n of nodes) {
    opts.push({ value: n.slug, label: n.name, count: n.count, ...(selected ? { depth: 1 } : {}) });
    for (const c of n.children ?? []) {
      opts.push({ value: c.slug, label: c.name, count: c.count, depth: selected ? 2 : 1 });
    }
  }
  if (!opts.length) return [];
  return [
    {
      kind: "radio",
      id: "category",
      param: "category",
      label: "Category",
      options: opts,
      selected: null,
      anyLabel: `All ${noun}`,
      defaultOpen: true,
    },
  ];
}

function money(minor: number | null, currency: string) {
  return minor === null
    ? null
    : formatMoney({ amountMinor: BigInt(minor), currency: currency as Currency });
}

/** Product facet groups (spec 04 §2 order, WF-003 sections). */
export function productFilterGroups(
  f: ProductFacets & { categories?: CategoryFacetNode[] },
  selectedCategory: { slug: string; name: string } | null,
  currency: string,
): FilterGroupSpec[] {
  const lo = money(f.priceRange.min?.amountMinor ?? null, currency);
  const hi = money(f.priceRange.max?.amountMinor ?? null, currency);
  return [
    ...categoryGroup(f.categories ?? [], selectedCategory, "categories"),
    ...box("verification", "Verified supplier", f.verification, true),
    ...box("supplierType", "Supplier type", f.supplierType),
    ...box("division", "Supplier location", f.division),
    ...box("district", "District", f.district),
    {
      kind: "range",
      id: "price",
      label: `Price (${currency})`,
      noun: "price",
      min: null,
      max: null,
      decimals: 2,
      prefix: CURRENCY_PREFIX[currency] ?? currency,
      ...(lo && hi ? { hint: `Prices here range from ${lo} to ${hi}.` } : {}),
      minParam: "priceMin",
      maxParam: "priceMax",
      scale: 100,
    },
    {
      kind: "range",
      id: "moq",
      label: "MOQ",
      noun: "MOQ",
      min: null,
      max: null,
      decimals: 0,
      minParam: "moqMin",
      maxParam: "moqMax",
      scale: 1,
    },
    ...box("availability", "Availability", f.availability),
    ...box("exportMarkets", "Export markets", f.exportMarkets),
    ...box("certifications", "Certifications", f.certifications),
    ...(f.leadTime.length
      ? [
          {
            kind: "radio" as const,
            id: "leadTimeMax",
            param: "leadTimeMax",
            label: "Lead time",
            options: options(f.leadTime),
            selected: null,
          },
        ]
      : []),
    ...box("incoterms", "Incoterms", f.incoterms),
  ];
}

/** Supplier facet groups (spec 04 §4). */
export function supplierFilterGroups(
  f: SupplierFacets,
  selectedCategory: { slug: string; name: string } | null,
): FilterGroupSpec[] {
  return [
    ...categoryGroup(f.categories, selectedCategory, "categories"),
    ...box("verification", "Verified supplier", f.verification, true),
    ...box("supplierType", "Supplier type", f.supplierType),
    ...box("division", "Supplier location", f.division),
    ...box("district", "District", f.district),
    ...box("exportMarkets", "Export markets", f.exportMarkets),
    ...box("certifications", "Certifications", f.certifications),
    ...box("yearsInBusiness", "Years in business", f.yearsInBusiness),
    ...box("employeeRange", "Employees", f.employeeRange),
  ];
}

const intParam = (q: Record<string, string | string[]>, k: string) => {
  const v = q[k];
  return typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null;
};

function rangeLabel(label: string, a: string | null, b: string | null) {
  if (a && b) return `${label}: ${a} – ${b}`;
  if (a) return `${label}: from ${a}`;
  if (b) return `${label}: up to ${b}`;
  return label;
}

/** Chip labels keyed `param=value` (checkbox / radio) or the range group id. */
export function chipLabelsFor(
  facets: Record<string, unknown>,
  raw: Record<string, string | string[]>,
  selectedCategory: { slug: string; name: string } | null,
  currency: string | null,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [param, values] of Object.entries(facets)) {
    if (!Array.isArray(values)) continue;
    const key = param === "leadTime" ? "leadTimeMax" : param;
    for (const v of values as FacetValue[]) {
      if (v && typeof v.value === "string") out[`${key}=${v.value}`] = v.label ?? v.value;
    }
  }
  if (selectedCategory) out[`category=${selectedCategory.slug}`] = selectedCategory.name;
  if (currency) {
    out.price = rangeLabel(
      "Price",
      money(intParam(raw, "priceMin"), currency),
      money(intParam(raw, "priceMax"), currency),
    );
  }
  const moqMin = intParam(raw, "moqMin");
  const moqMax = intParam(raw, "moqMax");
  out.moq = rangeLabel(
    "MOQ",
    moqMin === null ? null : formatCount(moqMin),
    moqMax === null ? null : formatCount(moqMax),
  );
  return out;
}

export function productSorts(hasQ: boolean, metrics: boolean) {
  return [
    ...(hasQ ? [{ value: "relevance", label: "Best match" }] : []),
    { value: "newest", label: "Newest" },
    { value: "price_asc", label: "Price: low to high" },
    { value: "price_desc", label: "Price: high to low" },
    { value: "moq_asc", label: "MOQ: low to high" },
    ...(metrics ? [{ value: "response_rate_desc", label: "Supplier response rate" }] : []),
  ];
}

export function supplierSorts(metrics: boolean) {
  return [
    { value: "best_match", label: "Best match" },
    { value: "years_desc", label: "Years in business" },
    { value: "newest_verified", label: "Newest verified" },
    ...(metrics ? [{ value: "response_rate_desc", label: "Response rate" }] : []),
  ];
}

/**
 * The page's effective query as a SAVE-05 SearchQuery (BR-DISC-17: it replays as CATL-02 / CATL-05). Paging and
 * facet switches are not stored; the category is stored as its slug, as in the URL.
 */
export function storedSearchQuery(
  type: "products" | "suppliers",
  q: CatalogProductsQuery | CatalogSuppliersQuery,
): SearchQueryInput {
  const out: Record<string, unknown> = { type };
  const skip = new Set(["page", "pageSize", "facets", "featured"]);
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || skip.has(k)) continue;
    out[k] = typeof v === "bigint" ? Number(v) : v;
  }
  return out as SearchQueryInput;
}
