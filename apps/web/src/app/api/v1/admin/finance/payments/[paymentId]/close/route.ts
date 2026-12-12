// PAY-11 POST /api/v1/admin/finance/payments/{paymentId}/close: close the payment of a cancelled or rejected order
// (BR-PAY-12 approved D-31, B-97); 404 unless FF_REFUND_OUTCOMES is on.
import { paymentCloseRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { paymentParam } from "@/server/services/finance/params";
import { closeAdminPayment } from "@/server/services/finance/payments";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_REFUND_OUTCOMES",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await closeAdminPayment(session, paymentParam(params.paymentId), body, { ip, userAgent }),
    }),
    {
      auth: "staff",
      permission: "admin.finance.refund_record",
      body: paymentCloseRequestSchema,
      rateLimit: "write",
      operationId: "adminClosePayment",
      idempotency: "required",
    },
  ),
);
