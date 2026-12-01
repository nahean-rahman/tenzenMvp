// CATL-03 GET /api/v1/catalog/products/{productId}: product detail (WF-006, WF-007). States available,
// supplier_suspended (BR-SUP-01), supplier_unverified (FF_UNVERIFIED_PRODUCT_PAGE); else 404 product_unavailable.
import { displayCurrencyQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { catalogDeps } from "@/server/services/catalog/deps";
import { productDetail } from "@/server/services/catalog/detail";
import { productIdParam } from "@/server/services/catalog/params";
import { serverTiming } from "@/server/services/catalog/timing";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ params, query }) => {
    const t0 = performance.now();
    const id = productIdParam(params);
    const body = await productDetail(id, await catalogDeps(query.currency));
    return { body, headers: serverTiming(t0) };
  },
  { auth: "public", query: displayCurrencyQuerySchema, rateLimit: "public-read" },
);
