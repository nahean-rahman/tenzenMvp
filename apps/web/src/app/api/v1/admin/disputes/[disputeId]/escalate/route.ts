// ADSP-07 escalate (BR-DSP-12, non-status; routing only with FF_ESCALATION_ROUTING, B-96). A second call is 409.
import { disputeEscalateRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { escalateDisputeCase, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await escalateDisputeCase(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputeEscalateRequestSchema,
    rateLimit: "write",
  },
);
