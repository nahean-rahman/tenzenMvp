"use client";
import { Building2, Heart, ImageOff, Package } from "lucide-react";
import { Children, isValidElement, useId, type ReactNode } from "react";
import { cn } from "../cn";
import {
  formatCount,
  formatLeadTime,
  formatPriceRange,
  formatQuantity,
  metricText,
  priceRangeSpoken,
  type PriceRange,
  type UnitLabel,
} from "../lib/discovery";
import type { VerificationLevel } from "../status";
import { Badge, VerificationBadge } from "./badge";
import { Button, IconButton } from "./button";
import { DefaultLink, type LinkComponent } from "./link";
import { IMAGE_SIZES, responsiveImage } from "../lib/responsive-image";
import { Avatar, RecordId } from "./misc";
import { RatingSummary } from "./rating";
import { LoadingRegion, Skeleton, SkeletonProductCard } from "./skeleton";
import { focusRing } from "./ui-classes";

/* ------------------------------------------------------------------ shared */
export interface CardImage {
  src: string;
  /** Describe the product/photo. Pass "" only when the image is purely decorative. */
  alt: string;
  /**
   * CSS `sizes` for the UPL-09 renditions (T4-F7) when the image is laid out narrower or wider than the component's
   * default (`IMAGE_SIZES`). Ignored for sources other than UPL-09.
   */
  sizes?: string;
}

/** A card action. `href` renders a link styled as a button; otherwise `onClick`. */
export interface CardAction {
  label: string;
  onClick?: () => void;
  href?: string;
  loading?: boolean;
  /** Keeps the action focusable but blocked, with the reason as tooltip + sr text (e.g. "Sign in as a buyer"). */
  disabledReason?: string;
}

/** Stretched-link class: the title link covers the whole card; inner controls sit above it (`relative z-10`). */
const stretched =
  "tz-card-link after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-transparent";
const cardShell =
  "group/card relative flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-card " +
  "transition-shadow duration-(--duration-fast) hover:shadow-raised has-[.tz-card-link:focus-visible]:shadow-focus";

function ActionButton({
  action,
  variant,
  describedBy,
  Link,
}: {
  action: CardAction;
  variant: "primary" | "outline" | "outline-brand";
  describedBy: string;
  Link: LinkComponent;
}) {
  const common = {
    variant,
    size: "md" as const,
    fullWidth: true,
    className: "relative z-10 whitespace-normal text-center",
    // A blocked action is described by its reason instead (Button wires it).
    ...(action.disabledReason ? {} : { "aria-describedby": describedBy }),
  };
  if (action.href && !action.disabledReason) {
    return (
      <Button {...common} asChild>
        <Link href={action.href} aria-describedby={describedBy}>
          {action.label}
        </Link>
      </Button>
    );
  }
  return (
    <Button
      {...common}
      loading={action.loading}
      {...(action.disabledReason ? { disabledReason: action.disabledReason } : {})}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  );
}

/** `<img>` loading attributes: lazy by default, eager + high priority for above-the-fold (LCP) images. */
function imgLoading(priority?: boolean) {
  return priority
    ? ({ loading: "eager", fetchPriority: "high" } as const)
    : ({ loading: "lazy" } as const);
}

function MediaPlaceholder({ label = "No image" }: { label?: string }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-1 bg-slate-teal-50 text-ink-muted">
      <ImageOff aria-hidden="true" size={24} />
      <span className="t-small">{label}</span>
    </div>
  );
}

/* --------------------------------------------------------------- SaveToggle */
export interface SaveToggleProps {
  /** What is saved, e.g. the product name: the button is named "Save {itemName}" (state via aria-pressed). */
  itemName: string;
  saved: boolean;
  onToggle: (next: boolean) => void;
  pending?: boolean;
  size?: "sm" | "md";
  className?: string;
}

