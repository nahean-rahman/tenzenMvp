"use client";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  GripVertical,
  ImageOff,
  Star,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { cn } from "../cn";
import { IMAGE_RULE, type FileRule } from "../lib/file-validation";
import { describeMove, moveItem } from "../lib/reorder";
import { Badge } from "./badge";
import { Button, IconButton } from "./button";
import { ConfirmDialog } from "./dialog";
import { FormField } from "./field";
import { FileUpload, type FileUploadProps } from "./file-upload";
import { Input } from "./inputs";
import { LoadingRegion, Skeleton } from "./skeleton";
import { EmptyState, ErrorState } from "./states";

export interface MediaItem {
  id: string;
  /** Display URL (thumbnail or signed URL). */
  url: string;
  /** File name, used to name controls ("Remove jute-bag-front.jpg"). */
  name: string;
  alt: string;
}

export interface MediaGalleryEditorProps {
  items: readonly MediaItem[];
  /** Accessible name of the gallery, e.g. "Product images". */
  label: string;
  primaryId?: string | null;
  /** New order after a pointer drop or a Move button. */
  onReorder: (items: MediaItem[]) => void;
  onSetPrimary: (id: string) => void;
  onAltChange: (id: string, alt: string) => void;
  /** Called after the user confirms removal. Throw/reject to keep the dialog open with the error. */
  onRemove: (item: MediaItem) => void | Promise<void>;
  /** Upload for new images (wraps the shared FileUpload). Omit to hide the upload zone. */
  onUpload?: FileUploadProps["onUpload"];
  /** Default: images only (D-25 J5: JPG/PNG/WebP up to 10 MB). */
  rules?: readonly FileRule[];
  /** When reached, the upload zone is hidden and a note says so. */
  maxItems?: number;
  /** Mark empty alt text as an error on blur. */
  altRequired?: boolean;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  disabled?: boolean;
  className?: string;
}

/**
 * Product media editor (WF-038 to WF-041). Grid of images; each card has a drag handle (pointer reorder), Move
 * earlier/later buttons (keyboard and touch reorder), Set as Primary, alt text and Remove with a named confirmation.
 * Every change is announced in a polite live region; focus stays on the control the user used.
 */
