"use client";
import { ChevronLeft, ChevronRight, Download, FileText, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, IconButton, InlineAlert, LoadingRegion, Skeleton, StatusBadge } from "@tenzen/ui";
import { isSessionFailure, type VerificationDocument } from "./api";
import { PREVIEW_MIME, dateText, docKindLabel, fileSizeText, sniffPreviewKind } from "./labels";

type Preview =
  | { state: "loading" }
  | { state: "ready"; url: string; kind: "pdf" | "png" | "jpeg" | "webp" }
  | { state: "unsupported"; url: string }
  | { state: "error"; status: number };

/**
 * Loads a private document for in-page viewing. Security L-2: UPL-05 answers 302 to a short-lived URL that sends
 * `Content-Disposition: attachment`, so the file is fetched (cookie session, server permission check), its first
 * bytes are checked, and only a real PDF or image becomes a typed blob: object URL. Anything else is offered as a
 * download only, never rendered.
 */
function usePreview(doc: VerificationDocument | null): Preview {
  const key = doc ? `${doc.id}:${doc.uploadId}` : "";
  const contentUrl = doc?.contentUrl ?? "";
  const [stored, setStored] = useState<{ key: string; p: Preview }>({ key: "", p: { state: "loading" } });
  useEffect(() => {
    if (!key) return;
    let url: string | null = null;
    let cancelled = false;
    const put = (p: Preview) => {
      if (!cancelled) setStored({ key, p });
    };
    void (async () => {
      try {
        const res = await fetch(contentUrl, { credentials: "same-origin", cache: "no-store" });
        if (!res.ok) return put({ state: "error", status: res.status });
        const buf = new Uint8Array(await res.arrayBuffer());
        const kind = sniffPreviewKind(buf.subarray(0, 16));
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([buf], { type: kind ? PREVIEW_MIME[kind] : "application/octet-stream" }));
        put(kind ? { state: "ready", url, kind } : { state: "unsupported", url });
      } catch {
        put({ state: "error", status: 0 });
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [key, contentUrl]);
  return stored.key === key ? stored.p : { state: "loading" };
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/**
 * WF-062 / WF-086 document preview (spec 06 §5: PDF/image viewer with zoom, rotate and page navigation between the
 * case's documents) with a download fallback. `actions` renders the per-document decisions under the preview.
 */
export function DocumentViewer({
  documents,
  index,
  onIndexChange,
  actions,
}: {
  documents: readonly VerificationDocument[];
  index: number;
  onIndexChange: (i: number) => void;
  actions?: ReactNode;
}) {
  const doc = documents[index] ?? null;

  if (!doc) {
    return (
      <div
        className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface px-6 py-12 text-center"
        data-testid="doc-viewer-empty"
      >
        <FileText aria-hidden="true" size={28} className="text-ink-muted" />
        <p className="t-body-strong text-ink">No documents uploaded yet</p>
        <p className="t-body text-ink-muted">Documents appear here once the supplier uploads them.</p>
      </div>
    );
  }

  return <Viewer doc={doc} index={index} count={documents.length} onIndexChange={onIndexChange} actions={actions} />;
}

/**
 * Title, Previous / Next and the position live region stay mounted across documents (A11Y-01), so focus stays on
 * the button that was pressed and the new position is announced. Only the keyed body (zoom, rotation, preview)
 * starts fresh per document.
 */
function Viewer({
  doc,
  index,
  count,
  onIndexChange,
  actions,
}: {
  doc: VerificationDocument;
  index: number;
  count: number;
  onIndexChange: (i: number) => void;
  actions?: ReactNode;
}) {
  const prevRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const title = `${docKindLabel(doc.kind)}${doc.number ? ` — ${doc.number}` : ""}`;
  const go = (to: number) => {
    onIndexChange(to);
    // The pressed button becomes disabled at either end: keep focus in the bar on the other one.
    if (to <= 0) setTimeout(() => nextRef.current?.focus(), 0);
    else if (to >= count - 1) setTimeout(() => prevRef.current?.focus(), 0);
  };
  return (
    <div className="flex flex-col gap-3" data-testid="doc-viewer" data-doc-id={doc.id} data-doc-kind={doc.kind}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="t-body-strong min-w-0 text-ink" data-testid="doc-viewer-title" tabIndex={-1}>
          {title}
        </h3>
        <div className="flex items-center gap-1">
          <IconButton
            ref={prevRef}
            variant="ghost"
            label="Previous document"
            icon={<ChevronLeft aria-hidden="true" size={18} />}
            disabled={index <= 0}
            onClick={() => go(index - 1)}
          />
          <span className="t-mono-caps text-ink-muted" aria-live="polite" data-testid="doc-viewer-position">
            <span className="sr-only">{docKindLabel(doc.kind)}, document </span>
            {index + 1} / {count}
          </span>
          <IconButton
            ref={nextRef}
            variant="ghost"
            label="Next document"
            icon={<ChevronRight aria-hidden="true" size={18} />}
            disabled={index >= count - 1}
            onClick={() => go(index + 1)}
          />
        </div>
      </div>
      <ViewerBody key={doc.id} doc={doc} title={title} actions={actions} />
    </div>
  );
}

/** One document (keyed by id, so zoom and rotation start fresh for every document). */
function ViewerBody({ doc, title, actions }: { doc: VerificationDocument; title: string; actions?: ReactNode }) {
  const preview = usePreview(doc);
  const [zoom, setZoom] = useState(2); // index into ZOOMS (100%)
  const [rotation, setRotation] = useState(0);
  const scale = ZOOMS[zoom] ?? 1;
  const isImage = preview.state === "ready" && preview.kind !== "pdf";
  const downloadHref = preview.state === "ready" || preview.state === "unsupported" ? preview.url : null;

  return (
    <>
      <div
        role="region"
        aria-label={`Document preview — ${docKindLabel(doc.kind)}`}
        // A11Y-02: the preview scrolls once an image is zoomed in, so keyboard users can focus it and scroll.
        tabIndex={0}
        className="relative flex h-[420px] items-center justify-center overflow-auto rounded-lg border border-line bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent md:h-[520px]"
        data-testid="doc-preview"
        data-state={preview.state}
      >
        {preview.state === "loading" ? (
          <LoadingRegion label={`Loading ${docKindLabel(doc.kind)}`} className="h-full w-full p-4">
            <Skeleton className="h-full w-full" />
          </LoadingRegion>
        ) : preview.state === "error" ? (
          <div className="p-6" data-testid="doc-preview-error">
            <InlineAlert tone={isSessionFailure({ status: preview.status, reason: null }) ? "warning" : "error"} title="Preview not available">
              {preview.status === 401
                ? "Your session has ended. Sign in again to view this document."
                : preview.status === 403
                  ? "Your role can't open this document."
                  : preview.status === 404
                    ? "The file for this document could not be found."
                    : "The document could not be loaded. Try again in a moment."}
            </InlineAlert>
          </div>
        ) : preview.state === "unsupported" ? (
          <div className="flex flex-col items-center gap-2 p-6 text-center" data-testid="doc-preview-unsupported">
            <FileText aria-hidden="true" size={28} className="text-ink-muted" />
            <p className="t-body text-ink">This file type can&apos;t be shown in the page. Download it to review.</p>
          </div>
        ) : preview.kind === "pdf" ? (
          // <object> shows its children when the browser has no PDF viewer (UX-7: no blank box), so the reviewer
          // gets "Preview unavailable" with the download instead.
          <object
            data={preview.url}
            type="application/pdf"
            aria-label={`${title} (PDF)`}
            className="h-full w-full border-0 bg-surface-raised"
            style={{ transform: `rotate(${rotation}deg)` }}
            data-testid="doc-preview-pdf"
          >
            <div
              className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
              data-testid="doc-preview-unavailable"
            >
              <FileText aria-hidden="true" size={28} className="text-ink-muted" />
              <p className="t-body-strong text-ink">Preview unavailable</p>
              <p className="t-body text-ink-muted">This browser can&apos;t show PDFs in the page. Download it to review.</p>
              <Button asChild size="sm" variant="outline" iconLeft={<Download aria-hidden="true" size={14} />}>
                <a href={preview.url} download={doc.fileName}>
                  Download {docKindLabel(doc.kind)}
                </a>
              </Button>
            </div>
          </object>
        ) : (
          // Blob URLs from a sniffed image; next/image can't optimise them.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview.url}
            alt={`${title}, page 1`}
            className="max-w-none origin-center transition-transform duration-(--duration-base)"
            style={{ transform: `scale(${scale}) rotate(${rotation}deg)` }}
            data-testid="doc-preview-image"
          />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          iconLeft={<ZoomOut aria-hidden="true" size={14} />}
          {...(isImage ? {} : { disabledReason: "Use the PDF viewer's own zoom." })}
          disabled={isImage && zoom <= 0}
          onClick={() => setZoom((z) => Math.max(0, z - 1))}
        >
          Zoom Out
        </Button>
        <Button
          size="sm"
          variant="outline"
          iconLeft={<ZoomIn aria-hidden="true" size={14} />}
          {...(isImage ? {} : { disabledReason: "Use the PDF viewer's own zoom." })}
          disabled={isImage && zoom >= ZOOMS.length - 1}
          onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}
        >
          Zoom In
        </Button>
        <span className="t-small text-ink-muted" aria-live="polite">
          {isImage ? `${Math.round(scale * 100)}%` : null}
        </span>
        <Button
          size="sm"
          variant="outline"
          iconLeft={<RotateCw aria-hidden="true" size={14} />}
          disabled={preview.state !== "ready"}
          onClick={() => setRotation((r) => (r + 90) % 360)}
          data-testid="doc-rotate"
        >
          Rotate
        </Button>
        {downloadHref ? (
          <Button asChild size="sm" variant="outline" iconLeft={<Download aria-hidden="true" size={14} />}>
            <a href={downloadHref} download={doc.fileName} data-testid="doc-download">
              Download
            </a>
          </Button>
        ) : (
          <Button asChild size="sm" variant="outline" iconLeft={<Download aria-hidden="true" size={14} />}>
            <a href={doc.contentUrl} download={doc.fileName} data-testid="doc-download">
              Download
            </a>
          </Button>
        )}
      </div>

      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg border border-line p-4 @2xl:grid-cols-2 @3xl:grid-cols-3" data-testid="doc-meta">
        <div className="flex flex-col">
          <dt className="t-label-caps text-ink-muted uppercase">Status</dt>
          <dd className="m-0">
            <StatusBadge domain="document" status={doc.status} data-testid="doc-status" />
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="t-label-caps text-ink-muted uppercase">File</dt>
          <dd className="t-body m-0 break-all text-ink">
            {doc.fileName}
            {doc.sizeBytes ? <span className="text-ink-muted"> · {fileSizeText(doc.sizeBytes)}</span> : null}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="t-label-caps text-ink-muted uppercase">Number</dt>
          <dd className="t-body m-0 text-ink">{doc.number ?? "Not given"}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="t-label-caps text-ink-muted uppercase">Issuer</dt>
          <dd className="t-body m-0 text-ink">{doc.issuer ?? "Not given"}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="t-label-caps text-ink-muted uppercase">Uploaded</dt>
          <dd className="t-body m-0 text-ink">{dateText(doc.uploadedAt)}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="t-label-caps text-ink-muted uppercase">Expires</dt>
          <dd className="t-body m-0 text-ink">{doc.expiresAt ? dateText(doc.expiresAt) : "No expiry"}</dd>
        </div>
        {doc.supplierNote ? (
          <div className="flex flex-col @2xl:col-span-2 @3xl:col-span-3">
            <dt className="t-label-caps text-ink-muted uppercase">Supplier note</dt>
            <dd className="t-body m-0 text-ink">{doc.supplierNote}</dd>
          </div>
        ) : null}
        {doc.adminComment ? (
          <div className="flex flex-col @2xl:col-span-2 @3xl:col-span-3">
            <dt className="t-label-caps text-ink-muted uppercase">Reviewer comment</dt>
            <dd className="t-body m-0 text-ink">{doc.adminComment}</dd>
          </div>
        ) : null}
      </dl>
      {actions}
    </>
  );
}
