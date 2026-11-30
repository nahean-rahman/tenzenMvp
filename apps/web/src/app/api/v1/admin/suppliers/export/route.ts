// ASUP-09 supplier directory CSV. Proposed (BR-ADM-11, B-53): 404 while FF_EXTRA_EXPORTS is off; Super Admin only.
import { adminSuppliersExportQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { exportSuppliers } from "@/server/services/admin-suppliers";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_EXTRA_EXPORTS",
  route(
    async ({ session, query, ip, userAgent }) =>
      new Response(await exportSuppliers(session, query, { ip, userAgent }), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="suppliers.csv"',
          "Cache-Control": "no-store",
        },
      }),
    { auth: "staff", permission: "admin.users.export", query: adminSuppliersExportQuerySchema, rateLimit: "export" },
  ),
);
