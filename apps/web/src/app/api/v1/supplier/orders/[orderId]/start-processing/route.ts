// SORD-06 POST start processing (owner, manager, sales: `supplier.orders.update`): Accepted → Processing through
// order-state, optional PI upload attached in the same transaction. Guarded, optional Idempotency-Key.
import { startProcessingRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { startSupplierOrderProcessing } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await startSupplierOrderProcessing(session, params.orderId, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.orders.update",
    body: startProcessingRequestSchema,
    optionalBody: true,
    rateLimit: "write",
    operationId: "startOrderProcessing",
    idempotency: "optional",
  },
);
