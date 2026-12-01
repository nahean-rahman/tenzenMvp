"use client";
import { Clock, FileQuestion, Inbox, UserRound } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "../cn";
import { formatInboxTime, replyDueState, type ResponseTiming } from "../lib/messaging";
import type { VerificationLevel } from "../status";
import { Badge, StatusBadge, VerificationBadge } from "./badge";
import { Button } from "./button";
import { DefaultLink, type LinkComponent } from "./link";
import { Avatar } from "./misc";
import { SkeletonAvatar, Skeleton } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { focusRing } from "./ui-classes";

/**
 * One inquiry row. Field names follow BuyerInquirySummary / SupplierInquirySummary; the screen only maps the other
 * party into `counterparty` (buyer: `supplier`; supplier: `buyer.companyName` + `buyer.country`).
 */
export interface InboxItem {
  id: string;
  status: string;
  counterparty: {
    name: string;
    logoUrl?: string | null;
    verificationLevel?: VerificationLevel | null;
  };
  product?: { name: string } | null;
  lastMessage?: { preview: string; at: string; side: "buyer" | "supplier" } | null;
  unreadCount: number;
  quoteRequested?: boolean;
  /** Supplier view: BR-INQ-11 reply window. */
  timing?: ResponseTiming | null;
  assignedTo?: { name: string } | null;
  lastMessageAt?: string | null;
  updatedAt: string;
}

export interface InboxListItemProps {
  item: InboxItem;
  href: string;
  selected?: boolean;
  /** Which side the viewer is on; the last message reads "You: …" when it was theirs. */
  viewerSide?: "buyer" | "supplier";
  /** Show the 24 h reply chip (supplier inbox, WF-044). */
  showReplyDue?: boolean;
  now: Date | number;
  timeZone?: string;
  linkComponent?: LinkComponent;
}

/**
 * Split-pane inbox row (WF-019, WF-044): avatar, other party, verification badge, product, last-message preview,
 * time, status badge, unread count in text and bold title, and for suppliers the 24 h reply chip (BR-INQ-11).
 * The whole row is one link; `selected` sets `aria-current="true"`.
 */
export function InboxListItem({
  item,
  href,
  selected,
  viewerSide,
  showReplyDue,
  now,
  timeZone = "UTC",
  linkComponent: L = DefaultLink,
}: InboxListItemProps) {
  const unread = item.unreadCount > 0;
  const at = item.lastMessage?.at ?? item.lastMessageAt ?? item.updatedAt;
  const due = showReplyDue ? replyDueState(item.timing, now) : null;
  const mine = viewerSide && item.lastMessage?.side === viewerSide;
  // A11Y-09 (M3 accessibility review): the link's name is the counterparty, the ID and the status badges; the message
  // preview and product are its description, not ~40 words of name.
  const uid = useId();
  const ids = {
    name: `${uid}-name`,
    id: `${uid}-id`,
    about: `${uid}-about`,
    preview: `${uid}-preview`,
    badges: `${uid}-badges`,
  };
  return (
    <li data-unread={unread || undefined} data-selected={selected || undefined}>
      <L
        href={href}
        {...(selected ? { "aria-current": "true" as const } : {})}
        aria-labelledby={`${ids.name} ${ids.id} ${ids.badges}`}
        aria-describedby={item.product ? `${ids.about} ${ids.preview}` : ids.preview}
        className={cn(
          "relative flex min-w-0 gap-3 border-b border-line px-4 py-3 hover:bg-surface",
          selected &&
            "bg-slate-teal-50 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-slate-teal-700",
          focusRing,
        )}
      >
        <Avatar name={item.counterparty.name} src={item.counterparty.logoUrl ?? null} size={40} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              id={ids.name}
              className={cn(
                "t-body min-w-0 flex-1 truncate text-ink",
                unread ? "font-bold" : "font-semibold",
              )}
            >
              {item.counterparty.name}
            </span>
            <time dateTime={new Date(at).toISOString()} className="t-small shrink-0 text-ink-muted">
              {formatInboxTime(at, now, timeZone)}
            </time>
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span id={ids.id} className="t-mono-id text-ink-muted">
              {item.id}
            </span>
            {item.counterparty.verificationLevel ? (
              <VerificationBadge level={item.counterparty.verificationLevel} />
            ) : null}
          </span>
          {item.product ? (
            <span id={ids.about} className="t-small truncate text-ink-muted">
              About {item.product.name}
            </span>
          ) : null}
          <span
            id={ids.preview}
            className={cn(
              "t-small line-clamp-2 break-words",
              unread ? "text-ink" : "text-ink-muted",
            )}
          >
            {item.lastMessage ? (
              <>
                {mine ? "You: " : ""}
                {item.lastMessage.preview}
              </>
            ) : (
              "No messages yet"
            )}
          </span>
          <span id={ids.badges} className="flex flex-wrap items-center gap-1.5">
            <StatusBadge domain="inquiry" status={item.status} />
            {unread ? (
              <Badge tone="action" data-testid="unread-count">
                {item.unreadCount} unread
              </Badge>
            ) : null}
            {item.quoteRequested ? (
              <Badge tone="info" icon={<FileQuestion size={12} />}>
                Quote requested
              </Badge>
            ) : null}
            {due ? (
              <Badge
                tone={
                  due.tone === "overdue" ? "error" : due.tone === "soon" ? "warning" : "neutral"
                }
                icon={<Clock size={12} />}
                data-reply-due={due.tone}
              >
                {due.short}
              </Badge>
            ) : null}
            {item.assignedTo ? (
              <span className="t-small inline-flex items-center gap-1 text-ink-muted">
                <UserRound aria-hidden="true" size={12} />
                <span className="sr-only">Assigned to</span> {item.assignedTo.name}
              </span>
            ) : null}
          </span>
        </span>
      </L>
    </li>
  );
}

