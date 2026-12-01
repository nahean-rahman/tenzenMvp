// SQT-09 GET / SQT-10 POST /api/v1/supplier/quotation-templates (BR-QT-11 proposed, B-08): only while
// FF_QUOTATION_TEMPLATES is on (off → 404 for every caller, flagGate); `supplier.quotations.write`; cursor pages, most
// recently updated first; name unique per company (409 `already_exists`); audit `quotation_template.created`;
// suspended company 403; impersonation 403 (route wrapper).
import { quotationTemplateCreateSchema, tradePageQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createQuotationTemplate, listQuotationTemplates } from "@/server/services/quotation-templates";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_QUOTATION_TEMPLATES",
  route(async ({ session, query }) => ({ body: await listQuotationTemplates(session, query) }), {
    auth: "user",
    permission: "supplier.quotations.write",
    query: tradePageQuerySchema,
    rateLimit: "read",
  }),
);

export const POST = flagGate(
  "FF_QUOTATION_TEMPLATES",
  route(
    async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createQuotationTemplate(session, body, { ip, userAgent }) }),
    {
      auth: "user",
      permission: "supplier.quotations.write",
      body: quotationTemplateCreateSchema,
      rateLimit: "write",
      operationId: "createQuotationTemplate",
      idempotency: "optional",
    },
  ),
);
