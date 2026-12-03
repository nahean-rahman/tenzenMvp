// AORD-03 lifecycle map (WF-091): counts per status and the fixed 5 / 7 / 3-day rules (B-16).
import { route } from "@/server/http/route";
import { getAdminOrderLifecycle } from "@/server/services/admin-orders";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await getAdminOrderLifecycle(session) }), {
  auth: "staff",
  permission: "admin.orders.view",
  rateLimit: "read",
});
