// VCASE-14 verification audit CSV export. Proposed (F-MISC-01, B-38): 404 while FF_EXTRA_EXPORTS is off.
import { verificationAuditExportQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { exportVerificationAudit } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_EXTRA_EXPORTS",
  route(
    async ({ session, query, ip, userAgent }) =>
      new Response(await exportVerificationAudit(session, query, { ip, userAgent }), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="verification-audit.csv"',
          "Cache-Control": "no-store",
        },
      }),
    { auth: "staff", permission: "admin.audit.export", query: verificationAuditExportQuerySchema, rateLimit: "export" },
  ),
);
