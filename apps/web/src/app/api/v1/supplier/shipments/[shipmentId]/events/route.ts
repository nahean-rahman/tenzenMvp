// SSHP-05 POST: a shipment event ("Mark shipped" = Picked Up); the order follows with stepping (BR-ORD-13, D2, D4).
import { shipmentEventCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { addSupplierShipmentEvent, shipmentParam } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addSupplierShipmentEvent(session, shipmentParam(params.shipmentId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.shipments.write",
    body: shipmentEventCreateSchema,
    rateLimit: "write",
    operationId: "addShipmentEvent",
    idempotency: "optional",
  },
);
