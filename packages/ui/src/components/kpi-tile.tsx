import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { DefaultLink, type LinkComponent } from "./link";
import { Skeleton } from "./skeleton";
import { focusRing } from "./ui-classes";

export interface KpiTileProps {
  /** Overline label (spec 02: KPI labels), e.g. "Active orders". */
  label: string;
  /** A count (formatted with grouping) or ready-made content such as <Money/>. */
  value: number | ReactNode;
  /** Change versus a period, never colour-only: arrow + text, e.g. { direction: "up", text: "2 since last week" }. */
  delta?: { direction: "up" | "down" | "flat"; text: string };
  /** One line under the value ("2 awaiting your confirmation"). */
  hint?: ReactNode;
  /** Makes the whole tile one link (e.g. to the filtered list). */
  href?: string;
  loading?: boolean;
  /** Load failure for this tile only: shows "—" with the message, the rest of the dashboard stays usable. */
  error?: string;
  linkComponent?: LinkComponent;
  className?: string;
}

/**
 * KPI stat tile (spec 02 §7: overline label, value, delta with arrow, never colour-only; WF-024 / 04 §7). The label
 * and value are one link when `href` is given (one tab stop). Loading keeps the tile size (spec 10 skeleton).
 */
export function KpiTile({
  label,
  value,
  delta,
  hint,
  href,
  loading,
  error,
  linkComponent: Link = DefaultLink,
  className,
}: KpiTileProps) {
  const shown = typeof value === "number" ? value.toLocaleString("en-US") : value;
  const DeltaIcon =
    delta?.direction === "up"
      ? ArrowUpRight
      : delta?.direction === "down"
        ? ArrowDownRight
        : ArrowRight;
  const body = (
    <>
      <span className="t-label-caps text-ink-muted uppercase">{label}</span>
      {loading ? (
        <span aria-hidden="true" className="flex flex-col gap-2 pt-1">
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-3 w-24" />
        </span>
      ) : error ? (
        <>
          <span className="t-kpi text-ink-muted" aria-hidden="true">
            —
          </span>
          <span className="t-small text-error-strong">{error}</span>
        </>
      ) : (
        <>
          <span className="t-kpi text-ink tabular-nums" data-testid="kpi-value">
            {shown}
          </span>
          {delta ? (
            <span
              className="t-small inline-flex items-center gap-1 text-ink-muted"
              data-delta={delta.direction}
            >
              <DeltaIcon aria-hidden="true" size={14} />
              <span>
                <span className="sr-only">
                  {delta.direction === "up"
                    ? "Up: "
                    : delta.direction === "down"
                      ? "Down: "
                      : "No change: "}
                </span>
                {delta.text}
              </span>
            </span>
          ) : null}
          {hint ? <span className="t-small text-ink-muted">{hint}</span> : null}
        </>
      )}
    </>
  );
  const cls = cn(
    "flex min-h-28 min-w-0 flex-col gap-1 rounded-lg border border-line bg-surface-raised p-4",
    className,
  );
  if (loading)
    return (
      <div className={cls} aria-busy="true" data-testid="kpi-tile">
        {body}
        <span className="sr-only">Loading</span>
      </div>
    );
  if (href && !error)
    return (
      <Link href={href} className={cn(cls, "hover:border-ink-subtle hover:bg-surface", focusRing)}>
        {body}
      </Link>
    );
  return (
    <div className={cls} data-testid="kpi-tile">
      {body}
    </div>
  );
}

/** KPI row (spec 10: 4–6 per row on desktop, 2–3 on tablet, 2 on mobile) sized on its own width. */
export function KpiTileGrid({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("@container", className)}>
      <ul
        aria-label={label}
        className="m-0 grid list-none grid-cols-2 gap-3 p-0 @2xl:grid-cols-3 @5xl:grid-cols-5 [&>li]:min-w-0 [&>li>*]:h-full"
      >
        {children}
      </ul>
    </div>
  );
}
