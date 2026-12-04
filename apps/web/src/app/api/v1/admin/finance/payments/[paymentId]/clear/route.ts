// PAY-05 POST /api/v1/admin/finance/payments/{paymentId}/clear: Finance clearance (CTO D2, D4): payment Cleared, order Payment Cleared → Completed.
import { clearPaymentRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { clearAdminPayment } from "@/server/services/finance/payments";
import { paymentParam } from "@/server/services/finance/params";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await clearAdminPayment(session, paymentParam(params.paymentId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.clear",
    body: clearPaymentRequestSchema,
    optionalBody: true,
    rateLimit: "write",
    operationId: "adminClearPayment",
    idempotency: "optional",
  },
);
