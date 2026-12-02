"use client";
import {
  CircleDot,
  FileText,
  Flag,
  MessageSquareText,
  PackageCheck,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../cn";
import { formatMessageTime } from "../lib/messaging";
import { describeOrderEvent, orderEventGroup, type OrderEventLike } from "../lib/orders";
import { Button } from "./button";
import { LoadingRegion, Skeleton, SkeletonText } from "./skeleton";
import { EmptyState, ErrorState } from "./states";

/** = OrderEvent (CTO D8) with the fields the timeline shows. */
export interface ActivityEvent extends OrderEventLike {
  id: string;
  actor: {
    kind: "buyer" | "supplier" | "staff" | "system";
    name: string;
    companyName?: string | null;
    role?: string | null;
  };
  note?: string | null;
  visibility?: "parties" | "staff";
  occurredAt: string;
  /** Override the generated title (e.g. a screen-specific wording). */
  title?: string;
}

export interface ActivityTimelineProps {
  events: readonly ActivityEvent[];
  /** Accessible name, e.g. "Order activity". */
  label: string;
  /** Staff views: mark staff-only rows with a visible "Staff only" tag. */
  showVisibility?: boolean;
  /** Time zone for times (default UTC so server and client agree). */
  timeZone?: string;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  className?: string;
}

const ICONS: Record<ReturnType<typeof orderEventGroup>, LucideIcon> = {
  status: CircleDot,
  shipment: Truck,
  document: FileText,
  note: MessageSquareText,
  delivery: PackageCheck,
  staff: Flag,
  other: CircleDot,
};

const ACTOR_KIND: Record<ActivityEvent["actor"]["kind"], string> = {
  buyer: "Buyer",
  supplier: "Supplier",
  staff: "Tenzen",
  system: "Automatic",
};

/**
 * Order activity (04 §11, 06 §9: events with actor; WF-026, WF-050, WF-069). Pass events newest first. Each row is
 * a list item with a verb-first title, the actor (name, company, role) and the time as text; reasons and notes are
 * plain text. Rows that arrive after the first render are announced in a polite status ("1 new activity").
 */
export function ActivityTimeline({
  events,
  label,
  showVisibility,
  timeZone = "UTC",
  loading,
  error,
  onRetry,
  emptyTitle = "No activity yet",
  emptyDescription = "Changes to this order will appear here.",
  hasMore,
  onLoadMore,
  loadingMore,
  className,
}: ActivityTimelineProps) {
  const announce = useNewEventAnnouncement(events);
  if (loading) {
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div className="flex flex-col gap-5" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-3">
              <Skeleton className="size-8 shrink-0 rounded-pill" />
              <SkeletonText lines={2} className="flex-1" />
            </div>
          ))}
        </div>
      </LoadingRegion>
    );
  }
  if (error) {
    return (
      <ErrorState
        title={`${label} could not load`}
        message={error}
        headingLevel={3}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  }
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
      {events.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} headingLevel={3} />
      ) : (
        <ol aria-label={label} className="m-0 flex list-none flex-col p-0" data-activity="">
          {events.map((e, i) => {
            const Icon = ICONS[orderEventGroup(e.kind)];
            const staffOnly = e.visibility === "staff";
            const last = i === events.length - 1;
            return (
              <li
                key={e.id}
                data-kind={e.kind}
                data-visibility={e.visibility}
                className="relative flex gap-3 pb-5 last:pb-0"
              >
                {!last ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-9 -bottom-0 left-[15px] w-0.5 bg-line"
                  />
                ) : null}
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-pill border",
                    staffOnly
                      ? "border-dashed border-ink-subtle bg-surface text-ink"
                      : "border-line-strong bg-surface-raised text-ink",
                  )}
                >
                  <Icon size={16} />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="t-body-strong text-ink [overflow-wrap:anywhere]">
                      {e.title ?? describeOrderEvent(e)}
                    </p>
                    {showVisibility && staffOnly ? (
                      <span className="t-mono-caps rounded-sm bg-neutral-100 px-1.5 text-ink-muted uppercase">
                        Staff only
                      </span>
                    ) : null}
                  </div>
                  <p className="t-small text-ink-muted [overflow-wrap:anywhere]">
                    <span className="sr-only">By </span>
                    <span className="text-ink">{e.actor.name}</span>
                    {e.actor.companyName ? <>, {e.actor.companyName}</> : null}
                    {e.actor.role || e.actor.kind !== "system" ? (
                      <> ({e.actor.role ?? ACTOR_KIND[e.actor.kind]})</>
                    ) : null}
                    <span aria-hidden="true"> · </span>
                    <span className="sr-only">, on </span>
                    <time dateTime={e.occurredAt}>{formatMessageTime(e.occurredAt, timeZone)}</time>
                  </p>
                  {e.note ? (
                    <p className="t-body mt-1 rounded-md border-l-2 border-ink-subtle bg-surface px-3 py-2 text-ink whitespace-pre-line [overflow-wrap:anywhere]">
                      <span className="sr-only">Note: </span>
                      {e.note}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {hasMore && onLoadMore ? (
        <Button variant="outline" onClick={onLoadMore} loading={loadingMore} className="self-start">
          Show Earlier Activity
        </Button>
      ) : null}
    </div>
  );
}

/** Announces events added at the top after the first render (newest first), not older pages appended below. */
function useNewEventAnnouncement(events: readonly { id: string }[]): string {
  const seen = useRef<Set<string> | null>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(events.map((e) => e.id));
      return;
    }
    const known = seen.current;
    let fresh = 0;
    for (const e of events) {
      if (known.has(e.id)) break;
      fresh += 1;
    }
    for (const e of events) known.add(e.id);
    if (fresh > 0) setText(`${fresh} new ${fresh === 1 ? "activity" : "activities"}`);
  }, [events]);
  return text;
}
