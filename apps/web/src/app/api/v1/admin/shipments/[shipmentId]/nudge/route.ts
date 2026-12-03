// ASHP-03 nudge the supplier or the buyer (BR-SHP-08; BR-NOT-22 limit with FF_REMINDER_LIMITS).
import { nudgeRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminShipmentParam, nudgeShipment } from "@/server/services/admin-shipments";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await nudgeShipment(session, adminShipmentParam(params.shipmentId), body, {
      ip,
      userAgent,
    }),
  }),
  {
    auth: "staff",
    permission: "admin.shipments.manage",
    body: nudgeRequestSchema,
    rateLimit: "write",
  },
);
