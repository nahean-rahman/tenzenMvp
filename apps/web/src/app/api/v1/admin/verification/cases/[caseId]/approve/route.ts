// VCASE-07 approve level (BR-VER-04; FF_VERIFICATION_PARTIAL_APPROVE off → requested level only).
import { caseApproveSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { approveVerificationCase } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await approveVerificationCase(session, uuidParam(params.caseId, "Verification case"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.verification.review", body: caseApproveSchema, rateLimit: "write" },
);
