// Public catalog DTO → @tenzen/ui discovery card props (WF-001, WF-002; reusable by the other discovery screens).
// Pure functions, safe on the server and in the browser. Prices arrive already converted to the display currency by
// the catalog services (FX-01, BR-DISC-01); this module only reshapes them. Metrics are null while
// FF_SUPPLIER_METRICS is off (B-23) and the cards show "—".
import { CURRENCIES, exportMarketLabel, type Currency } from "@tenzen/shared";
import type {
  CategoryTileProps,
  PriceRange,
  ProductCardProps,
  SupplierCardProps,
  UnitLabel,
  VerificationLevel,
} from "@tenzen/ui";
import type { productCard, supplierCards } from "@/server/services/catalog/cards";
import { formatQuantity } from "@tenzen/ui";
import { displayQuantity, displayUnitFor, displayUnitPrice, type UnitSystem } from "@/lib/units";

export type ProductCardDto = ReturnType<typeof productCard>;
export type SupplierCardDto = Awaited<ReturnType<typeof supplierCards>>[number];

const UNIT_LABELS: Record<string, UnitLabel> = {
  pc: { one: "Piece", other: "Pieces" },
  pcs: { one: "Piece", other: "Pieces" },
  piece: { one: "Piece", other: "Pieces" },
  pair: { one: "Pair", other: "Pairs" },
  set: { one: "Set", other: "Sets" },
  dozen: { one: "Dozen", other: "Dozen" },
  kg: { one: "kg", other: "kg" },
  "metric ton": { one: "Metric ton", other: "Metric tons" },
  m: { one: "Metre", other: "Metres" },
  metre: { one: "Metre", other: "Metres" },
  yard: { one: "Yard", other: "Yards" },
  roll: { one: "Roll", other: "Rolls" },
  carton: { one: "Carton", other: "Cartons" },
  bag: { one: "Bag", other: "Bags" },
};

/** Singular / plural label for a stored product unit; unknown units are shown as stored. */
export function unitLabel(unit: string | null | undefined): UnitLabel | string {
  const u = (unit ?? "").trim();
  return UNIT_LABELS[u.toLowerCase()] ?? u;
}

const COMPANY_TYPE_LABELS: Record<string, string> = {
  manufacturer: "Manufacturer",
  trader: "Trader",
  manufacturer_exporter: "Manufacturer & Exporter",
  buying_house: "Buying House",
};
export const companyTypeLabel = (t: string | null | undefined) =>
  t ? (COMPANY_TYPE_LABELS[t] ?? t.replace(/_/g, " ")) : undefined;

const LEVELS: readonly VerificationLevel[] = [
  "unverified",
  "verified",
  "verified_exporter",
  "audited",
];
const level = (v: string): VerificationLevel =>
  (LEVELS as readonly string[]).includes(v) ? (v as VerificationLevel) : "unverified";

const isCurrency = (c: string): c is Currency => (CURRENCIES as readonly string[]).includes(c);

/** `/p/:slug-:id` (ADR-007 §4: the id is authoritative). */
export const productHref = (p: { slug: string; id: string }) => `/p/${p.slug}-${p.id}`;
/** `/s/:slug-:id`. */
export const supplierHref = (s: { slug: string; id: string }) => `/s/${s.slug}-${s.id}`;

/** District (else division), e.g. "Khulna". */
export const supplierPlace = (s: { district: string | null; division: string | null }) =>
  s.district ?? s.division ?? undefined;

function displayRange(p: ProductCardDto, units: UnitSystem | null): PriceRange | null {
  const d = p.displayPrice;
  const min = d.min ?? d.max;
  const max = d.max ?? d.min;
  if (!min || !max || !isCurrency(d.currency)) return null;
  const u = unitLabel(p.unit);
  return priceRangeInUnits(
    {
      minMinor: min.amountMinor,
      maxMinor: max.amountMinor,
      currency: d.currency,
      unit: typeof u === "string" ? u || undefined : u.one,
      approx: d.converted,
    },
    p.unit,
    units,
  );
}

/**
 * BR-ACC-16: a price per convertible unit (e.g. per kg) shown per the viewer's unit (per lb), marked ≈. Display only;
 * the range is returned unchanged when the stored unit does not convert or there is no preference.
 */
export function priceRangeInUnits(
  r: PriceRange,
  unit: string | null | undefined,
  units: UnitSystem | null,
): PriceRange {
  const lo = displayUnitPrice(r.minMinor, unit, units);
  const hi = displayUnitPrice(r.maxMinor, unit, units);
  return lo && hi
    ? { ...r, minMinor: lo.minor, maxMinor: hi.minor, unit: lo.unit.one, approx: true }
    : r;
}

