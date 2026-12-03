// ADSP-12 staff evidence (side staff, visible to both parties).
import { disputeEvidenceCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { addAdminDisputeEvidence, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addAdminDisputeEvidence(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputeEvidenceCreateSchema,
    rateLimit: "write",
    operationId: "adminAddDisputeEvidence",
    idempotency: "optional",
  },
);
