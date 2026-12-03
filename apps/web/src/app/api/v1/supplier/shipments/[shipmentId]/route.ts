// SSHP-03 GET shipment detail (WF-052) and SSHP-04 PATCH tracking number / carrier / ETA (D-02 manual; ADR-005 version).
import { shipmentUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { getSupplierShipment, shipmentParam, updateSupplierShipment } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getSupplierShipment(session, shipmentParam(params.shipmentId)) }), {
  auth: "user",
  permission: "supplier.shipments.view",
  rateLimit: "read",
});

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateSupplierShipment(session, shipmentParam(params.shipmentId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.shipments.write",
    body: shipmentUpdateSchema,
    rateLimit: "write",
    operationId: "updateShipment",
    idempotency: "optional",
  },
);
