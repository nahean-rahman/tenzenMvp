// BR-RFQ-02 "matching": the ONE place that says whether an RFQ category matches a supplier's main categories. Used by
// RFQ-03 publish (the `rfq.matching` notice audience, services/rfqs.ts) and by the SRFQ-01 feed (`view=matching`, the
// card's `matching` flag, services/supplier-rfqs.ts).
//
// FF_RFQ_FEED_RULES (BR-RFQ-19 proposed, B-72) off: the RFQ category is one of the main categories (exact).
// On: the RFQ category or any of its ancestors is one of the main categories, so a supplier with main category
// "Apparel" matches an RFQ in "Apparel > T-shirts".
//
// Both directions are expressed from the same rule: "ancestors-or-self of the RFQ category ∩ main categories ≠ ∅".
// From the RFQ side that is `rfqMatchCategoryIds` (self or self + ancestors); from the supplier side it is
// `supplierMatchCategoryIds` (main categories, or main categories + their descendants). Visibility (RFQ_VISIBLE) is
// never decided here: callers combine this with trade-access (ADR-009).
import type { DbOrTx } from "@tenzen/db";

const MAX_DEPTH = 32;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The category ids a supplier's main categories must intersect for this RFQ category to match. */
export async function rfqMatchCategoryIds(db: DbOrTx, categoryId: string, feedRules: boolean): Promise<string[]> {
  if (!feedRules) return [categoryId];
  const out: string[] = [];
  let cur: string | null = categoryId;
  for (let depth = 0; cur && depth < MAX_DEPTH && !out.includes(cur); depth++) {
    out.push(cur);
    const c: { parentId: string | null } | null = await db.category.findUnique({ where: { id: cur }, select: { parentId: true } });
    cur = c?.parentId ?? null;
  }
  return out;
}

/** The RFQ category ids that match a supplier with these main categories. */
export async function supplierMatchCategoryIds(
  db: DbOrTx,
  mainCategories: readonly string[],
  feedRules: boolean,
): Promise<string[]> {
  const out = new Set(mainCategories);
  if (!feedRules) return [...out];
  let frontier = [...out].filter((id) => UUID_RE.test(id));
  for (let depth = 0; frontier.length && depth < MAX_DEPTH; depth++) {
    const children = await db.category.findMany({ where: { parentId: { in: frontier } }, select: { id: true } });
    frontier = children.map((c) => c.id).filter((id) => !out.has(id));
    frontier.forEach((id) => out.add(id));
  }
  return [...out];
}
