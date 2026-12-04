"use client";
import { FileText, Lock, MessageSquare } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { CASE_INTERNAL_NOTE_LABEL, CASE_PARTY_LABELS, type CaseParty } from "../lib/cases";
import { formatBytes } from "../lib/file-validation";
import { dayKey, formatClock, formatDayKey, formatMessageTime } from "../lib/messaging";
import { Button } from "./button";
import { SkeletonThread } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { focusRing } from "./ui-classes";

/** Attachment on a case message (UPL-05 authorised URL). */
export interface CaseAttachment {
  uploadId: string;
  fileName: string;
  contentType?: string | null;
  sizeBytes?: number | null;
  contentUrl: string;
}

/** One message in a dispute 3-way thread or a ticket conversation (BR-DSP-07, BR-TKT-08). */
export interface CaseMessage {
  id: string;
  body: string;
  /** Who wrote it: Buyer, Supplier, Tenzen staff, or an automatic line. */
  party: CaseParty;
  sender?: { name: string; companyName?: string | null; role?: string | null } | null;
  /** Staff-only internal note. Parties never receive these (server); the component also drops them for parties. */
  isInternal: boolean;
  isMine: boolean;
  attachments?: readonly CaseAttachment[];
  createdAt: string;
}

export interface CaseThreadProps {
  messages: readonly CaseMessage[];
  /** Accessible name: "Case conversation for DSP-0107". */
  label: string;
  /** `staff` shows internal notes; `party` (buyer / supplier views) never renders them. */
  viewer: "staff" | "party";
  hasOlder?: boolean;
  onLoadOlder?: () => void;
  loadingOlder?: boolean;
  loading?: boolean;
  error?: string | null;
  errorRef?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  timeZone?: string;
  /** Max height of the scrolling log (CSS length). Without it the thread grows with the page. */
  maxHeight?: string;
  className?: string;
}

const PARTY_FRAME: Record<CaseParty, string> = {
  buyer: "border-line border-l-4 border-l-info bg-surface-raised",
  supplier: "border-line border-l-4 border-l-slate-teal-700 bg-surface-raised",
  staff: "border-line border-l-4 border-l-ink bg-slate-teal-50",
  system: "",
};

/**
 * Case conversation (WF-108 mediation, WF-105 case view, WF-079 ticket): one thread for buyer, supplier and Tenzen
 * (CTO D7). Every message carries a visible party tag ("Buyer", "Supplier", "Tenzen") and the sender, so the side is
 * never told by colour or position alone; staff internal notes are dashed yellow cards labelled "Internal note —
 * staff only, never shown to the parties" (BR-DSP-07, BR-TKT-08). Day separators, download links for attachments,
 * "Load Earlier Messages", and a polite announcement for messages that arrive after the first render. Pair with
 * `MessageComposer` (`allowInternal` for staff) for replies.
 */
