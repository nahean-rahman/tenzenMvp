// INV-01 GET / INV-04 POST /api/v1/admin/finance/invoices (WF-100 / WF-101; CTO D6, ADR-011 item 6).
import { adminListInvoicesQuerySchema, invoiceCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { issueInvoice, listAdminInvoices } from "@/server/services/finance/invoices";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listAdminInvoices(session, query) }), {
  auth: "staff",
  permission: "admin.finance.view",
  query: adminListInvoicesQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await issueInvoice(session, body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "admin.finance.clear",
    body: invoiceCreateSchema,
    rateLimit: "write",
    operationId: "adminIssueInvoice",
    idempotency: "required",
  },
);
