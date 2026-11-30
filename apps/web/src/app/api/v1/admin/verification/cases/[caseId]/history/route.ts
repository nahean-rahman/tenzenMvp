// VCASE-11 per-case audit trail (case, its supplier's documents, its compliance notes), newest first.
import { pageQuerySchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { caseHistory } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ params, query }) => ({ body: await caseHistory(uuidParam(params.caseId, "Verification case"), query) }),
  { auth: "staff", permission: "admin.verification.view", query: pageQuerySchema, rateLimit: "read" },
);
