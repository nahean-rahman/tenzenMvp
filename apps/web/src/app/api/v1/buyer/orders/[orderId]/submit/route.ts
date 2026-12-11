// ORD-03 POST Place order: Draft → Pending Supplier Acceptance (CTO D6; BR-ORD-03/05, BR-GEN-04, BR-NOT-06).
import { orderSubmitRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { orderParam, submitDraft } from "@/server/services/buyer-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await submitDraft(session, orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    analyticsEvent: "order_submitted",
    auth: "user",
    permission: "buyer.orders.place",
    body: orderSubmitRequestSchema,
    rateLimit: "write",
    operationId: "submitOrder",
    idempotency: "optional",
  },
);
