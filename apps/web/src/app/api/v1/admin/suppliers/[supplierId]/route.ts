// ASUP-02 supplier detail (bank last4 only with admin.finance.amounts.view; that access is audited).
import { route } from "@/server/http/route";
import { supplierParam } from "@/server/http/params";
import { getAdminSupplier } from "@/server/services/admin-suppliers";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, ip, userAgent }) => ({ body: await getAdminSupplier(session, supplierParam(params.supplierId), { ip, userAgent }) }),
  { auth: "staff", permission: "admin.suppliers.view", rateLimit: "read" },
);
