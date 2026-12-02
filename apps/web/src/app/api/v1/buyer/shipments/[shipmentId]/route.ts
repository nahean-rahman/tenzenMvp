// BSHP-01 GET: WF-027 shipment tracking (events, carrier link, ETA, delay, missing tracking, confirm-delivery state).
import { route } from "@/server/http/route";
import { getBuyerShipment, shipmentParam } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getBuyerShipment(session, shipmentParam(params.shipmentId)) }), {
  auth: "user",
  permission: "buyer.shipments.view",
  rateLimit: "read",
});
