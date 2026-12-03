// SSHP-06 POST: report a delay (BR-SHP-02/03 reason + new ETA); notices to the buyer and Operations (BR-NOT-07).
import { shipmentDelayCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { reportShipmentDelay, shipmentParam } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await reportShipmentDelay(session, shipmentParam(params.shipmentId), body, { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.shipments.write", body: shipmentDelayCreateSchema, rateLimit: "write" },
);
