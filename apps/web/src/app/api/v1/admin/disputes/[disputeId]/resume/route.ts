// ADSP-06 staff resume: Waiting for Information → Investigating.
import { disputeNoteRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { resumeDispute, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await resumeDispute(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputeNoteRequestSchema,
    optionalBody: true,
    rateLimit: "write",
  },
);
