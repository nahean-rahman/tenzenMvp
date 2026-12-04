// SFIN-02 GET /api/v1/supplier/finance/payments (WF-053 / WF-054): payment rows with the clearance predicate.
import { listSupplierPaymentsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSupplierPayments } from "@/server/services/finance/supplier-finance";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierPayments(session, query) }), {
  auth: "user",
  permission: "supplier.finance.view",
  query: listSupplierPaymentsQuerySchema,
  rateLimit: "read",
});
