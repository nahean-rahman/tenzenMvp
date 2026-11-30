// VCASE-13 cross-supplier verification audit trail (WF-088, /admin/verification/audit; CTO decision 1).
import { verificationAuditQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { verificationAudit } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await verificationAudit(query) }), {
  auth: "staff",
  permission: "admin.verification.view",
  query: verificationAuditQuerySchema,
  rateLimit: "read",
});
