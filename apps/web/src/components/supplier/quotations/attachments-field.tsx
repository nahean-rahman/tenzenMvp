"use client";
// Lazy island (carry-over C2): quotation attachments (PI draft, spec sheet; spec 05 §9). Files go through UPL-01 →
// storage → UPL-02 with purpose `quotation_attachment` (private, BR-FILE-01/02: PDF ≤ 20 MB, JPG/PNG/WEBP ≤ 10 MB);
// SQT-02/04/07 accept only the caller's own ready uploads (`attachmentUploadIds`, up to 10, the list replaces the
// stored one).
import { FileText, ImageIcon, X } from "lucide-react";
import { useRef, useState } from "react";
import { FileUpload, IconButton, formatBytes, type UploadItem } from "@tenzen/ui";
import { uploadFile } from "./api";
import { MAX_ATTACHMENTS, type AttachmentRef } from "./quotation-model";

export default function AttachmentsField({
  attachments,
  onChange,
  workspaceKey,
  disabled,
}: {
  attachments: readonly AttachmentRef[];
  onChange: (update: (prev: AttachmentRef[]) => AttachmentRef[]) => void;
  workspaceKey: string | null;
  disabled?: boolean;
}) {
  // Uploads finished in this visit are listed by the uploader itself; the list above shows the stored ones.
  const session = useRef(new Set<string>());
  // Files the uploader has listed as done. Only a file that leaves that list was removed by the user; one still
  // uploading (its UPL-02 already finished) is not "gone" (T5-28: item changes are reported after commit).
  const listed = useRef(new Set<string>());
  const [sessionIds, setSessionIds] = useState<ReadonlySet<string>>(new Set());
  const stored = attachments.filter((a) => !sessionIds.has(a.uploadId));
  return (
    <div className="flex flex-col gap-3" data-testid="quotation-attachments">
      {stored.length ? (
        <ul
          className="flex flex-col"
          aria-label="Attached files"
          data-testid="quotation-attachment-list"
        >
          {stored.map((a) => {
            const image = (a.contentType ?? "").startsWith("image/");
            return (
              <li
                key={a.uploadId}
                className="flex items-center gap-3 border-b border-line py-3 last:border-b-0"
              >
                <span
                  aria-hidden="true"
                  className="flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink"
                >
                  {image ? <ImageIcon size={18} /> : <FileText size={18} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="t-body-strong block text-ink [overflow-wrap:anywhere]">
                    {a.contentUrl ? (
                      <a href={a.contentUrl} className="underline underline-offset-2" download>
                        {a.fileName}
                      </a>
                    ) : (
                      a.fileName
                    )}
                  </span>
                  {a.sizeBytes !== null ? (
                    <span className="t-small text-ink-muted">{formatBytes(a.sizeBytes)}</span>
                  ) : null}
                </span>
                {disabled ? null : (
                  <IconButton
                    label={`Remove ${a.fileName}`}
                    variant="ghost"
                    icon={<X aria-hidden="true" size={18} />}
                    onClick={() =>
                      onChange((prev) => prev.filter((x) => x.uploadId !== a.uploadId))
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {disabled ? null : stored.length < MAX_ATTACHMENTS ? (
        <FileUpload
          label="Quotation attachments"
          listTestId="quotation-upload-list"
          maxFiles={MAX_ATTACHMENTS - stored.length}
          onItemsChange={(items: readonly UploadItem[]) => {
            // A file removed from the uploader's list is detached from the quotation too.
            const live = new Set(
              items.flatMap((i) => (i.status === "done" && i.result?.id ? [i.result.id] : [])),
            );
            const gone = [...listed.current].filter((id) => !live.has(id) && session.current.has(id));
            listed.current = live;
            if (!gone.length) return;
            for (const id of gone) session.current.delete(id);
            setSessionIds(new Set(session.current));
            queueMicrotask(() =>
              onChange((prev) => prev.filter((a) => !gone.includes(a.uploadId))),
            );
          }}
          onUpload={async (file, ctx) => {
            const id = await uploadFile(file, "quotation_attachment", ctx, workspaceKey);
            session.current.add(id);
            setSessionIds(new Set(session.current));
            onChange((prev) => [
              ...prev,
              { uploadId: id, fileName: file.name, sizeBytes: file.size, contentType: file.type },
            ]);
            return { id };
          }}
        />
      ) : (
        <p className="t-small text-ink-muted">
          You&apos;ve attached {MAX_ATTACHMENTS} files, the most a quotation can carry. Remove one
          to add another.
        </p>
      )}
    </div>
  );
}
