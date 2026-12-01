// CATL-09 GET /api/v1/catalog/featured-suppliers: featured and trending suppliers hub (WF-011). D-10, BR-DISC-16
// proposed (B-62): 404 while FF_FEATURED_SUPPLIERS_HUB is off. Public suppliers only (BR-DISC-05).
import { featuredSuppliersQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { featuredSuppliersHub } from "@/server/services/discovery-hub";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_FEATURED_SUPPLIERS_HUB",
  route(async ({ query }) => ({ body: await featuredSuppliersHub(query) }), {
    auth: "public",
    query: featuredSuppliersQuerySchema,
    rateLimit: "public-read",
  }),
);
