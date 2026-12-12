// CATL-05 GET /api/v1/catalog/suppliers: supplier discovery (WF-008, `/search?type=suppliers`, WF-113; ADR-006).
// Public; BR-DISC-05 listable suppliers only; never carries contact details (BR-ACC-10).
import { catalogSuppliersQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { catalogDeps } from "@/server/services/catalog/deps";
import { searchSuppliers } from "@/server/services/catalog/supplier-search";
import { serverTiming } from "@/server/services/catalog/timing";
import { recordSearch } from "@/server/services/search-log";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ query }) => {
    const t0 = performance.now();
    const body = await searchSuppliers(query, await catalogDeps());
    await recordSearch({ q: query.q, page: query.page, scope: "suppliers", total: Number(body.total) }); // B-60 popular-search log
    return { body, headers: serverTiming(t0) };
  },
  { auth: "public", query: catalogSuppliersQuerySchema, rateLimit: "public-read" },
);
