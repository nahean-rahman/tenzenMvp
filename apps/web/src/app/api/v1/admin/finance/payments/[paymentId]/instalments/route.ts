// PAY-10 POST /api/v1/admin/finance/payments/{paymentId}/instalments: split an Awaiting payment into instalment rows
// (BR-PAY-08 approved D-31, B-13); 404 unless FF_PAYMENT_INSTALMENTS is on.
import { paymentInstalmentCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { paymentParam } from "@/server/services/finance/params";
import { addAdminInstalment } from "@/server/services/finance/payments";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_PAYMENT_INSTALMENTS",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      status: 201,
      body: await addAdminInstalment(session, paymentParam(params.paymentId), body, { ip, userAgent }),
    }),
    {
      auth: "staff",
      permission: "admin.finance.clear",
      body: paymentInstalmentCreateSchema,
      rateLimit: "write",
      operationId: "adminAddPaymentInstalment",
      idempotency: "required",
    },
  ),
);
