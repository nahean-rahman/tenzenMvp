// SQT-01 list (WF-048, CTO D5 tabs) and SQT-02 create draft (WF-045/046/047). docs/api/openapi.yaml (T3-03).
import { quotationCreateSchema, supplierQuotationsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createQuotation, listSupplierQuotations } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierQuotations(session, query) }), {
  auth: "user",
  permission: "supplier.quotations.view",
  query: supplierQuotationsQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createQuotation(session, body, { ip, userAgent }) }),
  {
    auth: "user",
    permission: "supplier.quotations.write",
    body: quotationCreateSchema,
    rateLimit: "write",
    operationId: "createQuotation",
    idempotency: "required",
  },
);
