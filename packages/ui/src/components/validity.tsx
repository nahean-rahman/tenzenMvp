"use client";
import { Clock } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../cn";
import {
  deadlineDisplayDate,
  deadlineInstant,
  deadlineState,
  nextTickMs,
  type DeadlineTone,
} from "../lib/quoting";
import { Badge, type BadgeTone } from "./badge";

/**
 * The current time, re-rendered when the countdown text can change (at most once a minute; no animation, so nothing
 * to reduce for prefers-reduced-motion). With a fixed `now` (tests, server render, styleguide) it never ticks.
 */
export function useNow(fixed: Date | number | undefined, until: string | Date, live: boolean) {
  const [now, setNow] = useState<number>(() =>
    fixed === undefined ? Date.now() : typeof fixed === "number" ? fixed : fixed.getTime(),
  );
  useEffect(() => {
    if (fixed !== undefined || !live) return;
    const end = deadlineInstant(until)?.getTime();
    if (end === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      const wait = nextTickMs(end - t);
      if (wait > 0) timer = setTimeout(tick, wait);
    };
    tick();
    return () => clearTimeout(timer);
  }, [fixed, until, live]);
  return now;
}

const toneToBadge: Record<DeadlineTone, BadgeTone> = {
  ok: "neutral",
  soon: "warning",
  urgent: "error",
  expired: "neutral",
};

export interface ValidityChipProps {
  /**
   * Date-only `YYYY-MM-DD` = valid through the end of that day in UTC, expired from 00:00 UTC the next day (BR-QT-13).
   * A full ISO date-time = that exact instant (e.g. an RFQ quote deadline).
   */
  until: string | Date;
  /** Visible lead-in. Default "Valid until"; use "Quotes due" for RFQ deadlines. */
  label?: string;
  /** Text once passed. Default "Expired". */
  expiredText?: string;
  /** Fixed clock (tests, server render). Omit to use the browser clock. */
  now?: Date | number;
  /** Update the countdown while mounted (default true). */
  live?: boolean;
  /** Days left at which the chip turns to the caution tone (default 3). */
  soonDays?: number;
  /** Hide the countdown and show only the date. */
  hideCountdown?: boolean;
  className?: string;
}

/**
 * Validity / deadline chip (WF-018, WF-047, WF-048, WF-016): "Valid until 12 Dec 2026 · 3 days left". The tone is
 * never the only signal: the countdown text says the same thing ("Expired", "5 h left"). The date is a <time>.
 * Not a live region: a ticking announcement would be noise; screen readers read the current text on focus/browse.
 */
export function ValidityChip({
  until,
  label = "Valid until",
  expiredText = "Expired",
  now,
  live = true,
  soonDays = 3,
  hideCountdown,
  className,
}: ValidityChipProps) {
  const t = useNow(now, until, live);
  const state = deadlineState(until, t, { soonDays, expiredText });
  const end = deadlineInstant(until);
  if (!state || !end) return null;
  return (
    <Badge
      tone={toneToBadge[state.tone]}
      icon={<Clock size={12} />}
      className={cn("whitespace-normal", className)}
      data-deadline-tone={state.tone}
    >
      <span>
        {label ? `${label} ` : null}
        <time dateTime={typeof until === "string" ? until : end.toISOString()}>
          {deadlineDisplayDate(until)}
        </time>
        {hideCountdown ? null : (
          <span suppressHydrationWarning>
            {" · "}
            {state.countdown}
          </span>
        )}
      </span>
    </Badge>
  );
}

/**
 * Larger deadline countdown for a detail header or summary (RFQ quote deadline, quotation validity): a label line and
 * a strong countdown with the date. Same rules and clock as ValidityChip.
 */
export function DeadlineCountdown({
  until,
  label = "Quote deadline",
  expiredText = "Deadline passed",
  now,
  live = true,
  soonDays = 3,
  className,
}: Omit<ValidityChipProps, "hideCountdown">) {
  const t = useNow(now, until, live);
  const state = deadlineState(until, t, { soonDays, expiredText });
  const end = deadlineInstant(until);
  if (!state || !end) return null;
  return (
    <div className={cn("flex flex-col gap-0.5", className)} data-deadline-tone={state.tone}>
      <span className="t-label-caps text-ink-muted uppercase">{label}</span>
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span
          suppressHydrationWarning
          className={cn(
            "t-body-strong",
            state.tone === "urgent"
              ? "text-error-strong"
              : state.tone === "soon"
                ? "text-caution"
                : "text-ink",
          )}
        >
          {state.countdown}
        </span>
        <time
          dateTime={typeof until === "string" ? until : end.toISOString()}
          className="t-small text-ink-muted"
        >
          {deadlineDisplayDate(until)}
        </time>
      </span>
    </div>
  );
}
