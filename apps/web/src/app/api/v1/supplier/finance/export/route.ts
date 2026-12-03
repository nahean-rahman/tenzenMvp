// SFIN-05 GET /api/v1/supplier/finance/export: proposed (WF-053); 404 unless FF_EXTRA_EXPORTS is on.
import { exportSupplierFinanceQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { exportSupplierFinance } from "@/server/services/finance/supplier-finance";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_EXTRA_EXPORTS",
  route(
    async ({ session, query, ip, userAgent }) => {
      const r = await exportSupplierFinance(session, query, { ip, userAgent });
      return new Response(r.csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${r.fileName}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    },
    { auth: "user", permission: "supplier.finance.manage", query: exportSupplierFinanceQuerySchema, rateLimit: "export" },
  ),
);
