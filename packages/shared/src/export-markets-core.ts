// Export markets (CTO decision D10, M2 scope): spec 04 §2 lists them as regions, not countries. One shared list of
// region codes used by the supplier and product forms, the CSV import, the catalog filters and the seed
// (OpenAPI components/schemas/ExportMarket). Stored as these codes in `supplier_companies.export_markets` and
// `products.export_markets`; migration 20261130120000_m2_export_market_codes repaired older ISO / label values.
// Plain values and functions only (no Zod), so browser bundles that need them do not pull in Zod; the schemas built
// on them live in ./export-markets.ts, which re-exports this file (perf M4 P1).

/** Region codes in spec 04 §2 order, each with its spec label. Not ISO 3166 codes (`UK`, `EU`, `ME` are regions). */
export const EXPORT_MARKETS = [
  { code: "US", label: "USA" },
  { code: "EU", label: "EU" },
  { code: "UK", label: "UK" },
  { code: "CA", label: "Canada" },
  { code: "JP", label: "Japan" },
  { code: "AU", label: "Australia" },
  { code: "ME", label: "Middle East" },
] as const;

export type ExportMarket = (typeof EXPORT_MARKETS)[number]["code"];
export const EXPORT_MARKET_CODES = EXPORT_MARKETS.map((m) => m.code) as unknown as readonly [
  ExportMarket,
  ...ExportMarket[],
];

/** Option list for pickers ({ value, label }, spec order). */
export const EXPORT_MARKET_OPTIONS: readonly { value: ExportMarket; label: string }[] =
  EXPORT_MARKETS.map((m) => ({
    value: m.code,
    label: m.label,
  }));

export function isExportMarket(v: string): v is ExportMarket {
  return (EXPORT_MARKET_CODES as readonly string[]).includes(v);
}

export function exportMarketLabel(code: string): string {
  return EXPORT_MARKETS.find((m) => m.code === code)?.label ?? code;
}

/**
 * Parses one user-typed value (CSV import): a region code or its spec label, case-insensitive, plus the long forms
 * "United States", "United Kingdom" and "European Union". ISO country codes of other countries are not accepted:
 * the list is regions only (D10). Returns null when the value names no region.
 */
export function parseExportMarket(raw: string): ExportMarket | null {
  const v = raw.trim().toUpperCase().replace(/\s+/g, " ");
  if (isExportMarket(v)) return v;
  const byLabel = EXPORT_MARKETS.find((m) => m.label.toUpperCase() === v);
  if (byLabel) return byLabel.code;
  const longForms: Record<string, ExportMarket> = {
    "UNITED STATES": "US",
    "UNITED KINGDOM": "UK",
    "EUROPEAN UNION": "EU",
  };
  return longForms[v] ?? null;
}

/** Sorts and de-duplicates codes into the spec order (stable stored form). */
export function normalizeExportMarkets(codes: readonly ExportMarket[]): ExportMarket[] {
  const set = new Set(codes);
  return EXPORT_MARKET_CODES.filter((c) => set.has(c));
}
