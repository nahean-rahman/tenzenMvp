// ADSP-08 record the resolution (BR-DSP-09) and release dispute holds on the last open dispute (BR-DSP-11).
import { disputeResolveRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { resolveDisputeCase, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await resolveDisputeCase(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputeResolveRequestSchema,
    rateLimit: "write",
  },
);
