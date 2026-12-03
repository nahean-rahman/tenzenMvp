// ASHP-01 shipment monitoring (WF-070; 06 §10 tabs with counts).
import { adminShipmentsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listAdminShipments } from "@/server/services/admin-shipments";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, query }) => ({ body: await listAdminShipments(session, query) }),
  {
    auth: "staff",
    permission: "admin.shipments.view",
    query: adminShipmentsQuerySchema,
    rateLimit: "read",
  },
);
