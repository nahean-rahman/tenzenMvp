// VCASE-09 escalate with reason to a Super Admin / Verification assignee (BR-VER-07, BR-VER-23).
import { escalateSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { escalateVerificationCase } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await escalateVerificationCase(session, uuidParam(params.caseId, "Verification case"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.verification.review", body: escalateSchema, rateLimit: "write" },
);
