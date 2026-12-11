// RFQ-03 POST: submit the RFQ (Draft → Published, deadline default +30 d BR-RFQ-04, `rfq.matching` BR-NOT-03).
// Write 60/min per user (C11); optional Idempotency-Key; a repeat is 409 invalid_state_transition.
import { route } from "@/server/http/route";
import { publishRfq, rfqParam } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({ body: await publishRfq(session, rfqParam(params.rfqId), { ip, userAgent }) }),
  { analyticsEvent: "rfq_published", auth: "user", permission: "buyer.rfqs.write", rateLimit: "write", operationId: "publishRfq", idempotency: "optional" },
);
