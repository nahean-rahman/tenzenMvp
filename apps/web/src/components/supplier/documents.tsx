"use client";
import { Download } from "lucide-react";
import { useCallback } from "react";
import {
  Button,
  DocumentChecklist,
  useToast,
  type DocumentChecklistItem,
  type UploadContext,
} from "@tenzen/ui";
import {
  UploadError,
  addDocument,
  describeFailure,
  replaceDocument,
  uploadFile,
  type SupplierVerification,
  type VerificationDocument,
} from "./api";
import { docLabel } from "./copy";

/** Case statuses in which a reviewer owns the document set (VER-02 409 kind_present / VER-04 409). */
export const CASE_IN_REVIEW = ["submitted", "in_review", "resubmitted", "escalated"] as const;
/** Statuses whose file the supplier may replace (VER-03: approved documents only once expiring or expired). */
const REPLACEABLE = new Set([
  "not_uploaded",
  "pending_review",
  "rejected",
  "info_requested",
  "expiring",
  "expired",
]);

/** Latest document of a kind: one carrying a file wins. */
export function latestDoc(v: SupplierVerification, kind: string): VerificationDocument | undefined {
  return v.documents.filter((d) => d.kind === kind).at(-1);
}

const REJECT_REASON_LABELS: Record<string, string> = {
  illegible: "Hard to read",
  expired: "Expired",
  name_mismatch: "Name doesn't match",
  wrong_document: "Wrong document",
  suspected_tampering: "Needs a clean original",
  other: "Needs changes",
};

export interface DocumentRowSpec {
  kind: string;
  /** Overrides the shared label (e.g. "Upload corrected ERC (all pages)"). */
  label?: string;
  description?: string;
  required?: boolean;
}

/** VER-01 data → DocumentChecklist rows for the given kinds (shared statuses, dates and reviewer notes). */
export function documentItems(
  v: SupplierVerification,
  rows: readonly DocumentRowSpec[],
  opts: { canWrite: boolean },
): DocumentChecklistItem[] {
  const inReview = (CASE_IN_REVIEW as readonly string[]).includes(v.status);
  return rows.map((row) => {
    const doc = latestDoc(v, row.kind);
    const entry = v.checklist.find((c) => c.kind === row.kind);
    const status = doc?.status ?? entry?.status ?? "not_uploaded";
    const note =
      doc && (doc.status === "rejected" || doc.status === "info_requested")
        ? [
            doc.rejectReasonCode ? REJECT_REASON_LABELS[doc.rejectReasonCode] : null,
            doc.adminComment,
          ]
            .filter(Boolean)
            .join(": ")
        : "";
    const locked =
      !opts.canWrite ||
      !REPLACEABLE.has(status) ||
      // While a reviewer holds the case only documents they sent back can change.
      (inReview && status !== "rejected" && status !== "info_requested");
    return {
      id: row.kind,
      label: row.label ?? docLabel(row.kind),
      ...(row.description ? { description: row.description } : {}),
      required: row.required ?? (entry ? entry.requiredFor !== "optional" : false),
      status,
      ...(doc?.expiresAt
        ? { expiresAt: doc.expiresAt }
        : doc
          ? { uploadedAt: doc.uploadedAt }
          : {}),
      ...(note ? { reviewNote: note } : {}),
      locked,
      ...(doc
        ? {
            actions: (
              <Button asChild size="sm" variant="ghost">
                <a
                  href={doc.contentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`View ${row.label ?? docLabel(row.kind)} (${doc.fileName})`}
                  data-testid={`doc-view-${row.kind}`}
                >
                  <Download aria-hidden="true" size={14} />
                  View
                </a>
              </Button>
            ),
          }
        : {}),
    };
  });
}

/**
 * Upload or replace one verification document: UPL-01 → bytes → UPL-02, then VER-02 (first file of a kind) or VER-03
 * (replacing an existing file). Calls `onChanged` with the saved document so the caller can refetch VER-01.
 */
export function useDocumentUpload(opts: {
  verification: SupplierVerification | null;
  workspaceKey: string | null;
  onChanged: (doc: VerificationDocument) => void;
}) {
  const toast = useToast();
  const { verification, workspaceKey, onChanged } = opts;
  return useCallback(
    async (kind: string, file: File, ctx: UploadContext) => {
      const uploadId = await uploadFile(file, "verification_document", ctx, workspaceKey);
      const existing = verification ? latestDoc(verification, kind) : undefined;
      const r = existing
        ? await replaceDocument(existing.id, { uploadId })
        : await addDocument({ kind, uploadId });
      if (!r.ok) throw new UploadError(describeFailure(r), r);
      toast.toast({ tone: "success", title: `${docLabel(kind)} uploaded` });
      onChanged(r.data);
      return { id: r.data.id };
    },
    [verification, workspaceKey, onChanged, toast],
  );
}

/** A labelled DocumentChecklist bound to VER-01 for a subset of kinds. */
export function VerificationDocuments({
  verification,
  rows,
  label,
  canWrite,
  workspaceKey,
  onChanged,
  loading,
  error,
  onRetry,
  showSummary,
  testId,
}: {
  verification: SupplierVerification | null;
  rows: readonly DocumentRowSpec[];
  label: string;
  canWrite: boolean;
  workspaceKey: string | null;
  /** Called after a successful upload with the saved document. */
  onChanged: (doc?: VerificationDocument) => void;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  showSummary?: boolean;
  testId: string;
}) {
  const upload = useDocumentUpload({ verification, workspaceKey, onChanged });
  return (
    <div data-testid={testId}>
      <DocumentChecklist
        label={label}
        items={verification ? documentItems(verification, rows, { canWrite }) : []}
        {...(canWrite ? { onUpload: upload } : {})}
        {...(loading ? { loading } : {})}
        {...(error ? { error } : {})}
        {...(onRetry ? { onRetry } : {})}
        {...(showSummary !== undefined ? { showSummary } : {})}
      />
    </div>
  );
}
