// JSON-LD builders (ADR-007 §6, BR-MKT-06). Pure functions over the public DTOs a page already shows, never raw rows;
// callers pass absolute URLs built with absoluteUrl() (primaryBaseUrl, never the Host header). Rendered by the
// <JsonLd> server component (components/seo/json-ld.tsx). A supplier aggregateRating only while FF_SUPPLIER_REVIEWS is
// on and the supplier has reviews (B-23, BR-ORD-26 approved D-31); never on products, never single reviews; no contactPoint / sameAs / address for Tenzen until D-18, and never a supplier phone or email
// (BR-ACC-10). JSON-LD does not depend on MARKETING_MODE and is not a feed (D-11). Unit-tested in
// structured-data.test.ts.
import { richTextPlain } from "@tenzen/shared";

type Ld = Record<string, unknown>;

const CONTEXT = "https://schema.org";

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
 * Product: name, description (plain text), image, sku (PRD- id), category, url, and `offers` as an AggregateOffer
 * from the public (stored-currency) price range, omitted without a public price. Never a rating or review.
 */
export function productJsonLd(p: JsonLdProduct, url: string, images: readonly string[]): Ld {
  const description = richTextPlain(p.description ?? "").trim();
  const lo = p.priceMin ?? p.priceMax;
  const hi = p.priceMax ?? p.priceMin;
  return {
    "@context": CONTEXT,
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

/** BreadcrumbList from absolute URLs (the last item is the page itself). */
export function breadcrumbJsonLd(items: readonly { name: string; url: string }[]): Ld {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: it.url,
    })),
  };
}

/**
 * Tenzen's own Organization (homepage): name, URL and, when an asset exists, the logo. No contactPoint, address or
 * sameAs until D-18 confirms them.
 */
export function tenzenOrganizationJsonLd(opts: { url: string; logo?: string | null }): Ld {
  return {
    "@context": CONTEXT,
    "@type": "Organization",
    name: "Tenzen.shop",
    url: opts.url,
    ...(opts.logo ? { logo: opts.logo } : {}),
  };
}

/**
 * A listable supplier's Organization (profile page): name, URL, logo, an address with locality and country only, and
 * the buyer rating as an AggregateRating when the profile shows one (BR-ORD-26, FF_SUPPLIER_REVIEWS on and at least
 * one review: the caller passes the profile's `rating`, null otherwise). No individual reviews and no trust score.
 * The input type has no phone or email field on purpose (BR-ACC-10).
 */
export function supplierOrganizationJsonLd(s: {
  name: string;
  url: string;
  logo?: string | null;
  locality?: string | null;
  country?: string;
  rating?: { average: number; count: number } | null;
}): Ld {
  return {
    "@context": CONTEXT,
    "@type": "Organization",
    name: s.name,
    url: s.url,
    ...(s.logo ? { logo: s.logo } : {}),
    ...(s.locality
      ? {
          address: {
            "@type": "PostalAddress",
            addressLocality: s.locality,
            addressCountry: s.country ?? "BD",
          },
        }
      : {}),
    ...(s.rating && s.rating.count > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: s.rating.average.toFixed(1),
            reviewCount: s.rating.count,
            bestRating: "5",
            worstRating: "1",
          },
        }
      : {}),
  };
}
