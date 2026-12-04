// SLA-04…07 escalation rules (WF-081, D-10 F-SUPP-06; routes behind FF_SLA_ESCALATION_RULES, Super Admin
// `support.settings.manage`). Field combinations (also the escalation_rules_ck CHECK): `thresholdPercent` exactly with
// `sla_at_risk`, `openForHours` exactly with `open_for_hours`, `notifyRoles` non-empty for `notify` (Super Admin and / or
// Support only, scope §9 D8), `targetTeam` exactly with `escalate`. CRON-07 applies them (jobs.ts).
import type { Prisma } from "@tenzen/db";
import type { EscalationRule, EscalationRuleCreateInput, EscalationRuleUpdateInput } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../../audit";
import { db } from "../../db";
import { notFound, validationFailed, type ValidationIssue } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import type { SessionContext } from "../../session";

const include = { updatedBy: { select: { id: true, name: true } } } as const;
type RuleRow = Prisma.EscalationRuleGetPayload<{ include: typeof include }>;

function ruleDto(r: RuleRow): EscalationRule {
  return {
    id: r.id,
    name: r.name,
    trigger: r.trigger,
    thresholdPercent: r.thresholdPercent,
    openForHours: r.openForHours,
    priorities: r.priorities,
    category: (r.category as EscalationRule["category"]) ?? null,
    action: r.action,
    notifyRoles: r.notifyRoles.filter((x): x is "super_admin" | "support" => x === "super_admin" || x === "support"),
    targetTeam: r.targetTeam,
    raisePriority: r.raisePriority,
    enabled: r.enabled,
    position: r.position,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    updatedBy: r.updatedBy ? { id: r.updatedBy.id, name: r.updatedBy.name, kind: "staff" } : null,
  };
}

const snapshot = (r: RuleRow) => {
  const d = ruleDto(r);
  return { ...d, updatedBy: undefined, createdAt: undefined, updatedAt: undefined };
};

interface RuleShape {
  trigger: string;
  thresholdPercent: number | null;
  openForHours: number | null;
  action: string;
  notifyRoles: string[];
  targetTeam: string | null;
}

function checkCombination(r: RuleShape): void {
  const issues: ValidationIssue[] = [];
  if ((r.trigger === "sla_at_risk") !== (r.thresholdPercent !== null))
    issues.push({ path: "thresholdPercent", code: "combination", message: "A threshold is required for, and only allowed with, the SLA at risk trigger." });
  if ((r.trigger === "open_for_hours") !== (r.openForHours !== null))
    issues.push({ path: "openForHours", code: "combination", message: "Hours are required for, and only allowed with, the open for hours trigger." });
  if (r.action === "notify" && r.notifyRoles.length === 0) issues.push({ path: "notifyRoles", code: "required", message: "Choose who to notify." });
  if ((r.action === "escalate") !== (r.targetTeam !== null))
    issues.push({ path: "targetTeam", code: "combination", message: "A target team is required for, and only allowed with, the escalate action." });
  if (issues.length) throw validationFailed(issues);
}

export async function listEscalationRules(): Promise<{ items: EscalationRule[] }> {
  const rows = await db().escalationRule.findMany({ include, orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }] });
  return { items: rows.map(ruleDto) };
}

export async function createEscalationRule(ctx: SessionContext, input: EscalationRuleCreateInput, meta: RequestMeta): Promise<EscalationRule> {
  assertWriteAllowed(ctx);
  const shape: RuleShape = {
    trigger: input.trigger,
    thresholdPercent: input.thresholdPercent ?? null,
    openForHours: input.openForHours ?? null,
    action: input.action,
    notifyRoles: input.notifyRoles ?? [],
    targetTeam: input.targetTeam ?? null,
  };
  checkCombination(shape);
  return db().$transaction(async (tx) => {
    const r = await tx.escalationRule.create({
      data: {
        name: input.name,
        trigger: input.trigger,
        thresholdPercent: shape.thresholdPercent,
        openForHours: shape.openForHours,
        priorities: input.priorities ?? [],
        category: input.category ?? null,
        action: input.action,
        notifyRoles: input.notifyRoles ?? [],
        targetTeam: input.targetTeam ?? null,
        raisePriority: input.raisePriority ?? false,
        enabled: input.enabled ?? true,
        position: input.position ?? 0,
        createdById: ctx.user.id,
        updatedById: ctx.user.id,
      },
      include,
    });
    await audit(tx, { actor: actorOf(ctx), action: "escalation_rule.created", entityType: "EscalationRule", entityId: r.id, after: snapshot(r), meta });
    return ruleDto(r);
  });
}

export async function updateEscalationRule(ctx: SessionContext, ruleId: string, input: EscalationRuleUpdateInput, meta: RequestMeta): Promise<EscalationRule> {
  assertWriteAllowed(ctx);
  return db().$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM escalation_rules WHERE id = ${ruleId}::uuid FOR UPDATE`;
    if (!locked.length) throw notFound("Escalation rule");
    const before = await tx.escalationRule.findUniqueOrThrow({ where: { id: ruleId }, include });
    const pick = <K extends keyof EscalationRuleUpdateInput>(k: K, current: unknown) => (input[k] === undefined ? current : input[k]);
    const next: RuleShape = {
      trigger: before.trigger,
      thresholdPercent: pick("thresholdPercent", before.thresholdPercent) as number | null,
      openForHours: pick("openForHours", before.openForHours) as number | null,
      action: pick("action", before.action) as string,
      notifyRoles: pick("notifyRoles", before.notifyRoles) as string[],
      targetTeam: pick("targetTeam", before.targetTeam) as string | null,
    };
    checkCombination(next);
    const r = await tx.escalationRule.update({
      where: { id: ruleId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        thresholdPercent: next.thresholdPercent,
        openForHours: next.openForHours,
        ...(input.priorities !== undefined ? { priorities: input.priorities } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        action: next.action as never,
        notifyRoles: next.notifyRoles as never,
        targetTeam: next.targetTeam as never,
        ...(input.raisePriority !== undefined ? { raisePriority: input.raisePriority } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
        updatedById: ctx.user.id,
      },
      include,
    });
    await audit(tx, { actor: actorOf(ctx), action: "escalation_rule.updated", entityType: "EscalationRule", entityId: r.id, before: snapshot(before), after: snapshot(r), meta });
    return ruleDto(r);
  });
}

export async function deleteEscalationRule(ctx: SessionContext, ruleId: string, meta: RequestMeta): Promise<void> {
  assertWriteAllowed(ctx);
  await db().$transaction(async (tx) => {
    const before = await tx.escalationRule.findUnique({ where: { id: ruleId }, include });
    if (!before) throw notFound("Escalation rule");
    const { count } = await tx.escalationRule.deleteMany({ where: { id: ruleId } });
    if (count !== 1) throw notFound("Escalation rule");
    await audit(tx, { actor: actorOf(ctx), action: "escalation_rule.deleted", entityType: "EscalationRule", entityId: ruleId, before: snapshot(before), meta });
  });
}
