// VCASE-08 reject with reason code and comment; supplier notified.
import { caseRejectSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { rejectVerificationCase } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await rejectVerificationCase(session, uuidParam(params.caseId, "Verification case"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.verification.review", body: caseRejectSchema, rateLimit: "write" },
);
