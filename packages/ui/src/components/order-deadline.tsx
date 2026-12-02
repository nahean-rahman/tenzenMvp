"use client";
import { Clock } from "lucide-react";
import { cn } from "../cn";
import { orderDeadlineState, type OrderDeadlineKind, type OrderDeadlineTone } from "../lib/orders";
import { Badge, type BadgeTone } from "./badge";
import { useNow } from "./validity";

export interface OrderDeadlineProps {
  /** `auto_cancel` from `acceptanceDeadline` (BR-ORD-05); `auto_confirm` from `delivery.autoConfirmAt` (BR-ORD-16). */
  kind: OrderDeadlineKind;
  /** The deadline instant (ISO date-time). */
  at: string;
  /** `chip` (lists, WF-049) or `inline` (a sentence on a detail page, WF-026 / WF-095). */
  variant?: "chip" | "inline";
  /** Words the auto-confirm sentence for the buyer ("if you take no action") or the other side. */
  viewer?: "buyer" | "supplier" | "staff";
  /** Fixed clock (tests, server render, styleguide). Omit to use the browser clock. */
  now?: Date | number;
  live?: boolean;
  className?: string;
}

const CHIP_TONE: Record<OrderDeadlineTone, BadgeTone> = {
  ok: "neutral",
  soon: "warning",
  urgent: "error",
  passed: "neutral",
};

/**
 * Order deadline: "Auto-cancel in 4 days" (BR-ORD-05) or "Delivery auto-confirms on 9 Nov 2026 if you take no action"
 * (BR-ORD-16). The text carries the meaning; tone (caution at 2 days or less, error under 24 h) only supports it. The
 * chip names the date for screen readers too. Not a live region: it re-renders at most once a minute.
 */
export function OrderDeadline({
  kind,
  at,
  variant = "chip",
  viewer = "buyer",
  now,
  live = true,
  className,
}: OrderDeadlineProps) {
  const t = useNow(now, at, live);
  const s = orderDeadlineState(kind, at, t, viewer);
  if (!s) return null;
  if (variant === "inline") {
    return (
      <p
        className={cn(
          "t-body flex items-start gap-2",
          s.tone === "urgent"
            ? "text-error-strong"
            : s.tone === "soon"
              ? "text-caution"
              : "text-ink",
          className,
        )}
        data-deadline-kind={kind}
        data-deadline-tone={s.tone}
      >
        <Clock aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
        <span suppressHydrationWarning>{s.sentence}</span>
      </p>
    );
  }
  return (
    <Badge
      tone={CHIP_TONE[s.tone]}
      icon={<Clock size={12} />}
      className={cn("whitespace-normal", className)}
      data-deadline-kind={kind}
      data-deadline-tone={s.tone}
    >
      <span suppressHydrationWarning>{s.short}</span>
      <span className="sr-only">
        , {kind === "auto_cancel" ? "deadline" : "on"} <time dateTime={at}>{s.date}</time>
      </span>
    </Badge>
  );
}
