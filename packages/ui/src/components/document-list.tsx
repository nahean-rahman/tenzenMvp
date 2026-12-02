"use client";
import { ChevronDown, Download, FileArchive, FileText } from "lucide-react";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { DOCUMENT_RULE, formatBytes } from "../lib/file-validation";
import {
  ORDER_DOCUMENT_KIND_LABELS,
  documentGroupKey,
  documentKindLabel,
  documentVersions,
  type OrderDocumentKind,
} from "../lib/orders";
import { Button } from "./button";
import { FormField } from "./field";
import { FileUpload, type UploadContext, type UploadItem, type UploadResult } from "./file-upload";
import { Input } from "./inputs";
import { DateText, RecordId } from "./misc";
import { Select } from "./select";
import { LoadingRegion, Skeleton, SkeletonText } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { focusRing } from "./ui-classes";

/** = OrderDocument (contract) with the fields the list shows. */
export interface DocumentItem {
  id: string;
  kind: OrderDocumentKind | string;
  label?: string | null;
  fileName: string;
  contentType?: string | null;
  sizeBytes?: number | null;
  /** UPL-05 path; the browser downloads it with the session cookie (BR-FILE-06). */
  contentUrl: string;
  attachedTo?: "order" | "shipment";
  shipmentId?: string | null;
  uploadedBy: { name: string; companyName?: string | null };
  uploadedAt: string;
}

export interface DocumentUploadConfig {
  /** Kinds the caller may add (SORD-08 key rule: PI / CI / inspection need orders.update, shipping kinds shipments.write). */
  kinds: readonly (OrderDocumentKind | string)[];
  /** Uploads the file (UPL-01/02 with purpose `order_document` / `shipment_document`) and resolves the upload id. */
  onUpload: (file: File, ctx: UploadContext) => Promise<UploadResult | void>;
  /** Attaches the uploaded file (SORD-08 / SSHP-07). Throw to keep the form and show the message. */
  onAdd: (input: { uploadId: string; kind: string; label?: string }) => Promise<void>;
}

export interface DocumentListProps {
  documents: readonly DocumentItem[];
  /** Accessible name, e.g. "Order documents". */
  label: string;
  /** ORD-12 zip path ("Download All"); null for suppliers or when there are no documents. */
  archiveUrl?: string | null;
  /** Show which shipment a document belongs to. */
  showAttachment?: boolean;
  upload?: DocumentUploadConfig;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  className?: string;
}

/**
 * Order and shipment documents (BR-ORD-21; WF-026, WF-050, WF-052, WF-069): one row per kind with its current version,
 * earlier versions behind a disclosure, a named download link per file, "Download All (.zip)" (ORD-12) and, for
 * writers, an add form with the kinds the caller may upload (PDF up to 20 MB, BR-FILE-02). Nothing is replaced or
 * deleted (B-85 off): a new upload of the same kind becomes the next version.
 */
export function DocumentList({
  documents,
  label,
  archiveUrl,
  showAttachment,
  upload,
  loading,
  error,
  onRetry,
  emptyTitle = "No documents yet",
  emptyDescription = "Documents the supplier or Tenzen operations add appear here.",
  className,
}: DocumentListProps) {
  const versions = useMemo(() => documentVersions(documents), [documents]);
  const groups = useMemo(() => {
    const map = new Map<string, DocumentItem[]>();
    for (const d of documents) {
      const k = documentGroupKey(d);
      map.set(k, [...(map.get(k) ?? []), d]);
    }
    return [...map.values()]
      .map((list) =>
        [...list].sort((a, b) => (versions.get(b.id) ?? 0) - (versions.get(a.id) ?? 0)),
      )
      .sort((a, b) => Date.parse(b[0]!.uploadedAt) - Date.parse(a[0]!.uploadedAt));
  }, [documents, versions]);

  if (loading)
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div aria-hidden="true" className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-9 shrink-0 rounded-md" />
              <SkeletonText lines={2} className="flex-1" />
            </div>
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

  return (
    <div className={cn("@container flex flex-col gap-4", className)} data-testid="document-list">
      {documents.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} headingLevel={3} />
      ) : (
        <>
          {archiveUrl ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="t-small text-ink-muted">
                {documents.length} {documents.length === 1 ? "file" : "files"}
              </p>
              <Button asChild variant="outline" size="sm">
                <a href={archiveUrl} download>
                  <FileArchive aria-hidden="true" size={14} />
                  Download All (.zip)
                </a>
              </Button>
            </div>
          ) : null}
          <ul
            aria-label={label}
            className="m-0 flex list-none flex-col divide-y divide-line rounded-lg border border-line bg-surface-raised p-0"
          >
            {groups.map((g) => (
              <DocumentGroup
                key={documentGroupKey(g[0]!)}
                docs={g}
                versions={versions}
                showAttachment={showAttachment}
              />
            ))}
          </ul>
        </>
      )}
      {upload ? <AddDocumentForm config={upload} /> : null}
    </div>
  );
}

