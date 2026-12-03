// PAY-08 POST /api/v1/admin/finance/payments/{paymentId}/record-refund: refund record of a resolved dispute's refund decision (BR-PAY-07).
import { recordRefundRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { recordAdminRefund } from "@/server/services/finance/payments";
import { paymentParam } from "@/server/services/finance/params";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await recordAdminRefund(session, paymentParam(params.paymentId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.refund_record",
    body: recordRefundRequestSchema,
    rateLimit: "write",
    operationId: "adminRecordRefund",
    idempotency: "required",
  },
);
