// SORD-05 POST request changes (owner, manager, sales: `supplier.orders.update`): a `change_request` message on the
// order thread; status and deadline unchanged (FF_ORDER_CHANGE_REQUESTS off-behaviour, B-10); D12 → 409.
import { orderChangeRequestCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { requestSupplierOrderChanges } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await requestSupplierOrderChanges(session, params.orderId, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.orders.update",
    body: orderChangeRequestCreateSchema,
    rateLimit: "write",
    operationId: "requestOrderChanges",
    idempotency: "optional",
  },
);
