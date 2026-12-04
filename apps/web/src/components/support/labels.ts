// Pure display helpers for the Support Console (no React, no network; unit-tested in labels.test.ts). Wording follows
// spec 07; enum keys follow packages/shared/src/schemas/m5-support.ts. Dates display as `24 Nov 2026`.
import {
  formatDate,
  type LookupType,
  type SupportTicketSummary,
  type TicketChannel,
  type TicketEscalationTarget,
  type TicketResolutionType,
  type TicketView,
} from "@tenzen/shared";
import type { SlaState } from "@tenzen/ui";

/** 07 saved views (+ WF-080 queue, + scope G1 "Escalated to my team" which is a TKT-15 list, not a TKT-02 view). */
export const TICKET_VIEW_LABELS: Record<TicketView, string> = {
  my_open: "My Open",
  unassigned: "Unassigned",
  urgent: "Urgent",
  sla_at_risk: "SLA at Risk",
  pending_customer: "Pending Customer",
  resolved_7d: "Resolved (7d)",
  all: "All",
  queue: "Queue",
};
/** Order of the view tabs on `/support/tickets` (07). */
export const LIST_VIEWS = [
  "my_open",
  "unassigned",
  "urgent",
  "sla_at_risk",
  "pending_customer",
  "resolved_7d",
  "all",
] as const satisfies readonly TicketView[];

/** `?view=` value of the escalations list (G1). Not a TKT-02 view: the screen reads TKT-15 instead. */
export const ESCALATED_VIEW = "escalated";
export type ScreenView = TicketView | typeof ESCALATED_VIEW;

export function parseView(v: string | undefined): ScreenView {
  if (v === ESCALATED_VIEW || v === "queue") return v;
  return (LIST_VIEWS as readonly string[]).includes(v ?? "") ? (v as TicketView) : "all";
}

export function ticketsUrl(view: ScreenView, q?: string): string {
  const p = new URLSearchParams();
  if (view !== "all") p.set("view", view);
  if (q && q.trim()) p.set("q", q.trim());
  const s = p.toString();
  return `/support/tickets${s ? `?${s}` : ""}`;
}

export const CHANNEL_LABELS: Record<TicketChannel, string> = {
  web: "Help Center",
  email: "Email",
  chat: "Chat",
  phone: "Phone",
  internal: "Internal",
};

/** BR-TKT-04 resolution types (07 "Resolution summary"). */
export const RESOLUTION_TYPE_LABELS: Record<TicketResolutionType, string> = {
  answered: "Answered",
  fixed: "Fixed",
  escalated_resolved: "Escalated & resolved",
  duplicate: "Duplicate",
  wont_fix: "Won't fix",
};

export const REQUESTER_KIND_LABELS = {
  buyer: "Buyer",
  supplier: "Supplier",
  staff: "Staff",
  user: "User",
} as const;

export const ESCALATION_TEAM_LABELS: Record<TicketEscalationTarget, string> = {
  operations: "Operations",
  finance: "Finance",
  verification: "Verification",
  disputes: "Disputes",
};

export const LOOKUP_TYPE_LABELS: Record<LookupType, string> = {
  buyer: "Buyers",
  supplier: "Suppliers",
  user: "Users",
  order: "Orders",
  rfq: "RFQs",
  inquiry: "Inquiries",
  shipment: "Shipments",
  ticket: "Tickets",
};

/**
 * The contract's SLA indicator (`stopped` once Resolved / Closed) mapped onto the UI `SlaIndicator` states. A stopped
 * clock is `met` when the ticket was resolved by its resolution due time and `breached` when after it; without a
 * resolution time (list rows) it stays `stopped`, which the screens render as a neutral "Stopped" word.
 */
export function uiSlaState(
  sla: Pick<SupportTicketSummary["sla"], "indicator" | "resolutionDue">,
  resolvedAt?: string | null,
): SlaState | "stopped" {
  if (sla.indicator !== "stopped") return sla.indicator;
  if (!resolvedAt || !sla.resolutionDue) return "stopped";
  return new Date(resolvedAt).getTime() <= new Date(sla.resolutionDue).getTime() ? "met" : "breached";
}

/** The due time the indicator refers to: first response until it is made, then resolution (BR-TKT-03). */
export function slaDue(sla: SupportTicketSummary["sla"]): {
  dueAt: string | null;
  kind: "first_response" | "resolution";
} {
  if (!sla.firstRespondedAt && sla.firstResponseDue)
    return { dueAt: sla.firstResponseDue, kind: "first_response" };
  return { dueAt: sla.resolutionDue, kind: "resolution" };
}

/** SLA target text: 60 → "1 hour", 480 → "8 hours", 3 business days → "3 business days". */
export function targetText(minutes: number | null, businessDays?: number | null): string {
  if (businessDays) return `${businessDays} business day${businessDays === 1 ? "" : "s"}`;
  if (minutes === null) return "—";
  // Up to a day the target reads in hours, as BR-TKT-02 states it ("24 h" → "24 hours", UX-9); longer whole days in days.
  if (minutes > 1440 && minutes % 1440 === 0) {
    const d = minutes / 1440;
    return `${d} day${d === 1 ? "" : "s"}`;
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  return `${minutes} min`;
}

/** Average first response: 95 → "1h 35m", 40 → "40m", null → "—". */
export function minutesText(m: number | null | undefined): string {
  if (m === null || m === undefined || Number.isNaN(m)) return "—";
  const total = Math.round(m);
  if (total < 60) return `${total}m`;
  const h = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${h}h ${rest}m` : `${h}h`;
}

/** Percentage or "—": 91.24 → "91%". */
export const pctText = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : `${Math.round(v)}%`;

/** `2026-11-24` → "24 Nov" (chart axis); the year is in the chart description. */
export function dayLabel(isoDate: string): string {
  const full = formatDate(new Date(`${isoDate}T00:00:00Z`));
  return full.split(" ").slice(0, 2).join(" ");
}

/** Date in the product format (`24 Nov 2026`), "—" when missing. */
export function dateText(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : formatDate(d);
}

/** Humanise an enum value from another domain (order / shipment status in lookup rows): "in_transit" → "In transit". */
export function humanise(v: string | null | undefined): string {
  if (!v) return "";
  const s = v.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Lookup quick-view param: `?type=buyer&id=BUY-2001` from the backend `link`. */
export function parseLookupTarget(
  type: string | undefined,
  id: string | undefined,
): { type: LookupType; id: string } | null {
  const types: readonly string[] = Object.keys(LOOKUP_TYPE_LABELS);
  if (!type || !id || !types.includes(type) || id.length > 100) return null;
  return { type: type as LookupType, id };
}