export function MediaGalleryEditor({
  items,
  label,
  primaryId,
  onReorder,
  onSetPrimary,
  onAltChange,
  onRemove,
  onUpload,
  rules = [IMAGE_RULE],
  maxItems,
  altRequired,
  loading,
  error,
  onRetry,
  disabled,
  className,
}: MediaGalleryEditorProps) {
  const uid = useId();
  const [announce, setAnnounce] = useState("");
  const [dragIndex, setDragIndexState] = useState<number | null>(null);
  // A ref as well: dragover can fire before React re-renders after dragstart.
  const dragRef = useRef<number | null>(null);
  const setDragIndex = (i: number | null) => {
    dragRef.current = i;
    setDragIndexState(i);
  };
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<MediaItem | null>(null);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const listRef = useRef<HTMLUListElement>(null);
  const pendingFocus = useRef<{ id: string; control: string } | null>(null);

  const flushFocus = () => {
    const p = pendingFocus.current;
    if (!p) return;
    pendingFocus.current = null;
    const card = listRef.current?.querySelector<HTMLElement>(
      `[data-media-id="${CSS.escape(p.id)}"]`,
    );
    const want = card?.querySelector<HTMLButtonElement>(
      `[data-control="${p.control}"]:not(:disabled)`,
    );
    const fallback = card?.querySelector<HTMLButtonElement>(
      "[data-control^='move']:not(:disabled)",
    );
    (want ?? fallback ?? card ?? listRef.current)?.focus();
  };
  // Keep focus on the control the user used after a reorder or primary change (React moves the DOM nodes).
  // While the remove dialog is open its focus trap owns focus; the dialog close handler flushes instead.
  useEffect(() => {
    if (!confirm) flushFocus();
  });

  if (loading) {
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div aria-hidden="true" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-3 rounded-lg border border-line p-3">
              <Skeleton className="aspect-[4/3] w-full" />
              <Skeleton className="h-3.5 w-2/3" />
              <Skeleton className="h-10 w-full" />
            </div>
          ))}
        </div>
      </LoadingRegion>
    );
  }
  if (error) {
    return (
      <ErrorState
        title={`${label} could not load`}
        message={error}
        headingLevel={3}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  }

  const total = items.length;
  const move = (from: number, to: number, control?: string) => {
    if (disabled || to < 0 || to >= total || from === to) return;
    const item = items[from];
    if (!item) return;
    if (control) pendingFocus.current = { id: item.id, control };
    onReorder(moveItem(items, from, to));
    setAnnounce(describeMove(item.name, to, total));
  };
  const full = maxItems !== undefined && total >= maxItems;

  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault();
    if (dragRef.current !== null) move(dragRef.current, to);
    setDragIndex(null);
    setOverIndex(null);
  };

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <div role="status" aria-live="polite" className="sr-only">
        {announce}
      </div>
      {total === 0 ? (
        <EmptyState
          title="No images yet"
          description="Add at least one clear photo. The primary image is the first one buyers see."
          icon={<ImageOff size={24} />}
          headingLevel={3}
        />
      ) : (
        <>
          <p id={`${uid}-help`} className="t-small text-ink-muted">
            Drag an image by its handle, or use the arrow buttons, to change the order. The primary
            image is shown first in search and on the product page.
          </p>
          <ul
            ref={listRef}
            tabIndex={-1}
            aria-label={label}
            aria-describedby={`${uid}-help`}
            className="m-0 grid list-none gap-4 p-0 outline-none md:grid-cols-2 lg:grid-cols-3"
          >
            {items.map((item, i) => {
              const isPrimary = item.id === primaryId;
              const altMissing =
                Boolean(altRequired) && touched.has(item.id) && item.alt.trim() === "";
              return (
                <li
                  key={item.id}
                  data-media-id={item.id}
                  tabIndex={-1}
                  onDragOver={(e) => {
                    if (dragRef.current === null) return;
                    e.preventDefault();
                    // Explicit, so hovering the alt-text input (whose default is "copy") still accepts the move.
                    e.dataTransfer.dropEffect = "move";
                    setOverIndex(i);
                  }}
                  onDragLeave={() => setOverIndex((o) => (o === i ? null : o))}
                  onDrop={(e) => onDrop(e, i)}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setOverIndex(null);
                  }}
                  className={cn(
                    "flex flex-col gap-3 rounded-lg border bg-surface-raised p-3 outline-none",
                    isPrimary ? "border-2 border-brand-orange" : "border-line",
                    dragIndex === i && "opacity-60",
                    overIndex === i && dragIndex !== i && "shadow-focus",
                  )}
                >
                  <div className="relative overflow-hidden rounded-md bg-neutral-100">
                    <img
                      src={item.url}
                      alt={item.alt}
                      draggable={false}
                      className="aspect-[4/3] w-full object-cover"
                    />
                    <div className="absolute top-2 left-2 flex gap-1">
                      <Badge tone="neutral" className="bg-surface-raised text-ink">
                        {i + 1} of {total}
                      </Badge>
                      {isPrimary ? (
                        <Badge tone="action" icon={<Star size={12} />}>
                          Primary
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      title="Drag to reorder"
                      data-drag-handle=""
                      draggable={!disabled}
                      onDragStart={(e) => {
                        setDragIndex(i);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", item.id);
                        const card = e.currentTarget.closest("li");
                        if (card) e.dataTransfer.setDragImage(card, 24, 24);
                      }}
                      className={cn(
                        "inline-flex size-8 cursor-grab items-center justify-center text-ink-muted max-md:hidden",
                        disabled && "cursor-not-allowed",
                      )}
                    >
                      <GripVertical size={16} />
                    </span>
                    <p className="t-small min-w-0 flex-1 truncate text-ink" title={item.name}>
                      {item.name}
                    </p>
                    <IconButton
                      data-control="move-earlier"
                      label={`Move ${item.name} earlier`}
                      icon={
                        <>
                          <ArrowLeft size={16} className="max-md:hidden" />
                          <ArrowUp size={16} className="md:hidden" />
                        </>
                      }
                      size="sm"
                      variant="outline"
                      disabled={disabled || i === 0}
                      onClick={() => move(i, i - 1, "move-earlier")}
                    />
                    <IconButton
                      data-control="move-later"
                      label={`Move ${item.name} later`}
                      icon={
                        <>
                          <ArrowRight size={16} className="max-md:hidden" />
                          <ArrowDown size={16} className="md:hidden" />
                        </>
                      }
                      size="sm"
                      variant="outline"
                      disabled={disabled || i === total - 1}
                      onClick={() => move(i, i + 1, "move-later")}
                    />
                  </div>
                  <FormField
                    label={
                      <>
                        Alt text<span className="sr-only"> for {item.name}</span>
                      </>
                    }
                    {...(altRequired ? { required: true } : { optional: true })}
                    hint="Describe what the image shows for buyers who can't see it."
                    {...(altMissing ? { error: "Add alt text for this image." } : {})}
                  >
                    <Input
                      value={item.alt}
                      disabled={disabled}
                      maxLength={250}
                      onChange={(e) => onAltChange(item.id, e.target.value)}
                      onBlur={() => setTouched((t) => new Set(t).add(item.id))}
                    />
                  </FormField>
                  <div className="flex flex-wrap items-center gap-2">
                    {isPrimary ? (
                      <p className="t-small flex-1 text-ink-muted">Shown first to buyers</p>
                    ) : (
                      <Button
                        size="sm"
                        variant="info"
                        className="flex-1"
                        data-control="primary"
                        disabled={disabled}
                        iconLeft={<Star aria-hidden="true" size={14} />}
                        onClick={() => {
                          pendingFocus.current = { id: item.id, control: "remove" };
                          onSetPrimary(item.id);
                          setAnnounce(`${item.name} is now the primary image.`);
                        }}
                      >
                        Set as Primary<span className="sr-only"> for {item.name}</span>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      data-control="remove"
                      disabled={disabled}
                      iconLeft={<Trash2 aria-hidden="true" size={14} />}
                      onClick={() => setConfirm(item)}
                      className="text-error-strong"
                    >
                      Remove<span className="sr-only"> {item.name}</span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {onUpload ? (
        full ? (
          <p className="t-small text-ink-muted">
            You have added the maximum of {maxItems} images. Remove one to add another.
          </p>
        ) : (
          <FileUpload
            onUpload={onUpload}
            rules={rules}
            disabled={disabled}
            {...(maxItems !== undefined ? { maxFiles: Math.max(1, maxItems - total) } : {})}
          />
        )
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => {
          if (o) return;
          setConfirm(null);
          // After the dialog's own focus return (its opener was removed), move to the neighbouring image.
          setTimeout(flushFocus, 0);
        }}
        title={confirm ? `Remove ${confirm.name}?` : "Remove image?"}
        description={
          confirm && confirm.id === primaryId
            ? "This is the primary image. Buyers will see the next image first until you choose another."
            : "Buyers will no longer see this image on the listing."
        }
        confirmLabel="Remove Image"
        tone="danger"
        onConfirm={async () => {
          if (!confirm) return;
          const idx = items.findIndex((x) => x.id === confirm.id);
          const next = items[idx + 1] ?? items[idx - 1];
          await onRemove(confirm);
          pendingFocus.current = next ? { id: next.id, control: "remove" } : null;
          setAnnounce(`${confirm.name} removed.`);
        }}
      />
    </div>
  );
}
