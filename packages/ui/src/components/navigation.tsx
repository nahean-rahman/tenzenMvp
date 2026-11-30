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
                    className={cn("[overflow-wrap:anywhere]", last && "text-ink font-semibold")}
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
  /** Button mode (console lists): called with the new page. Optional in link mode (e.g. to track a click). */
  onPageChange?: (page: number) => void;
  /**
   * Link mode (public listings, ADR-007): every page is a real `<a href>` (`?page=N`, crawlable, works without JS).
   * Build hrefs with `pageHref(path, searchParams, n)`.
   */
  hrefForPage?: (page: number) => string;
  linkComponent?: ComponentType<{
    href: string;
    className?: string;
    children: ReactNode;
    rel?: string;
    "aria-label"?: string;
    "aria-current"?: "page";
    onClick?: () => void;
  }>;
  /** Landmark name; use distinct names when a page has two paginations. */
  label?: string;
  className?: string;
}

const pageItemClass = (current: boolean) =>
  cn(
    "t-body-strong inline-flex size-8 items-center justify-center rounded-md border max-md:size-11",
    current
      ? "border-ink bg-ink text-on-night"
      : "border-transparent text-ink hover:bg-neutral-100",
    focusRing,
  );

const stepLinkClass = cn(
  "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md border border-line-strong bg-surface-raised px-3 text-[14px] leading-5 font-semibold text-ink hover:bg-neutral-100 max-md:min-h-11 max-md:min-w-11",
  focusRing,
);
const stepDisabledClass =
  "inline-flex min-h-8 cursor-not-allowed items-center justify-center gap-1.5 rounded-md border border-line bg-neutral-100 px-3 text-[14px] leading-5 font-semibold text-ink-muted max-md:min-h-11 max-md:min-w-11";

/**
 * Numbered pagination with ellipsis and prev/next. Current page uses aria-current="page".
 * Button mode (`onPageChange`) for console lists; link mode (`hrefForPage`) for public, crawlable listings.
 */
export function Pagination({
  page,
  pageCount,
  onPageChange,
  hrefForPage,
  linkComponent: Link = "a" as unknown as NonNullable<PaginationProps["linkComponent"]>,
  label = "Pagination",
  className,
}: PaginationProps) {
  if (pageCount <= 1) return null;
  const items = pageWindow(page, pageCount);
  if (hrefForPage) {
    const step = (dir: -1 | 1) => {
      const target = page + dir;
      const enabled = target >= 1 && target <= pageCount;
      const text = dir < 0 ? "Previous" : "Next";
      const icon =
        dir < 0 ? (
          <ChevronLeft aria-hidden="true" size={16} />
        ) : (
          <ChevronRight aria-hidden="true" size={16} />
        );
      const body = (
        <>
          {dir < 0 ? icon : null}
          <span className="max-md:sr-only">{text}</span>
          {dir > 0 ? icon : null}
        </>
      );
      if (!enabled) {
        return (
          <span aria-disabled="true" className={stepDisabledClass}>
            {body}
          </span>
        );
      }
      return (
        <Link
          href={hrefForPage(target)}
          rel={dir < 0 ? "prev" : "next"}
          aria-label={`${text} page`}
          className={stepLinkClass}
          {...(onPageChange ? { onClick: () => onPageChange(target) } : {})}
        >
          {body}
        </Link>
      );
    };
    return (
      <nav aria-label={label} className={cn("flex flex-wrap items-center gap-1", className)}>
        {step(-1)}
        <ul className="flex flex-wrap items-center gap-1">
          {items.map((it, i) =>
            it === "gap" ? (
              <li key={`g${i}`} aria-hidden="true" className="px-2 text-ink-muted">
                …
              </li>
            ) : (
              <li key={it}>
                <Link
                  href={hrefForPage(it)}
                  aria-label={`Page ${it}`}
                  {...(it === page ? { "aria-current": "page" as const } : {})}
                  className={pageItemClass(it === page)}
                  {...(onPageChange ? { onClick: () => onPageChange(it) } : {})}
                >
                  {it}
                </Link>
              </li>
            ),
          )}
        </ul>
        {step(1)}
      </nav>
    );
  }
  return (
    <nav aria-label={label} className={cn("flex flex-wrap items-center gap-1", className)}>
      <Button
        variant="outline"
        size="sm"
        iconLeft={<ChevronLeft aria-hidden="true" size={16} />}
        disabled={page <= 1}
        onClick={() => onPageChange?.(page - 1)}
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
                onClick={() => onPageChange?.(it)}
                aria-label={`Page ${it}`}
                aria-current={it === page ? "page" : undefined}
                className={pageItemClass(it === page)}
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
        onClick={() => onPageChange?.(page + 1)}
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
