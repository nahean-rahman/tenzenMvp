import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import type { StatusDomain } from "../status";
import { StatusBadge } from "./badge";
import { DateText } from "./misc";
import { LoadingRegion, Skeleton, SkeletonText } from "./skeleton";
import { EmptyState, ErrorState } from "./states";

export interface TimelineEntry {
  id: string;
  /** What happened, verb first: "Submitted for review", "Approved by Moderation". */
  action: string;
  /** Who did it: a person, team or "System". Omit only when the actor is genuinely unknown. */
  actor?: string;
  /** Actor role, e.g. "Verification team", "Supplier owner". */
  actorRole?: string;
  /** When it happened (ISO string or Date). Rendered as `24 Nov 2026` in a <time>. */
  at: Date | string;
  /** Free-text note or reason (e.g. a rejection reason). Plain text: never injected as HTML. */
  note?: string;
  /** Optional resulting status badge. */
  status?: { domain: StatusDomain; value: string };
  /** Marks the entry that reflects the record's current state (WF-034 "Current"). */
  current?: boolean;
}

export interface StatusTimelineProps {
  entries: readonly TimelineEntry[];
  /** Accessible name of the list, e.g. "Status history" (required: pages often show more than one list). */
  label: string;
  loading?: boolean;
  /** Load failure message. With `onRetry` the error state offers "Try Again". */
  error?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  className?: string;
}

/**
 * Audit / status history (WF-034, WF-039, WF-062, WF-086, WF-088). An ordered list in the order given (pass entries
 * oldest first for a lifecycle, newest first for an audit trail). Every entry carries actor, action and date as TEXT;
 * the dot and connector are decorative. The current entry gets a visible "Current" tag and aria-current.
 */
export function StatusTimeline({
  entries,
  label,
  loading,
  error,
  onRetry,
  emptyTitle = "No history yet",
  emptyDescription = "Changes to this record will appear here.",
  className,
}: StatusTimelineProps) {
  if (loading) {
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div className="flex flex-col gap-5" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-3">
              <Skeleton className="size-6 shrink-0 rounded-pill" />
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
  if (entries.length === 0) {
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
        headingLevel={3}
        {...(className ? { className } : {})}
      />
    );
  }
  return (
    <ol
      aria-label={label}
      className={cn("m-0 flex list-none flex-col p-0", className)}
      data-timeline=""
    >
      {entries.map((e, i) => {
        const last = i === entries.length - 1;
        return (
          <li
            key={e.id}
            aria-current={e.current ? "true" : undefined}
            className="relative flex gap-3 pb-5 last:pb-0"
          >
            {!last ? (
              <span
                aria-hidden="true"
                className="absolute top-7 -bottom-1 left-[11px] w-0.5 bg-line-strong"
              />
            ) : null}
            <span
              aria-hidden="true"
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-pill border-2",
                e.current
                  ? "border-brand-orange bg-surface-raised"
                  : "border-ink-subtle bg-surface-raised text-ink",
              )}
            >
              {e.current ? (
                <span className="size-2 rounded-pill bg-brand-orange" />
              ) : (
                <Check size={12} strokeWidth={3} />
              )}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="t-body-strong text-ink">{e.action}</p>
                {e.status ? <StatusBadge domain={e.status.domain} status={e.status.value} /> : null}
                {e.current ? (
                  // UX-31: orange badges mean "needs action" (spec 02 orange budget); "Current" is a neutral fact.
                  <span className="t-mono-caps rounded-sm bg-slate-teal-100 px-1.5 text-slate-teal-700 uppercase">
                    Current
                  </span>
                ) : null}
              </div>
              <p className="t-small text-ink-muted">
                {e.actor ? (
                  <>
                    <span className="sr-only">By </span>
                    <span className="text-ink">{e.actor}</span>
                    {e.actorRole ? <> ({e.actorRole})</> : null}
                    <span aria-hidden="true"> · </span>
                    <span className="sr-only">, on </span>
                  </>
                ) : (
                  <span className="sr-only">On </span>
                )}
                <DateText value={e.at} />
              </p>
              {e.note ? <TimelineNote>{e.note}</TimelineNote> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function TimelineNote({ children }: { children: ReactNode }) {
  return (
    <p className="t-body mt-1 rounded-md border-l-2 border-ink-subtle bg-surface px-3 py-2 text-ink whitespace-pre-line">
      <span className="sr-only">Note: </span>
      {children}
    </p>
  );
}
