"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  ErrorState,
  InlineAlert,
  LoadingRegion,
  PermissionDenied,
  Skeleton,
  SkeletonCard,
  SkeletonText,
} from "@tenzen/ui";
import { withNextParam } from "@/lib/safe-next";
import { describeFailure, type ApiFailure, type ApiResult } from "./api";

export type Resource<T> =
  { state: "loading" } | { state: "ready"; data: T } | { state: "error"; failure: ApiFailure };

/** Loads one API resource on mount; `reload` refetches (Try Again, conflict reload). */
export function useResource<T>(load: () => Promise<ApiResult<T>>) {
  const [res, setRes] = useState<Resource<T>>({ state: "loading" });
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  const seq = useRef(0);
  const apply = useCallback((n: number, r: ApiResult<T>) => {
    if (n !== seq.current) return;
    setRes(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
  }, []);
  const reload = useCallback(
    async (opts: { quiet?: boolean } = {}) => {
      const n = ++seq.current;
      if (!opts.quiet) setRes({ state: "loading" });
      const r = await loader.current();
      apply(n, r);
      return r;
    },
    [apply],
  );
  useEffect(() => {
    const n = ++seq.current;
    void loader.current().then((r) => apply(n, r));
  }, [apply]);
  const set = useCallback((data: T) => {
    seq.current += 1;
    setRes({ state: "ready", data });
  }, []);
  return { res, reload, set };
}

/** Skeleton for a portal page while its data loads (WF-128). */
export function PageSkeleton({
  label,
  cards = 2,
  heading = true,
}: {
  label: string;
  cards?: number;
  /** false when the page already renders its real heading above the skeleton. */
  heading?: boolean;
}) {
  return (
    <LoadingRegion label={label} className="flex flex-col gap-6">
      {heading ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-8 w-64 max-w-full" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
      ) : null}
      {Array.from({ length: cards }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
      <SkeletonText lines={2} />
    </LoadingRegion>
  );
}

/**
 * The failure state for a whole page load: session expired → sign in again; 403 → permission denied; anything else
 * → error with the reference and Try Again (spec 10).
 */
export function LoadFailure({
  failure,
  onRetry,
  resource,
  next,
  exit,
}: {
  failure: ApiFailure;
  onRetry: () => void;
  /** Lower case, e.g. "the verification center". */
  resource: string;
  /** Path to return to after signing in again. */
  next: string;
  exit?: { href: string; label: string };
}) {
  if (failure.status === 401) return <SessionExpired next={next} />;
  if (failure.status === 403) {
    return (
      <div data-testid="permission-denied">
        <PermissionDenied
          headingLevel={1}
          resource={resource}
          hint="Your role in this company doesn't include it. Ask your company Owner for access."
          {...(exit ? { exit } : {})}
        />
      </div>
    );
  }
  return (
    <div data-testid="load-error">
      <ErrorState
        headingLevel={1}
        title={`We couldn't load ${resource}`}
        message={describeFailure(failure, "load")}
        {...(failure.requestId ? { errorRef: failure.requestId } : {})}
        onRetry={onRetry}
        supportHref="/help"
      />
    </div>
  );
}

/** Spec 10 session-expired state: an alert with a single way back in. */
export function SessionExpired({ next }: { next: string }) {
  return (
    <div data-testid="session-expired">
      <InlineAlert
        tone="warning"
        title="Your session has ended"
        action={
          <Button asChild variant="primary" size="sm">
            <Link href={withNextParam("/auth/sign-in", next)}>Sign In Again</Link>
          </Button>
        }
      >
        Sign in again to continue. Changes you haven&apos;t saved on this page will be lost.
      </InlineAlert>
    </div>
  );
}
