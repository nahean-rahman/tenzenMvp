// SQT-06 withdraw with a reason (BR-QT-04): submitted / revised → withdrawn.
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { quotationParam, withdrawQuotation } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await withdrawQuotation(session, quotationParam(params.quotationId), body.reason, { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.quotations.write", body: reasonRequestSchema, rateLimit: "write" },
);
