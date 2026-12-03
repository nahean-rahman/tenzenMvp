/**
 * Pure helpers for the M5 finance, dispute, ticket and support components (T5-14). No React, no network. Enum keys
 * follow `packages/shared` (SETTLEMENT_STATUSES, DISPUTE_STATUSES, TICKET_STATUSES, TICKET_CATEGORIES,
 * NOTIFICATION_CATEGORIES) and the M5 Prisma enums (TicketPriority, DisputeEventKind, TicketEventKind,
 * TicketEscalationTarget, DisputeDecision). The SLA and clearance *state* is computed by the server / `@tenzen/shared`
 * (ADR-011 items 2 and 8); these helpers only word it. Money stays minor units; dates display as `24 Nov 2026`.
 */
import {
  formatDate,
  formatMoney,
  NOTIFICATION_CATEGORIES,
  type TICKET_CATEGORIES,
  type Currency,
  type NotificationCategory,
} from "@tenzen/shared";
import { getStatus, type StatusTone } from "../status";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/* ---------------------------------------------------------------- Priority */
/** TicketPriority (07 Priority & SLA), most urgent first. */
export const TICKET_PRIORITIES = ["urgent", "high", "medium", "low"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const TICKET_PRIORITY_DEFS: Record<TicketPriority, { label: string; tone: StatusTone }> = {
  urgent: { label: "Urgent", tone: "error" },
  high: { label: "High", tone: "warning" },
  medium: { label: "Medium", tone: "neutral" },
  low: { label: "Low", tone: "neutral" },
};

/** Label for a priority; unknown values are humanised, never thrown. */
export function ticketPriorityLabel(p: string): string {
  return TICKET_PRIORITY_DEFS[p as TicketPriority]?.label ?? humanise(p);
}

/* ---------------------------------------------------------------- Category */
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

/** Spec 07 "Ticket categories" wording for the TicketCategory enum. */
export const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  account_login: "Account & login",
  verification: "Verification",
  product_listing: "Product listing",
  inquiry_rfq: "Inquiry/RFQ",
  quotation: "Quotation",
  order: "Order",
  shipment: "Shipment",
  payment_settlement: "Payment & settlement",
  dispute_related: "Dispute-related",
  technical_issue: "Technical issue",
  feedback: "Feedback",
  other: "Other",
};

export function ticketCategoryLabel(c: string): string {
  return TICKET_CATEGORY_LABELS[c as TicketCategory] ?? humanise(c);
}

/** TicketEscalationTarget (BR-TKT-07): "Escalate to Ops / Finance / Verification / Disputes". */
export const ESCALATION_TARGET_LABELS: Record<string, string> = {
  operations: "Operations",
  finance: "Finance",
  verification: "Verification",
  disputes: "Disputes",
};

/** DisputeDecision (BR-DSP-09). */
export const DISPUTE_DECISION_LABELS: Record<string, string> = {
  full_refund: "Full refund",
  partial_refund: "Partial refund",
  replacement: "Replacement",
  claim_rejected: "Claim rejected",
  mutual_agreement: "Mutual agreement",
};

/* --------------------------------------------------------------------- SLA */
/**
 * SLA indicator states. `on_track` / `at_risk` / `breached` are BR-TKT-03 (green → amber at ≤ 25 % left → red);
 * `paused` is the same rule's pause while the ticket is Pending; `met` is a Resolved / Closed ticket that finished
 * inside its target (display only, no rule of its own).
 */
export const SLA_STATES = ["on_track", "at_risk", "breached", "paused", "met"] as const;
export type SlaState = (typeof SLA_STATES)[number];

export const SLA_STATE_DEFS: Record<SlaState, { label: string; tone: StatusTone }> = {
  on_track: { label: "On track", tone: "success" },
  at_risk: { label: "At risk", tone: "warning" },
  breached: { label: "Breached", tone: "error" },
  paused: { label: "Paused", tone: "neutral" },
  met: { label: "Met", tone: "success" },
};

