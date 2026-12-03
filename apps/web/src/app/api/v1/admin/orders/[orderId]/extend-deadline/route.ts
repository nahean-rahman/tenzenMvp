// AORD-05 extend the acceptance deadline (BR-ORD-09; a passed deadline is 409, D12).
import { extendDeadlineRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminOrderParam, adminExtendDeadline } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await adminExtendDeadline(session, adminOrderParam(params.orderId), body, {
      ip,
      userAgent,
    }),
  }),
  {
    auth: "staff",
    permission: "admin.orders.intervene",
    body: extendDeadlineRequestSchema,
    rateLimit: "write",
  },
);