/** Save heart (SAVE-02/03 wiring is the screen's job). A toggle button: `aria-pressed`, label never changes. */
export function SaveToggle({
  itemName,
  saved,
  onToggle,
  pending,
  size = "sm",
  className,
}: SaveToggleProps) {
  return (
    <IconButton
      label={`Save ${itemName}`}
      variant="outline"
      size={size}
      aria-pressed={saved}
      aria-busy={pending ? true : undefined}
      data-saved={saved ? "true" : "false"}
      onClick={() => {
        if (!pending) onToggle(!saved);
      }}
      className={cn("relative z-10 bg-surface-raised", pending && "cursor-progress", className)}
      icon={
        <Heart
          size={18}
          className={saved ? "fill-ink text-ink" : "text-ink"}
          strokeWidth={saved ? 2 : 1.75}
        />
      }
    />
  );
}

/* -------------------------------------------------------------- ProductCard */
export interface ProductCardProps {
  variant?: "grid" | "list";
  name: string;
  href: string;
  /** PRD- id, shown in the list variant. */
  productId?: string;
  image?: CardImage | null;
  /** Grid image ratio: spec 04 §2 is 4:3; WF-005 draws 1:1. */
  imageAspect?: "4/3" | "1/1";
  /** Above-the-fold card (first row): the image loads eagerly with high fetch priority (LCP, PERF B1). */
  priority?: boolean;
  category?: string;
  supplier: {
    name: string;
    href?: string;
    location?: string;
    verificationLevel: VerificationLevel;
    /** Years on record, shown as "12 yrs" when present. */
    years?: number | null;
  };
  /** Price already in the display currency (FX-01). Null = "Price on request". */
  price?: PriceRange | null;
  moq?: { quantity: number; unit: UnitLabel | string } | null;
  leadTime?: { minDays?: number | null; maxDays?: number | null } | null;
  /** e.g. "Khulna, BD" (list variant). */
  origin?: string;
  certifications?: readonly string[];
  exportMarkets?: readonly string[];
  /** Key specs for the list variant (max 4 shown). */
  specs?: readonly { label: string; value: string }[];
  featured?: boolean;
  /** BR-DISC-04: product no longer public (saved/recent lists). Price and actions are hidden. */
  unavailable?: boolean;
  unavailableLabel?: string;
  /** Usually a `SaveToggle`. Rendered over the image (grid) or beside the title (list). */
  saveSlot?: ReactNode;
  /** The one orange action (Contact Supplier / Send Inquiry). */
  primaryAction?: CardAction;
  /**
   * `outline-brand` where several cards share one view region (spec 02 orange budget: one solid orange button per
   * region, M3 UX-2 / M4 UX-9), e.g. the saved products on the buyer dashboard. Default `primary`.
   */
  primaryVariant?: "primary" | "outline-brand";
  /** Outline action (e.g. Request order, behind its release switch). */
  secondaryAction?: CardAction;
  headingLevel?: 2 | 3 | 4;
  linkComponent?: LinkComponent;
  className?: string;
}

/**
 * WF-005 product card used by search (WF-003/004), category, homepage, collections, PDP related and saved lists.
 * The whole card is a link to the product (stretched title link, one tab stop); the save toggle and actions sit above
 * it. The list variant lays out on its own width (container query), so it works in a narrow column or a wide page.
 */
export function ProductCard(props: ProductCardProps) {
  return props.variant === "list" ? <ProductListRow {...props} /> : <ProductGridCard {...props} />;
}

function PriceBlock({ price, size = "md" }: { price?: PriceRange | null; size?: "md" | "lg" }) {
  if (!price) return <span className="t-body text-ink-muted">Price on request</span>;
  return (
    <span className={cn("text-brand-orange-ink", size === "lg" ? "t-h3" : "t-body-strong")}>
      <span aria-hidden="true">
        {price.approx ? "≈ " : null}
        {formatPriceRange(price)}
        {price.unit ? (
          <span className="t-small font-normal text-ink-muted"> / {price.unit}</span>
        ) : null}
      </span>
      <span className="sr-only">{priceRangeSpoken(price)}</span>
    </span>
  );
}

