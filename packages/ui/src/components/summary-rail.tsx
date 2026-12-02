"use client";
import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { LoadingRegion, Skeleton } from "./skeleton";
import { focusRing } from "./ui-classes";

export interface SummaryItem {
  label: string;
  /** null / undefined / "" render `emptyText` in muted italics. */
  value: ReactNode;
}

export interface SummaryRailProps {
  /** Heading, e.g. "RFQ Summary" or "Quotation Summary". */
  title: string;
  items: readonly SummaryItem[];
  /** The emphasised last line, e.g. { label: "Est. Total", value: "$22,000.00" }. */
  total?: SummaryItem;
  /** Short explanation under the list (e.g. what happens after submit). */
  note?: ReactNode;
  /** Actions at the bottom of the rail (e.g. Save Draft). Keep the one orange action in the form footer. */
  actions?: ReactNode;
  /** Shown for empty values. Default "Not set". */
  emptyText?: string;
  loading?: boolean;
  /** Heading level (default 2). */
  headingLevel?: 2 | 3 | 4;
  /** Stick to the top of the viewport beside the form from 1200 px (default true). */
  sticky?: boolean;
  className?: string;
}

const isEmpty = (v: ReactNode) => v === null || v === undefined || v === "" || v === false;

/**
 * Live summary rail beside a multi-step form (spec 04 §9 "live summary rail", WF-014/015 "RFQ Summary", WF-047
 * totals). A labelled <aside> with a description list. Below 768 px it collapses behind a disclosure button
 * ("Show RFQ Summary", `aria-expanded`) whose label includes the total, so the form stays first; from 768 px it is
 * always open. The list is not a live region: it updates as the form changes and is read when visited.
 */
export function SummaryRail({
  title,
  items,
  total,
  note,
  actions,
  emptyText = "Not set",
  loading,
  headingLevel = 2,
  sticky = true,
  className,
}: SummaryRailProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const H = `h${headingLevel}` as "h2";
  const show = (v: ReactNode) =>
    isEmpty(v) ? <span className="text-ink-muted italic">{emptyText}</span> : v;
  return (
    <aside
      aria-labelledby={`${id}-h`}
      className={cn(
        "rounded-lg border border-line bg-surface-raised p-4 md:p-5",
        sticky && "lg:sticky lg:top-20 lg:self-start",
        className,
      )}
    >
      <H id={`${id}-h`} className="t-h3 text-ink max-md:sr-only">
        {title}
      </H>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex min-h-11 w-full items-center justify-between gap-3 rounded-md text-left md:hidden",
          focusRing,
        )}
      >
        <span className="t-body-strong text-ink">
          {open ? "Hide" : "Show"} {title}
          {total && !isEmpty(total.value) && !loading ? (
            <span className="t-body block font-normal text-ink-muted">
              {total.label}: {total.value}
            </span>
          ) : null}
        </span>
        <ChevronDown
          aria-hidden="true"
          size={20}
          className={cn(
            "shrink-0 text-ink-muted transition-transform duration-(--duration-fast)",
            open && "rotate-180",
          )}
        />
      </button>
      <div id={`${id}-body`} className={cn("mt-3 md:block", open ? "block" : "hidden")}>
        {loading ? (
          <LoadingRegion label={`Loading ${title}`}>
            <div aria-hidden="true" className="flex flex-col gap-3">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-4 w-full" />
              ))}
            </div>
          </LoadingRegion>
        ) : (
          <dl className="m-0 flex flex-col">
            {items.map((it) => (
              <div
                key={it.label}
                className="flex items-baseline justify-between gap-4 border-b border-line py-2 last:border-b-0"
              >
                <dt className="t-body shrink-0 text-ink-muted">{it.label}</dt>
                <dd className="t-body-strong m-0 min-w-0 text-right text-ink [overflow-wrap:anywhere]">
                  {show(it.value)}
                </dd>
              </div>
            ))}
            {total ? (
              <div className="mt-2 flex items-baseline justify-between gap-4 border-t-2 border-line-strong pt-3">
                <dt className="t-body-strong text-ink">{total.label}</dt>
                <dd className="t-h3 m-0 text-right text-ink tabular-nums">{show(total.value)}</dd>
              </div>
            ) : null}
          </dl>
        )}
        {note ? <p className="t-small mt-3 text-ink-muted">{note}</p> : null}
        {actions ? <div className="mt-4 flex flex-col gap-2">{actions}</div> : null}
      </div>
    </aside>
  );
}
