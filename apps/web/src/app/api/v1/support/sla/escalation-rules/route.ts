// SLA-04 / SLA-05 escalation rules (WF-081, D-10; Super Admin): 404 while FF_SLA_ESCALATION_RULES is off.
import { escalationRuleCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createEscalationRule, listEscalationRules } from "@/server/services/support/rules";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_SLA_ESCALATION_RULES",
  route(async () => ({ body: await listEscalationRules() }), { auth: "staff", permission: "support.settings.manage", rateLimit: "read" }),
);

export const POST = flagGate(
  "FF_SLA_ESCALATION_RULES",
  route(async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createEscalationRule(session, body, { ip, userAgent }) }), {
    auth: "staff",
    permission: "support.settings.manage",
    body: escalationRuleCreateSchema,
    rateLimit: "write",
    operationId: "supportCreateEscalationRule",
    idempotency: "optional",
  }),
);
