// PAY-09 GET /api/v1/admin/finance/payments/{paymentId} (WF-071 / WF-101): order-level financial detail.
import { route } from "@/server/http/route";
import { getAdminPayment } from "@/server/services/finance/payments";
import { paymentParam } from "@/server/services/finance/params";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getAdminPayment(session, paymentParam(params.paymentId)) }), {
  auth: "staff",
  permission: "admin.finance.view",
  rateLimit: "read",
});
