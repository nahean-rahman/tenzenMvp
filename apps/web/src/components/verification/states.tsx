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
import { describeFailure, isSessionFailure, type ApiFailure, type ApiResult } from "./api";

export type Resource<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; failure: ApiFailure };

/**
 * Loads one API resource whenever `key` changes; `reload` refetches (Try Again, after a write, conflict reload).
 * A result belongs to the key it was loaded for, so a changed key reads as "loading" until its own result arrives.
 */
export function useResource<T>(load: () => Promise<ApiResult<T>>, key = "") {
  const [stored, setStored] = useState<{ key: string; res: Resource<T> }>({ key, res: { state: "loading" } });
  const loader = useRef(load);
  const keyRef = useRef(key);
  useEffect(() => {
    loader.current = load;
    keyRef.current = key;
  });
  const seq = useRef(0);
  const apply = useCallback((n: number, k: string, r: ApiResult<T>) => {
    if (n !== seq.current) return;
    setStored({ key: k, res: r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r } });
  }, []);
  const reload = useCallback(
    async (opts: { quiet?: boolean } = {}) => {
      const n = ++seq.current;
      const k = keyRef.current;
      if (!opts.quiet) setStored({ key: k, res: { state: "loading" } });
      const r = await loader.current();
      apply(n, k, r);
      return r;
    },
    [apply],
  );
  useEffect(() => {
    const n = ++seq.current;
    void loader.current().then((r) => apply(n, key, r));
  }, [apply, key]);
  const set = useCallback((data: T) => setStored({ key: keyRef.current, res: { state: "ready", data } }), []);
  const res: Resource<T> = stored.key === key ? stored.res : { state: "loading" };
  return { res, reload, set };
}

/**
 * State that starts over from `initial` whenever `key` changes (a search draft that follows the URL, the page stack of
 * a filtered list), without an effect.
 */
export function useKeyedState<T>(key: string, initial: T) {
  const [s, setS] = useState<{ key: string; value: T }>({ key, value: initial });
  const value = s.key === key ? s.value : initial;
  const set = (v: T | ((prev: T) => T)) =>
    setS((prev) => {
      const cur = prev.key === key ? prev.value : initial;
      return { key, value: typeof v === "function" ? (v as (p: T) => T)(cur) : v };
    });
  return [value, set] as const;
}

/** Skeleton for a console page while its data loads (WF-128). */
export function PageSkeleton({ label, cards = 2 }: { label: string; cards?: number }) {
  return (
    <LoadingRegion label={label} className="flex flex-col gap-6">
      <div className="flex flex-col gap-2" aria-hidden="true">
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      {Array.from({ length: cards }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
      <SkeletonText lines={2} />
    </LoadingRegion>
  );
}

/** Spec 10 session-expired state for the staff consoles: one way back in, to the Admin sign-in with `next`. */
export function SessionExpired({ next }: { next: string }) {
  return (
    <div data-testid="session-expired">
      <InlineAlert
        tone="warning"
        title="Your session has ended"
        action={
          <Button asChild variant="primary" size="sm">
            <Link href={withNextParam("/admin/sign-in", next)}>Sign In Again</Link>
          </Button>
        }
      >
        Staff sessions end after 30 minutes without activity. Sign in again to continue; anything you haven&apos;t
        saved on this page will be lost.
      </InlineAlert>
    </div>
  );
}

/**
 * The failure state for a whole page or panel load: session expired → sign in again; 403 → permission denied;
 * 404 → not found; anything else → error with the reference and Try Again (spec 10).
 */
export function LoadFailure({
  failure,
  onRetry,
  resource,
  next,
  exit,
  headingLevel = 1,
}: {
  failure: ApiFailure;
  onRetry: () => void;
  /** Lower case with article, e.g. "the verification queue". */
  resource: string;
  next: string;
  exit?: { href: string; label: string };
  headingLevel?: 1 | 2 | 3;
}) {
  if (isSessionFailure(failure)) return <SessionExpired next={next} />;
  if (failure.status === 403) {
    return (
      <div data-testid="permission-denied">
        <PermissionDenied
          headingLevel={headingLevel}
          resource={resource}
          hint="Your staff role doesn't include this. Ask a Super Admin if you need access."
          {...(exit ? { exit } : {})}
        />
      </div>
    );
  }
  return (
    <div data-testid="load-error">
      <ErrorState
        headingLevel={headingLevel}
        title={failure.status === 404 ? `We couldn't find ${resource}` : `We couldn't load ${resource}`}
        message={describeFailure(failure)}
        {...(failure.requestId ? { errorRef: failure.requestId } : {})}
        {...(failure.status === 404 ? {} : { onRetry })}
        supportHref="/help"
      />
      {failure.status === 404 && exit ? (
        <p className="t-body mt-4 text-center">
          <Link href={exit.href} className="text-brand-orange-ink underline underline-offset-2">
            {exit.label}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
