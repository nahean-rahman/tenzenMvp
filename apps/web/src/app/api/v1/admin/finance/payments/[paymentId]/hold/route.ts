// PAY-06 POST /api/v1/admin/finance/payments/{paymentId}/hold: Finance hold with a reason (BR-PAY-05, CTO D3).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { holdAdminPayment } from "@/server/services/finance/payments";
import { paymentParam } from "@/server/services/finance/params";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await holdAdminPayment(session, paymentParam(params.paymentId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.clear",
    body: reasonRequestSchema,
    rateLimit: "write",
    operationId: "adminHoldPayment",
    idempotency: "optional",
  },
);
