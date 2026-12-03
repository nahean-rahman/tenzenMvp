// SFIN-01 GET /api/v1/supplier/finance/summary (WF-053): tiles per currency, clearance days, payout account last 4.
import { route } from "@/server/http/route";
import { getSupplierFinanceSummary } from "@/server/services/finance/supplier-finance";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await getSupplierFinanceSummary(session) }), {
  auth: "user",
  permission: "supplier.finance.view",
  rateLimit: "read",
});
