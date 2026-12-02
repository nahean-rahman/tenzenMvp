// ORD-07 POST cancel (BR-ORD-07; Draft or Pending Supplier Acceptance; D12 effective deadline → 409).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { cancelBuyerOrder, orderParam } from "@/server/services/buyer-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await cancelBuyerOrder(session, orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.orders.place",
    body: reasonRequestSchema,
    rateLimit: "write",
    operationId: "cancelBuyerOrder",
    idempotency: "optional",
  },
);
