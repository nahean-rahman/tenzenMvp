// BSHP-02 POST: "Remind supplier" on a Missing Tracking shipment (BR-SHP-05); owner and manager (`buyer.orders.place`);
// once per order per 24 h only with FF_REMINDER_LIMITS on (BR-NOT-22 proposed, B-89).
import { route } from "@/server/http/route";
import { remindSupplier, shipmentParam } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await remindSupplier(session, shipmentParam(params.shipmentId), { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.orders.place", rateLimit: "write" },
);
