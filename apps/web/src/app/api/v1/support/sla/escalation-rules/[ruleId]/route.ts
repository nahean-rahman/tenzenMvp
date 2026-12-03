// SLA-06 / SLA-07 edit or delete an escalation rule (Super Admin): 404 while FF_SLA_ESCALATION_RULES is off.
import { escalationRuleUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { deleteEscalationRule, updateEscalationRule } from "@/server/services/support/rules";

export const dynamic = "force-dynamic";

export const PATCH = flagGate(
  "FF_SLA_ESCALATION_RULES",
  route(
    async ({ session, params, body, ip, userAgent }) => ({ body: await updateEscalationRule(session, uuidParam(params.ruleId, "Escalation rule"), body, { ip, userAgent }) }),
    { auth: "staff", permission: "support.settings.manage", body: escalationRuleUpdateSchema, rateLimit: "write" },
  ),
);

export const DELETE = flagGate(
  "FF_SLA_ESCALATION_RULES",
  route(
    async ({ session, params, ip, userAgent }) => {
      await deleteEscalationRule(session, uuidParam(params.ruleId, "Escalation rule"), { ip, userAgent });
      return { status: 204 };
    },
    { auth: "staff", permission: "support.settings.manage", rateLimit: "write" },
  ),
);
