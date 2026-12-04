"use client";
import { File as FileIcon, FileImage, RotateCw, UploadCloud, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { cn } from "../cn";
import {
  DEFAULT_FILE_RULES,
  describeLimits,
  describeRules,
  formatBytes,
  validateFile,
  type FileRule,
} from "../lib/file-validation";
import { Button, IconButton } from "./button";
import { Card } from "./card";
import { EmptyState } from "./states";

export interface UploadResult {
  id?: string;
  url?: string;
}

export interface UploadContext {
  /** Report progress 0-100. */
  onProgress: (percent: number) => void;
  /** Aborted when the user cancels the upload. */
  signal: AbortSignal;
}

export type UploadItemStatus = "uploading" | "done" | "error" | "rejected";

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  status: UploadItemStatus;
  progress: number;
  message?: string | undefined;
  result?: UploadResult;
}

export interface FileUploadProps {
  /** Performs the upload (no network code lives in the UI package). Throw or reject to mark the file as failed. */
  onUpload: (file: File, ctx: UploadContext) => Promise<UploadResult | void>;
  /** Defaults to D-25 J5: images <= 10 MB (jpg/png/webp), documents <= 20 MB (pdf). */
  rules?: readonly FileRule[];
  multiple?: boolean;
  maxFiles?: number;
  disabled?: boolean;
  onItemsChange?: (items: readonly UploadItem[]) => void;
  /**
   * What is uploaded here ("CSV file", "product images"). Names the Browse button and the upload list, so two
   * uploaders on one page are told apart (A11Y-11).
   */
  label?: string;
  /**
   * Extra content under a file's row in the upload list (e.g. the reference to copy once it is uploaded), so a
   * screen doesn't repeat every file in a second list (UX-27, M1 UX review).
   */
  itemExtra?: (item: UploadItem) => ReactNode;
  /** `data-testid` for the upload list (the <ul>), when a screen's tests address the list itself. */
  listTestId?: string;
  className?: string;
}

let seq = 0;

