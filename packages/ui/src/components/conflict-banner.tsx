"use client";
import { GitCompareArrows, RefreshCw, TriangleAlert } from "lucide-react";
import { forwardRef, useId, type ReactNode } from "react";
import { cn } from "../cn";
import { Button } from "./button";
import { DateText } from "./misc";

export interface ConflictBannerProps {
  /** What was changed, lower case, with its article: "this supplier profile", "product PRD-4401". */
  resource: string;
  /** Who saved the newer version, if the API says (e.g. "Rahim Uddin" or "a team member"). */
  changedBy?: string;
  changedAt?: Date | string;
  /** Re-fetches the latest version (consumer discards the stale form state). */
  onReload: () => void;
  /** True while the reload is in flight. */
  reloading?: boolean;
  /** Optional: opens a comparison of the user's edits against the latest version. */
  onViewChanges?: () => void;
  /** Overrides the second sentence (what happens to the user's edits). */
  children?: ReactNode;
  className?: string;
}

/**
 * ADR-005 stale-version state: the server answered 409 `stale_version` because someone else saved first.
 * A named, focusable region (tabIndex -1) exposed via ref: every form moves focus to it after a failed save, which
 * announces it. It is not also role="alert", which made NVDA/JAWS read it twice (A11Y-14). It never auto-dismisses:
 * the user must reload.
 */
export const ConflictBanner = forwardRef<HTMLDivElement, ConflictBannerProps>(
  function ConflictBanner(
    { resource, changedBy, changedAt, onReload, reloading, onViewChanges, children, className },
    ref,
  ) {
    const titleId = useId();
    return (
      <div
        ref={ref}
        role="region"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-conflict=""
        className={cn(
          "flex flex-col gap-3 rounded-lg border border-l-4 border-caution bg-caution-tint p-4 text-ink outline-none focus-visible:shadow-focus md:flex-row md:items-start",
          className,
        )}
      >
        <TriangleAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-caution" />
        <div className="min-w-0 flex-1">
          <p id={titleId} className="t-body-strong">
            Someone else changed {resource}
          </p>
          <p className="t-body mt-0.5">
            {changedBy || changedAt ? (
              <>
                It was updated
                {changedBy ? <> by {changedBy}</> : null}
                {changedAt ? (
                  <>
                    {" "}
                    on <DateText value={changedAt} />
                  </>
                ) : null}{" "}
                while you were editing.{" "}
              </>
            ) : (
              <>It was updated while you were editing. </>
            )}
            {children ?? (
              <>
                Your changes were not saved. Reload to get the latest version, then make your
                changes again.
              </>
            )}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={reloading}
              iconLeft={<RefreshCw aria-hidden="true" size={14} />}
              onClick={onReload}
            >
              {reloading ? "Reloading" : "Reload Latest Version"}
            </Button>
            {onViewChanges ? (
              <Button
                variant="outline"
                size="sm"
                iconLeft={<GitCompareArrows aria-hidden="true" size={14} />}
                onClick={onViewChanges}
              >
                View Changes
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    );
  },
);
