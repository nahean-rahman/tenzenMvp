// ADSP-13 shared mediation proposals (BR-DSP-14 proposed, B-31): served only while FF_DISPUTE_MEDIATION is on, otherwise
// 404. No proposals table exists yet (database-engineer once B-31 is approved, contract ADSP-13), so with the flag on the
// request is authenticated, authorised and validated and then answers 404 as well: nothing is stored or faked.
import { disputeProposalCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_DISPUTE_MEDIATION",
  route(
    async ({ params }) => {
      disputeParam(params.disputeId);
      throw notFound("Dispute proposals");
    },
    {
      auth: "staff",
      permission: "admin.disputes.manage",
      body: disputeProposalCreateSchema,
      rateLimit: "write",
      operationId: "adminCreateDisputeProposal",
      idempotency: "optional",
    },
  ),
);
