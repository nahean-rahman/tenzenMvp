// AORD-06 put on hold (BR-ORD-10; Disputes staff may hold).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminOrderParam, adminHoldOrder } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await adminHoldOrder(session, adminOrderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.orders.hold",
    body: reasonRequestSchema,
    rateLimit: "write",
    operationId: "adminHoldOrder",
    idempotency: "optional",
  },
);
