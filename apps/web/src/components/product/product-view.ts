// Pure helpers for the product detail page `/p/:slug-:id` (WF-006/007): URL parsing (ADR-007 §4), tier rows, meta text
// and display labels. The JSON-LD builders (ADR-007 §6) live in server/seo/structured-data.ts. Safe on the server and
// in the browser; unit-tested in product-view.test.ts.
import { parsePublicId, richTextPlain } from "@tenzen/shared";
import type { PriceTier } from "@tenzen/ui";

/**
 * `/p/<slug>-PRD-5201` → `{ slug, id }`; also accepts a bare `PRD-5201`. Null when there is no PRD- id. The prefix is
 * matched in any case and returned upper-case (SEO-13): `/p/x-prd-5201` then fails isCanonicalSegment and the page
 * answers 308 to the canonical URL instead of 404.
 */
export function parseSlugId(raw: string): { slug: string; id: string } | null {
  let value = raw;
  try {
    value = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const m = /^(?:(.*)-)?(PRD-\d{1,12})$/i.exec(value);
  const id = m?.[2]?.toUpperCase();
  if (!m || !id || parsePublicId(id)?.prefix !== "PRD") return null;
  return { slug: m[1] ?? "", id };
}

/**
 * Whether a `/p/` or `/s/` URL segment is exactly the canonical `<slug>-<ID>` (ADR-007 §4: any other spelling, a
 * different slug or a lower-case id, answers 308 to the canonical URL).
 */
export function isCanonicalSegment(raw: string, canonical: { slug: string; id: string }): boolean {
  try {
    return decodeURIComponent(raw) === `${canonical.slug}-${canonical.id}`;
  } catch {
    return false;
  }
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
