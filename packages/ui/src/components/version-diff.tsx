"use client";
import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { Button } from "./button";
import { FieldDiff, FieldDiffList, valuesDiffer } from "./field-diff";
import { LoadingRegion, SkeletonText } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { DateText } from "./misc";

export interface VersionRef {
  /** 1-based version number (v1 = the first submission). */
  version: number;
  /** When this version was submitted (ISO). */
  submittedAt?: string | Date | null;
}

export interface VersionDiffField {
  key: string;
  label: string;
  from: ReactNode;
  to: ReactNode;
  /** Override change detection (default: primitive comparison, as FieldDiff). */
  changed?: boolean;
}

export interface VersionDiffProps {
  /** Record the versions belong to, e.g. "QT-55098" (names the list for screen readers). */
  recordId: string;
  from: VersionRef;
  to: VersionRef;
  fields: readonly VersionDiffField[];
  /** Unchanged fields are hidden behind a toggle by default (`false`) or always shown (`true`). */
  showUnchanged?: boolean;
  /** Text shown above the list, e.g. the buyer's revision note. */
  note?: ReactNode;
  noteLabel?: string;
  loading?: boolean;
  /** Plain, non-blaming error text; shows the error state with Retry. */
  error?: string | null;
  errorRef?: string;
  onRetry?: () => void;
  className?: string;
}

/**
 * Quotation version diff (BR-QT-05: a revision creates version n+1 with a diff; WF-018, WF-047, WF-048). Extends
 * `FieldDiff`: each changed field shows "Version 1" struck through in <del> and "Version 2" in <ins> with visible
 * text labels, never colour only. A summary says how many fields changed; unchanged fields sit behind a
 * "Show unchanged fields (n)" toggle (`aria-expanded`). Loading, error (Retry) and no-change states included.
 */
export function VersionDiff({
  recordId,
  from,
  to,
  fields,
  showUnchanged,
  note,
  noteLabel = "Revision request",
  loading,
  error,
  errorRef,
  onRetry,
  className,
}: VersionDiffProps) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const title = `Changes from version ${from.version} to version ${to.version}`;
  if (loading)
    return (
      <LoadingRegion label="Loading version changes" className={className}>
        <SkeletonText lines={6} />
      </LoadingRegion>
    );
  if (error)
    return (
      <ErrorState
        className={className}
        title="We couldn't load the version changes"
        message={error}
        errorRef={errorRef}
        onRetry={onRetry}
        headingLevel={3}
      />
    );
  const rows = fields.map((f) => ({ ...f, isChanged: f.changed ?? valuesDiffer(f.from, f.to) }));
  const changed = rows.filter((r) => r.isChanged);
  const unchanged = rows.filter((r) => !r.isChanged);
  const showAll = showUnchanged || expanded;
  const visible = showAll ? rows : changed;
  const fromLabel = `Version ${from.version}`;
  const toLabel = `Version ${to.version}`;
  return (
    <section aria-labelledby={`${id}-h`} className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id={`${id}-h`} className="t-h3 text-ink">
          {title}
        </h3>
        {to.submittedAt ? (
          <p className="t-small text-ink-muted">
            {toLabel} submitted <DateText value={to.submittedAt} />
          </p>
        ) : null}
      </div>
      {note ? (
        <div className="rounded-md border border-line bg-surface px-3 py-2">
          <p className="t-label-caps text-ink-muted uppercase">{noteLabel}</p>
          <p className="t-body text-ink whitespace-pre-line">{note}</p>
        </div>
      ) : null}
      {changed.length === 0 ? (
        <EmptyState
          headingLevel={4}
          title={`No fields changed in ${toLabel.toLowerCase()}`}
          description={`${toLabel} has the same values as ${fromLabel.toLowerCase()}.`}
        />
      ) : null}
      {visible.length > 0 ? (
        <FieldDiffList label={`${title}, ${recordId}`} changedCount={changed.length}>
          {visible.map((r) => (
            <FieldDiff
              key={r.key}
              label={r.label}
              current={r.from}
              proposed={r.to}
              changed={r.isChanged}
              currentLabel={fromLabel}
              proposedLabel={toLabel}
            />
          ))}
        </FieldDiffList>
      ) : null}
      {!showUnchanged && unchanged.length > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
        >
          {expanded ? "Hide" : "Show"} unchanged fields ({unchanged.length})
          <ChevronDown
            aria-hidden="true"
            size={16}
            className={cn(
              "transition-transform duration-(--duration-fast)",
              expanded && "rotate-180",
            )}
          />
        </Button>
      ) : null}
    </section>
  );
}