/** WF-120 upload zone: drag and drop or browse, client-side type/size validation, per-file progress, cancel and retry. */
export function FileUpload({
  onUpload,
  rules = DEFAULT_FILE_RULES,
  multiple = true,
  maxFiles = 20,
  disabled,
  onItemsChange,
  label,
  itemExtra,
  listTestId,
  className,
}: FileUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uid = useId();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [announce, setAnnounce] = useState("");
  const files = useRef(new Map<string, File>());
  const aborts = useRef(new Map<string, AbortController>());

  // Report item changes after React commits them, never from inside a state updater: updaters can be queued and
  // replayed, so a parent setState called from one could run out of order with the parent's own updates (T5-28).
  const onItemsChangeRef = useRef(onItemsChange);
  onItemsChangeRef.current = onItemsChange;
  const touched = useRef(false);
  useEffect(() => {
    if (touched.current) onItemsChangeRef.current?.(items);
  }, [items]);
  const update = useCallback((fn: (prev: UploadItem[]) => UploadItem[]) => {
    touched.current = true;
    setItems(fn);
  }, []);
  const patch = useCallback(
    (id: string, p: Partial<UploadItem>) =>
      update((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i))),
    [update],
  );

  const start = useCallback(
    async (id: string, file: File) => {
      const ctl = new AbortController();
      aborts.current.set(id, ctl);
      patch(id, { status: "uploading", progress: 0, message: undefined });
      try {
        const result = await onUpload(file, {
          signal: ctl.signal,
          onProgress: (p) => patch(id, { progress: Math.max(0, Math.min(100, Math.round(p))) }),
        });
        patch(id, { status: "done", progress: 100, ...(result ? { result } : {}) });
        setAnnounce(`${file.name} uploaded.`);
      } catch (e) {
        if (ctl.signal.aborted) return;
        const message = e instanceof Error && e.message ? e.message : "Upload failed. Try again.";
        patch(id, { status: "error", message });
        setAnnounce(`${file.name} failed to upload. ${message}`);
      } finally {
        aborts.current.delete(id);
      }
    },
    [onUpload, patch],
  );

  const addFiles = useCallback(
    (list: FileList | File[]) => {
      const incoming = Array.from(list);
      const accepted: { id: string; file: File }[] = [];
      const added: UploadItem[] = [];
      const room = multiple
        ? Math.max(0, maxFiles - items.filter((i) => i.status !== "rejected").length)
        : 1;
      let taken = 0;
      for (const file of incoming) {
        seq += 1;
        const id = `${uid}-${seq}`;
        const v = validateFile(file, rules);
        if (!v.ok) {
          added.push({
            id,
            name: file.name,
            size: file.size,
            status: "rejected",
            progress: 0,
            message: v.message,
          });
        } else if (taken >= room) {
          const limit = multiple ? maxFiles : 1;
          added.push({
            id,
            name: file.name,
            size: file.size,
            status: "rejected",
            progress: 0,
            message: `Only ${limit} file${limit === 1 ? "" : "s"} can be added.`,
          });
        } else {
          taken += 1;
          files.current.set(id, file);
          accepted.push({ id, file });
          added.push({ id, name: file.name, size: file.size, status: "uploading", progress: 0 });
        }
      }
      update((prev) => (multiple ? [...prev, ...added] : added));
      const rejected = added.filter((a) => a.status === "rejected");
      if (rejected.length) setAnnounce(rejected.map((r) => `${r.name}: ${r.message}`).join(" "));
      accepted.forEach(({ id, file }) => void start(id, file));
    },
    [items, maxFiles, multiple, rules, start, uid, update],
  );

  const remove = (id: string) => {
    aborts.current.get(id)?.abort();
    files.current.delete(id);
    update((prev) => prev.filter((i) => i.id !== id));
  };

  const onDropFiles = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!disabled) addFiles(e.dataTransfer.files);
  };
  const accept = rules
    .flatMap((r) => [...r.mimeTypes, ...r.extensions.map((x) => `.${x}`)])
    .join(",");

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <div
        data-testid="dropzone"
        aria-disabled={disabled || undefined}
        data-dragging={dragging || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDropFiles}
        className={cn(
          "flex flex-col items-center gap-2 rounded-lg border-2 border-dashed px-6 py-8 text-center",
          // Disabled: a muted surface instead of opacity, so the text keeps AA contrast (axe, M1 WF-042).
          disabled
            ? "cursor-not-allowed border-line bg-neutral-100"
            : dragging
              ? "border-brand-orange bg-orange-tint-100"
              : "border-line-strong bg-surface",
        )}
      >
        <UploadCloud aria-hidden="true" size={28} className="text-ink-muted" />
        <p className="t-body-strong text-ink">Drag files here or browse</p>
        <p id={`${uid}-help`} className="t-small text-ink-muted">
          {describeRules(rules)} · {describeLimits(rules)}
        </p>
        <input
          ref={inputRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label={label ? `Choose ${label} to upload` : "Choose files to upload"}
          aria-describedby={`${uid}-help`}
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          aria-describedby={`${uid}-help`}
          {...(label ? { "aria-label": `Browse Files: ${label}` } : {})}
        >
          Browse Files
        </Button>
      </div>

      <div role="status" aria-live="polite" className="sr-only">
        {announce}
      </div>

      {items.length > 0 ? (
        <ul
          aria-label={label ? `Uploads: ${label}` : "Uploads"}
          className="flex flex-col gap-2"
          data-testid={listTestId}
        >
          {items.map((it) => (
            <li
              key={it.id}
              data-status={it.status}
              className={cn(
                "flex flex-wrap items-center gap-3 rounded-lg border bg-surface-raised p-3",
                it.status === "rejected" || it.status === "error" ? "border-error" : "border-line",
              )}
            >
              <span aria-hidden="true" className="text-ink-muted">
                {/\.(jpe?g|png|webp)$/i.test(it.name) ? (
                  <FileImage size={20} />
                ) : (
                  <FileIcon size={20} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="t-body-strong truncate text-ink">{it.name}</p>
                <p className="t-small text-ink-muted">{formatBytes(it.size)}</p>
                {it.status === "uploading" ? (
                  <div
                    role="progressbar"
                    aria-label={`Uploading ${it.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={it.progress}
                    className="mt-2 h-1.5 overflow-hidden rounded-pill bg-neutral-100"
                  >
                    <div
                      className="h-full bg-brand-orange transition-[width]"
                      style={{ width: `${it.progress}%` }}
                    />
                  </div>
                ) : null}
                {it.status === "done" ? (
                  <p className="t-small mt-1 text-success-strong">Uploaded</p>
                ) : null}
                {it.message && (it.status === "rejected" || it.status === "error") ? (
                  <p className="t-small mt-1 text-error-strong">{it.message}</p>
                ) : null}
              </div>
              {it.status === "error" && files.current.get(it.id) ? (
                <Button
                  size="sm"
                  variant="outline"
                  iconLeft={<RotateCw aria-hidden="true" size={14} />}
                  onClick={() => void start(it.id, files.current.get(it.id) as File)}
                >
                  Retry
                </Button>
              ) : null}
              <IconButton
                label={
                  it.status === "uploading" ? `Cancel upload of ${it.name}` : `Remove ${it.name}`
                }
                icon={<X size={16} />}
                size="sm"
                onClick={() => remove(it.id)}
              />
              {itemExtra ? <div className="min-w-0 basis-full empty:hidden">{itemExtra(it)}</div> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------- AssetList */
export interface Asset {
  id: string;
  name: string;
  mime: string;
  sizeBytes: number;
  /** Where the asset is used, e.g. "RFQ-8821". */
  usedIn?: string;
  url?: string;
}

/** WF-120 library: every uploaded document or image and where it is used. Removal is delegated (pair with ConfirmDialog). */
export function AssetList({
  assets,
  onRemove,
  className,
}: {
  assets: readonly Asset[];
  onRemove?: (asset: Asset) => void;
  className?: string;
}) {
  if (assets.length === 0) {
    return (
      <EmptyState
        title="No files yet"
        description="Upload a document or image and it will appear here."
        {...(className ? { className } : {})}
      />
    );
  }
  return (
    <ul className={cn("grid gap-3 md:grid-cols-2 xl:grid-cols-3", className)}>
      {assets.map((a) => {
        const image = a.mime.startsWith("image/");
        const kind = image ? "Image" : (a.name.split(".").pop() ?? "File").toUpperCase();
        return (
          <li key={a.id}>
            <Card tone="raised" className="flex items-start gap-3 p-4 md:p-4">
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink"
              >
                {image ? <FileImage size={20} /> : <FileIcon size={20} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="t-body-strong truncate text-ink" title={a.name}>
                  {a.url ? (
                    <a href={a.url} className="underline-offset-2 hover:underline">
                      {a.name}
                    </a>
                  ) : (
                    a.name
                  )}
                </p>
                <p className="t-small text-ink-muted">
                  {kind} · {formatBytes(a.sizeBytes)}
                </p>
                {a.usedIn ? <p className="t-mono-id mt-1 text-ink">{a.usedIn}</p> : null}
              </div>
              {onRemove ? (
                <IconButton
                  label={`Remove ${a.name}`}
                  icon={<X size={16} />}
                  size="sm"
                  onClick={() => onRemove(a)}
                />
              ) : null}
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

/** Library + upload zone together (WF-120). The consumer owns persistence via onUpload/onRemove. */
export function AssetManager({
  assets,
  onUpload,
  onRemove,
  rules,
}: {
  assets: readonly Asset[];
  onUpload: FileUploadProps["onUpload"];
  onRemove?: (asset: Asset) => void;
  rules?: readonly FileRule[];
}) {
  return (
    <div className="flex flex-col gap-6">
      <AssetList assets={assets} {...(onRemove ? { onRemove } : {})} />
      <FileUpload onUpload={onUpload} {...(rules ? { rules } : {})} />
    </div>
  );
}