/** The label a stored unit shows as for the viewer (the converted unit, else the usual label). */
export function shownUnitLabel(
  unit: string | null | undefined,
  units: UnitSystem | null,
): UnitLabel | string {
  return displayUnitFor(unit, units)?.label ?? unitLabel(unit);
}

/** "1,102.3 lb" for a stored "500 kg" with the imperial preference; the stored quantity otherwise. */
export function formatShownQuantity(
  n: number,
  unit: string | null | undefined,
  units: UnitSystem | null,
): string {
  const q = displayMoq(n, unit, units);
  return formatQuantity(q.quantity, q.unit);
}

/** MOQ for display: converted to the viewer's unit system when the stored unit converts (BR-ACC-16, ≈). */
export function displayMoq(
  moq: number,
  unit: string | null | undefined,
  units: UnitSystem | null,
): { quantity: number; unit: UnitLabel | string } {
  const q = displayQuantity(moq, unit, units, unitLabel(unit));
  return { quantity: q.value, unit: q.unit };
}

/**
 * Card props for a public product. `units` is the viewer's display unit system (BR-ACC-16, FF_UNIT_PREFERENCE; null =
 * as stored): the price unit and MOQ convert for display only. Inquiry / order targets keep the stored unit.
 */
export function productCardProps(
  p: ProductCardDto,
  units: UnitSystem | null = null,
): Omit<
  ProductCardProps,
  "variant" | "saveSlot" | "primaryAction" | "secondaryAction" | "linkComponent"
> {
  const place = supplierPlace(p.supplier);
  return {
    name: p.name,
    href: productHref(p),
    productId: p.id,
    image: p.thumbnailUrl ? { src: p.thumbnailUrl, alt: p.name } : null,
    category: p.category.name,
    // The card's supplier link is underlined (packages/ui ProductCard), so it passes axe link-in-text-block.
    supplier: {
      name: p.supplier.name,
      href: supplierHref(p.supplier),
      ...(place ? { location: place } : {}),
      verificationLevel: level(p.supplier.verificationLevel),
      years: p.supplier.yearsInBusiness,
    },
    price: displayRange(p, units),
    moq: p.moq ? displayMoq(p.moq, p.unit, units) : null,
    leadTime: p.leadTimeDays ? { maxDays: p.leadTimeDays } : null,
    ...(place ? { origin: `${place}, BD` } : {}),
    certifications: p.certifications,
    exportMarkets: p.exportMarkets.map(exportMarketLabel),
    specs: p.keySpecs.map((s) => ({ label: s.name, value: s.value })),
    featured: p.featured,
  };
}

/** Percent / hours text while FF_SUPPLIER_METRICS is on; null (shown as "—") otherwise. */
function metricTexts(m: SupplierCardDto["metrics"]) {
  if (!m) return { responseRate: null, responseTime: null };
  return {
    responseRate: m.responseRate == null ? null : `${Math.round(m.responseRate)}%`,
    responseTime: m.avgResponseHours == null ? null : `≤ ${Math.round(m.avgResponseHours)}h`,
  };
}

export function supplierCardProps(
  s: SupplierCardDto,
): Omit<SupplierCardProps, "saveSlot" | "primaryAction" | "secondaryAction" | "linkComponent"> {
  const place = supplierPlace(s);
  return {
    name: s.name,
    href: supplierHref(s),
    supplierId: s.id,
    logo: s.logoUrl ? { src: s.logoUrl, alt: `${s.name} logo` } : null,
    cover: s.coverUrl ? { src: s.coverUrl, alt: "" } : null,
    verificationLevel: level(s.verificationLevel),
    ...(companyTypeLabel(s.companyType) ? { supplierType: companyTypeLabel(s.companyType) } : {}),
    ...(place ? { location: `${place}, Bangladesh` } : {}),
    years: s.yearsInBusiness,
    employees: s.employeeRange,
    mainCategories: s.mainCategories.map((c) => c.name),
    exportMarkets: s.exportMarkets.map(exportMarketLabel),
    ...metricTexts(s.metrics),
    rating: s.rating,
    products: s.productThumbnails.flatMap((t) =>
      t.thumbnailUrl ? [{ src: t.thumbnailUrl, alt: t.name }] : [],
    ),
  };
}

/** `/c/:category/:sub?` for a category path (root → node, ADR-007 §4); also used by the sitemap. */
export { categoryHref } from "./category-href";

export function categoryTileProps(c: {
  name: string;
  imageUrl: string | null;
  productCount: number;
  href: string;
}): Omit<CategoryTileProps, "variant" | "linkComponent"> {
  return {
    name: c.name,
    href: c.href,
    image: c.imageUrl ? { src: c.imageUrl, alt: "" } : null,
    productCount: c.productCount,
  };
}
