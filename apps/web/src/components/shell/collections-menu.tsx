"use client";
import { ChevronDown } from "lucide-react";
import Link from "@/components/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@tenzen/ui";

/** CATL-10 `CollectionSummary` fields the shell needs. */
export interface CollectionLink {
  slug: string;
  title: string;
}

/**
 * Header "Collections" menu (WF-010, D-10): the live collections from CATL-10, each opening `/collections/:slug`.
 * Rendered only while FF_COLLECTIONS is on and at least one collection is live.
 */
export function CollectionsMenu({ collections }: { collections: CollectionLink[] }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        data-testid="collections-menu-trigger"
        className="t-body-strong inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md px-3 whitespace-nowrap text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
      >
        Collections
        <ChevronDown aria-hidden="true" size={14} className="text-ink-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64" align="start" data-testid="collections-menu">
        {collections.map((c) => (
          <DropdownMenuItem key={c.slug} asChild>
            <Link href={`/collections/${c.slug}`}>{c.title}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
