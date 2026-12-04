// INV-05 GET /api/v1/buyer/invoices (WF-028): the active buyer company's invoice records (order payment status shown
// while FF_INVOICE_STATUS is off, B-98).
import { listBuyerInvoicesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listBuyerInvoices } from "@/server/services/finance/invoices";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listBuyerInvoices(session, query) }), {
  auth: "user",
  permission: "buyer.finance.view",
  query: listBuyerInvoicesQuerySchema,
  rateLimit: "read",
});