/** Compact duration: "45m", "2h 10m", "3d 4h". Negative input counts as its absolute value. */
export function formatSlaDuration(ms: number): string {
  const abs = Math.abs(ms);
  if (abs < HOUR) return `${Math.max(1, Math.floor(abs / MINUTE))}m`;
  if (abs < DAY) {
    const h = Math.floor(abs / HOUR);
    const m = Math.floor((abs % HOUR) / MINUTE);
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  const d = Math.floor(abs / DAY);
  const h = Math.floor((abs % DAY) / HOUR);
  return h ? `${d}d ${h}h` : `${d}d`;
}

/**
 * The time part of the SLA indicator: "2h 10m left" before the due time, "3h over" after it. Null when the state
 * has no clock (paused, met) or the due time is missing / invalid.
 */
export function slaTimeText(
  state: SlaState,
  dueAt: string | Date | null | undefined,
  now: number,
): string | null {
  if (!dueAt || state === "paused" || state === "met") return null;
  const due = (dueAt instanceof Date ? dueAt : new Date(dueAt)).getTime();
  if (Number.isNaN(due)) return null;
  const diff = due - now;
  return diff >= 0 ? `${formatSlaDuration(diff)} left` : `${formatSlaDuration(diff)} over`;
}

/** Screen-reader sentence for the SLA indicator: "Resolution SLA: At risk, 1h 10m left, due 24 Nov 2026 14:00 UTC." */
export function slaSentence(
  state: SlaState,
  opts: { kind?: "resolution" | "first_response"; dueAt?: string | Date | null; now: number },
): string {
  const what = opts.kind === "first_response" ? "First response SLA" : "Resolution SLA";
  const parts = [`${what}: ${SLA_STATE_DEFS[state].label}`];
  if (state === "paused") parts.push("waiting on the customer");
  const time = slaTimeText(state, opts.dueAt, opts.now);
  if (time) parts.push(time);
  if (opts.dueAt && state !== "met" && state !== "paused") {
    const d = opts.dueAt instanceof Date ? opts.dueAt : new Date(opts.dueAt);
    if (!Number.isNaN(d.getTime())) parts.push(`due ${formatDate(d)} ${utcClock(d)} UTC`);
  }
  return `${parts.join(", ")}.`;
}

const utcClock = (d: Date) =>
  `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;

/* --------------------------------------------------------------- Clearance */
/** = `clearanceState(payment, order, at)` from `@tenzen/shared` (ADR-011 item 2). */
export interface ClearanceStateLike {
  eligible: boolean;
  eligibleAt?: string | Date | null;
  blockedBy?: "not_pending" | "not_yet" | "dispute" | "hold" | null;
}

export interface ClearanceDisplay {
  key: "eligible" | "not_yet" | "dispute" | "hold" | "not_pending";
  label: string;
  tone: StatusTone;
  /** Longer text for screen readers and tooltips. */
  description: string;
}

/** Badge wording for the clearance predicate: "Eligible", "Eligible on 27 Nov 2026", "Held: dispute", "On hold". */
export function clearanceDisplay(s: ClearanceStateLike): ClearanceDisplay {
  if (s.eligible)
    return {
      key: "eligible",
      label: "Eligible",
      tone: "success",
      description: "Eligible for clearance now.",
    };
  const at = s.eligibleAt ? safeDate(s.eligibleAt) : null;
  switch (s.blockedBy) {
    case "dispute":
      return {
        key: "dispute",
        label: "Held: dispute",
        tone: "error",
        description: "An open dispute holds clearance until it is resolved or closed.",
      };
    case "hold":
      return {
        key: "hold",
        label: "On hold",
        tone: "warning",
        description: "The payment is on hold and cannot be cleared until the hold is released.",
      };
    case "not_yet":
      return at
        ? {
            key: "not_yet",
            label: `Eligible on ${formatDate(at)}`,
            tone: "neutral",
            description: `Becomes eligible for clearance on ${formatDate(at)}, 3 days after delivery was confirmed.`,
          }
        : {
            key: "not_yet",
            label: "Not yet eligible",
            tone: "neutral",
            description: "Becomes eligible 3 days after delivery is confirmed.",
          };
    default:
      return {
        key: "not_pending",
        label: "Not pending clearance",
        tone: "neutral",
        description: "This payment is not waiting for clearance.",
      };
  }
}

/* ------------------------------------------------------ Two-person approval */
/** The settlement approval fields (ADR-011 item 5 / CTO D5) the banner and chip read. */
export interface SettlementApprovalLike {
  status: string;
  requiresSecondApproval: boolean;
  firstApprovedBy?: { id: string; name: string } | null;
  firstApprovedAt?: string | Date | null;
  secondApprovedBy?: { id: string; name: string } | null;
  secondApprovedAt?: string | Date | null;
}

export type ApprovalStage =
  /** One approval, not given yet. */
  | "single_pending"
  /** One approval, given. */
  | "single_done"
  /** Two needed, none given. */
  | "needs_first"
  /** Two needed, the viewer gave the first: another Finance user must approve. */
  | "needs_other"
  /** Two needed, someone else gave the first: the viewer may give the second. */
  | "needs_second"
  /** Two needed, both given. */
  | "complete";

/** Where a settlement is in its approvals, from the viewer's point of view. */
export function approvalStage(s: SettlementApprovalLike, viewerId?: string | null): ApprovalStage {
  const first = !!s.firstApprovedBy;
  if (!s.requiresSecondApproval)
    return first || s.status !== "scheduled" ? "single_done" : "single_pending";
  if (s.secondApprovedBy || (first && s.status !== "scheduled")) return "complete";
  if (!first) return "needs_first";
  return viewerId && s.firstApprovedBy?.id === viewerId ? "needs_other" : "needs_second";
}

/** "0 of 2 approvals", "1 of 2 approvals", "1 of 1 approval". */
export function approvalCountText(s: SettlementApprovalLike): string {
  const needed = s.requiresSecondApproval ? 2 : 1;
  const stage = approvalStage(s);
  const given = stage === "complete" ? 2 : stage === "single_done" ? 1 : s.firstApprovedBy ? 1 : 0;
  return `${given} of ${needed} approval${needed === 1 ? "" : "s"}`;
}

/** BR-FIN-04 threshold as displayed (net USD, strictly greater; ADR-011 item 5). */
export const SECOND_APPROVAL_THRESHOLD_TEXT = "$50,000";

/* ------------------------------------------------------------------ Masking */
/** Text for a masked amount (spec 12 "M", BR-FIN-11). */
export const MASKED_AMOUNT_LABEL = "Hidden";
export const MASKED_AMOUNT_SR =
  "Amount hidden. Your role does not include access to finance amounts.";

/** Formats an amount that may be masked: `$1,234.50`, "Hidden", or "—" when absent. */
export function maskedAmountText(
  amountMinor: bigint | number | string | null | undefined,
  currency: Currency = "USD",
  masked?: boolean,
): string {
  if (masked) return MASKED_AMOUNT_LABEL;
  if (amountMinor === null || amountMinor === undefined || amountMinor === "") return "—";
  return formatMoney({ amountMinor: BigInt(amountMinor), currency });
}

/* ----------------------------------------------------------- Case timelines */
export type CaseEntity = "dispute" | "ticket";

/** DisputeEventKind (ADR-011 item 8). */
export const DISPUTE_EVENT_KINDS = [
  "status_changed",
  "assigned",
  "priority_changed",
  "info_requested",
  "evidence_added",
  "message_posted",
  "refund_recorded",
  "internal_note",
  "escalated",
] as const;

/** TicketEventKind (ADR-011 item 8). */
export const TICKET_EVENT_KINDS = [
  "status_changed",
  "assigned",
  "priority_changed",
  "replied",
  "merged",
  "linked",
  "sla_at_risk",
  "sla_breached",
  "first_response_breached",
  "internal_note",
  "escalated",
  "escalation_closed",
] as const;

export interface CaseEventLike {
  kind: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  /**
   * Optional display details: `assigneeName`, `priority`, `party` ("buyer" | "supplier"), `decision`, `target`
   * (escalation team), `mergedInto`, `linkedId`, `fileName`, `amountText` (already formatted / masked).
   */
  metadata?: Record<string, unknown> | null;
}

const metaStr = (e: CaseEventLike, k: string) => {
  const v = e.metadata?.[k];
  return typeof v === "string" && v ? v : null;
};
const PARTY: Record<string, string> = { buyer: "the buyer", supplier: "the supplier" };

/** Verb-first title of a dispute timeline row. Unknown kinds fall back to the humanised kind. */
export function describeDisputeEvent(e: CaseEventLike): string {
  switch (e.kind) {
    case "status_changed": {
      const to = e.toStatus;
      if (!e.fromStatus && to === "open") return "Dispute opened";
      if (e.fromStatus === "resolved" && to === "investigating")
        return "Appeal received, back to Investigating";
      if (e.fromStatus === "waiting_info" && to === "investigating")
        return "Information received, back to Investigating";
      switch (to) {
        case "investigating":
          return "Investigation started";
        case "waiting_info":
          return "Waiting for information";
        case "resolved": {
          const d = metaStr(e, "decision");
          return d ? `Resolved: ${DISPUTE_DECISION_LABELS[d] ?? humanise(d)}` : "Dispute resolved";
        }
        case "closed":
          return "Dispute closed";
        default:
          return `Status changed to ${getStatus("dispute", to ?? "").label}`;
      }
    }
    case "assigned": {
      const n = metaStr(e, "assigneeName");
      return n ? `Assigned to ${n}` : "Case assigned";
    }
    case "priority_changed": {
      const p = metaStr(e, "priority");
      return p ? `Priority changed to ${humanise(p)}` : "Priority changed";
    }
    case "info_requested": {
      const p = metaStr(e, "party");
      return p && PARTY[p] ? `Information requested from ${PARTY[p]}` : "Information requested";
    }
    case "evidence_added": {
      const f = metaStr(e, "fileName");
      return f ? `Evidence added: ${f}` : "Evidence added";
    }
    case "message_posted":
      return "Message posted";
    case "refund_recorded": {
      const a = metaStr(e, "amountText");
      return a ? `Refund recorded: ${a}` : "Refund recorded";
    }
    case "internal_note":
      return "Internal note added";
    case "escalated":
      return "Case escalated";
    default:
      return humanise(e.kind);
  }
}

/** Verb-first title of a ticket timeline row. */
export function describeTicketEvent(e: CaseEventLike): string {
  switch (e.kind) {
    case "status_changed": {
      const to = e.toStatus;
      if (!e.fromStatus && to === "open") return "Ticket created";
      if ((e.fromStatus === "resolved" || e.fromStatus === "closed") && to === "assigned")
        return "Ticket reopened";
      if (e.fromStatus === "pending" && to === "assigned")
        return "Customer replied, back to Assigned";
      switch (to) {
        case "assigned":
          return "Ticket assigned";
        case "pending":
          return "Set to Pending, waiting on the customer";
        case "resolved":
          return "Ticket resolved";
        case "closed":
          return "Ticket closed";
        default:
          return `Status changed to ${getStatus("ticket", to ?? "").label}`;
      }
    }
    case "assigned": {
      const n = metaStr(e, "assigneeName");
      return n ? `Assigned to ${n}` : "Assignee changed";
    }
    case "priority_changed": {
      const p = metaStr(e, "priority");
      return p ? `Priority changed to ${ticketPriorityLabel(p)}` : "Priority changed";
    }
    case "replied":
      return "Reply sent to the customer";
    case "merged": {
      const t = metaStr(e, "mergedInto");
      return t ? `Merged into ${t}` : "Ticket merged";
    }
    case "linked": {
      const t = metaStr(e, "linkedId");
      return t ? `Linked to ${t}` : "Related record linked";
    }
    case "sla_at_risk":
      return "SLA at risk";
    case "sla_breached":
      return "Resolution SLA breached";
    case "first_response_breached":
      return "First response SLA breached";
    case "internal_note":
      return "Internal note added";
    case "escalated": {
      const t = metaStr(e, "target");
      return t ? `Escalated to ${ESCALATION_TARGET_LABELS[t] ?? humanise(t)}` : "Ticket escalated";
    }
    case "escalation_closed":
      return "Escalation closed";
    default:
      return humanise(e.kind);
  }
}

export function describeCaseEvent(entity: CaseEntity, e: CaseEventLike): string {
  return entity === "dispute" ? describeDisputeEvent(e) : describeTicketEvent(e);
}

/* ----------------------------------------------------------- Case threads */
export type CaseParty = "buyer" | "supplier" | "staff" | "system";

/** Visible party tag in the 3-way thread (BR-DSP-07). Staff speak as "Tenzen". */
export const CASE_PARTY_LABELS: Record<CaseParty, string> = {
  buyer: "Buyer",
  supplier: "Supplier",
  staff: "Tenzen",
  system: "Automatic",
};

/** Internal note label in staff case threads (BR-DSP-07, BR-TKT-08). */
export const CASE_INTERNAL_NOTE_LABEL = "Internal note — staff only, never shown to the parties";

/* ---------------------------------------------------- Notification filters */
/** Notification type filter labels (NotificationCategory; 05 §13 names). */
export const NOTIFICATION_TYPE_LABELS: Record<NotificationCategory, string> = {
  account: "Account",
  verification: "Verification",
  products: "Products",
  inquiries: "Inquiries",
  rfqs: "RFQs",
  quotations: "Quotations",
  orders: "Orders",
  shipments: "Shipments",
  payments: "Payments",
  disputes: "Disputes",
  tickets: "Support",
  system: "System",
};

/** 05 §13 supplier notification center filter: Verification · Products · Inquiries · RFQs · Orders · Shipments · Payments. */
export const SUPPLIER_NOTIFICATION_TYPES = [
  "verification",
  "products",
  "inquiries",
  "rfqs",
  "orders",
  "shipments",
  "payments",
] as const satisfies readonly NotificationCategory[];

/** Every category, in contract order. */
export const ALL_NOTIFICATION_TYPES: readonly NotificationCategory[] = NOTIFICATION_CATEGORIES;

/* -------------------------------------------------------------- Knowledge base */
export const KB_ARTICLE_STATUS_DEFS: Record<string, { label: string; tone: StatusTone }> = {
  draft: { label: "Draft", tone: "neutral" },
  published: { label: "Published", tone: "success" },
  archived: { label: "Archived", tone: "neutral" },
};

/* -------------------------------------------------------------------- utils */
function humanise(s: string): string {
  const t = s.replace(/_/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Unknown";
}

function safeDate(v: string | Date): Date | null {
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
