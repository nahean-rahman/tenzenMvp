// FLAG-03 update / enable / disable, FLAG-04 delete a flag rule (hits are kept).
import { flagRuleUpdateSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { deleteFlagRule, updateFlagRule } from "@/server/services/flag-rules";

export const dynamic = "force-dynamic";

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateFlagRule(session, uuidParam(params.ruleId, "Flag rule"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.settings.verification", body: flagRuleUpdateSchema, rateLimit: "write" },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await deleteFlagRule(session, uuidParam(params.ruleId, "Flag rule"), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "staff", permission: "admin.settings.verification", rateLimit: "write" },
);
