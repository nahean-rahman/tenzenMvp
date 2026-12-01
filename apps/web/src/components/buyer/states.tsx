"use client";
import { ErrorState, LoadingRegion, PermissionDenied, Skeleton, SkeletonCard } from "@tenzen/ui";
import { SessionExpired, useResource, type Resource } from "@/components/supplier/states";
import { describeFailure, type ApiFailure } from "./api";

export { SessionExpired, useResource, type Resource };

/** Skeleton for one settings tab or support panel while its data loads (WF-128). */
export function PanelSkeleton({ label, cards = 1 }: { label: string; cards?: number }) {
  return (
    <LoadingRegion label={label} className="flex flex-col gap-6">
      <Skeleton className="h-6 w-56 max-w-full" />
      {Array.from({ length: cards }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
    </LoadingRegion>
  );
}

/**
 * The failure state for a panel load (spec 10): session expired → sign in again; 403 → permission denied with a safe
 * exit; anything else → error with the reference and Try Again. `headingLevel` 2 inside the settings layout (which
 * holds the page h1), 1 where the state replaces the whole page.
 */
export function PanelLoadFailure({
  failure,
  onRetry,
  resource,
  next,
  headingLevel = 2,
  exit = { href: "/buyer", label: "Go to Buyer Dashboard" },
}: {
  failure: ApiFailure;
  onRetry: () => void;
  /** Lower case, e.g. "your company profile". */
  resource: string;
  next: string;
  headingLevel?: 1 | 2;
  exit?: { href: string; label: string };
}) {
  if (failure.status === 401) return <SessionExpired next={next} />;
  if (failure.status === 403 && failure.reason !== "session_idle_timeout") {
    return (
      <div data-testid="permission-denied">
        <PermissionDenied
          headingLevel={headingLevel}
          resource={resource}
          hint="Your role in this company doesn't include it. Ask your company Owner for access."
          exit={exit}
        />
      </div>
    );
  }
  return (
    <div data-testid="load-error">
      <ErrorState
        headingLevel={headingLevel}
        title={`We couldn't load ${resource}`}
        message={describeFailure(failure, "load")}
        {...(failure.requestId ? { errorRef: failure.requestId } : {})}
        onRetry={onRetry}
        supportHref="/help"
      />
    </div>
  );
}
