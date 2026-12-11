// DSP-01 open a dispute on a buyer order (WF-105 intake, WF-026 "Report a problem"; BR-DSP-03/04/06, BR-PAY-04).
import { disputeCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { openDispute } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await openDispute(session, "buyer", orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    analyticsEvent: "dispute_opened",
    auth: "user",
    permission: "buyer.disputes.manage",
    body: disputeCreateSchema,
    rateLimit: "write",
    operationId: "openBuyerDispute",
    idempotency: "optional",
  },
);
