"use client";
import { Slot } from "@radix-ui/react-slot";
import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "../cn";
import { Spinner } from "./spinner";
import { Tooltip } from "./tooltip";
import { focusRing } from "./ui-classes";

export type ButtonVariant =
  "primary" | "secondary" | "outline" | "outline-brand" | "ghost" | "danger" | "info" | "link";
export type ButtonSize = "sm" | "md" | "lg";

/*
 * Orange means action (spec 02 "orange budget"): at most ONE primary button per view region.
 * ADR-DS-002: primary keeps the brand-orange fill with an `ink` label (4.63:1). Hover/active keep the fill and add an
 * ink border (and inset edge on press) so the label contrast never drops below 4.63:1.
 */
const variants: Record<ButtonVariant, string> = {
  primary:
    "border-brand-orange bg-brand-orange text-ink hover:border-ink active:border-ink active:shadow-[inset_0_2px_0_0_var(--ink)]",
  secondary: "border-ink bg-ink text-on-night hover:bg-night-active hover:border-night-active",
  outline:
    "border-line-strong bg-surface-raised text-ink hover:bg-neutral-100 hover:border-ink-subtle active:bg-line",
  // Orange outline (wireframe `tz-btn-outline-brand`): a repeated action (e.g. "Send Inquiry" on every supplier card)
  // that stays within the orange budget. Label uses the contrast-safe `brand-orange-ink` (spec 02).
  "outline-brand":
    "border-brand-orange bg-surface-raised text-brand-orange-ink hover:bg-orange-tint-100 active:bg-orange-tint-200",
  ghost: "border-transparent bg-transparent text-ink hover:bg-neutral-100 active:bg-line",
  danger: "border-error bg-error text-on-brand hover:border-error-strong hover:bg-error-strong",
  info: "border-slate-teal-100 bg-slate-teal-100 text-ink hover:bg-slate-teal-200 hover:border-slate-teal-200",
  link: "min-h-0 border-transparent bg-transparent px-0 text-brand-orange-ink underline underline-offset-2 hover:text-ink",
};
const sizes: Record<ButtonSize, string> = {
  sm: "min-h-8 px-3 text-[14px] leading-5 gap-1.5",
  md: "min-h-10 px-4 text-[14px] leading-5 gap-2",
  lg: "min-h-12 px-6 text-[16px] leading-6 gap-2",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, keeps width and label, blocks clicks, sets aria-busy. */
  loading?: boolean;
  /**
   * Disabled WITH a reason (spec 02: "Disabled ... with a tooltip explaining why"). The button stays focusable
   * (aria-disabled) so keyboard and screen-reader users can read why. Takes precedence over `disabled`.
   */
  disabledReason?: string;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
  fullWidth?: boolean;
  /**
   * Let a long label wrap onto several lines (e.g. "Checkout <supplier name>" in a narrow rail): the button grows with
   * the text, keeps vertical padding so the wrapped lines never touch the border, and centres the lines.
   */
  wrap?: boolean;
  /** Render the child element (e.g. a Next.js Link) with button styling. */
  asChild?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "outline",
    size = "md",
    loading,
    disabledReason,
    disabled,
    iconLeft,
    iconRight,
    fullWidth,
    wrap,
    asChild,
    className,
    children,
    onClick,
    type = "button",
    ...rest
  },
  ref,
) {
  const reasonId = useId();
  const blocked = Boolean(disabledReason) || Boolean(loading);
  const isDisabled = Boolean(disabled) && !disabledReason;
  const classes = cn(
    "inline-flex items-center justify-center rounded-md border font-semibold whitespace-nowrap select-none",
    "transition-colors duration-(--duration-fast) max-md:min-h-11",
    variants[variant],
    sizes[size],
    variant === "link" && "px-0",
    fullWidth && "w-full",
    wrap && "h-auto py-2 text-center whitespace-normal",
    (isDisabled || disabledReason) &&
      "cursor-not-allowed border-line bg-neutral-100 text-ink-muted underline-offset-0 hover:border-line hover:bg-neutral-100 hover:text-ink-muted",
    loading && "cursor-progress",
    focusRing,
    className,
  );
  const Comp = asChild ? Slot : "button";
  const button = (
    <Comp
      ref={ref}
      {...(asChild ? {} : { type })}
      className={classes}
      disabled={asChild ? undefined : isDisabled}
      aria-disabled={blocked || isDisabled ? true : undefined}
      aria-busy={loading ? true : undefined}
      aria-describedby={disabledReason ? reasonId : rest["aria-describedby"]}
      data-variant={variant}
      onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
        if (blocked) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading ? <Spinner /> : iconLeft}
          {children}
          {!loading ? iconRight : null}
        </>
      )}
    </Comp>
  );
  if (!disabledReason) return button;
  return (
    <>
      <Tooltip content={disabledReason}>{button}</Tooltip>
      <span id={reasonId} className="sr-only">
        {disabledReason}
      </span>
    </>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Required accessible name; also shown as the tooltip (spec 02 §7). */
  label: string;
  icon: ReactNode;
  variant?: Exclude<ButtonVariant, "link" | "primary">;
  size?: ButtonSize;
  /** Set false where the label is redundant and a tooltip would swallow Esc (dialog close buttons). Default true. */
  tooltip?: boolean;
}

const iconSizes: Record<ButtonSize, string> = { sm: "size-8", md: "size-10", lg: "size-12" };

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    icon,
    variant = "ghost",
    size = "md",
    className,
    type = "button",
    tooltip = true,
    ...rest
  },
  ref,
) {
  const btn = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      data-variant={variant}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md border",
        "transition-colors duration-(--duration-fast) max-md:size-11",
        variants[variant],
        iconSizes[size],
        "disabled:cursor-not-allowed disabled:text-ink-muted disabled:opacity-60",
        focusRing,
        className,
      )}
      {...rest}
    >
      <span aria-hidden="true" className="inline-flex">
        {icon}
      </span>
    </button>
  );
  return tooltip ? <Tooltip content={label}>{btn}</Tooltip> : btn;
});
