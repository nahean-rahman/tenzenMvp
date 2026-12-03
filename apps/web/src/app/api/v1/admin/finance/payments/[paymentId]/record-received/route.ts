// PAY-03 POST /api/v1/admin/finance/payments/{paymentId}/record-received: record a payment receipt (D-24 tracking only).
import { recordReceiptRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { recordPaymentReceived } from "@/server/services/finance/payments";
import { paymentParam } from "@/server/services/finance/params";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await recordPaymentReceived(session, paymentParam(params.paymentId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.clear",
    body: recordReceiptRequestSchema,
    rateLimit: "write",
    operationId: "adminRecordPaymentReceived",
    idempotency: "optional",
  },
);
