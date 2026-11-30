// VCASE-03 review workspace data (WF-062, WF-086).
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { getVerificationCase } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({ body: await getVerificationCase(session, uuidParam(params.caseId, "Verification case")) }),
  { auth: "staff", permission: "admin.verification.view", rateLimit: "read" },
);
