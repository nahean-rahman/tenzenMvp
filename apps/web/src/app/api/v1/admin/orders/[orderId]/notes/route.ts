// AORD-11 staff-only ops note on the order (trade_notes, S5).
import { noteCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminOrderParam, adminAddOrderNote } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await adminAddOrderNote(session, adminOrderParam(params.orderId), body, {
      ip,
      userAgent,
    }),
  }),
  {
    auth: "staff",
    permission: "admin.orders.hold",
    body: noteCreateSchema,
    rateLimit: "write",
    operationId: "adminAddOrderNote",
    idempotency: "optional",
  },
);
