// Pure wording of WF-081 escalation rules (unit-tested in sla-rules.test.ts).
import type { EscalationRule } from "@tenzen/shared";
import { ticketCategoryLabel, ticketPriorityLabel } from "@tenzen/ui";
import { ESCALATION_TEAM_LABELS } from "./labels";

type RuleText = Pick<
  EscalationRule,
  "trigger" | "thresholdPercent" | "openForHours" | "priorities" | "category" | "action" | "notifyRoles" | "targetTeam" | "raisePriority"
>;

/** "75% of SLA used · Urgent, High · Shipment". */
export function ruleWhenText(r: RuleText): string {
  const base =
    r.trigger === "sla_at_risk"
      ? `${r.thresholdPercent ?? "?"}% of SLA used`
      : r.trigger === "sla_breached"
        ? "SLA breached"
        : `Open for ${r.openForHours ?? "?"} hour${r.openForHours === 1 ? "" : "s"}`;
  const parts = [base];
  parts.push(r.priorities.length ? r.priorities.map(ticketPriorityLabel).join(", ") : "Any priority");
  if (r.category) parts.push(ticketCategoryLabel(r.category));
  return parts.join(" · ");
}

/** "Notify Support + Super Admin, priority +1". */
export function ruleThenText(r: RuleText): string {
  const roles = r.notifyRoles.map((x) => (x === "support" ? "Support" : "Super Admin")).join(" + ");
  const base =
    r.action === "notify"
      ? `Notify ${roles || "nobody"}`
      : r.action === "reassign"
        ? `Ask ${roles || "Support"} to reassign`
        : `Escalate to ${r.targetTeam ? ESCALATION_TEAM_LABELS[r.targetTeam] : "a team"}`;
  return r.raisePriority ? `${base}, priority +1` : base;
}
