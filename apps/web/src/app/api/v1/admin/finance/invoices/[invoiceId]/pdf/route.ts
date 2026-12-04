// INV-03 GET /api/v1/admin/finance/invoices/{invoiceId}/pdf: 302 to the authorised UPL-05 path of the invoice file (UPL-05 re-checks the entity rule and audits the read).
// No generated PDF while FF_INVOICE_PDF is off (B-19); no file or another company's invoice → 404.
import { route } from "@/server/http/route";
import { invoiceFileLocation } from "@/server/services/finance/invoices";
import { invoiceParam } from "@/server/services/finance/params";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) =>
    new Response(null, {
      status: 302,
      headers: { Location: await invoiceFileLocation(session, invoiceParam(params.invoiceId), "staff"), "Cache-Control": "private, no-store" },
    }),
  { auth: "staff", permission: "admin.finance.view", rateLimit: "read" },
);
