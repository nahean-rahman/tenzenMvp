// ORD-15: supplier filter options for WF-025 `/buyer/orders` (C5-3, perf N15). Permission and ownership as ORD-05.
import { getBuyerOrderFacetsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { buyerOrderFacets } from "@/server/services/buyer-orders";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await buyerOrderFacets(session, query) }), {
  auth: "user",
  permission: "buyer.orders.view",
  query: getBuyerOrderFacetsQuerySchema,
  rateLimit: "read",
});
