// CATL-07 GET /api/v1/catalog/suppliers/{supplierId}/products: the supplier profile Products tab (WF-009).
// BR-DISC-05 public products of this supplier only; 404 as CATL-06; an unverified supplier answers an empty page.
import { supplierCatalogQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { catalogDeps } from "@/server/services/catalog/deps";
import { supplierCatalog } from "@/server/services/catalog/detail";
import { supplierIdParam } from "@/server/services/catalog/params";
import { serverTiming } from "@/server/services/catalog/timing";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ params, query }) => {
    const t0 = performance.now();
    const id = supplierIdParam(params);
    const body = await supplierCatalog(id, query, await catalogDeps(query.currency));
    return { body, headers: serverTiming(t0) };
  },
  { auth: "public", query: supplierCatalogQuerySchema, rateLimit: "public-read" },
);
