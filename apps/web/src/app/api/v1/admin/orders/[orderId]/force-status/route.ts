// AORD-04 force status (BR-ORD-11): reason, before / after audit; order state service.
import { forceStatusRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminOrderParam, adminForceStatus } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await adminForceStatus(session, adminOrderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.orders.intervene",
    body: forceStatusRequestSchema,
    rateLimit: "write",
    operationId: "adminForceOrderStatus",
    idempotency: "optional",
  },
);
