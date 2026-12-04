// AUD-02: one audit entry with before / after / metadata, finance amounts masked for callers without
// `admin.finance.amounts.view` (BR-FIN-11, CTO D13). Outside the caller's area → 404. No PATCH / DELETE (BR-GEN-08).
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { getAuditLog } from "@/server/services/audit-search";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({ body: await getAuditLog(session, uuidParam(params.auditLogId, "Audit entry")) }),
  { auth: "staff", permission: "admin.audit.view", rateLimit: "read" },
);
