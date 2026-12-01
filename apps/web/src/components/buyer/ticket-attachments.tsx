"use client";
import { useEffect, useRef } from "react";
import { FileUpload, type UploadItem } from "@tenzen/ui";
import { uploadFile } from "./api";

export const MAX_TICKET_ATTACHMENTS = 5;

/** Upload ids of the finished files, and whether any file is still uploading. */
export function attachmentState(items: readonly UploadItem[]) {
  return {
    uploadIds: items.flatMap((i) => (i.status === "done" && i.result?.id ? [i.result.id] : [])),
    uploading: items.some((i) => i.status === "uploading"),
  };
}

/**
 * Ticket attachments (RTKT-02 / RTKT-04 `attachmentUploadIds`): up to 5 images or PDFs uploaded with purpose
 * `ticket_attachment` through UPL-01 → storage → UPL-02 (private, BR-FILE-03). Change `resetKey` to clear the list
 * after a successful send.
 */
export function TicketAttachments({
  workspaceKey,
  onChange,
  resetKey,
  label = "ticket attachments",
}: {
  workspaceKey: string | null;
  onChange: (items: readonly UploadItem[]) => void;
  resetKey: number;
  label?: string;
}) {
  const current = useRef(resetKey);
  useEffect(() => {
    current.current = resetKey;
  }, [resetKey]);
  return (
    <FileUpload
      key={resetKey}
      label={label}
      listTestId="ticket-attachment-list"
      maxFiles={MAX_TICKET_ATTACHMENTS}
      onItemsChange={(next) => {
        const k = resetKey;
        queueMicrotask(() => {
          if (k === current.current) onChange(next);
        });
      }}
      onUpload={async (file, ctx) => ({
        id: await uploadFile(file, "ticket_attachment", ctx, workspaceKey),
      })}
    />
  );
}
