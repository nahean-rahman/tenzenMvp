// Public supplier rating (BR-ORD-26, B-23 approved D-31; FF_SUPPLIER_REVIEWS): the average of the 1-5 star
// `supplier_reviews` rows (one per Completed order, ORD-14) and their count. Null while the flag is off or the
// supplier has no review, so cards and profiles hide it. No composite trust score (FF_TRUST_SCORE stays off).
// One grouped statement per page of suppliers.
import type { DbOrTx } from "@tenzen/db";

export interface PublicRating {
  /** Mean rating rounded to one decimal (4.4). */
  average: number;
  count: number;
}

/** One decimal, half away from zero (4.45 → 4.5). */
export const roundRating = (avg: number) => Math.round(avg * 10 + Number.EPSILON) / 10;

export async function supplierRatings(
  client: DbOrTx,
  supplierIds: readonly string[],
  flags: { FF_SUPPLIER_REVIEWS: boolean },
): Promise<Map<string, PublicRating>> {
  const out = new Map<string, PublicRating>();
  if (!flags.FF_SUPPLIER_REVIEWS || supplierIds.length === 0) return out;
  const rows = await client.supplierReview.groupBy({
    by: ["supplierId"],
    where: { supplierId: { in: [...new Set(supplierIds)] } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  for (const r of rows) {
    if (r._count._all > 0 && r._avg.rating !== null)
      out.set(r.supplierId, { average: roundRating(r._avg.rating), count: r._count._all });
  }
  return out;
}
