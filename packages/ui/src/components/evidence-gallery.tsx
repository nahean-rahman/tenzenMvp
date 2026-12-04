import { FileText, ImageIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { CASE_PARTY_LABELS, type CaseParty } from "../lib/cases";
import { formatBytes } from "../lib/file-validation";
import { formatMessageTime } from "../lib/messaging";
import { LoadingRegion, Skeleton } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { focusRing } from "./ui-classes";

/** One evidence file (Dispute `Evidence` row + its upload; UPL-05 authorised URL). */
export interface EvidenceItem {
  id: string;
  fileName: string;
  contentType?: string | null;
  sizeBytes?: number | null;
  /** Authorised UPL-05 path (opens the file). */
  contentUrl: string;
  /** Optional preview for images (same authorisation). Without it images show the image icon. */
  thumbnailUrl?: string | null;
  /** Who added it: the party tag is shown as text. */
  uploadedBy: { name: string; party: Exclude<CaseParty, "system">; companyName?: string | null };
  note?: string | null;
  createdAt: string;
}

export interface EvidenceGalleryProps {
  items: readonly EvidenceItem[];
  /** Accessible name, e.g. "Evidence for DSP-0107". */
  label: string;
  /** `party` groups Buyer / Supplier / Tenzen evidence under sub-headings (WF-107 "Evidence from both sides"). */
  groupBy?: "none" | "party";
  /** Heading level of the group headings (default 3). */
  headingLevel?: 3 | 4;
  /** Upload control or "Add Evidence" button rendered under the gallery (screen-owned, J5 limits). */
  footer?: ReactNode;
  timeZone?: string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  className?: string;
}

const PARTY_ORDER: Exclude<CaseParty, "system">[] = ["buyer", "supplier", "staff"];
const isImage = (t?: string | null) => !!t && t.startsWith("image/");

/**
 * Dispute evidence (BR-DSP-07; WF-073/107, WF-105, WF-108): a grid of file cards, each one link that opens the
 * file in a new tab and says so, with the file type and size, who added it (party as text: Buyer, Supplier,
 * Tenzen), when, and the note. Image previews have empty alt (the link text names the file). Sizes on its own
 * width: 1 column, 2 from 448 px, 3 from 768 px.
 */
export function EvidenceGallery({
  items,
  label,
  groupBy = "none",
  headingLevel = 3,
  footer,
  timeZone = "UTC",
  loading,
  error,
  onRetry,
  emptyTitle = "No evidence yet",
  emptyDescription = "Photos and documents added by the buyer, the supplier or Tenzen appear here.",
  className,
}: EvidenceGalleryProps) {
  if (loading)
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div aria-hidden="true" className="grid grid-cols-2 gap-3">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-40 w-full" />
          ))}
        </div>
      </LoadingRegion>
    );
  if (error)
    return (
      <ErrorState
        title={`${label} could not load`}
        message={error}
        headingLevel={3}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  const H = `h${headingLevel}` as "h3" | "h4";
  return (
    <div className={cn("@container flex flex-col gap-4", className)} data-evidence="">
      {items.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} headingLevel={3} />
      ) : groupBy === "party" ? (
        <div role="group" aria-label={label} className="flex flex-col gap-5">
          {PARTY_ORDER.map((party) => {
            const group = items.filter((i) => i.uploadedBy.party === party);
            if (!group.length) return null;
            const id = `ev-${label.replace(/\W+/g, "-")}-${party}`;
            return (
              <section key={party} aria-labelledby={id} className="flex flex-col gap-2">
                <H id={id} className="t-body-strong text-ink">
                  {CASE_PARTY_LABELS[party]} evidence{" "}
                  <span className="font-normal text-ink-muted">({group.length})</span>
                </H>
                <EvidenceGrid
                  items={group}
                  label={`${CASE_PARTY_LABELS[party]} evidence`}
                  timeZone={timeZone}
                />
              </section>
            );
          })}
        </div>
      ) : (
        <EvidenceGrid items={items} label={label} timeZone={timeZone} />
      )}
      {footer}
    </div>
  );
}

function EvidenceGrid({
  items,
  label,
  timeZone,
}: {
  items: readonly EvidenceItem[];
  label: string;
  timeZone: string;
}) {
  return (
    <ul
      aria-label={label}
      className="m-0 grid list-none grid-cols-1 gap-3 p-0 @md:grid-cols-2 @3xl:grid-cols-3"
    >
      {items.map((e) => {
        const img = isImage(e.contentType);
        const meta = [
          e.contentType?.split("/")[1]?.toUpperCase(),
          e.sizeBytes ? formatBytes(e.sizeBytes) : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <li
            key={e.id}
            data-party={e.uploadedBy.party}
            className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface-raised"
          >
            <a
              href={e.contentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={cn("group flex min-w-0 flex-col hover:bg-surface", focusRing)}
            >
              <span
                aria-hidden="true"
                className="flex h-32 items-center justify-center overflow-hidden border-b border-line bg-surface text-ink-muted"
              >
                {img && e.thumbnailUrl ? (
                  <img
                    src={e.thumbnailUrl}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                ) : img ? (
                  <ImageIcon size={28} />
                ) : (
                  <FileText size={28} />
                )}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5 px-3 pt-2">
                <span
                  className="t-body-strong line-clamp-2 break-all text-ink group-hover:underline"
                  title={e.fileName}
                >
                  {e.fileName}
                </span>
                {meta ? <span className="t-small text-ink-muted">{meta}</span> : null}
                <span className="sr-only">(opens in a new tab)</span>
              </span>
            </a>
            <div className="flex min-w-0 flex-col gap-1 px-3 pt-1 pb-3">
              <p className="t-small text-ink-muted [overflow-wrap:anywhere]">
                <span className="t-mono-caps mr-1 rounded-sm bg-neutral-100 px-1.5 text-ink uppercase">
                  {CASE_PARTY_LABELS[e.uploadedBy.party]}
                </span>
                <span className="text-ink">{e.uploadedBy.name}</span>
                {e.uploadedBy.companyName ? <>, {e.uploadedBy.companyName}</> : null}
                <span aria-hidden="true"> · </span>
                <span className="sr-only">, added </span>
                <time dateTime={e.createdAt}>{formatMessageTime(e.createdAt, timeZone)}</time>
              </p>
              {e.note ? (
                <p className="t-small text-ink whitespace-pre-line [overflow-wrap:anywhere]">
                  <span className="sr-only">Note: </span>
                  {e.note}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
