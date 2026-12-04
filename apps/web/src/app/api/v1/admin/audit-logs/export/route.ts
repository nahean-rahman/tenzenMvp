// AUD-03: CSV export of the filtered audit log (Super Admin, `admin.audit.export`); `from` / `to` required (≤ 366 days),
// at most 50,000 rows; the export itself is audited (`audit_log.exported`). The body is streamed in keyset pages
// (performance review M5 P2-5); every refusal happens before the response starts.
import { adminExportAuditLogsQuerySchema } from "@tenzen/shared";
import { now } from "@/server/clock";
import { route } from "@/server/http/route";
import { exportAuditLogs } from "@/server/services/audit-search";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, query, ip, userAgent }) => {
    const { stream } = await exportAuditLogs(session, query, { ip, userAgent });
    const stamp = now().toISOString().slice(0, 10);
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="tenzen-audit-${stamp}.csv"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { auth: "staff", permission: "admin.audit.export", query: adminExportAuditLogsQuerySchema, rateLimit: "export" },
);
