// INV-02 GET /api/v1/admin/finance/invoices/{invoiceId} (WF-101).
import { route } from "@/server/http/route";
import { getAdminInvoice } from "@/server/services/finance/invoices";
import { invoiceParam } from "@/server/services/finance/params";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getAdminInvoice(session, invoiceParam(params.invoiceId)) }), {
  auth: "staff",
  permission: "admin.finance.view",
  rateLimit: "read",
});
