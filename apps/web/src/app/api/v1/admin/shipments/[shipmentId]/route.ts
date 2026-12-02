// ASHP-02 admin shipment detail (WF-098 / WF-070).
import { route } from "@/server/http/route";
import { adminShipmentParam, getAdminShipment } from "@/server/services/admin-shipments";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({
    body: await getAdminShipment(session, adminShipmentParam(params.shipmentId)),
  }),
  {
    auth: "staff",
    permission: "admin.shipments.view",
    rateLimit: "read",
  },
);
