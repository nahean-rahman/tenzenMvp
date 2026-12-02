// SORD-02 GET: supplier order detail (WF-050): D5 buyer company + contact (placed_by_user_id), masked payment amounts
// without `supplier.finance.view`, party timeline, role actions; another company's order or a buyer's cart Draft → 404.
import { route } from "@/server/http/route";
import { getSupplierOrder } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getSupplierOrder(session, params.orderId) }), {
  auth: "user",
  permission: "supplier.orders.view",
  rateLimit: "read",
});
