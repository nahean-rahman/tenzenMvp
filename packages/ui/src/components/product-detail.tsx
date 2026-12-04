"use client";
import { ChevronLeft, ChevronRight, ImageOff, Info, ZoomIn } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type TouchEvent,
} from "react";
import { formatMoney, type Currency } from "@tenzen/shared";
import { cn } from "../cn";
import {
  activeTierIndex,
  enforceOrangeBudget,
  metricText,
  tierQuantityLabel,
  wrapIndex,
  type BarActionVariant,
  type PriceTier,
  type UnitLabel,
} from "../lib/discovery";
import type { VerificationLevel } from "../status";
import { Badge, VerificationBadge } from "./badge";
import { Button, IconButton } from "./button";
import { Dialog } from "./dialog";
import { DefaultLink, type LinkComponent } from "./link";
import { RecordId } from "./misc";
import { IMAGE_SIZES, responsiveImage } from "../lib/responsive-image";
import { LoadingRegion, Skeleton } from "./skeleton";
import { StatusTimeline, type TimelineEntry } from "./timeline";
import { focusRing } from "./ui-classes";

/* ------------------------------------------------------------- ImageGallery */
export interface GalleryImage {
  id: string;
  src: string;
  alt: string;
}

export interface ImageGalleryProps {
  images: readonly GalleryImage[];
  /** What the images show, e.g. the product name ("Natural Jute Shopping Bag images"). */
  label: string;
  initialIndex?: number;
  onIndexChange?: (index: number) => void;
  aspect?: "4/3" | "1/1";
  /** Offer the full-size zoom view (default true). The zoom is the only place the original file loads (T4-F7). */
  zoom?: boolean;
  /** CSS `sizes` of the main image for the UPL-09 renditions (default: full width on phones, half from 768 px). */
  sizes?: string;
  loading?: boolean;
  className?: string;
}

/**
 * PDP gallery (WF-006, spec 10 "Gallery"): main image with previous/next, thumbnails from 768px, swipe and dots on
 * mobile, arrow keys anywhere in the gallery, and a zoom dialog (full size, 2x zoom toggle, scrollable).
 * The current position is announced politely ("Image 2 of 5").
 */
