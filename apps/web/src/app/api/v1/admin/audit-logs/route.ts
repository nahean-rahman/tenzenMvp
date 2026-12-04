// AUD-01: searchable audit log, newest first (WF-074, 06 §13). `admin.audit.view`; Verification and Moderator see their
// own area only (a filter outside it returns no rows). Append-only: this path has no write method (BR-GEN-08).
import { adminListAuditLogsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listAuditLogs } from "@/server/services/audit-search";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listAuditLogs(session, query) }), {
  auth: "staff",
  permission: "admin.audit.view",
  query: adminListAuditLogsQuerySchema,
  rateLimit: "read",
});
