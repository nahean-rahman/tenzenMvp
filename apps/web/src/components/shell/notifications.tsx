"use client";
import { Bell, BellOff } from "lucide-react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Drawer, IconButton, SkeletonText, Tabs, cn, useToast } from "@tenzen/ui";
import {
  isSessionProblem,
  listNotifications,
  markAllRead,
  markRead,
  unreadCount,
} from "./client-api";
import { safeInternalPath, timeAgo } from "./format";
import { notificationsHref, type MarketplaceGates, type MarketplaceViewer } from "./nav-config";
import type { AppNotification, ApiResult, NotificationPage, WorkspaceKind } from "./types";

type Load =
  | { state: "loading" }
  | { state: "ready"; page: NotificationPage }
  | { state: "error"; ref?: string | undefined }
  | { state: "expired" };

const toLoad = (r: ApiResult<NotificationPage>): Load =>
  r.ok
    ? { state: "ready", page: r.data }
    : isSessionProblem(r)
      ? { state: "expired" }
      : { state: "error", ref: r.requestId };

/**
 * WF-114 bell + notifications panel (NTF-01 list, NTF-02 badge, NTF-03 open = mark read, NTF-04 mark all read).
 * `workspace` scopes the feed in a portal; the marketplace header shows everything.
 */
export function NotificationsButton({
  workspace,
  signInHref,
  gates,
  viewer,
}: {
  workspace?: WorkspaceKind | undefined;
  /** Marketplace header only: picks the caller's own notification centre for "View all" (T5-19). */
  viewer?: Pick<MarketplaceViewer, "buyerAccount" | "supplierMember"> | undefined;
  /** Where "Sign in again" goes when the session has expired. */
  signInHref: string;
  /** D2 release switches: "View all" (the M5 notification centre) shows only while `money` is on. */
  gates?: Partial<MarketplaceGates> | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [tab, setTab] = useState<"all" | "unread">("all");
  const [all, setAll] = useState<Load>({ state: "loading" });
  const [unread, setUnread] = useState<Load>({ state: "loading" });
  const [marking, setMarking] = useState(false);
  const router = useRouter();
  const toast = useToast();
  const seq = useRef(0);

  const refreshCount = useCallback(async () => {
    const r = await unreadCount(workspace);
    if (r.ok) setCount(r.data.unreadCount);
  }, [workspace]);

  // Badge on first render (NTF-02).
  useEffect(() => {
    let alive = true;
    void unreadCount(workspace).then((r) => {
      if (alive && r.ok) setCount(r.data.unreadCount);
    });
    return () => {
      alive = false;
    };
  }, [workspace]);

  const load = useCallback(async () => {
    const n = ++seq.current;
    setAll({ state: "loading" });
    setUnread({ state: "loading" });
    const [a, u] = await Promise.all([
      listNotifications({ workspace, limit: 10 }),
      listNotifications({ workspace, unread: true, limit: 10 }),
    ]);
    if (n !== seq.current) return;
    setAll(toLoad(a));
    setUnread(toLoad(u));
    if (a.ok) setCount(a.data.unreadCount);
  }, [workspace]);

  const openPanel = () => {
    setOpen(true);
    void load();
  };

  const centre = notificationsHref(workspace ?? null, gates, viewer);

  const openItem = async (n: AppNotification) => {
    setOpen(false);
    if (!n.readAt) {
      // Fire and forget: navigation must not wait on the read receipt.
      void markRead(n.id).then(() => refreshCount());
    }
    router.push(safeInternalPath(n.link, centre ?? "/"));
  };

  const readAll = async () => {
    setMarking(true);
    const r = await markAllRead(workspace);
    setMarking(false);
    if (r.ok) {
      toast.toast({ tone: "success", title: "All notifications marked as read" });
      setCount(0);
      void load();
    } else if (isSessionProblem(r)) {
      setAll({ state: "expired" });
      setUnread({ state: "expired" });
    } else {
      toast.toast({
        tone: "error",
        title: "Couldn't mark notifications as read",
        description: "Try again in a moment.",
      });
    }
  };

  const hasUnread = (count ?? 0) > 0;
  const label = hasUnread ? `Notifications, ${count} unread` : "Notifications";

  return (
    <>
      <span className="relative inline-flex">
        <IconButton
          label={label}
          icon={<Bell size={20} />}
          onClick={openPanel}
          aria-haspopup="dialog"
          data-testid="notifications-open"
        />
        {hasUnread ? (
          <span
            aria-hidden="true"
            data-testid="notifications-badge"
            className="t-small pointer-events-none absolute -top-0.5 -right-0.5 inline-flex min-w-5 items-center justify-center rounded-pill bg-error px-1 leading-5 text-on-brand"
          >
            {count! > 99 ? "99+" : count}
          </span>
        ) : null}
      </span>
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title="Notifications"
        footer={
          centre ? (
            <Button asChild variant="outline">
              <Link href={centre} onClick={() => setOpen(false)}>
                View All Notifications
              </Link>
            </Button>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-2" data-testid="notifications-panel">
          {/* One status region that lives as long as the panel, so loading and loaded are announced (A11Y-12). */}
          <p role="status" className="sr-only" data-testid="notifications-status">
            {statusText(tab === "all" ? all : unread)}
          </p>
          <div className="flex justify-end">
            <Button
              variant="link"
              size="sm"
              onClick={readAll}
              loading={marking}
              {...(hasUnread ? {} : { disabledReason: "Everything is already read" })}
            >
              Mark All as Read
            </Button>
          </div>
          <Tabs
            label="Filter notifications"
            value={tab}
            onValueChange={(v) => setTab(v as "all" | "unread")}
            items={[
              {
                value: "all",
                label: "All",
                content: (
                  <Feed load={all} onOpen={openItem} onRetry={load} signInHref={signInHref} />
                ),
              },
              {
                value: "unread",
                label: hasUnread ? `Unread (${count})` : "Unread",
                content: (
                  <Feed
                    load={unread}
                    onOpen={openItem}
                    onRetry={load}
                    signInHref={signInHref}
                    unreadOnly
                  />
                ),
              },
            ]}
          />
        </div>
      </Drawer>
    </>
  );
}

/** Text for the panel's persistent status region (errors announce themselves with role=alert). */
function statusText(load: Load): string {
  if (load.state === "loading") return "Loading notifications";
  if (load.state !== "ready") return "";
  const n = load.page.items.length;
  return n === 0 ? "No notifications" : `${n} notification${n === 1 ? "" : "s"} shown`;
}

function Feed({
  load,
  onOpen,
  onRetry,
  signInHref,
  unreadOnly,
}: {
  load: Load;
  onOpen: (n: AppNotification) => void;
  onRetry: () => void;
  signInHref: string;
  unreadOnly?: boolean;
}) {
  if (load.state === "loading") {
    return (
      <div aria-busy="true" data-testid="notifications-loading">
        <div className="flex flex-col gap-4">
          {[0, 1, 2].map((i) => (
            <SkeletonText key={i} lines={2} />
          ))}
        </div>
      </div>
    );
  }
  if (load.state === "expired") {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 py-6"
        data-testid="notifications-expired"
      >
        <p className="t-body-strong text-ink">Your session has expired.</p>
        <p className="t-body text-ink-muted">Sign in again to see your notifications.</p>
        <Button asChild variant="primary">
          <a href={signInHref}>Sign In Again</a>
        </Button>
      </div>
    );
  }
  if (load.state === "error") {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 py-6"
        data-testid="notifications-error"
      >
        <p className="t-body-strong text-ink">We couldn&apos;t load your notifications.</p>
        <p className="t-body text-ink-muted">
          Try again in a moment.
          {load.ref ? (
            <>
              {" "}
              Reference <span className="t-mono-id text-ink">{load.ref}</span>
            </>
          ) : null}
        </p>
        <Button variant="outline" onClick={onRetry}>
          Try Again
        </Button>
      </div>
    );
  }
  const items = load.page.items;
  if (items.length === 0) {
    return (
      <div
        className="flex flex-col items-center gap-2 py-10 text-center"
        data-testid="notifications-empty"
      >
        <BellOff aria-hidden="true" size={28} className="text-ink-muted" />
        <p className="t-body-strong text-ink">
          {unreadOnly ? "You're all caught up" : "No notifications yet"}
        </p>
        <p className="t-body text-ink-muted">
          {unreadOnly
            ? "New updates on orders, RFQs and messages will appear here."
            : "Updates on your orders, RFQs, quotations and messages will appear here."}
        </p>
      </div>
    );
  }
  return (
    <ul className="flex flex-col divide-y divide-line" data-testid="notifications-list">
      {items.map((n) => (
        <li key={n.id}>
          <button
            type="button"
            onClick={() => onOpen(n)}
            className={cn(
              "flex w-full items-start gap-3 rounded-md px-2 py-3 text-left hover:bg-neutral-100",
              "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
            )}
          >
            <span className="min-w-0 flex-1">
              <span className={cn("t-body block text-ink", !n.readAt && "font-semibold")}>
                {n.title}
              </span>
              {n.body ? (
                <span className="t-small mt-0.5 block text-ink-muted">{n.body}</span>
              ) : null}
              <span className="t-mono-caps mt-1 block text-ink-muted uppercase">
                <time dateTime={n.createdAt}>{timeAgo(n.createdAt)}</time>
              </span>
            </span>
            {!n.readAt ? (
              <span className="mt-1.5 inline-flex shrink-0 items-center">
                <span aria-hidden="true" className="size-2 rounded-pill bg-brand-orange" />
                <span className="sr-only">Unread</span>
              </span>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
