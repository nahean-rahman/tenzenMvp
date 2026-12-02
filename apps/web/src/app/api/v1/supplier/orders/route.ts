// SORD-01 GET /api/v1/supplier/orders (WF-049): the company's orders (D6 cart Drafts excluded, D7 converted Drafts
// included), status counts, buyer company (D5); `supplier.orders.view` (all six roles); read rate limit.
import { supplierOrdersQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSupplierOrders } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierOrders(session, query) }), {
  auth: "user",
  permission: "supplier.orders.view",
  query: supplierOrdersQuerySchema,
  rateLimit: "read",
});
