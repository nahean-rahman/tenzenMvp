"use client";
// Shared building blocks of the Support Console screens: spec 10 states with support-console exits (sign in again at
// /support/sign-in, permission denied → Support dashboard / ticket queue), the SLA cell (contract `stopped` mapped
// onto the UI indicator), requester / assignee lines and a reason-style dialog.
import Link from "next/link";
import type { ReactNode } from "react";
import {
  Badge,
  Button,
  cn,
  EmptyState,
  ErrorState,
  InlineAlert,
  PermissionDenied,
  SlaIndicator,
} from "@tenzen/ui";
import type { SupportTicketSummary } from "@tenzen/shared";
import { withNextParam } from "@/lib/safe-next";
import { useResource, type Resource } from "@/components/admin/common/ui";
import type { ApiFailure } from "./api";
import { REQUESTER_KIND_LABELS, slaDue, uiSlaState } from "./labels";

export { useResource, type Resource };
export { DetailSkeleton, ListSkeleton, PageHeader } from "@/components/admin/common/ui";

export const linkClass =
  "rounded-sm text-ink underline-offset-2 hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/** True when the visitor must sign in again (spec 10 session-expired state). */
export function isSessionExpired(f: ApiFailure): boolean {
  return (
    f.status === 401 ||
    (f.status === 403 && (f.reason === "session_idle_timeout" || f.reason === "two_factor_required"))
  );
}

/** Plain-language sentence for a failed call (never blames the user; spec 10). */
export function describeFailure(f: ApiFailure, verb: "load" | "save" = "save"): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (isSessionExpired(f)) return "Your session has ended. Sign in again to continue.";
  if (f.status === 403 && f.reason === "impersonation_read_only")
    return "You're viewing as another user. View-as sessions are read-only, so nothing was changed.";
  if (f.status === 403) return "Your staff role doesn't allow this action.";
  if (f.status === 404) return "This record no longer exists or is outside your area.";
  if (f.status === 429) return "Too many requests in a short time. Wait a minute and try again.";
  if (f.status === 409 && (f.reason === "stale_version" || f.reason === "concurrent_update"))
    return "Someone else changed this ticket meanwhile. We reloaded it; check it and try again.";
  if (f.status === 409 && f.message) return f.message;
  if (f.status === 422 && f.issues.length) return f.issues.map((i) => i.message).join(" ");
  if (f.status === 422 && f.message) return f.message;
  return verb === "load"
    ? "Something went wrong on our side while loading this page."
    : "Something went wrong on our side. Your change was not saved.";
}

/** Field errors keyed by the last path segment and the full path. */
export function fieldErrors(f: ApiFailure): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of f.issues) {
    const full = i.path.replace(/^body\./, "");
    out[full] ??= i.message;
    const last = full.split(".").pop();
    if (last) out[last] ??= i.message;
  }
  return out;
}

/** Spec 10 session-expired state for the Support Console. */
export function SessionExpired({ next }: { next: string }) {
  return (
    <div data-testid="session-expired">
      <InlineAlert
        tone="warning"
        title="Your session has ended"
        action={
          <Button asChild variant="primary" size="sm">
            <Link href={withNextParam("/support/sign-in", next, { reason: "timeout" })}>
              Sign In Again
            </Link>
          </Button>
        }
      >
        Staff sessions end after 30 minutes without activity. Sign in again to continue; changes you
        haven&apos;t saved on this page will be lost.
      </InlineAlert>
    </div>
  );
}

