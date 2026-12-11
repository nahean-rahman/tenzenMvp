// ORD-08 POST confirm delivery (BR-ORD-14, CTO D1/D2/D12; payment → Pending Clearance, BR-PAY-03).
import { confirmDeliveryRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { confirmBuyerDelivery, orderParam } from "@/server/services/buyer-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await confirmBuyerDelivery(session, orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    analyticsEvent: "delivery_confirmed",
    auth: "user",
    permission: "buyer.orders.confirm_delivery",
    body: confirmDeliveryRequestSchema,
    rateLimit: "write",
    operationId: "confirmDelivery",
    idempotency: "optional",
  },
);
