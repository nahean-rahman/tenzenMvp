// AORD-07 release to the stored prior status only (O5).
import { releaseHoldRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminOrderParam, adminReleaseOrder } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await adminReleaseOrder(session, adminOrderParam(params.orderId), body, {
      ip,
      userAgent,
    }),
  }),
  {
    auth: "staff",
    permission: "admin.orders.hold",
    body: releaseHoldRequestSchema,
    rateLimit: "write",
    operationId: "adminReleaseOrderHold",
    idempotency: "optional",
  },
);
