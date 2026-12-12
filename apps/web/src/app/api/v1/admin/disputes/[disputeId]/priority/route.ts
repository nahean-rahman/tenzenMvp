// ADSP-14 set priority Low / Medium / High (BR-DSP-14, B-31 approved D-31, no flag; same priority again is a no-op).
import { disputePriorityRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { setDisputePriority, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await setDisputePriority(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputePriorityRequestSchema,
    rateLimit: "write",
  },
);
