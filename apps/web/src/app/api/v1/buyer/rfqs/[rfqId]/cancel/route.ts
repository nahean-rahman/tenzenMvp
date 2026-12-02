// RFQ-09 POST: buyer cancel of a live RFQ (BR-RFQ-09), optional reason stored in cancel_reason.
import { rfqCancelRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { cancelRfq, rfqParam } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await cancelRfq(session, rfqParam(params.rfqId), body.reason, { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.rfqs.write", body: rfqCancelRequestSchema, optionalBody: true, rateLimit: "write" },
);
