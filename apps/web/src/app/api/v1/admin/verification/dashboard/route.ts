// VCASE-01 verification KPIs (WF-085).
import { route } from "@/server/http/route";
import { verificationDashboard } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await verificationDashboard(session) }), {
  auth: "staff",
  permission: "admin.verification.view",
  rateLimit: "read",
});
