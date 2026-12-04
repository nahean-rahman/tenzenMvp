// SFIN-03 GET /api/v1/supplier/finance/settlements (WF-053 / WF-054, tracking-only D-03).
import { listSupplierSettlementsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSupplierSettlements } from "@/server/services/finance/supplier-finance";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierSettlements(session, query) }), {
  auth: "user",
  permission: "supplier.finance.view",
  query: listSupplierSettlementsQuerySchema,
  rateLimit: "read",
});
