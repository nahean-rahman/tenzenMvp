// VCASE-04 assign / start review (submitted|resubmitted → in_review; reassign keeps the status).
import { assignRequestSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { assignVerificationCase } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await assignVerificationCase(session, uuidParam(params.caseId, "Verification case"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.verification.review", body: assignRequestSchema, rateLimit: "write" },
);
