// FLAG-01 list, FLAG-02 create rule-based flag rules (WF-090; D-09, BR-PRD-12). Editor key admin.settings.verification.
import { z } from "zod";
import { FLAG_TARGETS, cursorSchema, flagRuleCreateSchema, limitSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createFlagRule, listFlagRules } from "@/server/services/flag-rules";

export const dynamic = "force-dynamic";

const query = z.object({
  target: z.enum(FLAG_TARGETS).optional(),
  enabled: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});

export const GET = route(async ({ query: q }) => ({ body: await listFlagRules(q) }), {
  auth: "staff",
  permission: "admin.settings.verification",
  query,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createFlagRule(session, body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "admin.settings.verification",
    body: flagRuleCreateSchema,
    rateLimit: "write",
    operationId: "adminCreateFlagRule",
    idempotency: "optional",
  },
);
