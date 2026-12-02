// AORD-08 Ops cancel before Processing (BR-ORD-08); the payment record stays awaiting.
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminOrderParam, adminCancelOrder } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await adminCancelOrder(session, adminOrderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.orders.intervene",
    body: reasonRequestSchema,
    rateLimit: "write",
    operationId: "adminCancelOrder",
    idempotency: "optional",
  },
);
