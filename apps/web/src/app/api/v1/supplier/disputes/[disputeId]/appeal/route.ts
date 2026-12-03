// DSP-10 supplier appeal (BR-DSP-14 proposed, B-31): 404 while FF_DISPUTE_APPEAL is off.
import { disputeAppealRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { appealPartyDispute, disputeParam } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_DISPUTE_APPEAL",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await appealPartyDispute(session, "supplier", disputeParam(params.disputeId), body, { ip, userAgent }),
    }),
    { auth: "user", permission: "supplier.disputes.respond", body: disputeAppealRequestSchema, rateLimit: "write" },
  ),
);
