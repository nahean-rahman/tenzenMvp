// DSP-08 supplier evidence (BR-DSP-07: both sides upload evidence; `dispute_evidence` uploads of the caller).
import { disputeEvidenceCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { addPartyEvidence, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addPartyEvidence(session, "supplier", disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.disputes.respond",
    body: disputeEvidenceCreateSchema,
    rateLimit: "write",
    operationId: "addSupplierDisputeEvidence",
    idempotency: "optional",
  },
);
