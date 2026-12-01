// CATL-04 GET /api/v1/catalog/products/{productId}/related: related products and similar suppliers (WF-006).
// 404 unless the product passes BR-DISC-05.
import { displayCurrencyQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { catalogDeps } from "@/server/services/catalog/deps";
import { relatedFor } from "@/server/services/catalog/detail";
import { productIdParam } from "@/server/services/catalog/params";
import { serverTiming } from "@/server/services/catalog/timing";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ params, query }) => {
    const t0 = performance.now();
    const body = await relatedFor(productIdParam(params), await catalogDeps(query.currency));
    return { body, headers: serverTiming(t0) };
  },
  { auth: "public", query: displayCurrencyQuerySchema, rateLimit: "public-read" },
);
