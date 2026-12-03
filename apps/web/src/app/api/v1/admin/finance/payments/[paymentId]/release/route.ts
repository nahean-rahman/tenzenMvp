// PAY-07 POST /api/v1/admin/finance/payments/{paymentId}/release: release of a Finance hold to the stored prior status (CTO D3).
import { paymentReleaseRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { releaseAdminPayment } from "@/server/services/finance/payments";
import { paymentParam } from "@/server/services/finance/params";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await releaseAdminPayment(session, paymentParam(params.paymentId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.clear",
    body: paymentReleaseRequestSchema,
    optionalBody: true,
    rateLimit: "write",
    operationId: "adminReleasePayment",
    idempotency: "optional",
  },
);
