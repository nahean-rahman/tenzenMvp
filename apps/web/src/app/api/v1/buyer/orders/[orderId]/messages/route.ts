// ORD-09 GET order thread, ORD-10 POST order message (BR-ORD-22; attachments `order_message_attachment`, BR-FILE-03).
import { orderMessageCreateSchema, orderMessagesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { listOrderMessages, postOrderMessage } from "@/server/services/order-messages";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, query }) => ({ body: await listOrderMessages(session, "buyer", orderParam(params.orderId), query) }),
  { auth: "user", permission: "buyer.orders.view", query: orderMessagesQuerySchema, rateLimit: "read" },
);

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await postOrderMessage(session, "buyer", orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.orders.place",
    body: orderMessageCreateSchema,
    rateLimit: "write",
    operationId: "postBuyerOrderMessage",
    idempotency: "optional",
  },
);
