// AORD-02 admin order detail (WF-069): payment amounts masked without admin.finance.amounts.view (BR-FIN-11).
import { route } from "@/server/http/route";
import { adminOrderParam, getAdminOrder } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({
    body: await getAdminOrder(session, adminOrderParam(params.orderId)),
  }),
  {
    auth: "staff",
    permission: "admin.orders.view",
    rateLimit: "read",
  },
);
