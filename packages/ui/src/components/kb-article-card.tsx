import { BookOpen, Link2 } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { KB_ARTICLE_STATUS_DEFS } from "../lib/cases";
import { Badge } from "./badge";
import { Button } from "./button";
import { DefaultLink, type LinkComponent } from "./link";
import { DateText } from "./misc";
import { focusRing } from "./ui-classes";

/** KB-01 / KB-07 list row (KbArticle). */
export interface KbArticleSummary {
  id: string;
  /** KB- display id when FF is on (BR-GEN-20, B-33). */
  publicId?: string | null;
  title: string;
  excerpt?: string | null;
  category?: string | null;
  status?: "draft" | "published" | "archived" | null;
  updatedAt?: string | null;
  href: string;
}

export interface KbArticleCardProps {
  article: KbArticleSummary;
  /** Ticket detail KB panel: one click inserts a link into the reply (07). Renders "Insert Link". */
  onInsertLink?: (article: KbArticleSummary) => void;
  /** Extra actions (e.g. "Edit" for `support.kb.manage`, WF-083 FF_KB_EDITOR). */
  actions?: ReactNode;
  /** Show the Draft / Published / Archived badge (staff list). */
  showStatus?: boolean;
  /** `card` (list grids) or `compact` (side panel). */
  variant?: "card" | "compact";
  headingLevel?: 2 | 3 | 4;
  linkComponent?: LinkComponent;
  className?: string;
}

/**
 * Knowledge base article card (WF-082 list, WF-079 KB panel, WF-083). The title is the one link to the article;
 * buttons sit beside it, never inside the link. Status is a word badge; the date shows as `24 Nov 2026`. Wraps
 * long titles at 375 px.
 */
export function KbArticleCard({
  article: a,
  onInsertLink,
  actions,
  showStatus,
  variant = "card",
  headingLevel = 3,
  linkComponent: Link = DefaultLink,
  className,
}: KbArticleCardProps) {
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  const status = a.status ? KB_ARTICLE_STATUS_DEFS[a.status] : undefined;
  const compact = variant === "compact";
  return (
    <article
      data-kb-article={a.id}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-surface-raised",
        compact ? "p-3" : "p-4",
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <BookOpen aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-ink-muted" />
        <H
          className={cn(
            "min-w-0 flex-1 text-ink",
            compact ? "t-small font-semibold" : "t-body-strong",
          )}
        >
          {/*
           * UX-M6-7: a title can wrap onto several lines at 375, where tapTarget's centred ::after box misplaces the
           * hit area of an inline link. Below md the link is a block of at least 44 px instead (ui-classes note).
           */}
          <Link
            href={a.href}
            className={cn(
              "rounded-sm [overflow-wrap:anywhere] hover:underline max-md:block max-md:min-h-11",
              focusRing,
            )}
          >
            {a.title}
          </Link>
        </H>
        {showStatus && status ? (
          <Badge tone={status.tone} data-status={a.status ?? undefined}>
            {status.label}
          </Badge>
        ) : null}
      </div>
      {a.excerpt && !compact ? (
        <p className="t-small line-clamp-3 text-ink-muted [overflow-wrap:anywhere]">{a.excerpt}</p>
      ) : null}
      {a.category || a.updatedAt || a.publicId ? (
        <p className="t-small flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
          {a.publicId ? <span className="t-mono-id">{a.publicId}</span> : null}
          {a.category ? <span>{a.category}</span> : null}
          {a.updatedAt ? (
            <span>
              Updated <DateText value={a.updatedAt} />
            </span>
          ) : null}
        </p>
      ) : null}
      {onInsertLink || actions ? (
        <div className="flex flex-wrap gap-2">
          {onInsertLink ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onInsertLink(a)}
              aria-label={`Insert link to "${a.title}" into the reply`}
            >
              <Link2 aria-hidden="true" size={14} />
              Insert Link
            </Button>
          ) : null}
          {actions}
        </div>
      ) : null}
    </article>
  );
}
