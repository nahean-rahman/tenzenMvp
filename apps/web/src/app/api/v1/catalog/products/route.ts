// CATL-02 GET /api/v1/catalog/products: product search and category listing (WF-002/003/004/005/113; ADR-006).
// Public; BR-DISC-05 public products only; numbered pages; disjunctive facets in one statement; `Server-Timing`.
import { catalogProductsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { catalogDeps } from "@/server/services/catalog/deps";
import { searchProducts } from "@/server/services/catalog/product-search";
import { serverTiming } from "@/server/services/catalog/timing";
import { recordSearch } from "@/server/services/search-log";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ query }) => {
    const t0 = performance.now();
    const deps = await catalogDeps(query.currency);
    const body = await searchProducts(query, deps);
    // B-60 popular-search log (FF_DISCOVERY_PERSONALIZATION); CATL-07 supplier catalogue tabs are not searches.
    await recordSearch({ q: query.q, page: query.page, scope: "products", total: Number(body.total) });
    return { body, headers: serverTiming(t0) };
  },
  { auth: "public", query: catalogProductsQuerySchema, rateLimit: "public-read" },
);
