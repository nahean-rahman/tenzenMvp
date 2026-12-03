// BR-NOT-13 (scope §8): ticket notices into the transaction's NoticeBatch. The requester hears about a non-internal staff
// reply or a status change (in the buyer / supplier workspace of the ticket; NPREF applies); the assignee (Support)
// hears about assignment and status changes. Internal notes notify nobody (BR-TKT-08). B-96 escalation alerts and D-10
// SLA rule alerts are gated by FF_ESCALATION_ROUTING / FF_SLA_ESCALATION_RULES in trade-notify.ts.
import type { StaffRole, TicketStatus } from "@tenzen/shared";
import type { TradeContext } from "../trade-state";

export interface TicketNoticeTarget {
  publicId: string;
  subject: string;
  status: TicketStatus;
  requesterId: string;
  companyKind: "buyer" | "supplier" | null;
  assigneeId: string | null;
}

/** The requester's notice (reply or status change). */
export function notifyTicketRequester(t: TradeContext, tk: TicketNoticeTarget, change: "reply" | "status"): void {
  const type = tk.companyKind === "supplier" ? "ticket.updated_supplier" : "ticket.updated_buyer";
  t.notices.add(type, { kind: "users", userIds: [tk.requesterId] }, { ticketPublicId: tk.publicId, subject: tk.subject, status: tk.status, change }, { data: { ticketId: tk.publicId } });
}

/** The assignee's notice (assigned to them, or a status change); nothing when unassigned. */
export function notifyTicketAssignee(t: TradeContext, tk: TicketNoticeTarget, change: "assigned" | "status" | "reply", exceptUserId?: string | null): void {
  if (!tk.assigneeId || tk.assigneeId === exceptUserId) return;
  t.notices.add("ticket.updated_agent", { kind: "users", userIds: [tk.assigneeId] }, { ticketPublicId: tk.publicId, subject: tk.subject, status: tk.status, change }, { data: { ticketId: tk.publicId }, inAppOnly: true });
}

/** B-96 (FF_ESCALATION_ROUTING, proposed): the target team's staff in-app (dropped at flush while off). */
export function notifyTicketEscalated(t: TradeContext, tk: { publicId: string }, targetRoles: readonly StaffRole[], reason: string, targetTeam: string): void {
  t.notices.add("ticket.escalated_staff", { kind: "staff", roles: targetRoles }, { kind: "ticket", publicId: tk.publicId, reason, targetTeam }, { data: { ticketId: tk.publicId }, inAppOnly: true });
}

/** B-96 (FF_ESCALATION_ROUTING, proposed): TKT-16 closed an escalation → the ticket's assignee, in-app (dropped while off). */
export function notifyEscalationClosed(
  t: TradeContext,
  tk: { publicId: string; subject: string; assigneeId: string | null },
  targetTeam: string,
  note: string,
  exceptUserId?: string | null,
): void {
  if (!tk.assigneeId || tk.assigneeId === exceptUserId) return;
  t.notices.add(
    "ticket.escalation_closed_agent",
    { kind: "users", userIds: [tk.assigneeId] },
    { ticketPublicId: tk.publicId, subject: tk.subject, targetTeam, note },
    { data: { ticketId: tk.publicId }, inAppOnly: true },
  );
}

/** D-10 (FF_SLA_ESCALATION_RULES): an SLA rule alert to the roles the rule names (CRON-07). */
export function notifySlaRule(t: TradeContext, tk: { publicId: string }, roles: readonly StaffRole[], kind: "at_risk" | "breached" | "open_for_hours", ruleName: string): void {
  t.notices.add("ticket.sla_alert", { kind: "staff", roles }, { ticketPublicId: tk.publicId, kind, ruleName }, { data: { ticketId: tk.publicId }, inAppOnly: true });
}
