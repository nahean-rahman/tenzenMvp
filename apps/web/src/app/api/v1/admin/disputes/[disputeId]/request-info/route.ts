// ADSP-05 Investigating → Waiting for Information, naming the party (BR-DSP-08).
import { disputeRequestInfoSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { requestDisputeInfo, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await requestDisputeInfo(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputeRequestInfoSchema,
    rateLimit: "write",
  },
);
