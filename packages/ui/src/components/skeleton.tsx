import type { CSSProperties, ReactNode } from "react";
import { cn } from "../cn";

/** Base grey block. Decorative: wrap groups in <LoadingRegion> so assistive tech hears "Loading" once. */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      aria-hidden="true"
      style={style}
      className={cn("tz-skeleton rounded-md bg-neutral-100", className)}
    />
  );
}

/**
 * WF-128: no loader under 100 ms, inline spinner up to 1 s, skeletons for page/section loads beyond that.
 * The region is announced as busy with a single visually hidden label.
 */
export function LoadingRegion({
  label = "Loading",
  children,
  className,
  "data-testid": testId,
}: {
  label?: string;
  children: ReactNode;
  className?: string;
  /** Hook for tests that target this region (the status element itself). */
  "data-testid"?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className={className}
      data-testid={testId}
    >
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-2", className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton
          key={i}
          className={cn("h-3.5", i === lines - 1 && lines > 1 ? "w-2/3" : "w-full")}
        />
      ))}
    </div>
  );
}

export function SkeletonAvatar({ size = 40 }: { size?: number }) {
  return <Skeleton className="shrink-0 rounded-pill" style={{ width: size, height: size }} />;
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded-lg border border-line bg-surface p-4 shadow-card md:p-6", className)}
    >
      <Skeleton className="h-5 w-1/3" />
      <SkeletonText lines={3} className="mt-4" />
    </div>
  );
}

/** Table body rows (use inside <tbody>) or via SkeletonTable for a standalone block. */
export function SkeletonTableRows({ rows = 5, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden="true" className="border-b border-line">
          {Array.from({ length: columns }, (_, c) => (
            <td key={c} className="px-4 py-4">
              <Skeleton className={cn("h-4", c === 0 ? "w-24" : "w-full max-w-40")} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export function SkeletonTable({ rows = 5, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div aria-hidden="true" className="overflow-hidden rounded-lg border border-line">
      <table className="w-full">
        <thead className="bg-slate-teal-25">
          <tr>
            {Array.from({ length: columns }, (_, c) => (
              <th key={c} className="px-4 py-3">
                <Skeleton className="h-3 w-16" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <SkeletonTableRows rows={rows} columns={columns} />
        </tbody>
      </table>
    </div>
  );
}

export function SkeletonProductCard({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "overflow-hidden rounded-lg border border-line bg-surface shadow-card",
        className,
      )}
    >
      <Skeleton className="aspect-square w-full rounded-none bg-slate-teal-100" />
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-3 w-1/3" />
        <Skeleton className="h-5 w-4/5" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="mt-2 h-10 w-full" />
      </div>
    </div>
  );
}

export function SkeletonThread({ messages = 3 }: { messages?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-4">
      {Array.from({ length: messages }, (_, i) => (
        <div key={i} className={cn("flex items-end gap-3", i % 2 === 1 && "flex-row-reverse")}>
          <SkeletonAvatar size={32} />
          <Skeleton className={cn("h-16 rounded-xl", i % 2 === 1 ? "w-3/5" : "w-2/3")} />
        </div>
      ))}
    </div>
  );
}

/** Detail page: title, meta line, main column + right rail (rail stacks below on small screens). */
export function SkeletonDetailPage() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-3 w-48" />
        <Skeleton className="h-8 w-2/3 max-w-lg" />
        <Skeleton className="h-4 w-1/2 max-w-md" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <SkeletonCard />
      </div>
    </div>
  );
}
