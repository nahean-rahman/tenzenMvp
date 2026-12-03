// SORD-11 GET order thread, SORD-12 POST order message (BR-ORD-22; same service as ORD-09/10; buyer named, D5).
import { orderMessageCreateSchema, orderMessagesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { listOrderMessages, postOrderMessage } from "@/server/services/order-messages";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, query }) => ({ body: await listOrderMessages(session, "supplier", orderParam(params.orderId), query) }),
  { auth: "user", permission: "supplier.orders.view", query: orderMessagesQuerySchema, rateLimit: "read" },
);

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await postOrderMessage(session, "supplier", orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.orders.update",
    body: orderMessageCreateSchema,
    rateLimit: "write",
    operationId: "postSupplierOrderMessage",
    idempotency: "optional",
  },
);
