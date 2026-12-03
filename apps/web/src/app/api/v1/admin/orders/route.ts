// AORD-01 order operations monitor (WF-068; CTO D3 signals; BR-FIN-12 totals visible to every staff role).
import { adminOrdersQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listAdminOrders } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, query }) => ({ body: await listAdminOrders(session, query) }),
  {
    auth: "staff",
    permission: "admin.orders.view",
    query: adminOrdersQuerySchema,
    rateLimit: "read",
  },
);