export function ImageGallery({
  images,
  label,
  initialIndex = 0,
  onIndexChange,
  aspect = "4/3",
  zoom = true,
  sizes = IMAGE_SIZES.gallery,
  loading,
  className,
}: ImageGalleryProps) {
  const count = images.length;
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, count - 1)),
  );
  const [zoomOpen, setZoomOpen] = useState(false);
  const touchX = useRef<number | null>(null);
  const thumbRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const statusId = useId();
  useEffect(() => {
    if (index > count - 1) setIndex(Math.max(0, count - 1));
  }, [count, index]);
  const go = (next: number, focusThumb = false) => {
    if (count === 0) return;
    const i = wrapIndex(next, 0, count);
    setIndex(i);
    onIndexChange?.(i);
    if (focusThumb) thumbRefs.current[i]?.focus();
  };
  const aspectClass = aspect === "1/1" ? "aspect-square" : "aspect-[4/3]";

  if (loading) {
    return (
      <LoadingRegion label={`Loading ${label}`} className={className}>
        <Skeleton className={cn("w-full rounded-lg", aspectClass)} />
        <div className="mt-3 hidden gap-2 md:flex" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="size-16 rounded-md" />
          ))}
        </div>
      </LoadingRegion>
    );
  }
  if (count === 0) {
    return (
      <div
        className={cn(
          "flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-line bg-slate-teal-50 text-ink-muted",
          aspectClass,
          className,
        )}
      >
        <ImageOff aria-hidden="true" size={32} />
        <p className="t-body">No images yet</p>
      </div>
    );
  }
  const current = images[index]!;
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Events from the zoom dialog bubble through the React portal: the dialog handles its own keys.
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      go(index + 1, (e.target as HTMLElement).dataset.thumb != null);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      go(index - 1, (e.target as HTMLElement).dataset.thumb != null);
    }
  };
  const onTouchStart = (e: TouchEvent) => {
    touchX.current = e.touches[0]?.clientX ?? null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touchX.current;
    touchX.current = null;
    const end = e.changedTouches[0]?.clientX;
    if (start == null || end == null) return;
    const dx = end - start;
    if (Math.abs(dx) > 40) go(index + (dx < 0 ? 1 : -1));
  };
  return (
    <section
      aria-label={label}
      className={cn("flex min-w-0 flex-col gap-3", className)}
      onKeyDown={onKeyDown}
    >
      <div
        className={cn(
          "relative w-full overflow-hidden rounded-lg border border-line bg-slate-teal-50",
          aspectClass,
        )}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <img
          key={current.id}
          {...responsiveImage(current.src, sizes)}
          alt={current.alt}
          // PERF S6: the main gallery image is the PDP's LCP element.
          fetchPriority="high"
          className="size-full object-contain"
          aria-describedby={statusId}
        />
        {count > 1 ? (
          <>
            <IconButton
              label="Previous image"
              variant="outline"
              icon={<ChevronLeft size={20} />}
              onClick={() => go(index - 1)}
              className="absolute top-1/2 left-2 -translate-y-1/2 bg-surface-raised"
            />
            <IconButton
              label="Next image"
              variant="outline"
              icon={<ChevronRight size={20} />}
              onClick={() => go(index + 1)}
              className="absolute top-1/2 right-2 -translate-y-1/2 bg-surface-raised"
            />
          </>
        ) : null}
        {zoom ? (
          <IconButton
            label="Zoom image"
            variant="outline"
            size="sm"
            icon={<ZoomIn size={18} />}
            onClick={() => setZoomOpen(true)}
            aria-haspopup="dialog"
            className="absolute top-2 right-2 bg-surface-raised"
          />
        ) : null}
        <span
          aria-hidden="true"
          className="t-small absolute bottom-2 left-2 rounded-pill bg-night/80 px-2 py-0.5 text-on-night"
        >
          {index + 1} / {count}
        </span>
      </div>
      <p id={statusId} className="sr-only" aria-live="polite" aria-atomic="true">
        Image {index + 1} of {count}
      </p>
      {count > 1 ? (
        <>
          {/* Thumbnails from 768px; dots (decorative) below it, where swipe and the arrows do the work. */}
          <ul aria-label="Choose an image" className="hidden flex-wrap gap-2 md:flex">
            {images.map((img, i) => (
              <li key={img.id}>
                <button
                  ref={(el) => {
                    thumbRefs.current[i] = el;
                  }}
                  type="button"
                  data-thumb=""
                  aria-label={`Show image ${i + 1} of ${count}${img.alt ? `: ${img.alt}` : ""}`}
                  aria-current={i === index ? "true" : undefined}
                  onClick={() => go(i)}
                  className={cn(
                    "block size-16 overflow-hidden rounded-md border-2 bg-slate-teal-50",
                    i === index ? "border-ink" : "border-transparent hover:border-ink-subtle",
                    focusRing,
                  )}
                >
                  <img
                    {...responsiveImage(img.src, IMAGE_SIZES.galleryThumb)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="size-full object-cover"
                  />
                </button>
              </li>
            ))}
          </ul>
          <div aria-hidden="true" className="flex justify-center gap-1.5 md:hidden">
            {images.map((img, i) => (
              <span
                key={img.id}
                className={cn("size-2 rounded-pill", i === index ? "bg-ink" : "bg-ink-subtle")}
              />
            ))}
          </div>
        </>
      ) : null}
      {zoom ? (
        <ZoomDialog
          open={zoomOpen}
          onOpenChange={setZoomOpen}
          images={images}
          index={index}
          onIndex={(i) => go(i)}
          label={label}
        />
      ) : null}
    </section>
  );
}

