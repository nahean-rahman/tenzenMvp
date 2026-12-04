"use client";
// Shared pieces of the party and admin dispute screens (T5-16): the stage rail (WF-105 "Dispute Stages", WF-073
// status rail), the evidence uploader (`dispute_evidence`, D-25 J5: images ≤ 10 MB, PDF ≤ 20 MB, up to 10 files per
// DisputeCreate / DisputeEvidenceCreate) and a labelled value for definition lists.
import { Check, Minus } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { DisputeStatus } from "@tenzen/shared";
import { Badge, FileUpload, cn, type UploadItem } from "@tenzen/ui";
import { uploadFile } from "@/components/supplier/api";
import { disputeStages } from "./labels";

/** Upload ids of the finished files, and whether any file is still uploading or failed. */
export function evidenceState(items: readonly UploadItem[]) {
  return {
    uploadIds: items.flatMap((i) => (i.status === "done" && i.result?.id ? [i.result.id] : [])),
    uploading: items.some((i) => i.status === "uploading"),
    failed: items.some((i) => i.status === "error"),
  };
}

/** DisputeCreate / DisputeEvidenceCreate accept at most 10 uploads; DisputeMessageCreate at most 5. */
export const MAX_EVIDENCE_FILES = 10;
export const MAX_MESSAGE_FILES = 5;

/**
 * Evidence uploader: UPL-01 → storage → UPL-02 with purpose `dispute_evidence` (private, read through the dispute;
 * BR-FILE-03, ADR-009 item 3). The FileUpload default rules are D-25 J5 (images ≤ 10 MB, PDF ≤ 20 MB). Change
 * `resetKey` to clear the list after a successful submit.
 */
export function EvidenceUploader({
  workspaceKey,
  onChange,
  resetKey,
  label = "evidence files",
  maxFiles = MAX_EVIDENCE_FILES,
  testId = "evidence-upload",
  disabled,
}: {
  workspaceKey: string | null;
  onChange: (items: readonly UploadItem[]) => void;
  resetKey: number;
  label?: string;
  /** 10 for evidence, 5 for message attachments (DisputeMessageCreate). */
  maxFiles?: number;
  /** Prefix of the list `data-testid` (`<testId>-list`). */
  testId?: string;
  disabled?: boolean;
}) {
  const current = useRef(resetKey);
  useEffect(() => {
    current.current = resetKey;
  }, [resetKey]);
  return (
    <FileUpload
      key={resetKey}
      label={label}
      listTestId={`${testId}-list`}
      maxFiles={maxFiles}
      {...(disabled ? { disabled } : {})}
      onItemsChange={(next) => {
        const k = resetKey;
        queueMicrotask(() => {
          if (k === current.current) onChange(next);
        });
      }}
      onUpload={async (file, ctx) => ({
        id: await uploadFile(file, "dispute_evidence", ctx, workspaceKey),
      })}
    />
  );
}

/**
 * The five dispute stages as an ordered list (never colour-only: the state is a word for screen readers and the done
 * stages carry a check icon). `status` null = intake (Open is reached on submit).
 */
export function DisputeStages({
  status,
  infoRequested,
  headingId,
  dates,
}: {
  status: DisputeStatus | null;
  infoRequested?: boolean;
  /** id of the heading that labels the list. */
  headingId: string;
  /** Optional reached-at per stage (`24 Nov 2026`). */
  dates?: Partial<Record<DisputeStatus, ReactNode>>;
}) {
  const stages = disputeStages(status, infoRequested ?? false);
  return (
    <ol
      aria-labelledby={headingId}
      className="m-0 flex list-none flex-col p-0"
      data-testid="dispute-stages"
    >
      {stages.map((s, i) => {
        const last = i === stages.length - 1;
        return (
          <li
            key={s.status}
            className="relative flex gap-3 pb-4 last:pb-0"
            data-stage={s.status}
            data-state={s.state}
          >
            {!last ? (
              <span
                aria-hidden="true"
                className="absolute top-7 bottom-0 left-[11px] w-0.5 bg-line"
              />
            ) : null}
            <span
              aria-hidden="true"
              className={cn(
                "flex size-6 flex-none items-center justify-center rounded-full border-2",
                s.state === "done" && "border-success-strong bg-success-strong text-white",
                s.state === "current" && "border-brand-orange bg-brand-orange text-white",
                s.state === "upcoming" && "border-line-strong bg-surface-raised",
                s.state === "skipped" && "border-line bg-surface text-ink-muted",
              )}
            >
              {s.state === "done" ? (
                <Check size={14} />
              ) : s.state === "skipped" ? (
                <Minus size={14} />
              ) : null}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span
                className={cn(
                  "t-body flex flex-wrap items-center gap-2",
                  s.state === "current" || s.state === "done"
                    ? "font-semibold text-ink"
                    : "text-ink-muted",
                )}
              >
                {s.label}
                {s.state === "current" ? <Badge tone="action">Current</Badge> : null}
                <span className="sr-only">
                  {s.state === "done"
                    ? ", completed"
                    : s.state === "current"
                      ? ""
                      : s.state === "skipped"
                        ? ", not needed"
                        : ", not reached yet"}
                </span>
              </span>
              {s.caption ? (
                <span className="t-mono-caps text-ink-muted uppercase">{s.caption}</span>
              ) : null}
              {dates?.[s.status] ? (
                <span className="t-small text-ink-muted">{dates[s.status]}</span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** A labelled value in a definition list. */
export function Field({
  label,
  children,
  testId,
}: {
  label: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" {...(testId ? { "data-testid": testId } : {})}>
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body break-words text-ink">{children}</dd>
    </div>
  );
}
