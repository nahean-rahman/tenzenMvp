// SORD-08 POST order document (BR-ORD-21; kind → key rule, scope §3: pi / ci / inspection `supplier.orders.update`,
// packing_list / bl / awb / coo `supplier.shipments.write`, other either; checked in the service, 403 `details.fields`).
import { orderDocumentCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { addSupplierOrderDocument } from "@/server/services/order-documents";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addSupplierOrderDocument(session, orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.orders.view",
    body: orderDocumentCreateSchema,
    rateLimit: "write",
    operationId: "addOrderDocument",
    idempotency: "optional",
  },
);
