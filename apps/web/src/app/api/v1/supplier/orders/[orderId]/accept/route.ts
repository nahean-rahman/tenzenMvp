// SORD-03 POST accept (owner, manager: `supplier.orders.decide`): order-state acceptOrder in one transaction (D1
// payment record, D11 RFQ close behind FF_RFQ_CLOSE_RULES, D12 late accept → 409 effectiveStatus cancelled).
// Idempotency-Key required (CTO ruling T4-03: key replay AND the status guard).
import { route } from "@/server/http/route";
import { acceptSupplierOrder } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({ body: await acceptSupplierOrder(session, params.orderId, { ip, userAgent }) }),
  { analyticsEvent: "order_accepted", auth: "user", permission: "supplier.orders.decide", rateLimit: "write", operationId: "acceptOrder", idempotency: "required" },
);
