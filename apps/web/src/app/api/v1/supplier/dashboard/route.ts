// SUP-05: supplier dashboard KPIs, verification banner and to-dos (WF-035; finance tiles masked).
import { route } from "@/server/http/route";
import { getSupplierDashboard } from "@/server/services/supplier-company";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await getSupplierDashboard(session) }), {
  auth: "user",
  permission: "supplier.company.view",
  rateLimit: "read",
});