export interface InboxListProps extends Omit<InboxListItemProps, "item" | "href" | "selected"> {
  items: readonly InboxItem[];
  /** Accessible name: "Inquiries". */
  label: string;
  hrefFor: (id: string) => string;
  selectedId?: string | null;
  loading?: boolean;
  error?: string | null;
  errorRef?: string;
  onRetry?: () => void;
  /** Empty state (one CTA). `filtered` text when a tab/search returned nothing. */
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  className?: string;
}

/** The left pane of the inbox: a labelled list of `InboxListItem` with loading, empty, error and "Load more". */
export function InboxList({
  items,
  label,
  hrefFor,
  selectedId,
  loading,
  error,
  errorRef,
  onRetry,
  emptyTitle = "No inquiries yet",
  emptyDescription,
  emptyAction,
  hasMore,
  onLoadMore,
  loadingMore,
  className,
  ...row
}: InboxListProps) {
  if (loading) {
    return (
      <div role="status" aria-busy="true" className={className}>
        <span className="sr-only">Loading {label.toLowerCase()}</span>
        <ul aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="flex gap-3 border-b border-line px-4 py-3">
              <SkeletonAvatar size={40} />
              <span className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-5 w-24 rounded-pill" />
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (error)
    return (
      <ErrorState
        title={`${label} couldn't load`}
        message={error}
        {...(errorRef ? { errorRef } : {})}
        {...(onRetry ? { onRetry } : {})}
        headingLevel={3}
        className={className}
      />
    );
  if (items.length === 0)
    return (
      <EmptyState
        icon={<Inbox size={24} />}
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
        headingLevel={3}
        className={className}
      />
    );
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <ul aria-label={label} className="min-w-0">
        {items.map((it) => (
          <InboxListItem
            key={it.id}
            item={it}
            href={hrefFor(it.id)}
            selected={it.id === selectedId}
            {...row}
          />
        ))}
      </ul>
      {hasMore && onLoadMore ? (
        <div className="flex justify-center p-3">
          <Button variant="outline" size="sm" loading={loadingMore} onClick={onLoadMore}>
            Load More
          </Button>
        </div>
      ) : null}
    </div>
  );
}
