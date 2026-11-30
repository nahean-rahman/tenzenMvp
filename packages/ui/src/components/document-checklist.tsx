"use client";
import { FileText, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { formatDate } from "@tenzen/shared";
import { cn } from "../cn";
import { checklistActionLabel, checklistSummary } from "../lib/document-checklist";
import { DOCUMENT_RULE, IMAGE_RULE, type FileRule } from "../lib/file-validation";
import { StatusBadge } from "./badge";
import { Button } from "./button";
import { FileUpload, type UploadContext, type UploadResult } from "./file-upload";
import { LoadingRegion, Skeleton } from "./skeleton";
import { EmptyState, ErrorState } from "./states";

export interface DocumentChecklistItem {
  id: string;
  /** Document kind, e.g. "Trade License", "Export Registration Certificate (ERC)". */
  label: string;
  /** Short help shown under the label, e.g. "All pages, including stamps". */
  description?: string;
  required?: boolean;
  /** A `document` status key from status.ts: not_uploaded, pending_review, approved, rejected, info_requested, expiring, expired. */
  status: string;
  uploadedAt?: Date | string;
  expiresAt?: Date | string;
  /** Reviewer note (rejection or info-request reason), shown as plain text. */
  reviewNote?: string;
  /** Row-level error, e.g. the last replace failed on the server. */
  error?: string;
  /** Hide the upload/replace action for this row (e.g. under review and locked). */
  locked?: boolean;
  /** Extra row actions (e.g. a "View" link to the stored file). */
  actions?: ReactNode;
}

export interface DocumentChecklistProps {
  items: readonly DocumentChecklistItem[];
  /** Accessible list name, e.g. "Verification documents". */
  label: string;
  /** Uploads a file for one row. Same contract as FileUpload.onUpload plus the row id. */
  onUpload?: (itemId: string, file: File, ctx: UploadContext) => Promise<UploadResult | void>;
  /** Accepted files. Default: PDF documents and JPG/PNG/WebP scans (D-25 J5 limits). */
  rules?: readonly FileRule[];
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  /** Disables every upload action (e.g. read-only reviewer view or while the case is submitted). */
  disabled?: boolean;
  /** Reason shown when `disabled` (keeps the buttons focusable). */
  disabledReason?: string;
  /** Shows "x of y required documents approved" above the list. Default true. */
  showSummary?: boolean;
  className?: string;
}

const ERROR_STATUSES = new Set(["rejected", "expired"]);

/**
 * Verification / product document checklist (WF-033, WF-034, WF-041, WF-087). Each row: document kind, required
 * marker (text, not only *), dates, status badge, and an Upload/Replace toggle that reveals the shared FileUpload for
 * that row (aria-expanded + aria-controls). Rejected/expired rows and row errors get an error border AND text.
 */
export function DocumentChecklist({
  items,
  label,
  onUpload,
  rules = [DOCUMENT_RULE, IMAGE_RULE],
  loading,
  error,
  onRetry,
  disabled,
  disabledReason,
  showSummary = true,
  className,
}: DocumentChecklistProps) {
  const [open, setOpen] = useState<string | null>(null);
  const uid = useId();
  const listRef = useRef<HTMLUListElement>(null);
  // A11Y-05: the row the user is working in. When an upload locks the row (pending review), its toggle and panel
  // unmount while focus is inside them; focus then moves to the row itself, which reads its label and new status.
  const working = useRef<{ id: string; locked: boolean } | null>(null);
  useEffect(() => {
    const w = working.current;
    if (!w) return;
    const now = items.find((x) => x.id === w.id);
    const active = typeof document !== "undefined" ? document.activeElement : null;
    const lost = !active || active === document.body || !active.isConnected;
    if (now && Boolean(now.locked) !== w.locked && lost) {
      listRef.current?.querySelector<HTMLElement>(`li[data-doc="${CSS.escape(w.id)}"]`)?.focus();
    }
    if (now) working.current = { id: w.id, locked: Boolean(now.locked) };
  });

  if (loading) {
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div aria-hidden="true" className="flex flex-col divide-y divide-line">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3 py-3">
              <Skeleton className="size-10 shrink-0" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-3.5 w-1/2" />
                <Skeleton className="h-3 w-1/3" />
              </div>
              <Skeleton className="h-6 w-20 rounded-pill" />
            </div>
          ))}
        </div>
      </LoadingRegion>
    );
  }
  if (error) {
    return (
      <ErrorState
        title="Documents could not load"
        message={error}
        headingLevel={3}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        title="No documents required"
        description="Nothing needs uploading here right now."
        headingLevel={3}
        {...(className ? { className } : {})}
      />
    );
  }

  const summary = checklistSummary(items);
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {showSummary && summary.required > 0 ? (
        <p className="t-small text-ink-muted" id={`${uid}-summary`}>
          {summary.requiredApproved} of {summary.required} required documents approved
          {summary.needsAction > 0
            ? ` · ${summary.needsAction} need${summary.needsAction === 1 ? "s" : ""} action`
            : ""}
        </p>
      ) : null}
      <ul
        aria-label={label}
        {...(showSummary && summary.required > 0 ? { "aria-describedby": `${uid}-summary` } : {})}
        className="m-0 flex list-none flex-col p-0"
        ref={listRef}
        onBlurCapture={(e) => {
          // Focus left the list for another control: stop tracking (a removed control blurs with no target).
          if (e.relatedTarget && !listRef.current?.contains(e.relatedTarget as Node)) working.current = null;
        }}
      >
        {items.map((it) => {
          const panelId = `${uid}-${it.id}-upload`;
          const isOpen = open === it.id;
          const bad = ERROR_STATUSES.has(it.status) || Boolean(it.error);
          const action = checklistActionLabel(it.status);
          const meta =
            it.expiresAt !== undefined
              ? `${it.status === "expired" ? "Expired" : "Expires"} ${formatDate(it.expiresAt)}`
              : it.uploadedAt !== undefined
                ? `Uploaded ${formatDate(it.uploadedAt)}`
                : it.required
                  ? "Required"
                  : "Optional";
          return (
            <li
              key={it.id}
              data-status={it.status}
              data-doc={it.id}
              tabIndex={-1}
              onFocusCapture={() => {
                working.current = { id: it.id, locked: Boolean(it.locked) };
              }}
              className={cn(
                "flex flex-col gap-3 border-b border-line py-3 outline-none last:border-b-0 focus-visible:shadow-focus",
                bad && "rounded-md border border-l-4 border-error bg-error-tint px-3 last:border-b",
              )}
            >
              <div className="flex flex-wrap items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink"
                >
                  <FileText size={20} />
                </span>
                <div className="min-w-0 flex-1 basis-48">
                  <p className="t-body-strong text-ink">
                    {it.label}
                    {it.required ? (
                      <span className="t-small ml-2 font-normal text-ink-muted">(required)</span>
                    ) : null}
                  </p>
                  <p className="t-mono-caps text-ink-muted uppercase">{meta}</p>
                  {it.description ? (
                    <p className="t-small mt-0.5 text-ink-muted">{it.description}</p>
                  ) : null}
                </div>
                <StatusBadge domain="document" status={it.status} />
                {it.actions}
                {onUpload && !it.locked ? (
                  <Button
                    size="sm"
                    variant={it.status === "not_uploaded" ? "outline" : "info"}
                    // UX-29: an open upload panel is closed with "Hide Upload" and an X, not "Close" with an upload icon.
                    iconLeft={
                      isOpen ? <X aria-hidden="true" size={14} /> : <Upload aria-hidden="true" size={14} />
                    }
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    aria-label={`${isOpen ? "Hide Upload" : action} ${it.label}`}
                    {...(disabled
                      ? { disabledReason: disabledReason ?? "Uploads are not available right now." }
                      : {})}
                    onClick={() => setOpen(isOpen ? null : it.id)}
                  >
                    {isOpen ? "Hide Upload" : action}
                  </Button>
                ) : null}
              </div>
              {it.reviewNote ? (
                <p className="t-body rounded-md bg-surface px-3 py-2 text-ink">
                  <span className="t-body-strong">Reviewer note: </span>
                  {it.reviewNote}
                </p>
              ) : null}
              {it.error ? (
                <p role="alert" className="t-small text-error-strong">
                  {it.error}
                </p>
              ) : null}
              {onUpload && !it.locked ? (
                <div
                  id={panelId}
                  hidden={!isOpen}
                  role="group"
                  aria-label={`${action} ${it.label}`}
                >
                  {isOpen ? (
                    <FileUpload
                      multiple={false}
                      rules={rules}
                      disabled={disabled}
                      onUpload={(file, ctx) => onUpload(it.id, file, ctx)}
                    />
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
