// SORD-04 POST reject with a reason (BR-ORD-06; `supplier.orders.decide`): order-state rejectOrder; notices to both
// parties and Operations. Guarded, optional Idempotency-Key.
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { rejectSupplierOrder } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await rejectSupplierOrder(session, params.orderId, body, { ip, userAgent }) }),
  { auth: "user", permission: "supplier.orders.decide", body: reasonRequestSchema, rateLimit: "write", operationId: "rejectOrder", idempotency: "optional" },
);