function SupplierLine({
  supplier,
  Link,
}: {
  supplier: ProductCardProps["supplier"];
  Link: LinkComponent;
}) {
  const name = supplier.href ? (
    <Link
      href={supplier.href}
      className={cn(
        // Always underlined: the link sits inside a line of muted text, so colour alone would not mark it (WCAG 1.4.1,
        // axe link-in-text-block).
        "relative z-10 rounded-sm text-ink underline underline-offset-2 hover:decoration-2",
        focusRing,
      )}
    >
      {supplier.name}
    </Link>
  ) : (
    <span className="text-ink">{supplier.name}</span>
  );
  return (
    <p className="t-small min-w-0 text-ink-muted [overflow-wrap:anywhere]">
      <span className="sr-only">Supplier: </span>
      {name}
      {supplier.location ? <> · {supplier.location}</> : null}
      {supplier.years ? <> · {supplier.years} yrs</> : null}
    </p>
  );
}

function ProductGridCard({
  name,
  href,
  image,
  imageAspect = "4/3",
  priority,
  category,
  supplier,
  price,
  moq,
  leadTime,
  featured,
  unavailable,
  unavailableLabel = "No longer available",
  saveSlot,
  primaryAction,
  primaryVariant = "primary",
  secondaryAction,
  headingLevel = 3,
  linkComponent: Link = DefaultLink,
  className,
}: ProductCardProps) {
  const titleId = useId();
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  return (
    <article
      className={cn(cardShell, "@container/card h-full", className)}
      data-variant="grid"
      data-unavailable={unavailable ? "true" : undefined}
      aria-labelledby={titleId}
    >
      <div
        className={cn(
          "relative w-full overflow-hidden bg-slate-teal-50",
          imageAspect === "1/1" ? "aspect-square" : "aspect-[4/3]",
        )}
      >
        {image ? (
          <img
            {...responsiveImage(image.src, image.sizes ?? IMAGE_SIZES.productCard)}
            alt={image.alt}
            {...imgLoading(priority)}
            decoding="async"
            className={cn("size-full object-cover", unavailable && "opacity-60 grayscale")}
          />
        ) : (
          <MediaPlaceholder />
        )}
        {saveSlot ? <div className="absolute top-2 right-2 z-10">{saveSlot}</div> : null}
      </div>
      {supplier.verificationLevel !== "unverified" || featured ? (
        /*
         * UX-2: overlaid on the image only when the card is wide enough for the badge text beside the save button;
         * in narrow cards (2-column grid at 375) the row sits under the image so "Verified Exporter" is never cut.
         */
        <div
          data-testid="product-card-badges"
          className="flex flex-wrap gap-1 px-3 pt-3 @[15rem]/card:absolute @[15rem]/card:top-2 @[15rem]/card:left-2 @[15rem]/card:p-0 @[15rem]/card:pr-14"
        >
          <VerificationBadge level={supplier.verificationLevel} className="shadow-card" />
          {featured ? (
            <Badge tone="info" className="shadow-card">
              Featured
            </Badge>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-1 flex-col gap-2 p-3 md:p-4">
        {category ? <p className="t-label-caps text-ink-muted">{category}</p> : null}
        <H id={titleId} className="t-body-strong line-clamp-2 text-ink [overflow-wrap:anywhere]">
          <Link href={href} className={cn(stretched, "hover:underline underline-offset-2")}>
            {name}
          </Link>
        </H>
        <SupplierLine supplier={supplier} Link={Link} />
        {unavailable ? (
          <p className="mt-auto">
            <Badge tone="neutral" dot>
              {unavailableLabel}
            </Badge>
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt className="t-small text-ink-muted">Price</dt>
              <dd className="min-w-0 text-right [overflow-wrap:anywhere]">
                <PriceBlock price={price} />
              </dd>
              {moq ? (
                <>
                  <dt className="t-small text-ink-muted">MOQ</dt>
                  <dd className="t-body min-w-0 text-right text-ink">
                    {formatQuantity(moq.quantity, moq.unit)}
                  </dd>
                </>
              ) : null}
              {leadTime ? (
                <>
                  <dt className="t-small text-ink-muted">Lead time</dt>
                  <dd className="t-body min-w-0 text-right text-ink">
                    {formatLeadTime(leadTime.minDays, leadTime.maxDays)}
                  </dd>
                </>
              ) : null}
            </dl>
            {primaryAction || secondaryAction ? (
              <div className="mt-auto flex flex-col gap-2 pt-2">
                {primaryAction ? (
                  <ActionButton
                    action={primaryAction}
                    variant={primaryVariant}
                    describedBy={titleId}
                    Link={Link}
                  />
                ) : null}
                {secondaryAction ? (
                  <ActionButton
                    action={secondaryAction}
                    variant="outline"
                    describedBy={titleId}
                    Link={Link}
                  />
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </article>
  );
}

function ProductListRow({
  name,
  href,
  productId,
  image,
  priority,
  category,
  supplier,
  price,
  moq,
  leadTime,
  origin,
  certifications = [],
  exportMarkets = [],
  specs = [],
  featured,
  unavailable,
  unavailableLabel = "No longer available",
  saveSlot,
  primaryAction,
  primaryVariant = "primary",
  secondaryAction,
  headingLevel = 3,
  linkComponent: Link = DefaultLink,
  className,
}: ProductCardProps) {
  const titleId = useId();
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  return (
    <div className="@container">
      <article
        className={cn(cardShell, "@xl:flex-row", className)}
        data-variant="list"
        data-unavailable={unavailable ? "true" : undefined}
        aria-labelledby={titleId}
      >
        <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden bg-slate-teal-50 @xl:aspect-auto @xl:w-44 @3xl:w-56">
          {image ? (
            <img
              {...responsiveImage(image.src, image.sizes ?? IMAGE_SIZES.productListCard)}
              alt={image.alt}
              {...imgLoading(priority)}
              decoding="async"
              className={cn(
                "size-full object-cover @xl:absolute @xl:inset-0",
                unavailable && "opacity-60 grayscale",
              )}
            />
          ) : (
            <MediaPlaceholder />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-3 md:p-4 @3xl:flex-row @3xl:gap-6">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {category ? <span className="t-label-caps text-ink-muted">{category}</span> : null}
              <VerificationBadge level={supplier.verificationLevel} />
              {featured ? <Badge tone="info">Featured</Badge> : null}
              {productId ? <RecordId id={productId} className="text-ink-muted" /> : null}
            </div>
            <div className="flex items-start gap-2">
              <H id={titleId} className="t-h3 min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">
                <Link href={href} className={cn(stretched, "hover:underline underline-offset-2")}>
                  {name}
                </Link>
              </H>
              {saveSlot ? <div className="relative z-10 shrink-0">{saveSlot}</div> : null}
            </div>
            <SupplierLine supplier={supplier} Link={Link} />
            {unavailable ? null : (
              <dl className="t-small grid grid-cols-1 gap-x-6 gap-y-1 @lg:grid-cols-[repeat(3,minmax(0,auto))] @lg:justify-start">
                {moq ? (
                  <div className="flex gap-1">
                    <dt className="text-ink-muted">MOQ:</dt>
                    <dd className="text-ink">{formatQuantity(moq.quantity, moq.unit)}</dd>
                  </div>
                ) : null}
                {leadTime ? (
                  <div className="flex gap-1">
                    <dt className="text-ink-muted">Lead time:</dt>
                    <dd className="text-ink">
                      {formatLeadTime(leadTime.minDays, leadTime.maxDays)}
                    </dd>
                  </div>
                ) : null}
                {origin ? (
                  <div className="flex gap-1">
                    <dt className="text-ink-muted">Origin:</dt>
                    <dd className="text-ink">{origin}</dd>
                  </div>
                ) : null}
              </dl>
            )}
            {!unavailable && specs.length > 0 ? (
              <dl className="t-small flex flex-wrap gap-x-4 gap-y-1">
                {specs.slice(0, 4).map((s) => (
                  <div key={s.label} className="flex min-w-0 gap-1">
                    <dt className="text-ink-muted">{s.label}:</dt>
                    <dd className="text-ink [overflow-wrap:anywhere]">{s.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {!unavailable && certifications.length > 0 ? (
              <ul aria-label="Certifications" className="flex flex-wrap gap-1">
                {certifications.map((c) => (
                  <li key={c}>
                    <Badge tone="neutral">{c}</Badge>
                  </li>
                ))}
              </ul>
            ) : null}
            {!unavailable && exportMarkets.length > 0 ? (
              <p className="t-small text-ink-muted">
                Exports to: <span className="text-ink">{exportMarkets.join(", ")}</span>
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-col gap-2 @3xl:w-52 @3xl:items-stretch @3xl:text-right">
            {unavailable ? (
              <p>
                <Badge tone="neutral" dot>
                  {unavailableLabel}
                </Badge>
              </p>
            ) : (
              <>
                <p className="[overflow-wrap:anywhere]">
                  <PriceBlock price={price} size="lg" />
                </p>
                {primaryAction ? (
                  <ActionButton
                    action={primaryAction}
                    variant={primaryVariant}
                    describedBy={titleId}
                    Link={Link}
                  />
                ) : null}
                {secondaryAction ? (
                  <ActionButton
                    action={secondaryAction}
                    variant="outline"
                    describedBy={titleId}
                    Link={Link}
                  />
                ) : null}
              </>
            )}
          </div>
        </div>
      </article>
    </div>
  );
}

/* ------------------------------------------------------------- SupplierCard */
export interface SupplierCardProps {
  name: string;
  href: string;
  /** SUP- id. */
  supplierId?: string;
  logo?: CardImage | null;
  cover?: CardImage | null;
  /** First visible supplier cards: the cover loads eagerly with high fetch priority (LCP, PERF B2). */
  priority?: boolean;
  verificationLevel: VerificationLevel;
  /** Manufacturer / Trader / Exporter. */
  supplierType?: string;
  location?: string;
  years?: number | null;
  employees?: string | null;
  mainCategories?: readonly string[];
  exportMarkets?: readonly string[];
  /** Null while FF_SUPPLIER_METRICS is off or there is no data: shown as "—". */
  responseRate?: string | null;
  responseTime?: string | null;
  /** Buyer rating (BR-ORD-26, FF_SUPPLIER_REVIEWS): null while the flag is off or there are no reviews (hidden). */
  rating?: { average: number; count: number } | null;
  /** Up to 3 product thumbnails. */
  products?: readonly CardImage[];
  saveSlot?: ReactNode;
  primaryAction?: CardAction;
  secondaryAction?: CardAction;
  headingLevel?: 2 | 3 | 4;
  linkComponent?: LinkComponent;
  className?: string;
}

/** WF-008 / WF-001 / WF-011 supplier card (spec 04 §4). Whole card links to the profile; actions sit above it. */
export function SupplierCard({
  name,
  href,
  supplierId,
  logo,
  cover,
  priority,
  verificationLevel,
  supplierType,
  location,
  years,
  employees,
  mainCategories = [],
  exportMarkets = [],
  responseRate,
  responseTime,
  rating,
  products = [],
  saveSlot,
  primaryAction,
  secondaryAction,
  headingLevel = 3,
  linkComponent: Link = DefaultLink,
  className,
}: SupplierCardProps) {
  const titleId = useId();
  const H = `h${headingLevel}` as "h2" | "h3" | "h4";
  const facts = [
    supplierType,
    location,
    years ? `${years} yrs` : null,
    employees ? `${employees} employees` : null,
  ].filter(Boolean);
  return (
    <article className={cn(cardShell, "h-full", className)} aria-labelledby={titleId}>
      <div className="relative h-16 w-full overflow-hidden bg-slate-teal-100">
        {cover ? (
          <img
            {...responsiveImage(cover.src, cover.sizes ?? IMAGE_SIZES.supplierCover)}
            alt={cover.alt}
            data-testid="supplier-card-cover"
            {...imgLoading(priority)}
            className="size-full object-cover"
          />
        ) : null}
        {saveSlot ? <div className="absolute top-2 right-2 z-10">{saveSlot}</div> : null}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-3 md:p-4">
        <div className="-mt-9 flex items-end gap-3">
          <span
            data-testid="supplier-card-logo"
            className="relative rounded-pill border-2 border-surface-raised bg-surface-raised"
          >
            <Avatar name={name} src={logo?.src ?? null} size={48} />
          </span>
          {supplierId ? <RecordId id={supplierId} className="mb-1 text-ink-muted" /> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <H id={titleId} className="t-h3 text-ink [overflow-wrap:anywhere]">
            <Link href={href} className={cn(stretched, "hover:underline underline-offset-2")}>
              {name}
            </Link>
          </H>
          <div className="flex flex-wrap items-center gap-2">
            <VerificationBadge level={verificationLevel} />
            <RatingSummary rating={rating} variant="compact" data-testid="supplier-card-rating" />
          </div>
          {facts.length ? (
            <p className="t-small text-ink-muted [overflow-wrap:anywhere]">{facts.join(" · ")}</p>
          ) : null}
        </div>
        {mainCategories.length ? (
          <p className="t-small text-ink-muted">
            Main products: <span className="text-ink">{mainCategories.join(", ")}</span>
          </p>
        ) : null}
        {exportMarkets.length ? (
          <p className="t-small text-ink-muted">
            Exports to: <span className="text-ink">{exportMarkets.join(", ")}</span>
          </p>
        ) : null}
        <dl className="t-small grid grid-cols-2 gap-2 rounded-md bg-surface-raised p-2">
          <div>
            <dt className="text-ink-muted">Response rate</dt>
            <dd className="t-body-strong text-ink">
              {metricText(responseRate)}
              {responseRate == null ? <span className="sr-only"> (not available yet)</span> : null}
            </dd>
          </div>
          <div>
            <dt className="text-ink-muted">Response time</dt>
            <dd className="t-body-strong text-ink">
              {metricText(responseTime)}
              {responseTime == null ? <span className="sr-only"> (not available yet)</span> : null}
            </dd>
          </div>
        </dl>
        {products.length ? (
          <ul aria-label={`Products from ${name}`} className="grid grid-cols-3 gap-2">
            {products.slice(0, 3).map((p, i) => (
              <li
                key={`${p.src}-${i}`}
                className="aspect-square overflow-hidden rounded-md bg-slate-teal-50"
              >
                <img
                  {...responsiveImage(p.src, p.sizes ?? IMAGE_SIZES.supplierThumb)}
                  alt={p.alt}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover"
                />
              </li>
            ))}
          </ul>
        ) : null}
        {primaryAction || secondaryAction ? (
          <div className="mt-auto flex flex-col gap-2 pt-1 @container">
            <div className="flex flex-col gap-2 @xs:flex-row">
              {primaryAction ? (
                <ActionButton
                  action={primaryAction}
                  variant="outline-brand"
                  describedBy={titleId}
                  Link={Link}
                />
              ) : null}
              {secondaryAction ? (
                <ActionButton
                  action={secondaryAction}
                  variant="outline"
                  describedBy={titleId}
                  Link={Link}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </article>
  );
}

/* ------------------------------------------------------------- CategoryTile */
export interface CategoryTileProps {
  name: string;
  href: string;
  image?: CardImage | null;
  /** Visible product count (CAT-02 child counts / CATL-01). */
  productCount?: number | null;
  /** `compact` = icon + text row (mobile lists, sub-categories); `image` = photo tile (homepage). */
  variant?: "image" | "compact";
  linkComponent?: LinkComponent;
  className?: string;
}

/** Homepage / category landing tile (WF-001 "Browse by Category", WF-002 sub-categories). One link per tile. */
export function CategoryTile({
  name,
  href,
  image,
  productCount,
  variant = "image",
  linkComponent: Link = DefaultLink,
  className,
}: CategoryTileProps) {
  const count =
    productCount == null
      ? null
      : `${formatCount(productCount)} ${productCount === 1 ? "product" : "products"}`;
  if (variant === "compact") {
    return (
      <Link
        href={href}
        className={cn(
          "flex min-h-11 items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-ink shadow-card hover:shadow-raised",
          focusRing,
          className,
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink"
        >
          <Package size={18} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="t-body-strong [overflow-wrap:anywhere]">{name}</span>
          {count ? <span className="t-small text-ink-muted">{count}</span> : null}
        </span>
      </Link>
    );
  }
  return (
    <Link
      href={href}
      className={cn(
        "group/tile flex h-full flex-col overflow-hidden rounded-lg border border-line bg-surface text-ink shadow-card hover:shadow-raised",
        focusRing,
        className,
      )}
    >
      <span className="block aspect-[4/3] w-full overflow-hidden bg-slate-teal-50">
        {image ? (
          <img
            {...responsiveImage(image.src, image.sizes ?? IMAGE_SIZES.categoryTile)}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <span
            className="flex size-full items-center justify-center text-ink-muted"
            aria-hidden="true"
          >
            <Building2 size={28} />
          </span>
        )}
      </span>
      <span className="flex flex-col gap-0.5 p-3">
        <span className="t-body-strong [overflow-wrap:anywhere] group-hover/tile:underline">
          {name}
        </span>
        {count ? <span className="t-small text-ink-muted">{count}</span> : null}
      </span>
    </Link>
  );
}

/* ----------------------------------------------------------------- CardGrid */
const gridCols = {
  products: "grid-cols-2 @2xl:grid-cols-3 @4xl:grid-cols-4",
  "product-list": "grid-cols-1",
  suppliers: "grid-cols-1 @xl:grid-cols-2 @5xl:grid-cols-3",
  categories: "grid-cols-2 @xl:grid-cols-3 @3xl:grid-cols-4 @5xl:grid-cols-6",
} as const;

export interface CardGridProps {
  kind: keyof typeof gridCols;
  /** List name for screen readers, e.g. "Products" or "Featured products". */
  label: string;
  children?: ReactNode;
  loading?: boolean;
  /** Skeleton count while loading (default 8). */
  loadingCount?: number;
  className?: string;
}

/**
 * Responsive result grid. Columns follow the grid's OWN width (container query), not the viewport, so the same grid
 * works beside a filter panel or full width: products 2 / 3 (≥672 px) / 4 (≥896 px) per spec 04 §2.
 */
export function CardGrid({
  kind,
  label,
  children,
  loading,
  loadingCount = 8,
  className,
}: CardGridProps) {
  const cols = gridCols[kind];
  if (loading) {
    return (
      <div className={cn("@container", className)}>
        <LoadingRegion label={`Loading ${label.toLowerCase()}`}>
          <div className={cn("grid gap-3 md:gap-4", cols)}>
            {Array.from({ length: loadingCount }, (_, i) =>
              kind === "products" ? (
                <SkeletonProductCard key={i} />
              ) : kind === "categories" ? (
                <Skeleton key={i} className="aspect-[4/3] w-full rounded-lg" />
              ) : (
                <Skeleton key={i} className="h-48 w-full rounded-lg" />
              ),
            )}
          </div>
        </LoadingRegion>
      </div>
    );
  }
  return (
    <div className={cn("@container", className)}>
      <ul aria-label={label} className={cn("grid gap-3 md:gap-4", cols)}>
        {Children.map(children, (child, i) =>
          isValidElement(child) || typeof child === "string" ? (
            <li key={(isValidElement(child) && child.key) || i} className="min-w-0">
              {child}
            </li>
          ) : null,
        )}
      </ul>
    </div>
  );
}

/* --------------------------------------------------------------- ScrollStrip */
/**
 * Horizontal strip (recently viewed, featured products on mobile, more collections). Scroll-snap, swipeable, and a
 * named, focusable scroll region so keyboard users can scroll it with the arrow keys.
 */
export function ScrollStrip({
  label,
  children,
  itemWidth = "w-[220px] md:w-[240px]",
  className,
}: {
  label: string;
  children?: ReactNode;
  /** Tailwind width class for each item. */
  itemWidth?: string;
  className?: string;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        "-mx-1 overflow-x-auto overscroll-x-contain px-1 pb-2 [scroll-snap-type:x_mandatory] rounded-md",
        focusRing,
        className,
      )}
    >
      <ul className="flex gap-3 md:gap-4">
        {Children.map(children, (child, i) =>
          isValidElement(child) ? (
            <li
              key={child.key ?? i}
              className={cn("shrink-0 [scroll-snap-align:start]", itemWidth)}
            >
              {child}
            </li>
          ) : null,
        )}
      </ul>
    </div>
  );
}
