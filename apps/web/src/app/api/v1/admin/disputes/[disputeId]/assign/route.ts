// ADSP-03 assign owner (guarded non-status update; same owner again is a no-op).
import { disputeAssignRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { assignDispute, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await assignDispute(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputeAssignRequestSchema,
    rateLimit: "write",
  },
);
