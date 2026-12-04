"use client";
import {
  ChevronDown,
  ChevronsUp,
  ChevronUp,
  CircleCheck,
  CirclePause,
  Clock,
  Equal,
  OctagonAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../cn";
import {
  SLA_STATE_DEFS,
  slaSentence,
  slaTimeText,
  TICKET_PRIORITY_DEFS,
  ticketPriorityLabel,
  type SlaState,
  type TicketPriority,
} from "../lib/cases";
import { Badge, StatusBadge, type StatusBadgeProps } from "./badge";
import { useNow } from "./validity";

type DomainBadgeProps = Omit<StatusBadgeProps, "domain">;

/** Dispute status (CLAUDE.md: Open → Investigating → Waiting for Information → Resolved → Closed). */
export const DisputeStatusBadge = (p: DomainBadgeProps) => <StatusBadge domain="dispute" {...p} />;

/** Ticket status (CLAUDE.md: Open → Assigned → Pending → Resolved → Closed). */
export const TicketStatusBadge = (p: DomainBadgeProps) => <StatusBadge domain="ticket" {...p} />;

/* --------------------------------------------------------- TicketPriorityBadge */
const PRIORITY_ICON: Record<TicketPriority, LucideIcon> = {
  urgent: ChevronsUp,
  high: ChevronUp,
  medium: Equal,
  low: ChevronDown,
};

export interface TicketPriorityBadgeProps {
  /** TicketPriority: `urgent` | `high` | `medium` | `low`. */
  priority: string;
  className?: string;
}

/**
 * Ticket priority (07 Priority & SLA). The word is always shown; an arrow shape (two up, up, level, down) and the
 * tone only support it. Urgent uses the error tone, High caution; Medium and Low stay neutral so the list does not
 * shout.
 */
export function TicketPriorityBadge({ priority, className }: TicketPriorityBadgeProps) {
  const def = TICKET_PRIORITY_DEFS[priority as TicketPriority];
  const Icon = PRIORITY_ICON[priority as TicketPriority] ?? Equal;
  return (
    <Badge
      tone={def?.tone ?? "neutral"}
      icon={<Icon size={12} />}
      data-priority={priority}
      className={className}
    >
      <span className="sr-only">Priority: </span>
      {ticketPriorityLabel(priority)}
    </Badge>
  );
}

/* ---------------------------------------------------------------- SlaIndicator */
const SLA_ICON: Record<SlaState, LucideIcon> = {
  on_track: Clock,
  at_risk: TriangleAlert,
  breached: OctagonAlert,
  paused: CirclePause,
  met: CircleCheck,
};

export interface SlaIndicatorProps {
  /**
   * From the server / shared `slaState(ticket, at)` (ADR-011 item 8, BR-TKT-03): `on_track`, `at_risk` (≤ 25 % of
   * the target left), `breached`, `paused` (status Pending), or `met` (resolved inside the target).
   */
  state: SlaState;
  /** The due time the state refers to (`resolutionDueAt` or `firstResponseDueAt`). Adds "2h 10m left" / "3h over". */
  dueAt?: string | Date | null;
  /** Which target; changes only the screen-reader sentence. Default resolution. */
  kind?: "resolution" | "first_response";
  /** Fixed clock for tests and server renders. Without it the time re-renders at most once a minute when `live`. */
  now?: Date | number;
  /** Tick the remaining time (default true). The *state* still comes from the server on the next fetch. */
  live?: boolean;
  /** `chip` (lists, header) or `text` (plain word + time, dense tables). */
  variant?: "chip" | "text";
  className?: string;
}

/**
 * SLA indicator (BR-TKT-03; WF-077, WF-078, WF-079, WF-081): "On track · 5h 40m left", "At risk · 1h 10m left",
 * "Breached · 2h over", "Paused", "Met". Never colour-only: word + icon shape (clock, triangle, octagon, pause,
 * check); the full sentence with the due date is screen-reader text. Not a live region (it would announce every
 * minute); screens announce state changes they cause.
 */
export function SlaIndicator({
  state,
  dueAt,
  kind = "resolution",
  now: fixedNow,
  live = true,
  variant = "chip",
  className,
}: SlaIndicatorProps) {
  const def = SLA_STATE_DEFS[state] ?? SLA_STATE_DEFS.on_track;
  const Icon = SLA_ICON[state] ?? Clock;
  const hasClock = !!dueAt && state !== "paused" && state !== "met";
  const now = useNow(fixedNow, dueAt ?? "", live && hasClock);
  const time = slaTimeText(state, dueAt, now);
  const sentence = slaSentence(state, { kind, dueAt: dueAt ?? null, now });
  const visible = (
    <span aria-hidden="true" className="inline-flex items-center gap-1">
      {def.label}
      {time ? (
        <>
          <span>·</span>
          <span className="font-normal tabular-nums">{time}</span>
        </>
      ) : null}
    </span>
  );
  if (variant === "text") {
    const textTone =
      state === "breached"
        ? "text-error-strong"
        : state === "at_risk"
          ? "text-caution"
          : state === "on_track" || state === "met"
            ? "text-success-strong"
            : "text-ink-muted";
    return (
      <span
        data-sla={state}
        className={cn(
          "t-small inline-flex items-center gap-1 font-semibold whitespace-nowrap",
          textTone,
          className,
        )}
      >
        <Icon aria-hidden="true" size={14} />
        {visible}
        <span className="sr-only">{sentence}</span>
      </span>
    );
  }
  return (
    <Badge tone={def.tone} icon={<Icon size={12} />} data-sla={state} className={className}>
      {visible}
      <span className="sr-only">{sentence}</span>
    </Badge>
  );
}
