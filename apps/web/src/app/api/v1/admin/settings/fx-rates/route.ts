// FX-02 GET /api/v1/admin/settings/fx-rates (WF-103): USD/BDT rate in force, last 20 rows, BR-PAY-10 methods.
import { route } from "@/server/http/route";
import { listAdminFxRates } from "@/server/services/finance/fx-rates";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await listAdminFxRates(session) }), {
  auth: "staff",
  permission: "admin.settings.fx_rates",
  rateLimit: "read",
});
