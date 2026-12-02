// SQT-07 revise (BR-QT-05): revision_requested → revised, version n + 1 with a frozen snapshot of n and the diff.
import { quotationReviseSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { quotationParam, reviseQuotation } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await reviseQuotation(session, quotationParam(params.quotationId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.quotations.write",
    body: quotationReviseSchema,
    rateLimit: "write",
    operationId: "reviseQuotation",
    idempotency: "required",
  },
);