export function CaseThread({
  messages,
  label,
  viewer,
  hasOlder,
  onLoadOlder,
  loadingOlder,
  loading,
  error,
  errorRef,
  onRetry,
  emptyTitle = "No messages yet",
  emptyDescription = "Messages between the buyer, the supplier and Tenzen appear here.",
  timeZone = "UTC",
  maxHeight,
  className,
}: CaseThreadProps) {
  const shown = viewer === "staff" ? messages : messages.filter((m) => !m.isInternal);
  const last = shown[shown.length - 1];
  const lastId = useRef<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    if (!last) return;
    const prev = lastId.current;
    lastId.current = last.id;
    if (prev === null || prev === last.id) {
      if (prev === null && scroller.current && maxHeight)
        scroller.current.scrollTop = scroller.current.scrollHeight;
      return;
    }
    const who = last.isMine ? "You" : (last.sender?.name ?? CASE_PARTY_LABELS[last.party]);
    setAnnounce(
      last.isInternal
        ? `Internal note added by ${who}.`
        : last.isMine
          ? "Message sent."
          : `New message from ${who} (${CASE_PARTY_LABELS[last.party]}).`,
    );
    const el = scroller.current;
    if (el && maxHeight) {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
    }
  }, [last, maxHeight]);

  if (loading)
    return (
      <div role="status" aria-busy="true" className={className}>
        <span className="sr-only">Loading messages</span>
        <SkeletonThread />
      </div>
    );
  if (error)
    return (
      <ErrorState
        title="Messages couldn't load"
        message={error}
        headingLevel={3}
        {...(errorRef ? { errorRef } : {})}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );

  let prevDay = "";
  return (
    <section
      aria-label={label}
      className={cn("flex min-w-0 flex-col", className)}
      data-case-thread=""
    >
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
      {shown.length === 0 ? (
        <EmptyState
          icon={<MessageSquare size={24} />}
          title={emptyTitle}
          description={emptyDescription}
          headingLevel={3}
        />
      ) : (
        <div
          ref={scroller}
          {...(maxHeight
            ? {
                tabIndex: 0,
                role: "region",
                "aria-label": `${label}, messages`,
                style: { maxHeight },
              }
            : {})}
          className={cn(
            "flex min-w-0 flex-col gap-4",
            maxHeight && "overflow-y-auto pr-1",
            focusRing,
          )}
        >
          {hasOlder && onLoadOlder ? (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" loading={loadingOlder} onClick={onLoadOlder}>
                Load Earlier Messages
              </Button>
            </div>
          ) : null}
          <ol className="m-0 flex min-w-0 list-none flex-col gap-3 p-0">
            {shown.map((m) => {
              const day = dayKey(m.createdAt, timeZone);
              const showDay = day !== prevDay;
              prevDay = day;
              return (
                <Fragment key={m.id}>
                  {showDay ? (
                    <li aria-hidden="true" className="flex items-center gap-3" data-kind="day">
                      <span className="h-px flex-1 bg-line" />
                      <span className="t-mono-caps text-ink-muted">{formatDayKey(day)}</span>
                      <span className="h-px flex-1 bg-line" />
                    </li>
                  ) : null}
                  <CaseMessageItem m={m} timeZone={timeZone} />
                </Fragment>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}

function CaseMessageItem({ m, timeZone }: { m: CaseMessage; timeZone: string }) {
  const time = formatMessageTime(m.createdAt, timeZone);
  if (m.party === "system")
    return (
      <li data-kind="system" className="flex justify-center">
        <p className="t-small max-w-prose rounded-pill bg-neutral-100 px-3 py-1 text-center text-ink-muted">
          {m.body} <span className="sr-only">at</span>{" "}
          <time dateTime={m.createdAt}>{formatClock(m.createdAt, timeZone)}</time>
        </p>
      </li>
    );
  const who = m.isMine ? "You" : (m.sender?.name ?? CASE_PARTY_LABELS[m.party]);
  const partyLabel = CASE_PARTY_LABELS[m.party];
  return (
    <li data-kind={m.isInternal ? "note" : m.party} data-party={m.party} className="flex min-w-0">
      <article
        aria-label={`${m.isInternal ? "Internal note" : "Message"} from ${who}, ${partyLabel}, ${time}`}
        className={cn(
          "flex w-full min-w-0 flex-col gap-2 rounded-lg border px-4 py-3",
          m.isInternal ? "border-dashed border-caution bg-caution-tint" : PARTY_FRAME[m.party],
        )}
      >
        {m.isInternal ? (
          <p className="t-small inline-flex items-center gap-1.5 font-semibold text-caution">
            <Lock aria-hidden="true" size={14} className="shrink-0" />
            {CASE_INTERNAL_NOTE_LABEL}
          </p>
        ) : null}
        <p className="t-small flex flex-wrap items-baseline gap-x-2 gap-y-1 text-ink-muted">
          <span className="t-mono-caps rounded-sm bg-neutral-100 px-1.5 text-ink uppercase">
            {partyLabel}
          </span>
          <span className="font-semibold text-ink [overflow-wrap:anywhere]">{who}</span>
          {m.sender?.companyName || m.sender?.role ? (
            <span className="[overflow-wrap:anywhere]">
              {[m.sender.companyName, m.sender.role].filter(Boolean).join(" · ")}
            </span>
          ) : null}
          <time dateTime={m.createdAt}>{time}</time>
        </p>
        <p className="t-body break-words whitespace-pre-wrap text-ink">{m.body}</p>
        {m.attachments?.length ? (
          <ul aria-label="Attachments" className="m-0 flex list-none flex-col gap-1.5 p-0">
            {m.attachments.map((a) => (
              <li key={a.uploadId}>
                <a
                  href={a.contentUrl}
                  download={a.fileName}
                  className={cn(
                    "t-small inline-flex max-w-full min-h-10 items-center gap-2 rounded-md border border-line bg-surface-raised px-3 py-1.5 text-ink hover:border-ink-subtle",
                    focusRing,
                  )}
                >
                  <FileText aria-hidden="true" size={16} className="shrink-0 text-ink-muted" />
                  {/* A11Y-7: up to two lines instead of a one-line ellipsis; the full name is the title. */}
                  <span className="line-clamp-2 min-w-0 font-semibold break-all" title={a.fileName}>
                    {a.fileName}
                  </span>
                  {a.sizeBytes ? (
                    <span className="shrink-0 text-ink-muted">{formatBytes(a.sizeBytes)}</span>
                  ) : null}
                  <span className="sr-only">(download)</span>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </article>
    </li>
  );
}
