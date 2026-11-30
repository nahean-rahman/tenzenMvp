// Pure helpers for the product detail page `/p/:slug-:id` (WF-006/007): URL parsing (ADR-007 §4), tier rows, JSON-LD
// builders (ADR-007 §6: Product with AggregateOffer from the public price range, no rating or review; BreadcrumbList)
// and display labels. Safe on the server and in the browser; unit-tested in product-view.test.ts.
import { parsePublicId, richTextPlain } from "@tenzen/shared";
import type { PriceTier } from "@tenzen/ui";

/** `/p/<slug>-PRD-5201` → `{ slug, id }`; also accepts a bare `PRD-5201`. Null when there is no PRD- id. */
export function parseSlugId(raw: string): { slug: string; id: string } | null {
  let value = raw;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const m = /^(?:(.*)-)?(PRD-\d{1,12})$/.exec(value);
  if (!m || parsePublicId(m[2]!)?.prefix !== "PRD") return null;
  return { slug: m[1] ?? "", id: m[2]! };
}

export const productPath = (p: { slug: string; id: string }) => `/p/${p.slug}-${p.id}`;

/** Stored tiers `{ minQty, unitPrice }[]` → `PriceTierTable` rows with inclusive upper bounds, sorted by quantity. */
export function tierRows(
  tiers: readonly { minQty: number; unitPriceMinor: number | bigint }[],
): PriceTier[] {
  const sorted = [...tiers]
    .filter((t) => Number.isFinite(t.minQty) && t.minQty > 0)
    .sort((a, b) => a.minQty - b.minQty);
  return sorted.map((t, i) => {
    const next = sorted[i + 1];
    return {
      minQty: t.minQty,
      maxQty: next ? Math.max(t.minQty, next.minQty - 1) : null,
      unitPriceMinor: t.unitPriceMinor,
    };
  });
}

const MINOR_DIGITS: Record<string, number> = { USD: 2, BDT: 2 };

/** Minor units → decimal string for structured data (`120` USD → `"1.20"`). */
export function minorToDecimal(amountMinor: number | bigint, currency: string): string {
  const digits = MINOR_DIGITS[currency] ?? 2;
  const v = BigInt(amountMinor);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(digits);
  const frac = (abs % base).toString().padStart(digits, "0");
  return `${neg ? "-" : ""}${(abs / base).toString()}${digits ? `.${frac}` : ""}`;
}

export interface JsonLdProduct {
  id: string;
  name: string;
  description: string | null;
  category: { name: string };
  availability: string;
  priceMin: { amountMinor: number; currency: string } | null;
  priceMax: { amountMinor: number; currency: string } | null;
}

const AVAILABILITY: Record<string, string> = {
  in_stock: "https://schema.org/InStock",
  made_to_order: "https://schema.org/MadeToOrder",
};

/**
 * ADR-007 §6 Product: name, description (plain text), image, sku (PRD- id), category, url, and `offers` as an
 * AggregateOffer from the public (stored-currency) price range, omitted without a public price. Never a rating or
 * review (FF_SUPPLIER_REVIEWS off, B-23).
 */
export function productJsonLd(
  p: JsonLdProduct,
  url: string,
  images: readonly string[],
): Record<string, unknown> {
  const description = richTextPlain(p.description ?? "").trim();
  const lo = p.priceMin ?? p.priceMax;
  const hi = p.priceMax ?? p.priceMin;
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.name,
    ...(description ? { description: description.slice(0, 5000) } : {}),
    ...(images.length ? { image: [...images] } : {}),
    sku: p.id,
    category: p.category.name,
    url,
    ...(lo && hi
      ? {
          offers: {
            "@type": "AggregateOffer",
            priceCurrency: lo.currency,
            lowPrice: minorToDecimal(Math.min(lo.amountMinor, hi.amountMinor), lo.currency),
            highPrice: minorToDecimal(Math.max(lo.amountMinor, hi.amountMinor), lo.currency),
            ...(AVAILABILITY[p.availability] ? { availability: AVAILABILITY[p.availability] } : {}),
            url,
          },
        }
      : {}),
  };
}

/** ADR-007 §6 BreadcrumbList from absolute URLs (the last item is the page itself). */
export function breadcrumbJsonLd(
  items: readonly { name: string; url: string }[],
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: it.url,
    })),
  };
}

/** Plain meta description from the product description, with a factual fallback. */
export function productMetaText(p: {
  name: string;
  description: string | null;
  supplierName: string | null;
}): string {
  const text = richTextPlain(p.description ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (text) return text;
  return p.supplierName
    ? `${p.name} from ${p.supplierName}, a verified Bangladeshi supplier on Tenzen.shop. Send an inquiry for price, MOQ and lead time.`
    : `${p.name} on Tenzen.shop.`;
}

export const AVAILABILITY_LABELS: Record<string, string> = {
  in_stock: "In stock",
  made_to_order: "Made to order",
};

export const DOCUMENT_KIND_LABELS: Record<string, string> = {
  spec_sheet: "Spec sheet",
  test_report: "Test report",
  certification: "Certificate",
};
