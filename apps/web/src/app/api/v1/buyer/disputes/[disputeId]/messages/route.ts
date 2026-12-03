// DSP-05 buyer reply on the 3-way dispute thread (BR-DSP-07; party resume only with FF_DISPUTE_PARTY_RESUME, B-31).
import { disputeMessageCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { disputeParam, postPartyMessage } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await postPartyMessage(session, "buyer", disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.disputes.manage",
    body: disputeMessageCreateSchema,
    rateLimit: "write",
    operationId: "postBuyerDisputeMessage",
    idempotency: "optional",
  },
);
