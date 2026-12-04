// DSP-07 buyer evidence (BR-DSP-07: both sides upload evidence; `dispute_evidence` uploads of the caller).
import { disputeEvidenceCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { addPartyEvidence, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addPartyEvidence(session, "buyer", disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.disputes.manage",
    body: disputeEvidenceCreateSchema,
    rateLimit: "write",
    operationId: "addBuyerDisputeEvidence",
    idempotency: "optional",
  },
);
