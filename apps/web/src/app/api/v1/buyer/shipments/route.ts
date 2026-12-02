// BSHP-03 GET: all shipments of the buyer company's orders (CTO D9; `/buyer/shipments`), tabs with counts.
import { buyerShipmentsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listBuyerShipments } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listBuyerShipments(session, query) }), {
  auth: "user",
  permission: "buyer.shipments.view",
  query: buyerShipmentsQuerySchema,
  rateLimit: "read",
});
