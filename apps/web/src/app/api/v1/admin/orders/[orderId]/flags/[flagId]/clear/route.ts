// AORD-13 clear an open order flag (BR-ORD-23).
import { orderFlagClearRequestSchema, uuidSchema } from "@tenzen/shared";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { adminClearOrderFlag, adminOrderParam } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => {
    const orderId = adminOrderParam(params.orderId);
    if (!uuidSchema.safeParse(params.flagId).success) throw notFound("Flag");
    return {
      body: await adminClearOrderFlag(session, orderId, params.flagId!, body, { ip, userAgent }),
    };
  },
  {
    auth: "staff",
    permission: "admin.orders.intervene",
    body: orderFlagClearRequestSchema,
    optionalBody: true,
    rateLimit: "write",
  },
);
