// SSHP-07 POST shipment document (BR-ORD-21; `shipment_document` uploads; pi / inspection belong on the order, 422).
import { orderDocumentCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { addShipmentDocument, shipmentParam } from "@/server/services/order-documents";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addShipmentDocument(session, shipmentParam(params.shipmentId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.shipments.write",
    body: orderDocumentCreateSchema,
    rateLimit: "write",
    operationId: "addShipmentDocument",
    idempotency: "optional",
  },
);
