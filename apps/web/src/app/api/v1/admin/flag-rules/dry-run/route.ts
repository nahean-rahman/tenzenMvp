// FLAG-05 dry run on the last 30 days (proposed BR-PRD-22, FF_FLAG_RULE_EXTRAS, off → 404). Read-only.
import { flagRuleDryRunSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { dryRunFlagRule } from "@/server/services/flag-rules";
import { dryRunFacts } from "@/server/services/products";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_FLAG_RULE_EXTRAS",
  route(async ({ body }) => ({ body: await dryRunFlagRule(body, dryRunFacts) }), {
    auth: "staff",
    permission: "admin.settings.verification",
    body: flagRuleDryRunSchema,
    rateLimit: "export",
  }),
);
