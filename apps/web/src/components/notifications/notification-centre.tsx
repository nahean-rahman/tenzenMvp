"use client";
import { BellOff, Settings } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate, type NotificationCategory } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  EmptyState,
  ErrorState,
  InlineAlert,
  LoadingRegion,
  NotificationTypeFilter,
  SegmentedControl,
  SkeletonText,
  cn,
  useToast,
  type NotificationTypeValue,
} from "@tenzen/ui";
import Link from "@/components/link";
import { safeInternalPath, timeAgo } from "@/components/shell/format";
import type { WorkspaceKind } from "@/components/shell/types";
import { SessionExpired } from "@/components/supplier/states";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type AppNotification,
} from "./api";
import { IMPERSONATION_READ_ONLY_TEXT, isImpersonationReadOnly, isSessionExpired, type ApiFailure } from "./http";

const PAGE = 20;

type ListState =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; items: AppNotification[]; nextCursor: string | null; unreadCount: number; more: boolean };

export interface NotificationCentreProps {
  workspace: Extract<WorkspaceKind, "buyer" | "supplier">;
  /** 05 §13 types offered after "All". */
  types: readonly NotificationCategory[];
  /** Dashboard of the workspace (breadcrumb). */
  homeHref: string;
  /** The notification settings page of the workspace. */
  settingsHref: string;
  /** Staff "view as" session (BR-IMP-02): marking as read is a write, so it is not offered. */
  readOnly?: boolean;
}

