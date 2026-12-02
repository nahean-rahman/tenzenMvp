// ORD-13 POST reorder a Completed order into a NEW Draft with the original prices (BR-ORD-19; CTO ruling 2 Dec 2026).
import { route } from "@/server/http/route";
import { orderParam, reorder } from "@/server/services/buyer-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    status: 201,
    body: await reorder(session, orderParam(params.orderId), { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.orders.place",
    rateLimit: "write",
    operationId: "reorderOrder",
    idempotency: "required",
  },
);