function ZoomDialog({
  open,
  onOpenChange,
  images,
  index,
  onIndex,
  label,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  images: readonly GalleryImage[];
  index: number;
  onIndex: (i: number) => void;
  label: string;
}) {
  const [zoomed, setZoomed] = useState(false);
  const img = images[index];
  useEffect(() => {
    if (!open) setZoomed(false);
  }, [open]);
  if (!img) return null;
  const count = images.length;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`${label}: image ${index + 1} of ${count}`}
      footer={
        <>
          {count > 1 ? (
            <div className="flex gap-2 md:mr-auto">
              <Button
                variant="outline"
                iconLeft={<ChevronLeft aria-hidden="true" size={16} />}
                onClick={() => onIndex(wrapIndex(index, -1, count))}
                className="flex-1"
              >
                Previous Image
              </Button>
              <Button
                variant="outline"
                iconRight={<ChevronRight aria-hidden="true" size={16} />}
                onClick={() => onIndex(wrapIndex(index, 1, count))}
                className="flex-1"
              >
                Next Image
              </Button>
            </div>
          ) : null}
          {/* A toggle: the name stays "Zoom In" and the state is aria-pressed (never both changing). */}
          <Button variant="secondary" aria-pressed={zoomed} onClick={() => setZoomed((z) => !z)}>
            Zoom In (2x)
          </Button>
        </>
      }
    >
      <div
        role="region"
        aria-label="Zoomed image (scroll to pan)"
        tabIndex={0}
        className={cn("max-h-[65vh] overflow-auto rounded-md bg-slate-teal-50", focusRing)}
        onKeyDown={(e) => {
          if (zoomed) return; // arrows pan the zoomed image
          if (e.key === "ArrowRight") onIndex(wrapIndex(index, 1, count));
          if (e.key === "ArrowLeft") onIndex(wrapIndex(index, -1, count));
        }}
      >
        <img
          src={img.src}
          alt={img.alt}
          className={cn("mx-auto block max-w-none", zoomed ? "w-[200%]" : "w-full")}
        />
      </div>
    </Dialog>
  );
}

/* ----------------------------------------------------------- PriceTierTable */
export interface PriceTierTableProps {
  tiers: readonly PriceTier[];
  currency: Currency;
  unit: UnitLabel;
  /** Incoterm shown in the price header, e.g. "FOB" → "Unit Price (FOB)". */
  incoterm?: string;
  /** Highlights the tier that prices this quantity (e.g. the inquiry quantity). */
  quantity?: number | null;
  /** Prices converted to the display currency (FX-01): adds an "approximate" note. */
  approx?: boolean;
  caption?: string;
  className?: string;
}

