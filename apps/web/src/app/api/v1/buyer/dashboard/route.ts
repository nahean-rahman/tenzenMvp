// BDASH-01 GET buyer dashboard: KPI tiles, needs attention, active orders, recent RFQs and inquiries (WF-024, 04 §7).
import { route } from "@/server/http/route";
import { buyerDashboard } from "@/server/services/buyer-dashboard";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await buyerDashboard(session) }), {
  auth: "user",
  permission: "buyer.orders.view",
  rateLimit: "read",
});
