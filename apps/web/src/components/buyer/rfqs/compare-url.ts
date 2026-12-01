// WF-018 comparison URL (T3-24): `/buyer/rfqs/:id/compare?quotationIds=QT-…&quotationIds=QT-…`, the same repeated
// parameter RFQ-07 takes, so the selection survives reload and sharing within the company. Pure helpers (unit-tested).

/** BR-RFQ-15 (approved): compare takes 2 to 4 quotations, as `rfqCompareQuerySchema` (@tenzen/shared) enforces. */
export const COMPARE_MIN = 2;
export const COMPARE_MAX = 4;

export type CompareCount = "ok" | "too-few" | "too-many";

export function compareCount(n: number): CompareCount {
  if (n < COMPARE_MIN) return "too-few";
  return n > COMPARE_MAX ? "too-many" : "ok";
}

/** The compare page for these quotations, in the given (table) order. */
export function compareHref(rfqId: string, quotationIds: readonly string[]): string {
  const p = new URLSearchParams();
  for (const id of quotationIds) p.append("quotationIds", id);
  return `/buyer/rfqs/${encodeURIComponent(rfqId)}/compare?${p.toString()}`;
}

/**
 * The selected ids from the page's `quotationIds` search parameter (repeated, or comma-separated when typed by hand):
 * trimmed, empty entries dropped, duplicates removed, order kept. Ids are not validated here: RFQ-07 answers 422 for
 * any id that isn't a comparable quotation of this RFQ, and the page shows that.
 */
export function parseCompareIds(raw: string | string[] | undefined): string[] {
  const list = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw])
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
  return [...new Set(list)];
}
