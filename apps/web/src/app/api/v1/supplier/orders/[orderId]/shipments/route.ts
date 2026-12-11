// SSHP-02 POST: create the order's shipment in `ready` (CTO D4; 409 `shipment_exists` while FF_MULTI_SHIPMENT is off).
import { shipmentCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createSupplierShipment, orderParam } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await createSupplierShipment(session, orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    analyticsEvent: "shipment_created",
    auth: "user",
    permission: "supplier.shipments.write",
    body: shipmentCreateSchema,
    rateLimit: "write",
    operationId: "createShipment",
    idempotency: "required",
  },
);
