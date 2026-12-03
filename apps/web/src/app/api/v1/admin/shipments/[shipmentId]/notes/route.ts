// ASHP-04 staff-only ops note on the shipment (trade_notes, S5).
import { noteCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminShipmentParam, addShipmentNote } from "@/server/services/admin-shipments";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addShipmentNote(session, adminShipmentParam(params.shipmentId), body, {
      ip,
      userAgent,
    }),
  }),
  {
    auth: "staff",
    permission: "admin.shipments.manage",
    body: noteCreateSchema,
    rateLimit: "write",
    operationId: "adminAddShipmentNote",
    idempotency: "optional",
  },
);
