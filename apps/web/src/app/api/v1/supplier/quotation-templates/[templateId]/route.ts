// SQT-11 PATCH / SQT-12 DELETE /api/v1/supplier/quotation-templates/{templateId} (BR-QT-11 proposed, B-08): only while
// FF_QUOTATION_TEMPLATES is on (off → 404, flagGate); `supplier.quotations.write`; another company's template → 404;
// PATCH uses ADR-005 `version` (409 `stale_version`); audit `quotation_template.updated|deleted`; suspended company 403;
// impersonation 403 (route wrapper).
import { quotationTemplateUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { deleteQuotationTemplate, updateQuotationTemplate } from "@/server/services/quotation-templates";

export const dynamic = "force-dynamic";

export const PATCH = flagGate(
  "FF_QUOTATION_TEMPLATES",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await updateQuotationTemplate(session, params.templateId, body, { ip, userAgent }),
    }),
    { auth: "user", permission: "supplier.quotations.write", body: quotationTemplateUpdateSchema, rateLimit: "write" },
  ),
);

export const DELETE = flagGate(
  "FF_QUOTATION_TEMPLATES",
  route(
    async ({ session, params, ip, userAgent }) => {
      await deleteQuotationTemplate(session, params.templateId, { ip, userAgent });
      return { status: 204 };
    },
    { auth: "user", permission: "supplier.quotations.write", rateLimit: "write" },
  ),
);
