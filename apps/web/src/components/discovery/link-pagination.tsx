"use client";
import Link from "@/components/link";
import { Pagination, pageHref } from "@tenzen/ui";

/**
 * Numbered page links for a public listing (ADR-007: real `?page=N` hrefs, page 1 is the bare path, other query
 * parameters kept). A client wrapper only because `hrefForPage` is a function; the links work without JavaScript.
 */
export function LinkPagination({
  path,
  query,
  page,
  pageCount,
  label = "Result pages",
}: {
  path: string;
  /** Current query string without the leading `?`. */
  query: string;
  page: number;
  pageCount: number;
  label?: string;
}) {
  return (
    <Pagination
      page={page}
      pageCount={pageCount}
      hrefForPage={(n) => pageHref(path, query, n)}
      linkComponent={Link}
      label={label}
    />
  );
}
