// AORD-12 reassign a shipment to another order of the same parties (proposed BR-SHP-11, B-86): 404 while
// FF_SHIPMENT_REASSIGN is off.
import { shipmentReassignRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { adminOrderParam, adminReassignShipment } from "@/server/services/admin-orders";
import { adminShipmentParam } from "@/server/services/admin-shipments";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_SHIPMENT_REASSIGN",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await adminReassignShipment(
        session,
        adminOrderParam(params.orderId),
        adminShipmentParam(params.shipmentId),
        body,
        { ip, userAgent },
      ),
    }),
    {
      auth: "staff",
      permission: "admin.orders.intervene",
      body: shipmentReassignRequestSchema,
      rateLimit: "write",
    },
  ),
);
