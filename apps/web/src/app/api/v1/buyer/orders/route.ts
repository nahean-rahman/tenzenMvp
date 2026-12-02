// ORD-01 POST Request order (CTO D6: lines join the supplier's direct-request Draft; BR-ORD-37 catalog price) and
// ORD-05 GET the company's orders incl. Draft carts (WF-020, WF-024, WF-025).
import { buyerOrdersQuerySchema, orderDraftCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { addToDraft, listBuyerOrders } from "@/server/services/buyer-orders";

export const dynamic = "force-dynamic";

export const POST = route(async ({ session, body, ip, userAgent }) => addToDraft(session, body, { ip, userAgent }), {
  auth: "user",
  permission: "buyer.orders.place",
  body: orderDraftCreateSchema,
  rateLimit: "write",
  operationId: "createOrderDraft",
  idempotency: "required",
});

export const GET = route(async ({ session, query }) => ({ body: await listBuyerOrders(session, query) }), {
  auth: "user",
  permission: "buyer.orders.view",
  query: buyerOrdersQuerySchema,
  rateLimit: "read",
});