/** "14:31" UTC, shown after the `24 Nov 2026` date for older rows. */
function timeOfDay(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

/**
 * Notification centre (F-NOT-01; WF-114 as a page, WF-055 supplier; M5 scope §9 D10). NTF-01 lists the caller's own
 * notifications for this workspace, newest first, with the 05 §13 type filter and an unread switch; NTF-03 marks one
 * read when it is opened (or with its own button), NTF-04 marks all read. Deep links follow BR-GEN-15 and only ever
 * navigate inside the site. Read state is not audited (BR-GEN-21 as implemented).
 */
export function NotificationCentre({ workspace, types, homeHref, settingsHref, readOnly = false }: NotificationCentreProps) {
  const router = useRouter();
  const toast = useToast();
  const [type, setType] = useState<NotificationTypeValue>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [tick, setTick] = useState(0);
  const [entry, setEntry] = useState<{ key: string; list: ListState } | null>(null);
  const [marking, setMarking] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const seq = useRef(0);
  const next = workspace === "buyer" ? "/buyer/notifications" : "/supplier/notifications";
  const typeParam = type === "all" ? null : type;

  const key = `${typeParam ?? "all"}|${unreadOnly ? "unread" : "all"}|${tick}`;
  const list: ListState = entry && entry.key === key ? entry.list : { state: "loading" };
  const setList = useCallback(
    (f: (l: ListState) => ListState) => setEntry((e) => (e && e.key === key ? { key, list: f(e.list) } : e)),
    [key],
  );
  const reload = () => setTick((t) => t + 1);

  // First page whenever the filter changes (or Try Again / Mark All as Read bumps `tick`).
  useEffect(() => {
    const n = ++seq.current;
    void listNotifications({ workspace, type: typeParam, unread: unreadOnly, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      setEntry({
        key,
        list: r.ok
          ? { state: "ready", items: r.data.items, nextCursor: r.data.nextCursor, unreadCount: r.data.unreadCount, more: false }
          : { state: "error", failure: r },
      });
    });
  }, [key, workspace, typeParam, unreadOnly]);

  const loadMore = async (cursor: string) => {
    const n = ++seq.current;
    setList((l) => (l.state === "ready" ? { ...l, more: true } : l));
    const r = await listNotifications({ workspace, type: typeParam, unread: unreadOnly, cursor, limit: PAGE });
    if (n !== seq.current) return;
    if (!r.ok) {
      setList((l) => (l.state === "ready" ? { ...l, more: false } : l));
      setActionError("We couldn't load more notifications. Try again in a moment.");
      return;
    }
    setList((l) =>
      l.state === "ready"
        ? { ...l, items: [...l.items, ...r.data.items], nextCursor: r.data.nextCursor, unreadCount: r.data.unreadCount, more: false }
        : l,
    );
  };

  const markOne = async (n: AppNotification) => {
    if (n.readAt || readOnly) return;
    const r = await markNotificationRead(n.id);
    if (r.ok) {
      setList((l) =>
        l.state === "ready"
          ? {
              ...l,
              items: unreadOnly ? l.items.filter((x) => x.id !== n.id) : l.items.map((x) => (x.id === n.id ? r.data : x)),
              unreadCount: Math.max(0, l.unreadCount - 1),
            }
          : l,
      );
    } else if (isSessionExpired(r)) {
      setList(() => ({ state: "error", failure: r }));
    } else {
      setActionError(
        isImpersonationReadOnly(r) ? IMPERSONATION_READ_ONLY_TEXT : "We couldn't mark this notification as read. Try again.",
      );
    }
  };

  const open = (n: AppNotification) => {
    // Fire and forget: navigation must not wait on the read receipt.
    void markOne(n);
    router.push(safeInternalPath(n.link, next));
  };

  const readAll = async () => {
    setActionError(null);
    setMarking(true);
    const r = await markAllNotificationsRead(workspace, typeParam);
    setMarking(false);
    if (r.ok) {
      toast.toast({
        tone: "success",
        title: r.data.updated === 1 ? "1 notification marked as read" : `${r.data.updated} notifications marked as read`,
      });
      reload();
    } else if (isSessionExpired(r)) {
      setList(() => ({ state: "error", failure: r }));
    } else {
      setActionError(
        isImpersonationReadOnly(r) ? IMPERSONATION_READ_ONLY_TEXT : "We couldn't mark your notifications as read. Try again.",
      );
    }
  };

  const unread = list.state === "ready" ? list.unreadCount : 0;
  const filtered = type !== "all" || unreadOnly;

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="notification-centre">
      <Breadcrumbs items={[{ label: "Dashboard", href: homeHref }, { label: "Notifications" }]} />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink">Notifications</h1>
          <p className="t-body-lg mt-1 text-ink-muted">
            {workspace === "supplier"
              ? "Updates on verification, products, inquiries, RFQs, orders, shipments and payments."
              : "Updates on your inquiries, RFQs, quotations, orders, shipments and payments."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline">
            <Link href={settingsHref} data-testid="notifications-settings-link">
              <Settings size={16} aria-hidden="true" />
              Notification Settings
            </Link>
          </Button>
          <Button
            variant="secondary"
            onClick={readAll}
            loading={marking}
            data-testid="notifications-mark-all"
            {...(readOnly
              ? { disabledReason: "Read-only view: changes are disabled" }
              : unread === 0
                ? { disabledReason: "Everything here is already read" }
                : {})}
          >
            Mark All as Read
          </Button>
        </div>
      </header>

      {readOnly ? (
        <InlineAlert tone="info" title="Read-only view">
          {IMPERSONATION_READ_ONLY_TEXT}
        </InlineAlert>
      ) : null}

      <Card className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 @3xl:flex-row @3xl:items-center @3xl:justify-between">
          <NotificationTypeFilter
            value={type}
            onValueChange={(v) => {
              setActionError(null);
              setType(v);
            }}
            types={types}
            {...(type === "all" && unread ? { unreadCounts: { all: unread } } : {})}
            className="min-w-0"
          />
          <SegmentedControl
            label="Show"
            size="sm"
            value={unreadOnly ? "unread" : "all"}
            onValueChange={(v) => setUnreadOnly(v === "unread")}
            options={[
              { value: "all", label: "All" },
              { value: "unread", label: "Unread only" },
            ]}
          />
        </div>

        <p role="status" className="sr-only" data-testid="notifications-status">
          {list.state === "loading"
            ? "Loading notifications"
            : list.state === "ready"
              ? `${list.items.length} notification${list.items.length === 1 ? "" : "s"} shown, ${unread} unread`
              : ""}
        </p>

        {actionError ? (
          <InlineAlert tone="error" onDismiss={() => setActionError(null)}>
            <span data-testid="notifications-action-error">{actionError}</span>
          </InlineAlert>
        ) : null}

        {list.state === "loading" ? (
          <LoadingRegion label="Loading notifications">
            <div className="flex flex-col gap-5" data-testid="notifications-loading">
              {[0, 1, 2, 3].map((i) => (
                <SkeletonText key={i} lines={2} />
              ))}
            </div>
          </LoadingRegion>
        ) : list.state === "error" ? (
          isSessionExpired(list.failure) ? (
            <SessionExpired next={next} />
          ) : (
            <div data-testid="notifications-error">
              <ErrorState
                title="We couldn't load your notifications"
                message="Something went wrong on our side. Try again in a moment."
                {...(list.failure.requestId ? { errorRef: list.failure.requestId } : {})}
                onRetry={reload}
              />
            </div>
          )
        ) : list.items.length === 0 ? (
          <div data-testid={filtered ? "notifications-filtered-empty" : "notifications-empty"}>
            <EmptyState
              icon={<BellOff size={28} aria-hidden="true" />}
              title={filtered ? "No notifications match" : "No notifications yet"}
              description={
                filtered
                  ? unreadOnly
                    ? "You're all caught up. Switch to All to see notifications you've read."
                    : "Nothing of this type yet. Choose All to see every notification."
                  : "Updates on your orders, RFQs, quotations and messages will appear here."
              }
              {...(filtered
                ? {
                    action: (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setType("all");
                          setUnreadOnly(false);
                        }}
                      >
                        Show All Notifications
                      </Button>
                    ),
                  }
                : {})}
            />
          </div>
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-line" data-testid="notifications-list">
              {list.items.map((n) => (
                <NotificationRow key={n.id} n={n} onOpen={open} onMark={markOne} readOnly={readOnly} />
              ))}
            </ul>
            {list.nextCursor ? (
              <div className="flex justify-center">
                <Button
                  variant="outline"
                  loading={list.more}
                  onClick={() => void loadMore(list.nextCursor!)}
                  data-testid="notifications-load-more"
                >
                  Load More
                </Button>
              </div>
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}

function NotificationRow({
  n,
  onOpen,
  onMark,
  readOnly,
}: {
  n: AppNotification;
  onOpen: (n: AppNotification) => void;
  onMark: (n: AppNotification) => Promise<void>;
  readOnly: boolean;
}) {
  const unread = !n.readAt;
  return (
    <li
      className="flex items-start gap-3 py-3"
      data-testid="notification-row"
      data-unread={unread ? "true" : "false"}
      data-category={n.category}
    >
      <button
        type="button"
        onClick={() => onOpen(n)}
        className={cn(
          "flex min-w-0 flex-1 items-start gap-3 rounded-md px-2 py-1 text-left hover:bg-neutral-100",
          "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
        )}
      >
        <span className="mt-2 inline-flex w-2 shrink-0 items-center">
          {unread ? (
            <>
              <span aria-hidden="true" className="size-2 rounded-pill bg-brand-orange" />
              <span className="sr-only">Unread: </span>
            </>
          ) : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("t-body block break-words text-ink", unread && "font-semibold")}>{n.title}</span>
          {n.body ? <span className="t-small mt-0.5 block break-words text-ink-muted">{n.body}</span> : null}
          <span className="t-mono-caps mt-1 block text-ink-muted uppercase">
            <time dateTime={n.createdAt} title={`${formatDate(n.createdAt)} ${timeOfDay(n.createdAt)}`}>
              {timeAgo(n.createdAt)}
            </time>
          </span>
        </span>
      </button>
      {unread && !readOnly ? (
        <Button
          variant="link"
          size="sm"
          className="shrink-0"
          onClick={() => void onMark(n)}
          aria-label={`Mark as read: ${n.title}`}
          data-testid="notification-mark-read"
        >
          Mark as Read
        </Button>
      ) : null}
    </li>
  );
}
