// SLA-02 BR-TKT-02 targets and the B-30 business calendar (read-only; SLA-03 editing is B-101 and not served).
import { route } from "@/server/http/route";
import { getSlaPolicies } from "@/server/services/support/dashboard";

export const dynamic = "force-dynamic";

export const GET = route(async () => ({ body: getSlaPolicies() }), {
  auth: "staff",
  permission: "support.dashboard.view",
  rateLimit: "read",
});
