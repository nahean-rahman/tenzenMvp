"use client";
import * as DM from "@radix-ui/react-dropdown-menu";
import { Check } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { formatDate, formatMoney, type Currency } from "@tenzen/shared";
import { cn } from "../cn";
import { responsiveImage } from "../lib/responsive-image";

/* ------------------------------------------------------------------ Avatar */
const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

export function Avatar({
  name,
  src,
  size = 32,
  className,
}: {
  name: string;
  src?: string | null;
  size?: 24 | 32 | 40 | 48;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={name}
      style={{ width: size, height: size }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-pill bg-slate-teal-100 t-small font-semibold text-ink",
        className,
      )}
    >
      {src ? (
        <img {...responsiveImage(src, `${size}px`)} alt="" className="size-full object-cover" />
      ) : (
        <span aria-hidden="true">{initialsOf(name)}</span>
      )}
    </span>
  );
}

/* ------------------------------------------------------------ DropdownMenu */
export const DropdownMenu = DM.Root;
export const DropdownMenuTrigger = DM.Trigger;

export function DropdownMenuContent({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DM.Content>) {
  return (
    <DM.Portal>
      <DM.Content
        sideOffset={6}
        align="end"
        className={cn(
          "tz-menu z-[95] min-w-48 rounded-lg border border-line bg-surface-raised p-1 shadow-raised",
          className,
        )}
        {...props}
      />
    </DM.Portal>
  );
}

const itemClass =
  "relative flex min-h-10 cursor-default items-center gap-2 rounded-md px-3 py-2 text-[14px] text-ink outline-none select-none " +
  "data-[disabled]:text-ink-muted data-[disabled]:opacity-60 data-[highlighted]:bg-slate-teal-50 max-md:min-h-11";

export function DropdownMenuItem({
  danger,
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DM.Item> & { danger?: boolean }) {
  return <DM.Item className={cn(itemClass, danger && "text-error-strong", className)} {...props} />;
}

export function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof DM.CheckboxItem>) {
  return (
    <DM.CheckboxItem className={cn(itemClass, "pl-8", className)} {...props}>
      <DM.ItemIndicator className="absolute left-2 inline-flex">
        <Check aria-hidden="true" size={16} />
      </DM.ItemIndicator>
      {children}
    </DM.CheckboxItem>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DM.Label>) {
  return <DM.Label className={cn("t-label-caps px-3 py-2 text-ink-muted", className)} {...props} />;
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DM.Separator>) {
  return <DM.Separator className={cn("my-1 h-px bg-line", className)} {...props} />;
}

/* ------------------------------------------------------------ Money / Date */
/** Money display. Amounts are minor units + ISO currency (never floats); right-align in tables via `className`. */
export function Money({
  amountMinor,
  currency = "USD",
  className,
}: {
  amountMinor: bigint | number;
  currency?: Currency;
  className?: string;
}) {
  return (
    <span className={cn("tabular-nums", className)} data-currency={currency}>
      {formatMoney({ amountMinor, currency })}
    </span>
  );
}

/** Date display in the product format `24 Nov 2026`, with a machine-readable <time>. */
export function DateText({
  value,
  className,
}: {
  value: Date | string | number;
  className?: string;
}) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return <span className={className}>–</span>;
  return (
    <time dateTime={d.toISOString()} className={className}>
      {formatDate(d)}
    </time>
  );
}

/**
 * Record identifiers (ORD-24018) always render in the mono font, by default in the mono-id style. A heading type
 * class (`t-h1`…`t-h6`, `t-display`) sets the size instead: `.t-mono-id` comes later in theme.css, so combining the
 * two left page titles such as WF-050's `<h1>ORD-…</h1>` at caption size.
 */
export function RecordId({ id, className }: { id: string; className?: string }) {
  const headingSized = className ? /(^|\s)t-(h[1-6]|display)(\s|$)/.test(className) : false;
  // Never wraps mid-ID at the hyphen (M5 UX-5).
  return (
    <span
      className={cn(
        headingSized ? "font-mono" : "t-mono-id",
        "whitespace-nowrap text-ink",
        className,
      )}
    >
      {id}
    </span>
  );
}

/** Screen-reader-only text. */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="sr-only">{children}</span>;
}
