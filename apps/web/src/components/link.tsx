"use client";
import NextLink from "next/link";
import type { ComponentProps } from "react";

/**
 * `next/link` without automatic prefetching, for the marketplace and its catalog link lists (cards, pagination,
 * category tiles, menus, related items). Every server-rendered catalog page request consumes one `public-read` unit
 * (security M2 M-2, server/http/page-rate-limit.ts), and Next's viewport / hover prefetches are page requests: one view
 * of /suppliers spent 77 of the 120-per-minute budget. Navigation still works; it simply fetches on click. Pass
 * `prefetch` explicitly where a single, likely next step is worth it.
 */
export default function Link({ prefetch = false, ...props }: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={prefetch} {...props} />;
}
