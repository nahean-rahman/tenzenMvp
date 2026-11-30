import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";

export interface FieldDiffProps {
  /** Field name, e.g. "Legal name" or "Price tier 1,000 – 4,999". */
  label: string;
  /** The live (approved) value. `null`/`undefined`/"" render as `emptyText`. */
  current: ReactNode;
  /** The value waiting for approval. */
  proposed: ReactNode;
  /** Shown for an empty side. Default "Not set". */
  emptyText?: string;
  /** Override change detection (default: string comparison of primitive values). */
  changed?: boolean;
  /** Column labels; default "Current" / "Proposed". */
  currentLabel?: string;
  proposedLabel?: string;
  className?: string;
}

const isEmpty = (v: ReactNode) => v === null || v === undefined || v === "" || v === false;

/** Decides whether two values differ when they are primitives; non-primitive values count as changed. */
export function valuesDiffer(a: ReactNode, b: ReactNode): boolean {
  const prim = (v: ReactNode) =>
    v === null || v === undefined || ["string", "number", "boolean"].includes(typeof v);
  if (prim(a) && prim(b))
    return String(isEmpty(a) ? "" : a).trim() !== String(isEmpty(b) ? "" : b).trim();
  return true;
}

/**
 * Current vs proposed value (product revisions, legal-name changes; WF-036, WF-041, WF-064, WF-087). The difference
 * is never colour-only: each side has a visible text label, the current value is struck through inside <del> and
 * the proposed one sits in <ins>, and unchanged fields say "No change". Render several inside <FieldDiffList>.
 */
export function FieldDiff({
  label,
  current,
  proposed,
  emptyText = "Not set",
  changed,
  currentLabel = "Current",
  proposedLabel = "Proposed",
  className,
}: FieldDiffProps) {
  const isChanged = changed ?? valuesDiffer(current, proposed);
  const show = (v: ReactNode) =>
    isEmpty(v) ? <span className="text-ink-muted italic">{emptyText}</span> : v;
  return (
    <div
      className={cn("flex flex-col gap-2 border-b border-line py-3 last:border-b-0", className)}
      data-changed={isChanged || undefined}
    >
      <dt className="t-body-strong flex flex-wrap items-center gap-2 text-ink">
        {label}
        {isChanged ? (
          <span className="t-mono-caps rounded-sm bg-orange-tint-100 px-1.5 text-brand-orange-ink uppercase">
            Changed
          </span>
        ) : null}
      </dt>
      <dd className="m-0">
        {isChanged ? (
          <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-start">
            <div className="rounded-md border border-line bg-surface px-3 py-2">
              <p className="t-label-caps text-ink-muted uppercase">{currentLabel}</p>
              <del className="t-body text-ink-muted decoration-ink-muted">
                <span className="sr-only">{currentLabel}: </span>
                {show(current)}
              </del>
            </div>
            <ArrowRight
              aria-hidden="true"
              size={16}
              className="hidden self-center text-ink-muted md:block"
            />
            <div className="rounded-md border border-l-4 border-brand-orange bg-orange-tint-100 px-3 py-2">
              <p className="t-label-caps text-brand-orange-ink uppercase">{proposedLabel}</p>
              <ins className="t-body font-semibold text-ink no-underline">
                <span className="sr-only">{proposedLabel}: </span>
                {show(proposed)}
              </ins>
            </div>
          </div>
        ) : (
          <p className="t-body text-ink">
            {show(current)} <span className="t-small text-ink-muted">(No change)</span>
          </p>
        )}
      </dd>
    </div>
  );
}

/** Wraps FieldDiff rows in a description list and states how many fields changed (text, not colour). */
export function FieldDiffList({
  label,
  changedCount,
  children,
  className,
}: {
  /** Accessible name, e.g. "Proposed changes to PRD-4401". */
  label: string;
  /** Shown as "3 fields changed". */
  changedCount?: number;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      {changedCount !== undefined ? (
        <p className="t-small mb-1 text-ink-muted">
          {changedCount === 0
            ? "No fields changed"
            : `${changedCount} field${changedCount === 1 ? "" : "s"} changed`}
        </p>
      ) : null}
      <dl aria-label={label} className="m-0">
        {children}
      </dl>
    </div>
  );
}
