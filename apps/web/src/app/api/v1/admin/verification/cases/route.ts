// VCASE-02 verification queue with tabs; case age against the 3-business-day target is shown by the UI (BR-VER-18).
import { verificationCasesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listVerificationCases } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listVerificationCases(session, query) }), {
  auth: "staff",
  permission: "admin.verification.view",
  query: verificationCasesQuerySchema,
  rateLimit: "read",
});
