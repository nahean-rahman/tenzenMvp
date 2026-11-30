// VCASE-06 request more information (in_review → info_requested); supplier notified (BR-NOT-10).
import { requestInfoSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { requestVerificationInfo } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await requestVerificationInfo(session, uuidParam(params.caseId, "Verification case"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.verification.review", body: requestInfoSchema, rateLimit: "write" },
);
