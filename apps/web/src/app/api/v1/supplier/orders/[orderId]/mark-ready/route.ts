// SORD-09 POST mark ready (owner, manager, sales, logistics: `supplier.orders.update` OR `supplier.shipments.write`):
// Processing → Ready for Shipment through order-state; no shipment is created (D4). The route wrapper takes one key, so
// the either-key check runs here before the service (403 `missing_permission`).
import { can } from "@tenzen/shared";
import { forbidden } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { markSupplierOrderReady } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => {
    if (!can(session.principal, "supplier.orders.update") && !can(session.principal, "supplier.shipments.write")) {
      throw forbidden("missing_permission");
    }
    return { body: await markSupplierOrderReady(session, params.orderId, { ip, userAgent }) };
  },
  { auth: "user", rateLimit: "write", operationId: "markOrderReady", idempotency: "optional" },
);
