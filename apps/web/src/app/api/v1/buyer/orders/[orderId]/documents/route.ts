// ORD-11 GET order and shipment documents (BR-ORD-21; files through UPL-05, BR-FILE-06).
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { listBuyerOrderDocuments } from "@/server/services/order-documents";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await listBuyerOrderDocuments(session, orderParam(params.orderId)) }), {
  auth: "user",
  permission: "buyer.orders.view",
  rateLimit: "read",
});
