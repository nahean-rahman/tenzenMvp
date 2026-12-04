// Seeded public ids, for specs that sample the live sitemap on a SHARED database (remote runs against staging).
//
// Remote runs share one staging database with specs and journeys that create public products and suppliers and then
// delete them (TSUP-04 `fixtures/reset`, e.g. e2e/journeys/m1-supply.spec.ts). The sitemap segments are cached at the
// edge for up to an hour (`SITEMAP_CACHE_CONTROL = "public, s-maxage=3600"`, ADR-007 §7), and products-<n> /
// suppliers-<n> are ordered by the random UUID primary key, so a just-deleted test record can be the FIRST <loc> of a
// cached segment and answer 404 (CI run 47397014703: `/p/journey-laminated-jute-bag-…-PRD-6359` → 404 on
// chromium-1280, three seconds after the 1280 M1 journey reset its namespace). Specs that need "a public product /
// supplier from the sitemap" therefore pick the first <loc> owned by the seed, which no spec deletes.
import { M2_PRODUCTS } from "../../packages/db/seed/data/discovery";
import { SUPPLIERS } from "../../packages/db/seed/data/parties";
import { PRODUCTS } from "../../packages/db/seed/data/products";
import { M1_PRODUCTS, M1_SUPPLIERS } from "../../packages/db/seed/data/supply";

const SEEDED = new Set<string>([
  ...PRODUCTS.map((p) => p.id),
  ...M2_PRODUCTS.map((p) => p.id),
  ...M1_PRODUCTS.map((p) => p.id),
  ...SUPPLIERS.map((s) => s.id),
  ...M1_SUPPLIERS.map((s) => s.id),
]);

/** True when a product (`/p/<slug>-PRD-n`) or supplier (`/s/<slug>-SUP-n`) URL or path belongs to a seeded record. */
export function isSeededLoc(locOrPath: string): boolean {
  const id = /(PRD|SUP)-\d+$/.exec(locOrPath.replace(/[?#].*$/, ""))?.[0];
  return !!id && SEEDED.has(id);
}
