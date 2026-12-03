// ASHP-05 Ops mark delivered with evidence (BR-ORD-15; the order steps up to Delivered, D4).
import { markDeliveredRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminShipmentParam, markDeliveredByOps } from "@/server/services/admin-shipments";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await markDeliveredByOps(session, adminShipmentParam(params.shipmentId), body, {
      ip,
      userAgent,
    }),
  }),
  {
    auth: "staff",
    permission: "admin.shipments.manage",
    body: markDeliveredRequestSchema,
    rateLimit: "write",
    operationId: "adminMarkShipmentDelivered",
    idempotency: "optional",
  },
);
