"use client";
import { Inbox } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "../cn";
import { ticketCategoryLabel, type SlaState } from "../lib/cases";
import { SlaIndicator, TicketPriorityBadge } from "./case-status";
import { DefaultLink, type LinkComponent } from "./link";
import { LoadingRegion, Skeleton, SkeletonText } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { focusRing, tapTarget } from "./ui-classes";

/** An unassigned ticket in a queue column (TKT-02 row fields the board shows). */
export interface QueueTicket {
  id: string;
  subject: string;
  priority: string;
  href: string;
  requester?: { name: string; kind: "buyer" | "supplier" | "staff" } | null;
  sla?: { state: SlaState; dueAt?: string | null } | null;
}

/** Category group: unassigned tickets of one TicketCategory (WF-080 with FF_TICKET_AUTO_ROUTING off, B-30). */
export interface QueueGroup {
  category: string;
  /** Override the label (default: spec 07 category name). */
  label?: string;
  /** Total unassigned in the category (may be larger than `tickets.length` when the list is capped). */
  count: number;
  tickets: readonly QueueTicket[];
  /** "View all" link when capped. */
  href?: string;
}

/** Open load per agent (07 / WF-080 "agent load"). No capacity limit while FF_TICKET_AUTO_ROUTING is off. */
export interface AgentLoad {
  id: string;
  name: string;
  openCount: number;
  /** Max tickets per agent: only with FF_TICKET_AUTO_ROUTING (proposed, F-SUPP-05). Omit when off. */
  capacity?: number | null;
}

export interface QueueBoardProps {
  groups: readonly QueueGroup[];
  agents: readonly AgentLoad[];
  /** Per-ticket assign control (screen-owned: Select + Assign, `support.tickets.manage`). */
  renderTicketAction?: (t: QueueTicket) => ReactNode;
  /** Bulk-assign bar or other toolbar above the columns. */
  toolbar?: ReactNode;
  linkComponent?: LinkComponent;
  /** Fixed clock for the SLA indicators (tests, server render). */
  now?: Date | number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  headingLevel?: 2 | 3;
  className?: string;
}

const REQUESTER_KIND = { buyer: "Buyer", supplier: "Supplier", staff: "Staff" } as const;

/**
 * Queue management board (WF-080, 07): unassigned tickets grouped by category, each column a labelled section with
 * its count, and the open load per agent as text ("12 open") with a decorative bar. Columns size on the board's
 * own width: 1 column, 2 from 672 px, 3 from 1024 px; the agent panel stacks under them below 1024 px. Routing
 * rules and "Auto-assign Now" are FF_TICKET_AUTO_ROUTING (off) and are not part of this component.
 */
