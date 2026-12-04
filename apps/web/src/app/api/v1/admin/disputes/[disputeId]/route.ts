// ADSP-02 admin dispute detail (WF-073 / WF-107, WF-108 / WF-109 tabs).
import { route } from "@/server/http/route";
import { disputeParam, getAdminDispute } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({ body: await getAdminDispute(session, disputeParam(params.disputeId)) }),
  { auth: "staff", permission: "admin.disputes.view", rateLimit: "read" },
);
