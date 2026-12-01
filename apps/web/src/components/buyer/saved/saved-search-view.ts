// Pure helpers for WF-013 saved searches and filter sets (SAVE-04..07, BR-DISC-17 proposed, FF_SAVED_SEARCHES):
// - `savedSearchHref` replays a stored SearchQuery as the `/search` URL (the same CATL-02 / CATL-05 parameter names
//   the search page reads, so "Run" / "Apply" opens exactly the stored search);
// - `savedSearchChips` gives the readable filter chips of a stored query;
// - `alertsAvailable` mirrors the server rule (alerts only for `kind = search` and `type = products`).
// Safe on the server, in the browser and in unit tests.
import {
  VERIFICATION_LEVEL_LABELS,
  exportMarketLabel,
  formatMoney,
  type Currency,
  type SearchQueryInput,
} from "@tenzen/shared";
import { formatCount } from "@tenzen/ui";

/** Display order of the stored parameters in the replayed URL (q and type first, like the search page). */
const PARAM_ORDER = [
  "q",
  "type",
  "category",
  "verification",
  "supplierType",
  "division",
  "district",
  "area",
  "supplierCountry",
  "moqMin",
  "moqMax",
  "priceMin",
  "priceMax",
  "currency",
  "availability",
  "exportMarkets",
  "certifications",
  "leadTimeMax",
  "incoterms",
  "yearsInBusiness",
  "employeeRange",
  "responseRateMin",
  "sort",
] as const satisfies readonly (keyof SearchQueryInput)[];

/** `/search?…` for a stored query: arrays as repeated parameters, numbers as digits (prices stay in minor units). */
export function savedSearchHref(query: SearchQueryInput): string {
  const p = new URLSearchParams();
  for (const key of PARAM_ORDER) {
    const v = query[key];
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) {
      for (const item of v) p.append(key, String(item));
    } else {
      p.set(key, String(v));
    }
  }
  if (!p.has("type")) p.set("type", "products");
  return `/search?${p.toString()}`;
}

/** BR-DISC-17: alerts count newly published products, so only product searches (not filter sets) can have them. */
export function alertsAvailable(s: { kind: string; query: { type: string } }): boolean {
  return s.kind === "search" && s.query.type === "products";
}

const SUPPLIER_TYPE_LABELS: Record<string, string> = {
  manufacturer: "Manufacturer",
  trader: "Trader",
  manufacturer_exporter: "Manufacturer & Exporter",
  buying_house: "Buying House",
  exporter: "Exporter",
};
const AVAILABILITY_LABELS: Record<string, string> = {
  in_stock: "In stock",
  made_to_order: "Made to order",
};

/** "home-textiles" → "Home textiles" (only when the category is not in the public tree any more). */
export function humanizeSlug(slug: string): string {
  const words = slug.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : slug;
}

function range(label: string, lo: string | null, hi: string | null): string | null {
  if (lo && hi) return `${label} ${lo} – ${hi}`;
  if (lo) return `${label} ≥ ${lo}`;
  if (hi) return `${label} ≤ ${hi}`;
  return null;
}

const money = (minor: number | undefined, currency: Currency) =>
  minor === undefined ? null : formatMoney({ amountMinor: BigInt(minor), currency });

export interface SearchChip {
  /** Stable key (parameter and value). */
  key: string;
  label: string;
}

/**
 * Readable chips for the filters of a stored query, in the search page's filter order. The search words and the
 * sort are not chips (the words are shown as the search itself). `categoryNames` maps public category slugs and ids
 * to their names.
 */
export function savedSearchChips(
  query: SearchQueryInput,
  categoryNames: Readonly<Record<string, string>>,
): SearchChip[] {
  const chips: SearchChip[] = [];
  const list = (
    key: string,
    values: readonly (string | number)[] | undefined,
    label: (v: string) => string,
  ) => {
    for (const v of values ?? []) chips.push({ key: `${key}=${v}`, label: label(String(v)) });
  };
  if (query.category) {
    chips.push({
      key: `category=${query.category}`,
      label: categoryNames[query.category] ?? humanizeSlug(query.category),
    });
  }
  list("verification", query.verification, (v) =>
    v in VERIFICATION_LEVEL_LABELS
      ? VERIFICATION_LEVEL_LABELS[v as keyof typeof VERIFICATION_LEVEL_LABELS]
      : v,
  );
  list("supplierType", query.supplierType, (v) => SUPPLIER_TYPE_LABELS[v] ?? humanizeSlug(v));
  list("division", query.division, (v) => v);
  list("district", query.district, (v) => v);
  list("area", query.area, (v) => v);
  list("supplierCountry", query.supplierCountry, (v) => `Supplier country ${v}`);
  const moq = range(
    "MOQ",
    query.moqMin === undefined ? null : formatCount(query.moqMin),
    query.moqMax === undefined ? null : formatCount(query.moqMax),
  );
  if (moq) chips.push({ key: "moq", label: moq });
  const currency: Currency = query.currency === "BDT" ? "BDT" : "USD";
  const price = range("Price", money(query.priceMin, currency), money(query.priceMax, currency));
  if (price) chips.push({ key: "price", label: price });
  list("availability", query.availability, (v) => AVAILABILITY_LABELS[v] ?? humanizeSlug(v));
  list("exportMarkets", query.exportMarkets, (v) => exportMarketLabel(v));
  list("certifications", query.certifications, (v) => v);
  if (query.leadTimeMax !== undefined) {
    chips.push({ key: "leadTimeMax", label: `Lead time ≤ ${query.leadTimeMax} days` });
  }
  list("incoterms", query.incoterms, (v) => v);
  list("yearsInBusiness", query.yearsInBusiness, (v) => `${v} years in business`);
  list("employeeRange", query.employeeRange, (v) => `${v} employees`);
  if (query.responseRateMin !== undefined) {
    chips.push({ key: "responseRateMin", label: `Response rate ≥ ${query.responseRateMin}%` });
  }
  return chips;
}

/** The tabs of `/buyer/saved` (spec 03 §C; WF-012 products, suppliers; WF-013 searches behind FF_SAVED_SEARCHES). */
export type SavedTab = "products" | "suppliers" | "searches";

/** `?tab=` → tab; unknown values and `searches` while the flag is off fall back to products. */
export function savedTab(raw: string | string[] | undefined, searchesEnabled: boolean): SavedTab {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (v === "suppliers") return "suppliers";
  if (v === "searches" && searchesEnabled) return "searches";
  return "products";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The `search=<id>` deep link of a saved-search alert (notification link), when it is a well-formed id. */
export function deepLinkedSearch(raw: string | string[] | undefined): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && UUID_RE.test(v) ? v.toLowerCase() : null;
}
