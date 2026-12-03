// INV-07 GET /api/v1/supplier/invoices (WF-053): the active supplier company's invoice records (BR-FIN-20: sales,
// logistics and viewer 403).
import { listSupplierInvoicesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSupplierInvoices } from "@/server/services/finance/invoices";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierInvoices(session, query) }), {
  auth: "user",
  permission: "supplier.finance.view",
  query: listSupplierInvoicesQuerySchema,
  rateLimit: "read",
});
