// STL-10 GET /api/v1/admin/finance/reports/export (BR-FIN-10): CSV / XLSX by date range, audited `finance.exported`.
// CSV is streamed in keyset pages (T6-07); every refusal happens before the response starts.
import { adminExportFinanceReportQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { exportFinanceReport } from "@/server/services/finance/reports";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, query, ip, userAgent }) => {
    const r = await exportFinanceReport(session, query, { ip, userAgent });
    return new Response(r.body, {
      status: 200,
      headers: {
        "Content-Type": r.contentType,
        "Content-Disposition": `attachment; filename="${r.fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { auth: "staff", permission: "admin.finance.export", query: adminExportFinanceReportQuerySchema, rateLimit: "export" },
);
