"use client";
import { useRef, type KeyboardEvent } from "react";
import type { NotificationCategory } from "@tenzen/shared";
import { cn } from "../cn";
import { NOTIFICATION_TYPE_LABELS, SUPPLIER_NOTIFICATION_TYPES } from "../lib/cases";
import { focusRing } from "./ui-classes";

export type NotificationTypeValue = NotificationCategory | "all";

export interface NotificationTypeFilterProps {
  /** Selected type, or `all`. Maps to NTF-01 `type`. */
  value: NotificationTypeValue;
  onValueChange: (value: NotificationTypeValue) => void;
  /** Types offered after "All" (default 05 §13 supplier set: Verification · Products · Inquiries · RFQs · Orders · Shipments · Payments). */
  types?: readonly NotificationCategory[];
  /** Unread counts per type, shown as "(3)" with sr "3 unread". */
  unreadCounts?: Partial<Record<NotificationTypeValue, number>>;
  /** Group name (default "Filter notifications by type"). */
  label?: string;
  className?: string;
}

/**
 * Notification center type filter (05 §13, WF-055, `/buyer/notifications`). A single-choice radio group of
 * pill buttons that wraps onto more lines at 375 px (no horizontal scroll): one tab stop, arrows / Home / End move
 * and select (same keyboard model as `SegmentedControl`). The selected pill is filled (ink) and the others are
 * outlined, a fill difference rather than a hue change; `aria-checked` carries it for assistive tech.
 */
export function NotificationTypeFilter({
  value,
  onValueChange,
  types = SUPPLIER_NOTIFICATION_TYPES,
  unreadCounts,
  label = "Filter notifications by type",
  className,
}: NotificationTypeFilterProps) {
  const options: NotificationTypeValue[] = ["all", ...types];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(0, options.indexOf(value));
  const move = (i: number) => {
    const o = options[i];
    if (o === undefined) return;
    onValueChange(o);
    refs.current[i]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const n = options.length;
    const keys: Record<string, number> = {
      ArrowRight: (current + 1) % n,
      ArrowDown: (current + 1) % n,
      ArrowLeft: (current - 1 + n) % n,
      ArrowUp: (current - 1 + n) % n,
      Home: 0,
      End: n - 1,
    };
    const next = keys[e.key];
    if (next === undefined) return;
    e.preventDefault();
    move(next);
  };
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.map((o, i) => {
        const checked = i === current;
        const count = unreadCounts?.[o];
        return (
          <button
            key={o}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            data-type={o}
            onClick={() => move(i)}
            onKeyDown={onKeyDown}
            className={cn(
              "t-small inline-flex min-h-9 items-center gap-1 rounded-pill border px-3 font-semibold max-md:min-h-11",
              checked
                ? "border-ink bg-ink text-on-night"
                : "border-ink-subtle bg-surface-raised text-ink hover:border-ink-muted hover:bg-neutral-100",
              focusRing,
            )}
          >
            {o === "all" ? "All" : NOTIFICATION_TYPE_LABELS[o]}
            {count ? (
              <span className="font-normal tabular-nums">
                <span aria-hidden="true">({count})</span>
                <span className="sr-only">, {count} unread</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
