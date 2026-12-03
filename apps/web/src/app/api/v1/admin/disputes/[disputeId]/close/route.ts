// ADSP-09 staff close: Resolved → Closed (CRON-08 is the 7-day path).
import { disputeNoteRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { closeDisputeCase, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await closeDisputeCase(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputeNoteRequestSchema,
    optionalBody: true,
    rateLimit: "write",
  },
);