/** Failure state of a page or panel load: session expired, 403, 404 (with a way back) or error with Try Again. */
export function LoadFailure({
  failure,
  onRetry,
  resource,
  next,
  headingLevel = 2,
  notFoundExit,
}: {
  failure: ApiFailure;
  onRetry: () => void;
  resource: string;
  next: string;
  headingLevel?: 1 | 2 | 3;
  notFoundExit?: { href: string; label: string };
}) {
  const level = (headingLevel === 3 ? 2 : headingLevel) as 1 | 2;
  if (isSessionExpired(failure)) return <SessionExpired next={next} />;
  if (failure.status === 403) {
    return (
      <div data-testid="permission-denied">
        <PermissionDenied
          headingLevel={level}
          resource={resource}
          hint="Your staff role doesn't include it. Ask a Super Admin if you need access."
          exit={{ href: "/support/tickets", label: "Go to the ticket queue" }}
        />
      </div>
    );
  }
  if (failure.status === 404 && notFoundExit) {
    return (
      <div data-testid="not-found">
        <EmptyState
          headingLevel={level}
          title="We couldn't find this record"
          description="It may have been removed, merged, or it is outside your area."
          action={
            <Button asChild variant="secondary">
              <Link href={notFoundExit.href} data-testid="not-found-exit">
                {notFoundExit.label}
              </Link>
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <div data-testid="load-error">
      <ErrorState
        headingLevel={level}
        title={`We couldn't load ${resource}`}
        message={describeFailure(failure, "load")}
        {...(failure.requestId ? { errorRef: failure.requestId } : {})}
        onRetry={onRetry}
        supportHref="/help"
      />
    </div>
  );
}

/** Server-rendered permission-denied body (page guard returned `ok: false`). */
export function SupportDenied({
  resource,
  hint,
  exit = { href: "/support/tickets", label: "Go to the ticket queue" },
}: {
  resource: string;
  hint?: string;
  exit?: { href: string; label: string };
}) {
  return (
    <div className="mx-auto max-w-(--layout-content-max)" data-testid="page-permission-denied">
      <PermissionDenied
        headingLevel={1}
        resource={resource}
        hint={hint ?? "Your staff role does not include this area. Ask a Super Admin if you need access."}
        exit={exit}
      />
    </div>
  );
}

/** A D-10 / proposed feature switched off by its flag. */
export function FeatureOff({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div data-testid="feature-off">
      <InlineAlert tone="info" title={title}>
        {children}
      </InlineAlert>
    </div>
  );
}

/**
 * SLA cell for lists and headers: the UI indicator for running clocks, Met / Breached for a resolved ticket when its
 * resolution time is known, and a neutral "Stopped" word otherwise (contract `stopped`).
 */
export function SlaCell({
  sla,
  resolvedAt,
  variant = "chip",
}: {
  sla: SupportTicketSummary["sla"];
  resolvedAt?: string | null;
  variant?: "chip" | "text";
}) {
  const state = uiSlaState(sla, resolvedAt);
  if (state === "stopped")
    return (
      <span data-sla="stopped" data-testid="sla-indicator">
        <Badge tone="neutral">Stopped</Badge>
        <span className="sr-only"> (the ticket is resolved or closed)</span>
      </span>
    );
  const due = slaDue(sla);
  return (
    <span data-testid="sla-indicator" data-sla-state={state}>
      <SlaIndicator state={state} dueAt={due.dueAt} kind={due.kind} variant={variant} />
    </span>
  );
}

/** "Emma Schneider · Buyer" with the company under it. */
export function RequesterLine({ r }: { r: SupportTicketSummary["requester"] }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="t-body text-ink [overflow-wrap:anywhere]">
        {r.name} <Badge tone="neutral">{REQUESTER_KIND_LABELS[r.kind]}</Badge>
      </span>
      {r.companyName ? (
        <span className="t-small text-ink-muted [overflow-wrap:anywhere]">{r.companyName}</span>
      ) : null}
    </span>
  );
}

/** Two-line cell. */
export function Stack({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="t-body-strong text-ink [overflow-wrap:anywhere]">{title}</span>
      {sub ? <span className="t-small text-ink-muted [overflow-wrap:anywhere]">{sub}</span> : null}
    </span>
  );
}

/** Inline error under a form or dialog (announced). */
export function FormError({ failure, testId, next }: { failure: ApiFailure | null; testId: string; next: string }) {
  if (!failure) return null;
  if (isSessionExpired(failure)) return <SessionExpired next={next} />;
  return (
    <p role="alert" className="t-body text-error-strong" data-testid={testId}>
      {describeFailure(failure)}
    </p>
  );
}

const focusRing =
  "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/** Saved-view tabs as links (`?view=`), so a view is shareable and Back works. */
export function LinkTabs({
  label,
  items,
  current,
  testId,
}: {
  label: string;
  items: readonly { value: string; label: ReactNode; href: string }[];
  current: string;
  testId?: string;
}) {
  return (
    <nav aria-label={label} {...(testId ? { "data-testid": testId } : {})}>
      <ul className="m-0 flex list-none gap-5 overflow-x-auto border-b border-line p-0">
        {items.map((it) => (
          <li key={it.value}>
            <Link
              href={it.href}
              scroll={false}
              aria-current={it.value === current ? "page" : undefined}
              data-tab={it.value}
              className={cn(
                "t-body-strong -mb-px inline-flex min-h-10 items-center gap-1.5 rounded-sm border-b-2 px-1 whitespace-nowrap max-md:min-h-11",
                it.value === current
                  ? "border-brand-orange text-ink"
                  : "border-transparent text-ink-muted hover:text-ink",
                focusRing,
              )}
            >
              {it.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