function DocumentGroup({
  docs,
  versions,
  showAttachment,
}: {
  docs: DocumentItem[];
  versions: Map<string, number>;
  showAttachment: boolean | undefined;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const [current, ...older] = docs;
  if (!current) return null;
  return (
    <li className="flex flex-col gap-2 p-3 @2xl:p-4" data-kind={current.kind}>
      <DocumentRow
        doc={current}
        version={versions.get(current.id) ?? 1}
        showAttachment={showAttachment}
        current={older.length > 0}
      />
      {older.length ? (
        <div className="flex flex-col gap-2 pl-12">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((o) => !o)}
            className={cn(
              "t-small inline-flex min-h-8 items-center gap-1 self-start rounded-sm text-ink underline underline-offset-2 max-md:min-h-11",
              focusRing,
            )}
          >
            <ChevronDown aria-hidden="true" size={14} className={cn(open && "rotate-180")} />
            Earlier versions ({older.length})
          </button>
          <ul
            id={listId}
            hidden={!open}
            aria-label={`Earlier versions of ${documentKindLabel(current.kind, current.label)}`}
            className="m-0 flex list-none flex-col gap-2 p-0"
          >
            {older.map((d) => (
              <li key={d.id}>
                <DocumentRow
                  doc={d}
                  version={versions.get(d.id) ?? 1}
                  showAttachment={showAttachment}
                  compact
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

function DocumentRow({
  doc,
  version,
  showAttachment,
  current,
  compact,
}: {
  doc: DocumentItem;
  version: number;
  showAttachment: boolean | undefined;
  current?: boolean;
  compact?: boolean;
}) {
  const name = documentKindLabel(doc.kind, doc.label);
  const facts: ReactNode[] = [
    <span key="f" className="[overflow-wrap:anywhere]">
      {doc.fileName}
    </span>,
  ];
  if (doc.sizeBytes) facts.push(<span key="s">{formatBytes(doc.sizeBytes)}</span>);
  if (showAttachment && doc.attachedTo === "shipment" && doc.shipmentId)
    facts.push(
      <span key="a">
        Shipment <RecordId id={doc.shipmentId} className="text-ink-muted" />
      </span>,
    );
  return (
    <div
      className="flex flex-col gap-2 @xl:flex-row @xl:items-center @xl:justify-between"
      data-version={version}
    >
      <div className="flex min-w-0 gap-3">
        {!compact ? (
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink"
          >
            <FileText size={18} />
          </span>
        ) : null}
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="t-body-strong flex flex-wrap items-center gap-2 text-ink">
            <span className="[overflow-wrap:anywhere]">{name}</span>
            <span className="t-mono-caps rounded-sm bg-neutral-100 px-1.5 text-ink-muted">
              v{version}
            </span>
            {current ? <span className="t-small font-normal text-ink-muted">Latest</span> : null}
          </p>
          <p className="t-small text-ink-muted">
            {facts.map((f, i) => (
              <span key={i}>
                {i > 0 ? <span aria-hidden="true"> · </span> : null}
                {f}
              </span>
            ))}
          </p>
          <p className="t-small text-ink-muted">
            <span className="sr-only">Uploaded by </span>
            {doc.uploadedBy.name}
            {doc.uploadedBy.companyName ? `, ${doc.uploadedBy.companyName}` : ""}
            <span aria-hidden="true"> · </span>
            <span className="sr-only">, on </span>
            <DateText value={doc.uploadedAt} />
          </p>
        </div>
      </div>
      <Button asChild variant="outline" size="sm" className="self-start @xl:self-auto">
        <a
          href={doc.contentUrl}
          download={doc.fileName}
          aria-label={`Download ${name} v${version}, ${doc.fileName}`}
        >
          <Download aria-hidden="true" size={14} />
          Download
        </a>
      </Button>
    </div>
  );
}

function AddDocumentForm({ config }: { config: DocumentUploadConfig }) {
  const [kind, setKind] = useState("");
  const [docLabel, setDocLabel] = useState("");
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const kindWrap = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  const uploadWrap = useRef<HTMLDivElement>(null);
  const formId = useId();

  const kindError = !kind ? "Choose the document type." : null;
  const labelError =
    kind === "other" && !docLabel.trim()
      ? "Name the document, for example Phytosanitary certificate."
      : null;
  const fileError = uploading
    ? "Wait for the upload to finish."
    : !uploadId
      ? "Choose a PDF file to upload."
      : null;

  const onItems = (items: readonly UploadItem[]) => {
    const ok = items.find((i) => i.status === "done" && i.result?.id);
    setUploadId(ok?.result?.id ?? null);
    setUploading(items.some((i) => i.status === "uploading"));
  };

  const submit = async () => {
    setAttempted(true);
    setDone("");
    if (kindError) return kindWrap.current?.querySelector<HTMLElement>("button")?.focus();
    if (labelError) return labelRef.current?.focus();
    if (fileError) return uploadWrap.current?.querySelector<HTMLElement>("button")?.focus();
    setBusy(true);
    setFailure(null);
    try {
      const l = docLabel.trim();
      await config.onAdd({
        uploadId: uploadId!,
        kind,
        ...(kind === "other" && l ? { label: l } : {}),
      });
      setDone(`${documentKindLabel(kind, l)} added.`);
      setKind("");
      setDocLabel("");
      setUploadId(null);
      setAttempted(false);
      setResetKey((k) => k + 1);
    } catch (e) {
      setFailure(
        e instanceof Error && e.message ? e.message : "The document wasn't added. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      noValidate
      aria-labelledby={`${formId}-h`}
      className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 id={`${formId}-h`} className="t-body-strong text-ink">
        Add a document
      </h3>
      <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
        <div ref={kindWrap}>
          <FormField
            label="Document type"
            required
            error={attempted && kindError ? kindError : undefined}
          >
            <Select
              value={kind}
              onValueChange={setKind}
              options={config.kinds.map((k) => ({
                value: k,
                label: (ORDER_DOCUMENT_KIND_LABELS as Record<string, string>)[k] ?? k,
              }))}
              placeholder="Choose a type"
              disabled={busy}
            />
          </FormField>
        </div>
        {kind === "other" ? (
          <FormField
            label="Document name"
            required
            error={attempted && labelError ? labelError : undefined}
          >
            <Input
              ref={labelRef}
              value={docLabel}
              maxLength={120}
              onChange={(e) => setDocLabel(e.target.value)}
              disabled={busy}
            />
          </FormField>
        ) : null}
      </div>
      <div ref={uploadWrap} className="flex flex-col gap-1.5">
        <FileUpload
          key={resetKey}
          label="document file"
          rules={[DOCUMENT_RULE]}
          multiple={false}
          maxFiles={1}
          onUpload={config.onUpload}
          onItemsChange={onItems}
          disabled={busy}
        />
        {attempted && fileError ? (
          <p role="alert" className="t-small text-error-strong">
            {fileError}
          </p>
        ) : null}
      </div>
      {failure ? (
        <p role="alert" className="t-body text-error-strong">
          {failure}
        </p>
      ) : null}
      <p role="status" className="sr-only">
        {done}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" loading={busy}>
          Add Document
        </Button>
        {done ? (
          <span className="t-small text-ink-muted" aria-hidden="true">
            {done}
          </span>
        ) : null}
      </div>
    </form>
  );
}
