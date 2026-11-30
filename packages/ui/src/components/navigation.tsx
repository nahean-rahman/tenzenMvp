"use client";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Fragment, type ComponentType, type ReactNode } from "react";
import { cn } from "../cn";
import { pageWindow } from "../lib/pagination";
import { Button } from "./button";
import { focusRing } from "./ui-classes";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

/** Breadcrumb trail. The last item is the current page (aria-current). `linkComponent` lets apps pass next/link. */
export function Breadcrumbs({
  items,
  linkComponent: Link = "a" as unknown as ComponentType<{
    href: string;
    className?: string;
    children: ReactNode;
  }>,
  className,
}: {
  items: readonly BreadcrumbItem[];
  linkComponent?: ComponentType<{ href: string; className?: string; children: ReactNode }>;
  className?: string;
}) {
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex flex-wrap items-center gap-1 t-small text-ink-muted">
        {items.map((it, i) => {
          const last = i === items.length - 1;
          return (
            <Fragment key={`${it.label}-${i}`}>
              <li className="inline-flex items-center">
                {last || !it.href ? (
                  <span
                    aria-current={last ? "page" : undefined}
                    className={cn(last && "text-ink font-semibold")}
                  >
                    {it.label}
                  </span>
                ) : (
                  <Link
                    href={it.href}
                    className={cn(
                      "inline-flex items-center rounded-sm px-1 py-1 text-brand-orange-ink underline-offset-2 hover:underline",
                      // spec 10: 44x44 touch targets below md (A11Y-08)
                      "max-md:min-h-11 max-md:min-w-11 max-md:justify-center",
                      focusRing,
                    )}
                  >
                    {it.label}
                  </Link>
                )}
              </li>
              {!last ? (
                <li aria-hidden="true" className="inline-flex">
                  <ChevronRight size={12} />
                </li>
              ) : null}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

export interface PaginationProps {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  className?: string;
}

/** Numbered pagination with ellipsis and prev/next. Current page uses aria-current="page". */
export function Pagination({ page, pageCount, onPageChange, className }: PaginationProps) {
  if (pageCount <= 1) return null;
  const items = pageWindow(page, pageCount);
  return (
    <nav aria-label="Pagination" className={cn("flex flex-wrap items-center gap-1", className)}>
      <Button
        variant="outline"
        size="sm"
        iconLeft={<ChevronLeft aria-hidden="true" size={16} />}
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        aria-label="Previous page"
      >
        <span className="max-md:sr-only">Previous</span>
      </Button>
      <ul className="flex items-center gap-1">
        {items.map((it, i) =>
          it === "gap" ? (
            <li key={`g${i}`} aria-hidden="true" className="px-2 text-ink-muted">
              …
            </li>
          ) : (
            <li key={it}>
              <button
                type="button"
                onClick={() => onPageChange(it)}
                aria-label={`Page ${it}`}
                aria-current={it === page ? "page" : undefined}
                className={cn(
                  "t-body-strong inline-flex size-8 items-center justify-center rounded-md border max-md:size-11",
                  it === page
                    ? "border-ink bg-ink text-on-night"
                    : "border-transparent text-ink hover:bg-neutral-100",
                  focusRing,
                )}
              >
                {it}
              </button>
            </li>
          ),
        )}
      </ul>
      <Button
        variant="outline"
        size="sm"
        iconRight={<ChevronRight aria-hidden="true" size={16} />}
        disabled={page >= pageCount}
        onClick={() => onPageChange(page + 1)}
        aria-label="Next page"
      >
        <span className="max-md:sr-only">Next</span>
      </Button>
    </nav>
  );
}

export interface CursorPaginationProps {
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  /** e.g. "Showing 1–20 of 134". */
  summary?: ReactNode;
  loading?: boolean;
  className?: string;
}

/** Cursor-based pagination (API list endpoints): previous / next only, no page numbers. */
export function CursorPagination({
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  summary,
  loading,
  className,
}: CursorPaginationProps) {
  return (
    <nav
      aria-label="Pagination"
      className={cn("flex flex-wrap items-center justify-between gap-3", className)}
    >
      <p className="t-small text-ink-muted" aria-live="polite">
        {summary}
      </p>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={!hasPrev || loading}
          onClick={onPrev}
          iconLeft={<ChevronLeft aria-hidden="true" size={16} />}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!hasNext}
          loading={loading}
          onClick={onNext}
          iconRight={<ChevronRight aria-hidden="true" size={16} />}
        >
          Next
        </Button>
      </div>
    </nav>
  );
}