export function QueueBoard({
  groups,
  agents,
  renderTicketAction,
  toolbar,
  linkComponent: Link = DefaultLink,
  now,
  loading,
  error,
  onRetry,
  headingLevel = 2,
  className,
}: QueueBoardProps) {
  const uid = useId();
  const H = `h${headingLevel}` as "h2" | "h3";
  const Sub = `h${headingLevel + 1}` as "h3" | "h4";
  if (loading)
    return (
      <LoadingRegion label="Loading queues" className={className}>
        <div aria-hidden="true" className="grid gap-4 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-3 rounded-lg border border-line p-4">
              <Skeleton className="h-5 w-32" />
              <SkeletonText lines={3} />
            </div>
          ))}
        </div>
      </LoadingRegion>
    );
  if (error)
    return (
      <ErrorState
        title="Queues couldn't load"
        message={error}
        headingLevel={headingLevel}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  const total = groups.reduce((n, g) => n + g.count, 0);
  const maxLoad = Math.max(1, ...agents.map((a) => a.capacity ?? a.openCount));
  return (
    <div className={cn("@container flex min-w-0 flex-col gap-4", className)} data-queue-board="">
      {toolbar}
      <div className="grid min-w-0 gap-4 @5xl:grid-cols-[minmax(0,1fr)_18rem]">
        <section aria-labelledby={`${uid}-unassigned`} className="flex min-w-0 flex-col gap-3">
          <H id={`${uid}-unassigned`} className="t-h3 text-ink">
            Unassigned by category <span className="font-normal text-ink-muted">({total})</span>
          </H>
          {total === 0 ? (
            <EmptyState
              icon={<Inbox size={24} />}
              title="No unassigned tickets"
              description="No tickets in this view. Nice work."
              headingLevel={(headingLevel + 1) as 3 | 4}
            />
          ) : (
            <div className="grid min-w-0 grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3">
              {groups
                .filter((g) => g.count > 0)
                .map((g) => {
                  const label = g.label ?? ticketCategoryLabel(g.category);
                  const hid = `${uid}-${g.category}`;
                  return (
                    <section
                      key={g.category}
                      aria-labelledby={hid}
                      data-category={g.category}
                      className="flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-surface-raised p-3"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <Sub id={hid} className="t-body-strong text-ink">
                          {label}
                        </Sub>
                        <span className="t-small text-ink-muted">{g.count} unassigned</span>
                      </div>
                      <ul className="m-0 flex list-none flex-col gap-2 p-0">
                        {g.tickets.map((t) => (
                          <li
                            key={t.id}
                            className="flex min-w-0 flex-col gap-1.5 rounded-md border border-line bg-surface p-2"
                          >
                            <Link
                              href={t.href}
                              className={cn(
                                "t-small flex min-w-0 flex-col justify-center rounded-sm text-ink hover:underline max-md:min-h-11",
                                focusRing,
                              )}
                            >
                              <span className="t-mono-id">{t.id}</span>
                              <span className="font-semibold [overflow-wrap:anywhere]">
                                {t.subject}
                              </span>
                            </Link>
                            {t.requester ? (
                              <span className="t-small text-ink-muted [overflow-wrap:anywhere]">
                                {t.requester.name} · {REQUESTER_KIND[t.requester.kind]}
                              </span>
                            ) : null}
                            <span className="flex flex-wrap items-center gap-1.5">
                              <TicketPriorityBadge priority={t.priority} />
                              {t.sla ? (
                                <SlaIndicator
                                  state={t.sla.state}
                                  dueAt={t.sla.dueAt ?? null}
                                  {...(now !== undefined ? { now } : {})}
                                />
                              ) : null}
                            </span>
                            {renderTicketAction ? <div>{renderTicketAction(t)}</div> : null}
                          </li>
                        ))}
                      </ul>
                      {g.href && g.count > g.tickets.length ? (
                        <Link
                          href={g.href}
                          className={cn(
                            "t-small self-start rounded-sm font-semibold text-ink underline",
                            tapTarget,
                            focusRing,
                          )}
                        >
                          View all {g.count} {label} tickets
                        </Link>
                      ) : null}
                    </section>
                  );
                })}
            </div>
          )}
        </section>
        <section aria-labelledby={`${uid}-agents`} className="flex min-w-0 flex-col gap-3">
          <H id={`${uid}-agents`} className="t-h3 text-ink">
            Agent load
          </H>
          {agents.length === 0 ? (
            <p className="t-small text-ink-muted">No support agents yet.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 rounded-lg border border-line bg-surface-raised p-3">
              {agents.map((a) => (
                <li key={a.id} className="flex flex-col gap-1" data-agent={a.id}>
                  <span className="t-small flex flex-wrap justify-between gap-2 text-ink">
                    <span className="font-semibold [overflow-wrap:anywhere]">{a.name}</span>
                    <span className="tabular-nums">
                      {a.capacity ? `${a.openCount} of ${a.capacity} open` : `${a.openCount} open`}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-2 overflow-hidden rounded-sm bg-neutral-100"
                  >
                    <span
                      className="block h-full rounded-sm bg-slate-teal-700"
                      style={{ width: `${Math.min(100, (a.openCount / maxLoad) * 100)}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
