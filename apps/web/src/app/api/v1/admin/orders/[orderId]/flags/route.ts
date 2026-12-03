// AORD-10 manual escalation / issue flag (BR-ORD-23; one open flag per type).
import { orderFlagCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminOrderParam, adminFlagOrder } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await adminFlagOrder(session, adminOrderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.orders.intervene",
    body: orderFlagCreateSchema,
    rateLimit: "write",
    operationId: "adminFlagOrder",
    idempotency: "optional",
  },
);
