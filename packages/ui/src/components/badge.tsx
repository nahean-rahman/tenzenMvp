import { BadgeCheck, ShieldCheck, X } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../cn";
import {
  getStatus,
  VERIFICATION_LEVELS,
  type StatusDomain,
  type StatusTone,
  type VerificationLevel,
} from "../status";

export type BadgeTone = StatusTone | "teal";

/** Text/fill pairs are all >= 4.5:1 (see docs/DESIGN_SYSTEM.md contrast table). Status is never colour-only: a label is mandatory. */
const tones: Record<BadgeTone, string> = {
  neutral: "bg-neutral-100 text-ink-muted border-line-strong",
  info: "bg-info-tint text-info border-transparent",
  action: "bg-orange-tint-100 text-brand-orange-ink border-transparent",
  warning: "bg-caution-tint text-caution border-transparent",
  success: "bg-success-strong-tint text-success-strong border-transparent",
  error: "bg-error-tint text-error-strong border-transparent",
  teal: "bg-slate-teal-100 text-slate-teal-700 border-transparent",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** A small leading dot (decorative). */
  dot?: boolean;
  icon?: ReactNode;
  /**
   * Let long text wrap onto more lines (rounded corners instead of a pill) so the badge never widens a narrow column
   * or the page at 320 px (WCAG 1.4.10; M5 accessibility A11Y-2). Default: one line.
   */
  wrap?: boolean;
}

export function Badge({
  tone = "neutral",
  dot,
  icon,
  wrap,
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      className={cn(
        "t-small inline-flex items-center gap-1.5 border px-2 py-0.5",
        wrap
          ? "max-w-full flex-wrap gap-x-1.5 gap-y-0 rounded-md break-words whitespace-normal"
          : "rounded-pill whitespace-nowrap",
        tones[tone],
        className,
      )}
      data-tone={tone}
      {...rest}
    >
      {dot ? <span aria-hidden="true" className="size-1.5 rounded-pill bg-current" /> : null}
      {icon ? (
        <span aria-hidden="true" className="inline-flex">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
}

export interface StatusBadgeProps extends Omit<BadgeProps, "tone" | "children"> {
  domain: StatusDomain;
  /** API enum value from spec 09, e.g. `pending_supplier_acceptance`. */
  status: string;
}

/** Badge for any status machine of spec 08. Label + tone come from STATUS_MAP. */
export function StatusBadge({ domain, status, dot = true, ...rest }: StatusBadgeProps) {
  const def = getStatus(domain, status);
  return (
    <Badge tone={def.tone} dot={dot} data-status={status} data-domain={domain} {...rest}>
      {def.label}
    </Badge>
  );
}

/** Supplier verification badge (spec 02 §10). Unverified shows nothing. */
export function VerificationBadge({
  level,
  className,
}: {
  level: VerificationLevel;
  className?: string;
}) {
  if (level === "unverified") return null;
  const def = VERIFICATION_LEVELS[level];
  return (
    <Badge
      tone={def.tone}
      className={className}
      icon={level === "audited" ? <BadgeCheck size={12} /> : <ShieldCheck size={12} />}
    >
      {def.label}
    </Badge>
  );
}

export interface ChipProps extends HTMLAttributes<HTMLSpanElement> {
  selected?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
}

/** Filter chip / tag. With `onRemove` it renders an accessible remove button (24px, 44px below md). */
export function Chip({ selected, onRemove, removeLabel, className, children, ...rest }: ChipProps) {
  return (
    <span
      className={cn(
        "t-small inline-flex min-h-7 items-center gap-1 rounded-pill border px-3",
        // removable chips grow to the 44px remove target below md (spec 10, A11Y-08)
        onRemove && "max-md:min-h-11",
        selected
          ? "border-slate-teal bg-slate-teal-100 text-ink"
          : "border-line-strong bg-surface-raised text-ink",
        className,
      )}
      {...rest}
    >
      {children}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel ?? `Remove ${typeof children === "string" ? children : "filter"}`}
          className="-mr-2 inline-flex size-6 items-center justify-center rounded-pill text-ink-muted hover:bg-neutral-100 hover:text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:-mr-3 max-md:size-11"
        >
          <X aria-hidden="true" size={12} />
        </button>
      ) : null}
    </span>
  );
}

/* M3 trade status badges (T3-21). Thin wrappers so screens can't pass the wrong domain; labels + tones come from
 * STATUS_MAP, whose keys match the contract enums InquiryStatus (incl. converted_rfq / converted_order), RfqStatus
 * and QuotationStatus (incl. revised, not_selected). */
type TradeBadgeProps = Omit<StatusBadgeProps, "domain">;
export const InquiryStatusBadge = (p: TradeBadgeProps) => <StatusBadge domain="inquiry" {...p} />;
export const RfqStatusBadge = (p: TradeBadgeProps) => <StatusBadge domain="rfq" {...p} />;
export const QuotationStatusBadge = (p: TradeBadgeProps) => (
  <StatusBadge domain="quotation" {...p} />
);