/** Tiered pricing (spec 04 §3 buy box, WF-006/007): quantity range → unit price, active tier marked in text. */
export function PriceTierTable({
  tiers,
  currency,
  unit,
  incoterm,
  quantity,
  approx,
  caption = "Price by order quantity",
  className,
}: PriceTierTableProps) {
  const sorted = [...tiers].sort((a, b) => a.minQty - b.minQty);
  const active = activeTierIndex(sorted, quantity);
  if (sorted.length === 0) return null;
  return (
    <div
      className={cn(
        "min-w-0 overflow-x-auto rounded-lg border border-line bg-surface-raised",
        className,
      )}
    >
      <table className="w-full border-collapse text-left">
        <caption className="t-small px-3 pt-3 pb-1 text-left text-ink-muted">
          {caption}
          {approx ? " (approximate, converted to " + currency + ")" : null}
        </caption>
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">
              Quantity
            </th>
            <th scope="col" className="t-label-caps px-3 py-2 text-right text-ink-muted">
              Unit Price{incoterm ? ` (${incoterm})` : ""}
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((t, i) => (
            <tr
              key={`${t.minQty}-${t.maxQty ?? "up"}`}
              className={cn(
                "border-b border-line last:border-b-0",
                i === active && "bg-slate-teal-50",
              )}
              aria-current={i === active ? "true" : undefined}
            >
              <th scope="row" className="t-body px-3 py-2 font-normal text-ink">
                {tierQuantityLabel(t, unit)}
                {i === active ? (
                  <span className="t-mono-caps ml-2 rounded-sm bg-slate-teal-100 px-1.5 text-slate-teal-700 uppercase">
                    Your quantity
                  </span>
                ) : null}
              </th>
              <td className="t-body-strong px-3 py-2 text-right whitespace-nowrap text-ink tabular-nums">
                {approx ? "≈ " : null}
                {formatMoney({ amountMinor: t.unitPriceMinor, currency })}
                <span className="sr-only"> per {unit.one}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ----------------------------------------------------------- StickyActionBar */
export interface BarAction {
  id: string;
  label: string;
  onClick?: () => void;
  href?: string;
  /** At most ONE primary per bar (spec 02 §8); extra primaries render as outline. */
  variant?: BarActionVariant;
  icon?: ReactNode;
  /** Icon-only button (e.g. Save): `label` becomes its accessible name and tooltip. */
  iconOnly?: boolean;
  /** Toggle state (Save): sets aria-pressed. */
  pressed?: boolean;
  loading?: boolean;
  disabledReason?: string;
}

export interface StickyActionBarProps {
  actions: readonly BarAction[];
  /** Region name (default "Product actions"). */
  label?: string;
  /** Short context above the buttons, e.g. price range + MOQ. */
  summary?: ReactNode;
  /** `fixed` (default): pinned to the viewport bottom below 768px, hidden from 768px. `static`: in flow (demos). */
  position?: "fixed" | "static";
  linkComponent?: LinkComponent;
  className?: string;
}

/**
 * WF-007 mobile sticky action bar: [Save] [Send Inquiry] [Request Quote]. 48px buttons, safe-area padding, and a
 * spacer so page content never hides behind it. The orange budget is enforced: only the first primary stays orange.
 */
export function StickyActionBar({
  actions,
  label = "Product actions",
  summary,
  position = "fixed",
  linkComponent: Link = DefaultLink,
  className,
}: StickyActionBarProps) {
  const { variants, downgraded } = enforceOrangeBudget(actions);
  useEffect(() => {
    if (downgraded > 0)
      console.warn(
        `StickyActionBar: ${downgraded} extra primary action(s) rendered as outline (spec 02 §8: one orange button per region).`,
      );
  }, [downgraded]);
  const fixed = position === "fixed";
  const barRef = useRef<HTMLDivElement>(null);
  // A11Y-02 (WCAG 2.4.11): publish how much of the viewport bottom the fixed bar (and everything under it, e.g. the
  // bottom nav) covers, as `--sticky-actions-cover` on <html>. theme.css sizes scroll-padding and the spacer after the
  // footer from it, so focus at the end of the page can always scroll clear. The bar's height is not fixed: its
  // labels wrap at narrow widths, so a constant in CSS can fall short.
  useEffect(() => {
    const el = barRef.current;
    if (!fixed || !el) return;
    const root = document.documentElement;
    const update = () => {
      const top = el.getBoundingClientRect().top;
      const cover =
        getComputedStyle(el).display === "none" ? 0 : Math.max(0, root.clientHeight - top);
      root.style.setProperty("--sticky-actions-cover", `${Math.ceil(cover)}px`);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty("--sticky-actions-cover");
    };
  }, [fixed]);
  const bar = (
    <div
      ref={barRef}
      role="region"
      aria-label={label}
      className={cn(
        "flex flex-col gap-2 border-t border-line bg-surface-raised px-4 pt-3 shadow-raised",
        fixed
          ? "fixed inset-x-0 bottom-0 z-[60] pb-[calc(env(safe-area-inset-bottom)+12px)] md:hidden"
          : "rounded-lg border pb-3",
        className,
      )}
      data-testid="sticky-action-bar"
      data-sticky-actions={fixed ? "fixed" : undefined}
    >
      {summary ? <div className="t-small min-w-0 text-ink-muted">{summary}</div> : null}
      <div className="flex items-center gap-2">
        {actions.map((a, i) => {
          const variant = variants[i] ?? "outline";
          if (a.iconOnly) {
            return (
              <IconButton
                key={a.id}
                label={a.label}
                icon={a.icon}
                size="lg"
                variant={variant === "primary" ? "outline" : variant}
                {...(a.pressed !== undefined ? { "aria-pressed": a.pressed } : {})}
                onClick={a.onClick}
                className="shrink-0"
              />
            );
          }
          const common = {
            variant,
            size: "lg" as const,
            className: "min-w-0 flex-1 px-3 whitespace-normal text-center",
            ...(a.pressed !== undefined ? { "aria-pressed": a.pressed } : {}),
          };
          if (a.href && !a.disabledReason) {
            return (
              <Button key={a.id} {...common} asChild>
                <Link href={a.href}>{a.label}</Link>
              </Button>
            );
          }
          return (
            <Button
              key={a.id}
              {...common}
              iconLeft={a.icon}
              loading={a.loading}
              {...(a.disabledReason ? { disabledReason: a.disabledReason } : {})}
              onClick={a.onClick}
            >
              {a.label}
            </Button>
          );
        })}
      </div>
    </div>
  );
  if (!fixed) return bar;
  return (
    <>
      {/* Reserves the bar's height at the end of the page so the last content stays reachable. */}
      <div aria-hidden="true" className={cn("md:hidden", summary ? "h-32" : "h-24")} />
      {bar}
    </>
  );
}

/* --------------------------------------------------------------- TrustPanel */
export interface TrustPanelProps {
  supplierName: string;
  verificationLevel: VerificationLevel;
  supplierId?: string;
  /** Key facts, e.g. Established 2004, Employees 650. */
  facts?: readonly { label: string; value: string }[];
  /** Null = not available (FF_SUPPLIER_METRICS off or no data): shown as "—". */
  metrics?: {
    responseRate?: string | null;
    responseTime?: string | null;
    onTimeDelivery?: string | null;
  };
  /** Company documents shown as badges only (BR-FILE-07), e.g. "Trade licence", "Export Registration (ERC)". */
  verifiedDocuments?: readonly string[];
  /** Verification timeline from decided cases (spec 04 §5). */
  timeline?: readonly TimelineEntry[];
  timelineLoading?: boolean;
  timelineError?: string;
  onRetryTimeline?: () => void;
  /** Extra content (e.g. a "Verification criteria" link). */
  children?: ReactNode;
  headingLevel?: 2 | 3;
  linkComponent?: LinkComponent;
  /** Link to the verification criteria page. */
  criteriaHref?: string;
  className?: string;
}

/**
 * Supplier trust & verification panel (WF-009 overview, WF-006 rail): badge, response metrics, verified company
 * documents as badges, and the verification timeline (StatusTimeline). Unverified suppliers get the grey notice
 * (BR-VER-15) instead of a badge.
 */
export function TrustPanel({
  supplierName,
  verificationLevel,
  supplierId,
  facts = [],
  metrics,
  verifiedDocuments = [],
  timeline,
  timelineLoading,
  timelineError,
  onRetryTimeline,
  children,
  headingLevel = 2,
  linkComponent: Link = DefaultLink,
  criteriaHref,
  className,
}: TrustPanelProps) {
  const H = `h${headingLevel}` as "h2" | "h3";
  const S = `h${headingLevel + 1}` as "h3" | "h4";
  const titleId = useId();
  const unverified = verificationLevel === "unverified";
  const metricRows = metrics
    ? ([
        ["Response rate", metrics.responseRate],
        ["Response time", metrics.responseTime],
        ["On-time delivery", metrics.onTimeDelivery],
      ] as const)
    : [];
  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4 md:p-6",
        className,
      )}
      data-testid="trust-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <H id={titleId} className="t-h3 text-ink">
          Trust &amp; Verification
        </H>
        {supplierId ? <RecordId id={supplierId} className="text-ink-muted" /> : null}
      </div>
      {unverified ? (
        <div
          role="note"
          className="flex gap-3 rounded-md border border-line-strong bg-neutral-100 p-3 text-ink"
        >
          <Info aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
          <p className="t-body">
            {supplierName} has not completed verification. Tenzen has not checked this
            company&apos;s documents yet.
          </p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <VerificationBadge level={verificationLevel} />
          <span className="t-small text-ink-muted">Documents checked by Tenzen</span>
        </div>
      )}
      {facts.length ? (
        <dl className="grid grid-cols-2 gap-3">
          {facts.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="t-small text-ink-muted">{f.label}</dt>
              <dd className="t-body-strong text-ink [overflow-wrap:anywhere]">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {metricRows.length ? (
        <dl className="grid grid-cols-1 gap-2 rounded-md bg-surface p-3 @container">
          {metricRows.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3">
              <dt className="t-small text-ink-muted">{k}</dt>
              <dd className="t-body-strong text-ink">
                {metricText(v)}
                {v == null ? <span className="sr-only"> (not available yet)</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {verifiedDocuments.length ? (
        <div className="flex flex-col gap-2">
          <S className="t-body-strong text-ink">Verified company documents</S>
          <ul className="flex flex-wrap gap-2">
            {verifiedDocuments.map((d) => (
              <li key={d}>
                <Badge tone="success" dot>
                  {d}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {timeline || timelineLoading || timelineError ? (
        <div className="flex flex-col gap-3">
          <S className="t-body-strong text-ink">Verification timeline</S>
          <StatusTimeline
            label="Verification timeline"
            entries={timeline ?? []}
            {...(timelineLoading ? { loading: true } : {})}
            {...(timelineError ? { error: timelineError } : {})}
            {...(onRetryTimeline ? { onRetry: onRetryTimeline } : {})}
            emptyTitle="No verification decisions yet"
            emptyDescription="Decisions from Tenzen's verification team will appear here."
          />
        </div>
      ) : null}
      {criteriaHref ? (
        <Link
          href={criteriaHref}
          className={cn(
            "t-body self-start rounded-sm text-brand-orange-ink underline underline-offset-2",
            focusRing,
          )}
        >
          How Tenzen verifies suppliers
        </Link>
      ) : null}
      {children}
    </section>
  );
}
