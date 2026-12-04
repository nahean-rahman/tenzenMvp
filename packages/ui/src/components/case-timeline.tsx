"use client";
import { describeCaseEvent, type CaseEntity, type CaseEventLike } from "../lib/cases";
import {
  ActivityTimeline,
  type ActivityEvent,
  type ActivityTimelineProps,
} from "./activity-timeline";

/** = `dispute_events` / `ticket_events` row (ADR-011 item 8, shaped like OrderEvent). */
export interface CaseEvent extends CaseEventLike {
  id: string;
  actor: ActivityEvent["actor"];
  note?: string | null;
  visibility?: "parties" | "staff";
  occurredAt: string;
  /** Override the generated title. */
  title?: string;
}

export interface CaseTimelineProps extends Omit<
  ActivityTimelineProps,
  "events" | "emptyTitle" | "emptyDescription"
> {
  /** Which machine the events belong to (titles differ). */
  entity: CaseEntity;
  /** Newest first. */
  events: readonly CaseEvent[];
  emptyTitle?: string;
  emptyDescription?: string;
}

/**
 * Dispute and ticket activity (06 §12 timeline, 07 "Activity timeline": created, assigned, status changes, SLA
 * events, escalations). Reuses `ActivityTimeline` (labelled `<ol>`, actor and time as text, "Staff only" tag with
 * `showVisibility`, polite "1 new activity") with verb-first titles from `describeDisputeEvent` /
 * `describeTicketEvent`. Staff-only rows must not reach party views (server filters by `visibility`).
 */
export function CaseTimeline({
  entity,
  events,
  emptyTitle = "No activity yet",
  emptyDescription,
  ...rest
}: CaseTimelineProps) {
  const mapped: ActivityEvent[] = events.map((e) => ({
    ...e,
    title: e.title ?? describeCaseEvent(entity, e),
  }));
  return (
    <ActivityTimeline
      {...rest}
      events={mapped}
      emptyTitle={emptyTitle}
      emptyDescription={
        emptyDescription ??
        (entity === "dispute"
          ? "Changes to this dispute will appear here."
          : "Changes to this ticket will appear here.")
      }
    />
  );
}
