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

function displayRange(p: ProductCardDto): PriceRange | null {
  const d = p.displayPrice;
  const min = d.min ?? d.max;
  const max = d.max ?? d.min;
  if (!min || !max || !isCurrency(d.currency)) return null;
  const u = unitLabel(p.unit);
  return {
    minMinor: min.amountMinor,
    maxMinor: max.amountMinor,
    currency: d.currency,
    unit: typeof u === "string" ? u || undefined : u.one,
    approx: d.converted,
  };
}

export function productCardProps(
  p: ProductCardDto,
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
    // No supplier link inside the card yet: ProductCard's supplier link has no non-colour cue and fails axe
    // link-in-text-block (WCAG 1.4.1) on a page; the profile is one click away on the product page. Reported to the
    // design-system lane; add `href: supplierHref(p.supplier)` back once the component underlines it.
    supplier: {
      name: p.supplier.name,
      ...(place ? { location: place } : {}),
      verificationLevel: level(p.supplier.verificationLevel),
      years: p.supplier.yearsInBusiness,
    },
    price: displayRange(p),
    moq: p.moq ? { quantity: p.moq, unit: unitLabel(p.unit) } : null,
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
    products: s.productThumbnails.flatMap((t) =>
      t.thumbnailUrl ? [{ src: t.thumbnailUrl, alt: t.name }] : [],
    ),
  };
}

/** `/c/:category/:sub?` for a category path (root → node, ADR-007 §4). */
export function categoryHref(path: readonly { slug: string }[]): string {
  const root = path[0];
  const leaf = path[path.length - 1];
  if (!root || !leaf) return "/";
  return root === leaf ? `/c/${root.slug}` : `/c/${root.slug}/${leaf.slug}`;
}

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
