// DSP-03 buyer case view (WF-105, WF-109): status, thread, evidence from both sides, party timeline, allowed actions.
import { route } from "@/server/http/route";
import { disputeParam, getPartyDispute } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({ body: await getPartyDispute(session, "buyer", disputeParam(params.disputeId)) }),
  { auth: "user", permission: "buyer.disputes.manage", rateLimit: "read" },
);
